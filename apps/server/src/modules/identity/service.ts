import { newId } from '@itdesk/db';
import { isStaff, type ErrorCode, type LOGIN_STATUSES } from '@itdesk/shared';
import type { SecretBox } from '../../core/crypto/secret-box.ts';
import { AppError, ForbiddenError } from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import {
  burnPasswordCheck,
  checkPassword,
  hashPassword,
  passwordNeedsRehash,
  verifyPassword,
  type PasswordIssue,
} from './password.ts';
import type { AuthUserRow, IdentityRepository, SessionRow } from './repo.ts';
import { hashToken, newRecoveryCode, newToken, normaliseRecoveryCode } from './tokens.ts';
import { newTotpSecret, totpUri, verifyTotp } from './totp.ts';

export type LoginStatus = (typeof LOGIN_STATUSES)[number];

/** Past its access-until day (UTC): treated like an inactive user. */
const expired = (user: { accessUntil: Date | null }, now: Date) =>
  user.accessUntil !== null && now.getTime() >= user.accessUntil.getTime() + 86_400_000;

export class InvalidCredentialsError extends AppError {
  override readonly name = 'InvalidCredentialsError';
  constructor() {
    // Same answer for unknown email, wrong password, inactive or locked account (no enumeration).
    super(401, 'invalid_credentials', 'Email or password is incorrect');
  }
}

export class InvalidMfaCodeError extends AppError {
  override readonly name = 'InvalidMfaCodeError';
  constructor() {
    super(401, 'invalid_mfa_code', 'The code is not valid');
  }
}

export class WeakPasswordError extends AppError {
  override readonly name = 'WeakPasswordError';
  constructor(issues: PasswordIssue[]) {
    super(400, 'weak_password', 'The password does not meet the policy', { issues });
  }
}

export class InvalidResetTokenError extends AppError {
  override readonly name = 'InvalidResetTokenError';
  constructor() {
    super(400, 'invalid_reset_token', 'The reset link is invalid or has expired');
  }
}

export class MfaStateError extends AppError {
  override readonly name = 'MfaStateError';
  constructor(code: ErrorCode, message: string) {
    super(409, code, message);
  }
}

export class SetupDoneError extends AppError {
  override readonly name = 'SetupDoneError';
  constructor() {
    super(409, 'setup_done', 'Setup is already finished');
  }
}

/** A signed-in (possibly half-signed-in) request. */
export interface AuthContext {
  /** Raw session token from the cookie; never stored or logged. */
  token: string;
  session: SessionRow;
  user: AuthUserRow;
  status: LoginStatus;
  mfaEnrolled: boolean;
}

export type AuthEventType =
  | 'login.succeeded'
  | 'login.failed'
  | 'account.locked'
  | 'logout'
  | 'logout.all'
  | 'mfa.verified'
  | 'mfa.failed'
  | 'mfa.enabled'
  | 'mfa.disabled'
  | 'mfa.recovery_code_used'
  | 'mfa.recovery_codes_regenerated'
  | 'password.changed'
  | 'password.reset_requested'
  | 'password.reset'
  | 'setup.admin_created';

/** Security events for the audit log (docs/06-security.md "Logging & audit"). No secrets. */
export interface AuthEvent {
  type: AuthEventType;
  userId: string | null;
  ip: string | null;
  reason?: string;
}

export interface PasswordResetMail {
  to: string;
  displayName: string;
  locale: string;
  resetUrl: string;
  expiresMinutes: number;
}

/** Sends the reset link. The email channel arrives in M10; until then the app warns instead. */
export type PasswordResetMailer = (mail: PasswordResetMail) => Promise<void>;

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export interface AuthServiceOptions {
  repo: IdentityRepository;
  settings: SettingsService;
  /** Purpose `mfa`: TOTP secrets at rest. */
  mfaBox: SecretBox;
  mailer: PasswordResetMailer;
  appBaseUrl: string;
  /** Permission keys of a user (rbac); decides who counts as staff. */
  permissionsOf: (userId: string) => Promise<string[]>;
  /** Awaited, so the audit row exists before the response is sent. */
  onEvent: (event: AuthEvent) => void | Promise<void>;
  now?: () => Date;
}

const RESET_TOKEN_MINUTES = 30;
const RECOVERY_CODE_COUNT = 10;
/** Portal sessions without "remember me" end after 8 idle hours at most. */
const PORTAL_SESSION_MINUTES = 480;
/** Write `lastSeenAt` at most once a minute per session, not on every request. */
const TOUCH_INTERVAL_MS = 60_000;

export class AuthService {
  private readonly repo: IdentityRepository;
  private readonly settings: SettingsService;
  private readonly mfaBox: SecretBox;
  private readonly mailer: PasswordResetMailer;
  private readonly appBaseUrl: string;
  private readonly emit: (event: AuthEvent) => void | Promise<void>;
  private readonly now: () => Date;
  private readonly permissionsOf: (userId: string) => Promise<string[]>;
  /** Session id → last password re-check. In memory: after a restart the user is asked again. */
  private readonly confirmedAt = new Map<string, Date>();

  constructor(options: AuthServiceOptions) {
    this.repo = options.repo;
    this.settings = options.settings;
    this.mfaBox = options.mfaBox;
    this.mailer = options.mailer;
    this.appBaseUrl = options.appBaseUrl.replace(/\/+$/, '');
    this.emit = options.onEvent;
    this.permissionsOf = options.permissionsOf;
    this.now = options.now ?? (() => new Date());
  }

  // --- login / sessions ---

  async login(
    input: { email: string; password: string; rememberMe: boolean },
    meta: RequestMeta,
  ): Promise<AuthContext> {
    const now = this.now();
    const user = await this.repo.findUserByEmail(input.email);
    if (!user?.passwordHash || !user.isActive || expired(user, now)) {
      await burnPasswordCheck(input.password);
      await this.emit({
        type: 'login.failed',
        userId: user?.id ?? null,
        ip: meta.ip,
        reason: 'unknown',
      });
      throw new InvalidCredentialsError();
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      await burnPasswordCheck(input.password);
      await this.emit({ type: 'login.failed', userId: user.id, ip: meta.ip, reason: 'locked' });
      throw new InvalidCredentialsError();
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      await this.countFailure(user.id, meta.ip, 'login.failed');
      throw new InvalidCredentialsError();
    }

    const rehash = passwordNeedsRehash(user.passwordHash)
      ? await hashPassword(input.password)
      : undefined;
    await this.repo.recordSuccessfulLogin(user.id, now, rehash);

    const mfa = await this.repo.findConfirmedMfa(user.id);
    const mfaNeeded = mfa !== null || (await this.mfaRequiredFor(user));
    const created = await this.createSession(user, {
      mfaVerified: !mfaNeeded,
      rememberMe: input.rememberMe,
      meta,
    });
    if (!mfaNeeded) await this.emit({ type: 'login.succeeded', userId: user.id, ip: meta.ip });
    return { ...created, user: { ...user, failedLogins: 0, lockedUntil: null } };
  }

  /** Resolve a session cookie. Returns null when unknown, revoked, expired or the user is gone. */
  async authenticate(token: string): Promise<AuthContext | null> {
    const now = this.now();
    const session = await this.repo.findActiveSession(hashToken(token), now);
    if (!session) return null;
    const user = await this.repo.findUserById(session.userId);
    if (!user?.isActive || expired(user, now)) {
      await this.repo.revokeSession(session.id, now);
      return null;
    }
    const idle = now.getTime() - session.lastSeenAt.getTime();
    if (idle > TOUCH_INTERVAL_MS) {
      const idleLimit = await this.idleMs(session.rememberMe, await this.staff(user.id));
      // The limit may have been shortened after `expiresAt` was written.
      if (idle > idleLimit) {
        await this.repo.revokeSession(session.id, now);
        return null;
      }
      const expiresAt = new Date(now.getTime() + idleLimit);
      await this.repo.touchSession(session.id, now, expiresAt);
      session.lastSeenAt = now;
      session.expiresAt = expiresAt;
    }
    const mfaEnrolled = (await this.repo.findConfirmedMfa(user.id)) !== null;
    return { token, session, user, mfaEnrolled, status: statusOf(session, mfaEnrolled) };
  }

  async logout(ctx: AuthContext, meta: RequestMeta): Promise<void> {
    await this.repo.revokeSession(ctx.session.id, this.now());
    await this.emit({ type: 'logout', userId: ctx.user.id, ip: meta.ip });
  }

  async logoutEverywhere(ctx: AuthContext, meta: RequestMeta): Promise<void> {
    await this.repo.revokeUserSessions(ctx.user.id, this.now());
    await this.emit({ type: 'logout.all', userId: ctx.user.id, ip: meta.ip });
  }

  /** Password again before an admin change (`security.session.adminReauthMinutes`). */
  async confirmPassword(ctx: AuthContext, password: string, meta: RequestMeta): Promise<void> {
    this.requireStatus(ctx, ['ok']);
    const now = this.now();
    if (ctx.user.lockedUntil && ctx.user.lockedUntil > now) throw new InvalidCredentialsError();
    try {
      await this.requirePassword(ctx.user, password);
    } catch (error) {
      // A stolen session must not become a place to guess the password.
      if (await this.countFailure(ctx.user.id, meta.ip, 'login.failed')) {
        await this.repo.revokeSession(ctx.session.id, now);
      }
      throw error;
    }
    for (const [id, at] of this.confirmedAt) {
      if (now.getTime() - at.getTime() > 86_400_000) this.confirmedAt.delete(id);
    }
    this.confirmedAt.set(ctx.session.id, now);
  }

  /** Signed in or confirmed the password within the last `minutes`. */
  confirmedWithin(session: SessionRow, minutes: number): boolean {
    const last = this.confirmedAt.get(session.id) ?? session.createdAt;
    return this.now().getTime() - last.getTime() <= minutes * 60_000;
  }

  // --- MFA ---

  /** After the two-step rules changed: people who now need it must sign in again and enrol. */
  async endSessionsMissingMfa(): Promise<void> {
    const now = this.now();
    for (const user of await this.repo.signedInWithoutMfa(now)) {
      if (await this.mfaRequiredFor(user)) await this.repo.revokeUserSessions(user.id, now);
    }
  }

  /** Second step of login: TOTP code or a recovery code. Rotates the session token. */
  async verifyMfa(ctx: AuthContext, code: string, meta: RequestMeta): Promise<AuthContext> {
    if (ctx.status !== 'mfa_required') {
      throw new MfaStateError('mfa_not_pending', 'No MFA check is pending for this session');
    }
    const now = this.now();
    const fresh = await this.repo.findUserById(ctx.user.id);
    if (!fresh || (fresh.lockedUntil && fresh.lockedUntil > now)) {
      await this.repo.revokeSession(ctx.session.id, now);
      throw new InvalidMfaCodeError();
    }
    const method = await this.checkSecondFactor(ctx.user.id, code, now);
    if (!method) {
      const locked = await this.countFailure(ctx.user.id, meta.ip, 'mfa.failed');
      if (locked) await this.repo.revokeSession(ctx.session.id, now);
      throw new InvalidMfaCodeError();
    }
    if (method === 'recovery') {
      await this.emit({ type: 'mfa.recovery_code_used', userId: ctx.user.id, ip: meta.ip });
    }
    await this.emit({ type: 'mfa.verified', userId: ctx.user.id, ip: meta.ip });
    await this.emit({ type: 'login.succeeded', userId: ctx.user.id, ip: meta.ip });
    return this.rotate(ctx, meta);
  }

  /**
   * Start enrolling an authenticator. Needs the password again unless the user is in the
   * "must set up MFA" step right after entering it.
   */
  async startMfaSetup(
    ctx: AuthContext,
    password: string | undefined,
  ): Promise<{ secret: string; uri: string }> {
    this.requireStatus(ctx, ['ok', 'mfa_setup_required']);
    if (ctx.status === 'ok') await this.requirePassword(ctx.user, password);
    const secret = newTotpSecret();
    await this.repo.createPendingMfa(
      ctx.user.id,
      this.mfaBox.encrypt(secret, ctx.user.id),
      this.now(),
    );
    const issuer = await this.settings.get('general.orgName');
    return { secret, uri: totpUri(secret, issuer, ctx.user.email ?? ctx.user.displayName) };
  }

  /** Confirm with a first code; returns the recovery codes (shown once) and the new session. */
  async confirmMfaSetup(
    ctx: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<{ codes: string[]; ctx: AuthContext }> {
    this.requireStatus(ctx, ['ok', 'mfa_setup_required']);
    const now = this.now();
    const pending = await this.repo.findPendingMfa(ctx.user.id);
    if (!pending) throw new MfaStateError('mfa_setup_not_started', 'Start MFA setup first');
    const secret = this.mfaBox.decrypt(pending.secretEncrypted, ctx.user.id);
    const step = verifyTotp(secret, code, null, Math.floor(now.getTime() / 1000));
    if (step === null) throw new InvalidMfaCodeError();

    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => newRecoveryCode());
    await this.repo.confirmMfa(ctx.user.id, pending.id, step, codes.map(hashToken), now);
    await this.emit({ type: 'mfa.enabled', userId: ctx.user.id, ip: meta.ip });
    // A new factor is a privilege change: new token; other sessions keep their own state.
    const next = await this.rotate({ ...ctx, mfaEnrolled: true }, meta);
    return { codes, ctx: next };
  }

  async disableMfa(ctx: AuthContext, password: string, meta: RequestMeta): Promise<void> {
    this.requireStatus(ctx, ['ok']);
    await this.requirePassword(ctx.user, password);
    if (await this.mfaRequiredFor(ctx.user)) {
      throw new MfaStateError('mfa_required_by_role', 'MFA is required for your role');
    }
    const now = this.now();
    await this.repo.disableMfa(ctx.user.id, now);
    await this.repo.revokeUserSessions(ctx.user.id, now, ctx.session.id);
    await this.emit({ type: 'mfa.disabled', userId: ctx.user.id, ip: meta.ip });
  }

  async regenerateRecoveryCodes(
    ctx: AuthContext,
    password: string,
    meta: RequestMeta,
  ): Promise<string[]> {
    this.requireStatus(ctx, ['ok']);
    if (!ctx.mfaEnrolled) throw new MfaStateError('mfa_not_enrolled', 'MFA is not set up');
    await this.requirePassword(ctx.user, password);
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => newRecoveryCode());
    await this.repo.replaceRecoveryCodes(ctx.user.id, codes.map(hashToken), this.now());
    await this.emit({ type: 'mfa.recovery_codes_regenerated', userId: ctx.user.id, ip: meta.ip });
    return codes;
  }

  // --- passwords ---

  async changePassword(
    ctx: AuthContext,
    current: string,
    next: string,
    meta: RequestMeta,
  ): Promise<void> {
    this.requireStatus(ctx, ['ok']);
    await this.requirePassword(ctx.user, current);
    await this.assertStrong(next, ctx.user);
    const now = this.now();
    await this.repo.setPasswordHash(ctx.user.id, await hashPassword(next));
    await this.repo.revokeUserSessions(ctx.user.id, now, ctx.session.id);
    await this.repo.invalidateResetTokens(ctx.user.id, now);
    await this.emit({ type: 'password.changed', userId: ctx.user.id, ip: meta.ip });
  }

  /**
   * Always resolves the same way, whether or not the account exists (no enumeration). The mail is
   * sent without awaiting it, so response time does not reveal the answer either.
   */
  async requestPasswordReset(email: string, meta: RequestMeta): Promise<void> {
    const user = await this.repo.findUserByEmail(email);
    if (!user?.isActive || !user.email) return;
    const now = this.now();
    const token = newToken();
    await this.repo.invalidateResetTokens(user.id, now);
    await this.repo.createResetToken(
      user.id,
      hashToken(token),
      new Date(now.getTime() + RESET_TOKEN_MINUTES * 60_000),
      meta.ip,
    );
    await this.emit({ type: 'password.reset_requested', userId: user.id, ip: meta.ip });
    const mail = {
      to: user.email,
      displayName: user.displayName,
      locale: user.locale,
      resetUrl: `${this.appBaseUrl}/reset-password#token=${token}`,
      expiresMinutes: RESET_TOKEN_MINUTES,
    };
    this.mailer(mail).catch(() => {
      // The mailer logs its own failure; the user can ask for a new link.
    });
  }

  async resetPassword(token: string, newPassword: string, meta: RequestMeta): Promise<void> {
    const now = this.now();
    const tokenHash = hashToken(token);
    const userId = await this.repo.findResetTokenUser(tokenHash, now);
    const user = userId ? await this.repo.findUserById(userId) : null;
    if (!user?.isActive) throw new InvalidResetTokenError();
    // Check the policy before using up the token, so a weak first try keeps the link valid.
    await this.assertStrong(newPassword, user);
    if ((await this.repo.consumeResetToken(tokenHash, now)) !== user.id) {
      throw new InvalidResetTokenError();
    }
    await this.repo.setPasswordHash(user.id, await hashPassword(newPassword));
    await this.repo.revokeUserSessions(user.id, now);
    await this.repo.invalidateResetTokens(user.id, now);
    await this.emit({ type: 'password.reset', userId: user.id, ip: meta.ip });
  }

  // --- first run ---

  /** True while no user exists: the setup wizard may create the first administrator. */
  async setupRequired(): Promise<boolean> {
    return !(await this.repo.hasAnyUser());
  }

  /**
   * First run: create the first user with the `admin` role and sign them in. The caller checks
   * the setup code first. Language and time zone come from the organisation settings.
   */
  async createFirstAdmin(
    input: { displayName: string; email: string; password: string },
    meta: RequestMeta,
  ): Promise<AuthContext> {
    if (await this.repo.hasAnyUser()) throw new SetupDoneError();
    const minLength = await this.settings.get('security.password.minLength');
    const issues = checkPassword(input.password, minLength, input);
    if (issues.length > 0) throw new WeakPasswordError(issues);
    const id = newId();
    const created = await this.repo.createFirstAdmin({
      id,
      email: input.email,
      displayName: input.displayName,
      locale: await this.settings.get('general.defaultLocale'),
      timeZone: await this.settings.get('general.timeZone'),
      passwordHash: await hashPassword(input.password),
    });
    if (!created) throw new SetupDoneError();
    await this.emit({ type: 'setup.admin_created', userId: id, ip: meta.ip });
    return this.login({ email: input.email, password: input.password, rememberMe: false }, meta);
  }

  // --- helpers ---

  private async createSession(
    user: AuthUserRow,
    options: { mfaVerified: boolean; rememberMe: boolean; meta: RequestMeta },
  ): Promise<AuthContext> {
    const now = this.now();
    const token = newToken();
    const staff = await this.staff(user.id);
    // "Remember me" is for portal users (docs/06-security.md §1).
    const rememberMe = options.rememberMe && !staff;
    const session = await this.repo.createSession({
      userId: user.id,
      tokenHash: hashToken(token),
      mfaVerified: options.mfaVerified,
      rememberMe,
      ip: options.meta.ip,
      userAgent: options.meta.userAgent,
      expiresAt: new Date(now.getTime() + (await this.idleMs(rememberMe, staff))),
    });
    const mfaEnrolled = (await this.repo.findConfirmedMfa(user.id)) !== null;
    return { token, session, user, mfaEnrolled, status: statusOf(session, mfaEnrolled) };
  }

  /** New token after a privilege change (session fixation defence). */
  private async rotate(ctx: AuthContext, meta: RequestMeta): Promise<AuthContext> {
    await this.repo.revokeSession(ctx.session.id, this.now());
    return this.createSession(ctx.user, {
      mfaVerified: true,
      rememberMe: ctx.session.rememberMe,
      meta,
    });
  }

  private async checkSecondFactor(
    userId: string,
    code: string,
    now: Date,
  ): Promise<'totp' | 'recovery' | null> {
    const mfa = await this.repo.findConfirmedMfa(userId);
    if (!mfa) return null;
    if (/^\s*\d{3}\s?\d{3}\s*$/.test(code)) {
      const secret = this.mfaBox.decrypt(mfa.secretEncrypted, userId);
      const step = verifyTotp(secret, code, mfa.lastUsedStep, Math.floor(now.getTime() / 1000));
      return step !== null && (await this.repo.useMfaStep(mfa.id, step)) ? 'totp' : null;
    }
    const used = await this.repo.useRecoveryCode(
      userId,
      hashToken(normaliseRecoveryCode(code)),
      now,
    );
    return used ? 'recovery' : null;
  }

  /** Count a failed password/MFA attempt; locks the account at the limit. Returns true if locked. */
  private async countFailure(
    userId: string,
    ip: string | null,
    type: 'login.failed' | 'mfa.failed',
  ): Promise<boolean> {
    const failures = await this.repo.recordFailedLogin(userId);
    await this.emit({ type, userId, ip, reason: 'bad_secret' });
    if (failures < (await this.settings.get('security.lockout.maxFailures'))) return false;
    const minutes = await this.settings.get('security.lockout.minutes');
    await this.repo.lockUser(userId, new Date(this.now().getTime() + minutes * 60_000));
    await this.emit({ type: 'account.locked', userId, ip });
    return true;
  }

  private async requirePassword(user: AuthUserRow, password: string | undefined): Promise<void> {
    if (!user.passwordHash || password === undefined) throw new InvalidCredentialsError();
    if (!(await verifyPassword(user.passwordHash, password))) throw new InvalidCredentialsError();
  }

  private async assertStrong(password: string, user: AuthUserRow): Promise<void> {
    const minLength = await this.settings.get('security.password.minLength');
    const issues = checkPassword(password, minLength, user);
    if (issues.length > 0) throw new WeakPasswordError(issues);
  }

  async mfaRequiredFor(user: { id: string; roles: readonly string[] }): Promise<boolean> {
    const roles = await this.settings.get('security.mfa.requiredRoles');
    if (user.roles.some((role) => roles.includes(role))) return true;
    const scope = await this.settings.get('security.mfa.scope');
    return scope === 'ALL' || (scope === 'STAFF' && (await this.staff(user.id)));
  }

  private async staff(userId: string): Promise<boolean> {
    return isStaff(await this.permissionsOf(userId));
  }

  /**
   * Idle timeout (docs/06-security.md §1): staff use the agent timeout, portal users the portal
   * timeout, capped at 8 h without "remember me".
   */
  private async idleMs(rememberMe: boolean, staff: boolean): Promise<number> {
    if (staff) return (await this.settings.get('security.session.agentIdleMinutes')) * 60_000;
    const portal = await this.settings.get('security.session.portalIdleMinutes');
    return (rememberMe ? portal : Math.min(portal, PORTAL_SESSION_MINUTES)) * 60_000;
  }

  private requireStatus(ctx: AuthContext, allowed: LoginStatus[]): void {
    if (!allowed.includes(ctx.status)) {
      throw new ForbiddenError(ctx.status === 'ok' ? 'forbidden' : ctx.status, 'Finish signing in');
    }
  }
}

function statusOf(session: SessionRow, mfaEnrolled: boolean): LoginStatus {
  if (session.mfaVerified) return 'ok';
  return mfaEnrolled ? 'mfa_required' : 'mfa_setup_required';
}
