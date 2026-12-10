import {
  loginRequestSchema,
  mfaCodeRequestSchema,
  passwordChangeRequestSchema,
  passwordConfirmRequestSchema,
  passwordForgotRequestSchema,
  passwordResetRequestSchema,
  recoveryCodesResponseSchema,
  mfaSetupResponseSchema,
  sessionInfoSchema,
  setupAdminRequestSchema,
  setupStatusSchema,
  type SessionInfo,
  type SetupStatus,
} from '@itdesk/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ForbiddenError, UnauthenticatedError } from '../../core/errors.ts';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import {
  SetupDoneError,
  type AuthContext,
  type AuthService,
  type LoginStatus,
  type RequestMeta,
} from './service.ts';
import type { SetupCode } from './setup-code.ts';
import type { AuditActor } from '../audit/service.ts';
import { loadPrincipal } from '../rbac/principal.ts';
import { csrfTokenFor, safeEqual } from './tokens.ts';

export const SESSION_COOKIE = 'itdesk_session';
export const CSRF_HEADER = 'x-csrf-token';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the session hook; null when there is no valid session. */
    auth: AuthContext | null;
  }
  interface FastifyContextConfig {
    /** `false` for endpoints used before a session exists (login, password reset). */
    csrf?: boolean;
  }
}

export interface IdentityRoutesOptions {
  auth: AuthService;
  csrfKey: Buffer;
  /** Secure cookies when the app is served over https (APP_BASE_URL). */
  secureCookies: boolean;
  /** Requests per IP: login/MFA per minute, password reset per 15 minutes. */
  rateLimits?: { login: number; reset: number };
  /** First-run setup code; closed (or null) once a user exists. */
  setupCode?: SetupCode | null;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const mfaSetupBodySchema = z.object({
  /** Needed when MFA is already on (re-enrolment); not during a forced first setup. */
  password: z.string().max(256).optional(),
});
const mfaSetupConfirmResponseSchema = z.object({
  codes: recoveryCodesResponseSchema.shape.codes,
  session: sessionInfoSchema,
});

const session = { description: 'Session info; the cookie is set', schema: sessionInfoSchema };
const done = { description: 'Done' };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['auth'], ...docs });

/** Throws unless the request has a session in one of the allowed states (default: fully signed in). */
export function requireAuth(
  request: FastifyRequest,
  allowed: readonly LoginStatus[] = ['ok'],
): AuthContext {
  const ctx = request.auth;
  if (!ctx) throw new UnauthenticatedError();
  if (!allowed.includes(ctx.status)) {
    throw new ForbiddenError(ctx.status === 'ok' ? 'forbidden' : ctx.status, 'Finish signing in');
  }
  return ctx;
}

/** The signed-in caller as recorded in audit rows. */
export function auditActor(request: FastifyRequest): AuditActor {
  return { id: requireAuth(request).user.id, ip: request.ip };
}

function meta(request: FastifyRequest): RequestMeta {
  const agent = request.headers['user-agent'];
  return { ip: request.ip, userAgent: typeof agent === 'string' ? agent : null };
}

/**
 * Session hook + `/api/v1/auth/*`. Every API request gets `request.auth`; unsafe methods with a
 * session must carry the session's CSRF token in `x-csrf-token` (signed double submit,
 * docs/06-security.md). Requests without a session cookie have nothing to forge; JSON-only bodies
 * plus SameSite=Lax cover login CSRF.
 */
export function registerIdentityRoutes(app: FastifyInstance, options: IdentityRoutesOptions): void {
  const { auth, csrfKey } = options;
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: options.secureCookies,
    path: '/',
  };

  const setSessionCookie = (reply: FastifyReply, ctx: AuthContext): void => {
    // Browser cookie lives as long as the server session would if left idle.
    reply.setCookie(SESSION_COOKIE, ctx.token, {
      ...cookieOptions,
      ...(ctx.session.rememberMe ? { expires: ctx.session.expiresAt } : {}),
    });
  };
  const clearSessionCookie = (reply: FastifyReply): void => {
    reply.clearCookie(SESSION_COOKIE, cookieOptions);
  };
  /** Permissions are only listed for a fully signed-in session (the SPA picks workspaces by them). */
  const info = async (ctx: AuthContext): Promise<SessionInfo> => ({
    status: ctx.status,
    user: {
      id: ctx.user.id,
      email: ctx.user.email,
      displayName: ctx.user.displayName,
      locale: ctx.user.locale,
      timeZone: ctx.user.timeZone,
      roles: ctx.user.roles,
    },
    mfaEnrolled: ctx.mfaEnrolled,
    permissions:
      ctx.status === 'ok'
        ? [...(await loadPrincipal(app.rbacRepo, ctx.user.id)).permissions].sort()
        : [],
    expiresAt: ctx.session.expiresAt.toISOString(),
    csrfToken: csrfTokenFor(ctx.token, csrfKey),
  });

  app.decorateRequest('auth', null);
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return;
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    if (UNSAFE_METHODS.has(request.method) && request.routeOptions.config.csrf !== false) {
      const sent = request.headers[CSRF_HEADER];
      if (typeof sent !== 'string' || !safeEqual(sent, csrfTokenFor(token, csrfKey))) {
        throw new ForbiddenError('csrf_failed', 'Missing or invalid CSRF token');
      }
    }
    request.auth = await auth.authenticate(token);
    if (!request.auth) clearSessionCookie(reply);
  });

  const base = '/api/v1/auth';
  const limits = options.rateLimits ?? { login: 10, reset: 5 };
  const loginLimit = { rateLimit: { max: limits.login, timeWindow: '1 minute' } };
  const resetLimit = { rateLimit: { max: limits.reset, timeWindow: '15 minutes' } };

  app.post(
    base + '/login',
    {
      config: {
        access: 'public',
        csrf: false,
        ...loginLimit,
        docs: doc({
          summary: 'Sign in',
          description:
            'With MFA on, `status` is `mfa_required` (or `mfa_setup_required`): finish with `/auth/mfa/verify` (or `/auth/mfa/setup`).',
          body: loginRequestSchema,
          responses: { 200: session },
        }),
      },
    },
    async (request, reply) => {
      const body = parseInput(loginRequestSchema, request.body);
      const ctx = await auth.login(body, meta(request));
      setSessionCookie(reply, ctx);
      return await info(ctx);
    },
  );

  app.get(
    '/api/v1/setup',
    {
      config: {
        access: 'public',
        docs: {
          summary: 'Setup status',
          description:
            '`required` is true while the installation has no user yet; the web app then opens the setup wizard.',
          tags: ['setup'],
          responses: { 200: { description: 'Setup status', schema: setupStatusSchema } },
        },
      },
    },
    async (): Promise<SetupStatus> => ({ required: await auth.setupRequired() }),
  );

  app.post(
    '/api/v1/setup/admin',
    {
      config: {
        access: 'public',
        csrf: false,
        ...loginLimit,
        docs: {
          summary: 'Create the first administrator',
          description:
            'First run only (409 `setup_done` once any user exists). Needs the one-time setup code the server writes to `setup-code.txt` in its data folder (FILE_STORAGE_PATH) at start-up (403 `invalid_setup_code`). Creates the user with the `admin` role and signs them in; the answer is like sign-in, usually `mfa_setup_required` because admins must use MFA.',
          tags: ['setup'],
          body: setupAdminRequestSchema,
          responses: { 200: session },
        },
      },
    },
    async (request, reply) => {
      const body = parseInput(setupAdminRequestSchema, request.body);
      if (!(await auth.setupRequired())) throw new SetupDoneError();
      if (!options.setupCode?.matches(body.setupCode)) {
        throw new ForbiddenError('invalid_setup_code', 'The setup code is not correct');
      }
      const ctx = await auth.createFirstAdmin(body, meta(request));
      options.setupCode.close();
      setSessionCookie(reply, ctx);
      return await info(ctx);
    },
  );

  app.get(
    base + '/session',
    {
      config: {
        access: 'session',
        docs: doc({
          summary: 'Current session',
          responses: { 200: { description: 'Session info', schema: sessionInfoSchema } },
        }),
      },
    },
    async (request) => {
      return await info(requireAuth(request, ['ok', 'mfa_required', 'mfa_setup_required']));
    },
  );

  app.post(
    base + '/logout',
    {
      config: {
        access: 'session',
        docs: doc({ summary: 'Sign out', responses: { 204: { description: 'Signed out' } } }),
      },
    },
    async (request, reply) => {
      const ctx = requireAuth(request, ['ok', 'mfa_required', 'mfa_setup_required']);
      await auth.logout(ctx, meta(request));
      clearSessionCookie(reply);
      return reply.status(204).send();
    },
  );

  app.post(
    base + '/logout-all',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Sign out everywhere',
          description: 'Ends all of your sessions, this one included.',
          responses: { 204: { description: 'All sessions ended' } },
        }),
      },
    },
    async (request, reply) => {
      await auth.logoutEverywhere(requireAuth(request), meta(request));
      clearSessionCookie(reply);
      return reply.status(204).send();
    },
  );

  app.post(
    base + '/confirm',
    {
      config: {
        access: 'authenticated',
        ...loginLimit,
        docs: doc({
          summary: 'Confirm your password',
          description:
            'Needed before an admin change answered 403 `reauth_required`; then repeat the change. Wrong passwords count towards the account lockout.',
          body: passwordConfirmRequestSchema,
          responses: { 204: { description: 'Confirmed' } },
        }),
      },
    },
    async (request, reply) => {
      const { password } = parseInput(passwordConfirmRequestSchema, request.body);
      await auth.confirmPassword(requireAuth(request), password, meta(request));
      return reply.status(204).send();
    },
  );

  app.post(
    base + '/mfa/verify',
    {
      config: {
        access: 'session',
        ...loginLimit,
        docs: doc({
          summary: 'Finish sign-in with an MFA code',
          description: 'A 6-digit TOTP code or a one-time recovery code.',
          body: mfaCodeRequestSchema,
          responses: { 200: session },
        }),
      },
    },
    async (request, reply) => {
      const ctx = requireAuth(request, ['mfa_required']);
      const { code } = parseInput(mfaCodeRequestSchema, request.body);
      const next = await auth.verifyMfa(ctx, code, meta(request));
      setSessionCookie(reply, next);
      return await info(next);
    },
  );

  app.post(
    base + '/mfa/setup',
    {
      config: {
        access: 'session',
        docs: doc({
          summary: 'Start MFA enrolment',
          description: 'Returns a new TOTP secret; confirm it with `/auth/mfa/setup/confirm`.',
          body: mfaSetupBodySchema,
          responses: { 200: { description: 'New secret', schema: mfaSetupResponseSchema } },
        }),
      },
    },
    async (request) => {
      const ctx = requireAuth(request, ['ok', 'mfa_setup_required']);
      const { password } = parseInput(mfaSetupBodySchema, request.body);
      return auth.startMfaSetup(ctx, password);
    },
  );

  app.post(
    base + '/mfa/setup/confirm',
    {
      config: {
        access: 'session',
        ...loginLimit,
        docs: doc({
          summary: 'Confirm MFA enrolment',
          description: 'Turns MFA on and returns recovery codes (shown once).',
          body: mfaCodeRequestSchema,
          responses: {
            200: {
              description: 'Recovery codes and session',
              schema: mfaSetupConfirmResponseSchema,
            },
          },
        }),
      },
    },
    async (request, reply) => {
      const ctx = requireAuth(request, ['ok', 'mfa_setup_required']);
      const { code } = parseInput(mfaCodeRequestSchema, request.body);
      const result = await auth.confirmMfaSetup(ctx, code, meta(request));
      setSessionCookie(reply, result.ctx);
      return { codes: result.codes, session: await info(result.ctx) };
    },
  );

  app.post(
    base + '/mfa/disable',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Turn MFA off',
          description: 'Refused when your role requires MFA.',
          body: passwordConfirmRequestSchema,
          responses: { 204: { description: 'MFA is off' } },
        }),
      },
    },
    async (request, reply) => {
      const { password } = parseInput(passwordConfirmRequestSchema, request.body);
      await auth.disableMfa(requireAuth(request), password, meta(request));
      return reply.status(204).send();
    },
  );

  app.post(
    base + '/mfa/recovery-codes',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'New recovery codes',
          description: 'Replaces all earlier recovery codes.',
          body: passwordConfirmRequestSchema,
          responses: { 200: { description: 'New codes', schema: recoveryCodesResponseSchema } },
        }),
      },
    },
    async (request) => {
      const { password } = parseInput(passwordConfirmRequestSchema, request.body);
      return {
        codes: await auth.regenerateRecoveryCodes(requireAuth(request), password, meta(request)),
      };
    },
  );

  app.post(
    base + '/password/change',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Change your password',
          description: 'Other sessions are signed out. A weak password gives 400 `weak_password`.',
          body: passwordChangeRequestSchema,
          responses: { 204: { description: 'Password changed' } },
        }),
      },
    },
    async (request, reply) => {
      const body = parseInput(passwordChangeRequestSchema, request.body);
      await auth.changePassword(
        requireAuth(request),
        body.currentPassword,
        body.newPassword,
        meta(request),
      );
      return reply.status(204).send();
    },
  );

  app.post(
    base + '/password/forgot',
    {
      config: {
        access: 'public',
        csrf: false,
        ...resetLimit,
        docs: doc({
          summary: 'Request a password reset link',
          description: 'Always 202, whether or not the address is known.',
          body: passwordForgotRequestSchema,
          responses: { 202: { description: 'Accepted' } },
        }),
      },
    },
    async (request, reply) => {
      const { email } = parseInput(passwordForgotRequestSchema, request.body);
      await auth.requestPasswordReset(email, meta(request));
      return reply.status(202).send();
    },
  );

  app.post(
    base + '/password/reset',
    {
      config: {
        access: 'public',
        csrf: false,
        ...resetLimit,
        docs: doc({
          summary: 'Set a new password with a reset token',
          description: 'Signs out every session of the user.',
          body: passwordResetRequestSchema,
          responses: { 204: done },
        }),
      },
    },
    async (request, reply) => {
      const body = parseInput(passwordResetRequestSchema, request.body);
      await auth.resetPassword(body.token, body.newPassword, meta(request));
      clearSessionCookie(reply);
      return reply.status(204).send();
    },
  );
}
