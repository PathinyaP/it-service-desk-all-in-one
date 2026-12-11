import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import { pingDatabase, type Database } from '@itdesk/db';
import {
  budgetReportQuerySchema,
  parseAcceptLanguage,
  SOURCE_LOCALE,
  toCents,
  usedPercent,
} from '@itdesk/shared';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import packageJson from '../package.json' with { type: 'json' };
import type { AppConfig } from './config/env.ts';
import { createSecretBox, deriveKey } from './core/crypto/secret-box.ts';
import { AppError, registerErrorHandling } from './core/errors.ts';
import { EventBus } from './core/events/bus.ts';
import { registerHealthRoutes, type ReadinessCheck } from './core/health/routes.ts';
import { EmailRenderer } from './core/i18n/email.ts';
import { DEFAULT_LOCALES_PATH, loadLocaleFiles } from './core/i18n/files.ts';
import {
  API_DOCS_PREFIX,
  apiDocsAccess,
  registerApiDocsUi,
  registerOpenApi,
} from './core/openapi/plugin.ts';
import { I18nRepository } from './core/i18n/repo.ts';
import { registerI18nRoutes } from './core/i18n/routes.ts';
import { I18nService } from './core/i18n/service.ts';
import { storageReadinessCheck } from './core/health/storage-check.ts';
import { registerCoreJobs } from './core/jobs/core-jobs.ts';
import { JobRepository } from './core/jobs/repo.ts';
import { JobRunner } from './core/jobs/runner.ts';
import { Scheduler } from './core/jobs/scheduler.ts';
import './core/settings/events.ts';
import { SettingsRepository } from './core/settings/repo.ts';
import { registerSettingsRoutes } from './core/settings/routes.ts';
import { SettingsService } from './core/settings/service.ts';
import { registerSecurityHeaders } from './core/security-headers.ts';
import { registerStaticWeb } from './core/static-web.ts';
import { AuditRepository } from './modules/audit/repo.ts';
import { registerAuditRoutes } from './modules/audit/routes.ts';
import { AuditService } from './modules/audit/service.ts';
import { subscribeAudit } from './modules/audit/subscriptions.ts';
import { AdminGuard } from './modules/identity/admin-guard.ts';
import { AttachmentRepository } from './modules/files/repo.ts';
import { registerFileJobs, registerFileRoutes } from './modules/files/routes.ts';
import { FileService, type FileScanner } from './modules/files/service.ts';
import { LocalStorage } from './modules/files/storage.ts';
import './modules/identity/events.ts';
import { registerIdentityJobs } from './modules/identity/jobs.ts';
import { ProfileRepository } from './modules/identity/profile-repo.ts';
import { registerProfileRoutes } from './modules/identity/profile-routes.ts';
import { ProfileService } from './modules/identity/profile-service.ts';
import { IdentityRepository } from './modules/identity/repo.ts';
import {
  newSetupCode,
  removeSetupCodeFile,
  SetupCode,
  setupCodePath,
  writeSetupCodeFile,
} from './modules/identity/setup-code.ts';
import { registerIdentityRoutes } from './modules/identity/routes.ts';
import { CommitmentService } from './modules/budget/commitments.ts';
import { CommitmentRepository } from './modules/budget/commitments-repo.ts';
import { EXPENSE_FILES, ExpenseService } from './modules/budget/expenses.ts';
import { BudgetLedger } from './modules/budget/ledger.ts';
import { ExpenseRepository } from './modules/budget/expenses-repo.ts';
import { registerExpenseRoutes } from './modules/budget/expenses-routes.ts';
import { BudgetPlanService } from './modules/budget/plans.ts';
import { BudgetPlanRepository } from './modules/budget/plans-repo.ts';
import { registerBudgetPlanRoutes } from './modules/budget/plans-routes.ts';
import { RecurringCostService, registerRecurringJobs } from './modules/budget/recurring.ts';
import { RecurringCostRepository } from './modules/budget/recurring-repo.ts';
import { registerRecurringRoutes } from './modules/budget/recurring-routes.ts';
import { BudgetReports } from './modules/budget/reports.ts';
import { BudgetReportRepository } from './modules/budget/reports-repo.ts';
import { registerBudgetReportRoutes } from './modules/budget/reports-routes.ts';
import { BudgetRepository } from './modules/budget/repo.ts';
import { registerBudgetRoutes } from './modules/budget/routes.ts';
import { BudgetService } from './modules/budget/service.ts';
import { OrgRepository } from './modules/org/repo.ts';
import { registerOrgRoutes } from './modules/org/routes.ts';
import { OrgService } from './modules/org/service.ts';
import { registerAccessControl } from './modules/rbac/guard.ts';
import { loadPrincipal } from './modules/rbac/principal.ts';
import { RbacRepository, RoleRepository } from './modules/rbac/repo.ts';
import { registerRoleRoutes } from './modules/rbac/roles-routes.ts';
import { CatalogService } from './modules/catalog/catalog.ts';
import { registerServiceCatalogRoutes } from './modules/catalog/catalog-routes.ts';
import { CatalogRepository } from './modules/catalog/repo.ts';
import { registerCatalogRoutes } from './modules/catalog/routes.ts';
import { CategoryService } from './modules/catalog/service.ts';
import { AccessRepository } from './modules/access/repo.ts';
import { AccessReports } from './modules/access/reports.ts';
import { AccessReviewRepository } from './modules/access/reviews-repo.ts';
import { AccessReviewService } from './modules/access/reviews.ts';
import { ApprovalRepository } from './modules/approvals/repo.ts';
import { registerApprovalRoutes } from './modules/approvals/routes.ts';
import { ApprovalService } from './modules/approvals/service.ts';
import { registerAccessRoutes } from './modules/access/routes.ts';
import { AccessService } from './modules/access/service.ts';
import { AssetRepository } from './modules/assets/repo.ts';
import { registerAssetRoutes } from './modules/assets/routes.ts';
import { AssetService } from './modules/assets/service.ts';
import { KbRepository } from './modules/kb/repo.ts';
import { ChannelConfigs, MailChannelAdmin } from './modules/mail/channels.ts';
import { MailInbox } from './modules/mail/inbox.ts';
import { MailOutbox } from './modules/mail/outbox.ts';
import { MailRepository } from './modules/mail/repo.ts';
import { registerMailRoutes } from './modules/mail/routes.ts';
import { TeamsRepository } from './modules/teams/repo.ts';
import { registerLanguageRoutes } from './modules/languages/routes.ts';
import { LanguageAdmin } from './modules/languages/service.ts';
import { registerTeamsRoutes } from './modules/teams/routes.ts';
import { TeamsWebhooks, type TeamsPoster } from './modules/teams/service.ts';
import { realTransports, type TransportFactory } from './modules/mail/transport.ts';
import { AutomationAdmin } from './modules/automation/admin.ts';
import { AutomationRepository } from './modules/automation/repo.ts';
import { registerAutomationRoutes } from './modules/automation/routes.ts';
import { ReportRepository } from './modules/reports/repo.ts';
import { registerReportRoutes } from './modules/reports/routes.ts';
import { ReportService } from './modules/reports/service.ts';
import { AutomationEngine } from './modules/automation/service.ts';
import { NotifyAdmin } from './modules/notify/admin.ts';
import { NotifyRepository } from './modules/notify/repo.ts';
import { registerNotifyRoutes } from './modules/notify/routes.ts';
import { NotifyService } from './modules/notify/service.ts';
import { Templates } from './modules/notify/templates.ts';
import { registerKbRoutes } from './modules/kb/routes.ts';
import { KbService } from './modules/kb/service.ts';
import { CalendarRepository, CalendarService } from './modules/sla/calendars.ts';
import { ClockRepository, SlaClockReader, SlaEngine } from './modules/sla/clocks.ts';
import { PolicyRepository, PolicyService } from './modules/sla/policies.ts';
import { PriorityRepository, PriorityService } from './modules/sla/priority.ts';
import { registerSlaRoutes } from './modules/sla/routes.ts';
import { CannedRepository, CannedService } from './modules/tickets/canned.ts';
import { registerCannedRoutes } from './modules/tickets/canned-routes.ts';
import { registerCommentRoutes } from './modules/tickets/comment-routes.ts';
import { TicketFeed } from './modules/tickets/feed.ts';
import { registerFeedRoutes } from './modules/tickets/feed-routes.ts';
import { registerPortalRoutes } from './modules/tickets/portal-routes.ts';
import { COMMENT_FILES, CommentService, TICKET_FILES } from './modules/tickets/comments.ts';
import { TicketRepository } from './modules/tickets/repo.ts';
import { registerStatusRoutes } from './modules/tickets/status-routes.ts';
import { StatusService } from './modules/tickets/statuses.ts';
import { registerTicketRoutes } from './modules/tickets/routes.ts';
import { TicketService } from './modules/tickets/service.ts';
import { RoleService } from './modules/rbac/roles-service.ts';
import { UserAdminRepository } from './modules/identity/users-repo.ts';
import { registerUserRoutes } from './modules/identity/users-routes.ts';
import { UserAdminService } from './modules/identity/users-service.ts';
import {
  AuthService,
  type AuthEvent,
  type PasswordResetMailer,
} from './modules/identity/service.ts';

export interface BuildAppOptions {
  /** The database (created in main.ts). The app pings it in /ready and disconnects it on close. */
  database?: Database;
  /** Extra readiness checks (tests). */
  readinessChecks?: Readonly<Record<string, ReadinessCheck>>;
  /** Password reset delivery. Default: queued on the email channel (warns when none is enabled). */
  passwordResetMailer?: PasswordResetMailer;
  /** Email connections (tests inject fakes); default SMTP, IMAP and Microsoft Graph. */
  mailTransports?: TransportFactory;
  /** Teams webhook POST (tests inject a fake); default `fetch`. */
  teamsPost?: TeamsPoster;
  /** Extra listener for auth security events (tests); the audit log always records them. */
  onAuthEvent?: (event: AuthEvent) => void;
  /** Optional virus-scan hook for uploads (ClamAV etc.). */
  fileScanner?: FileScanner;
  /** Override auth rate limits (tests). */
  authRateLimits?: { login: number; reset: number };
  /** Fixed first-run setup code (tests); normally a random one is written to setup-code.txt. */
  setupCode?: string;
}

/** Services built at boot; tests read them via `app.services`. */
export interface AppServices {
  bus: EventBus;
  settings: SettingsService;
  auth: AuthService;
  audit: AuditService;
  files: FileService;
  /** Subject, text and HTML of built-in emails in the recipient's language. */
  email: EmailRenderer;
  /** Started by main.ts (not in tests, which call `jobs.runOnce()`). */
  jobs: JobRunner;
  scheduler: Scheduler;
  tickets: TicketService;
  sla: SlaEngine;
  recurring: RecurringCostService;
  mail: { outbox: MailOutbox; inbox: MailInbox };
  teams: TeamsWebhooks;
  automation: AutomationEngine;
}

declare module 'fastify' {
  interface FastifyInstance {
    services: AppServices | null;
    i18n: I18nService;
    /** The caller's language: user preference → Accept-Language → org default → en. */
    localeOf(request: FastifyRequest): Promise<string>;
  }
}

const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Build the Fastify app without listening, so tests can use `app.inject()`. */
export async function buildApp(
  config: AppConfig,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Secrets never in logs (AGENTS.md).
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
      ],
    },
    trustProxy: config.TRUSTED_PROXIES.length > 0 ? config.TRUSTED_PROXIES : false,
  });

  await registerSecurityHeaders(app, config.APP_BASE_URL.startsWith('https://'));
  await app.register(sensible);
  await app.register(cookie);
  // Limits are set per request from settings; this caps everything else.
  await app.register(multipart, { limits: { files: 1, fields: 10, fieldSize: 10_000 } });
  // Opt-in per route (login, MFA, password reset); public endpoints add theirs later.
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      new AppError(429, 'rate_limited', 'Too many requests, try again later', {
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      }),
  });
  // Broken locale files stop the start-up with the file name (like a bad config).
  const i18n = await I18nService.create(
    loadLocaleFiles(config.LOCALES_PATH ?? DEFAULT_LOCALES_PATH),
  );
  app.decorate('i18n', i18n);
  app.decorate('localeOf', async (request: FastifyRequest) =>
    i18n.resolve(
      [request.auth?.user.locale, ...parseAcceptLanguage(request.headers['accept-language'])],
      await orgDefaultLocale(app),
    ),
  );
  registerErrorHandling(app, async (request, code) =>
    i18n.t(await app.localeOf(request), `errors:${code}`),
  );

  const { database } = options;
  app.decorate('services', null);
  if (database) {
    app.services = await registerModules(app, config, database, i18n, options);
    // Registered last so it runs after the job runner has stopped (onClose hooks run in order).
    app.addHook('onClose', () => database.disconnect());
  }

  registerHealthRoutes(app, {
    version: packageJson.version,
    readinessChecks: {
      storage: storageReadinessCheck(config.FILE_STORAGE_PATH),
      ...(database ? { database: () => pingDatabase(database) } : {}),
      ...options.readinessChecks,
    },
  });

  await registerStaticWeb(app, config.WEB_DIST_PATH ?? DEFAULT_WEB_DIST);

  return app;
}

/** Organisation default language from settings; English without a database or on error. */
async function orgDefaultLocale(app: FastifyInstance): Promise<string> {
  const settings = app.services?.settings;
  if (!settings) return SOURCE_LOCALE;
  try {
    return await settings.get('general.defaultLocale');
  } catch {
    return SOURCE_LOCALE;
  }
}

async function registerModules(
  app: FastifyInstance,
  config: AppConfig,
  database: Database,
  i18n: I18nService,
  options: BuildAppOptions,
): Promise<AppServices> {
  // First: the spec collects routes as they are added.
  await registerOpenApi(app, packageJson.version);

  const bus = new EventBus(app.log);
  const settings = new SettingsService({
    store: new SettingsRepository(database),
    secretBox: createSecretBox(config.APP_SECRET, 'settings'),
    logger: app.log,
  });
  settings.onChange((change) => bus.emit('settings.changed', change));

  await i18n.loadFromDatabase(new I18nRepository(database));
  const email = new EmailRenderer({
    i18n,
    orgName: () => settings.get('general.orgName'),
    orgDefaultLocale: () => settings.get('general.defaultLocale'),
  });

  const audit = new AuditService(new AuditRepository(database));
  subscribeAudit(bus, audit);

  const jobRepo = new JobRepository(database);
  const jobs = new JobRunner({ repo: jobRepo, logger: app.log });
  const scheduler = new Scheduler(jobs, app.log);

  const mailRepo = new MailRepository(database);
  const mailConfigs = new ChannelConfigs({
    repo: mailRepo,
    box: createSecretBox(config.APP_SECRET, 'mail-channels'),
    transports: options.mailTransports ?? realTransports,
  });
  const outbox = new MailOutbox({
    repo: mailRepo,
    channels: mailConfigs,
    jobs,
    box: createSecretBox(config.APP_SECRET, 'mail-queue'),
    orgName: () => settings.get('general.orgName'),
  });
  outbox.register();
  const teams = new TeamsWebhooks({
    repo: new TeamsRepository(database),
    box: createSecretBox(config.APP_SECRET, 'teams-webhooks'),
    jobs,
    audit,
    ...(options.teamsPost ? { post: options.teamsPost } : {}),
  });
  teams.register();

  const identityRepo = new IdentityRepository(database);
  const rbacRepo = new RbacRepository(database);
  const auth = new AuthService({
    repo: identityRepo,
    settings,
    mfaBox: createSecretBox(config.APP_SECRET, 'mfa'),
    mailer: options.passwordResetMailer ?? resetByEmail(email, outbox, app.log),
    appBaseUrl: config.APP_BASE_URL,
    permissionsOf: (userId) => rbacRepo.permissionsForUser(userId),
    onEvent: async (event) => {
      options.onAuthEvent?.(event);
      await bus.emit('auth.event', event);
    },
  });

  // Stricter two-step rules also apply to people who are already signed in.
  settings.onChange(async (change) => {
    if (change.key.startsWith('security.mfa.')) await auth.endSessionsMissingMfa();
  });
  const adminGuard = new AdminGuard(settings, auth);
  adminGuard.registerConsole(app);

  const files = new FileService({
    repo: new AttachmentRepository(database),
    storage: new LocalStorage(config.FILE_STORAGE_PATH),
    settings,
    logger: app.log,
    ...(options.fileScanner ? { scanner: options.fileScanner } : {}),
  });

  registerCoreJobs(jobs, scheduler, jobRepo);
  registerIdentityJobs(jobs, scheduler, identityRepo);
  registerFileJobs(jobs, scheduler, files);
  app.addHook('onClose', async () => {
    scheduler.stop();
    await jobs.stop();
  });

  // First run: no user yet → a one-time code in the data folder protects the setup wizard.
  // The log says where it is, never the code itself (docs/06-security.md: no secrets in logs).
  let setupCode: SetupCode | null = null;
  const codeFile = setupCodePath(config.FILE_STORAGE_PATH);
  if (await identityRepo.hasAnyUser()) {
    removeSetupCodeFile(codeFile);
  } else {
    const code = options.setupCode ?? newSetupCode();
    writeSetupCodeFile(codeFile, code);
    setupCode = new SetupCode(code, () => {
      removeSetupCodeFile(codeFile);
    });
    app.log.warn(
      { setupUrl: `${config.APP_BASE_URL.replace(/\/+$/, '')}/setup`, setupCodeFile: codeFile },
      'First run: open the setup page and enter the setup code from the setup code file',
    );
  }

  // Before any route: API routes without config.access fail at startup.
  registerAccessControl(
    app,
    rbacRepo,
    [{ prefix: API_DOCS_PREFIX, access: apiDocsAccess(config.NODE_ENV === 'production') }],
    (request) => adminGuard.check(request),
  );
  registerIdentityRoutes(app, {
    auth,
    csrfKey: deriveKey(config.APP_SECRET, 'csrf'),
    secureCookies: config.APP_BASE_URL.startsWith('https://'),
    ...(options.authRateLimits ? { rateLimits: options.authRateLimits } : {}),
    setupCode,
  });
  registerSettingsRoutes(app, settings);
  registerI18nRoutes(app, i18n, () => settings.get('general.defaultLocale'));
  registerLanguageRoutes(
    app,
    new LanguageAdmin({
      i18n,
      repo: new I18nRepository(database),
      audit,
      defaultLocale: {
        get: () => settings.get('general.defaultLocale'),
        set: (code, actor) => settings.set('general.defaultLocale', code, actor.id, actor.ip),
      },
    }),
  );
  registerAuditRoutes(app, audit);
  registerFileRoutes(app, files);
  const org = new OrgService({ repo: new OrgRepository(database), audit });
  const roles = new RoleService({ repo: new RoleRepository(database), audit });
  registerOrgRoutes(app, org);
  registerRoleRoutes(app, roles);
  registerUserRoutes(
    app,
    new UserAdminService({
      repo: new UserAdminRepository(database),
      identity: identityRepo,
      roles,
      org,
      settings,
      audit,
      locales: () => i18n.available(),
    }),
  );
  registerProfileRoutes(
    app,
    new ProfileService({
      repo: new ProfileRepository(database),
      identity: identityRepo,
      mfaRequired: (userId, roles) => auth.mfaRequiredFor({ id: userId, roles }),
      audit,
      locales: () => i18n.available(),
    }),
  );
  const priorities = new PriorityService({ repo: new PriorityRepository(database), audit });
  const calendars = new CalendarService({ repo: new CalendarRepository(database), audit });
  const policies = new PolicyService({ repo: new PolicyRepository(database), audit });
  registerSlaRoutes(app, priorities, calendars, policies);
  const clockRepo = new ClockRepository(database);
  const ticketRepo = new TicketRepository(database);
  const tickets = new TicketService({
    repo: ticketRepo,
    settings,
    bus,
    audit,
    priorities,
    files,
    sla: new SlaClockReader(clockRepo),
  });
  const sla = new SlaEngine({ repo: clockRepo, policies, calendars, tickets, settings, bus });
  sla.subscribe();
  jobs.register('sla.check', () => sla.check());
  scheduler.every('sla.check', 60_000, {});
  registerTicketRoutes(app, tickets);
  const comments = new CommentService({ repo: ticketRepo, tickets, files, settings, bus });
  for (const entity of [TICKET_FILES, COMMENT_FILES]) {
    files.registerAccess(entity, (principal, file) => comments.canDownload(principal, file));
  }
  registerCommentRoutes(app, comments);
  registerFeedRoutes(app, new TicketFeed({ repo: ticketRepo, bus }));
  registerPortalRoutes(app, tickets, comments);
  registerCannedRoutes(
    app,
    new CannedService({ repo: new CannedRepository(database), tickets, audit }),
  );
  registerStatusRoutes(app, new StatusService({ repo: ticketRepo, audit }));
  const approvals = new ApprovalService({
    repo: new ApprovalRepository(database),
    audit,
    settings,
    bus,
    tickets,
    linkKey: deriveKey(config.APP_SECRET, 'approval-link'),
  });
  registerApprovalRoutes(app, approvals);
  const notifyRepo = new NotifyRepository(database);
  const templates = new Templates({ repo: notifyRepo, i18n, email });
  const orgName = () => settings.get('general.orgName');
  const notify = new NotifyService({
    repo: notifyRepo,
    templates,
    i18n,
    permissionsOf: (userId) => rbacRepo.permissionsForUser(userId),
    approvalToken: (id) => approvals.linkToken(id),
    orgName,
    orgLocale: () => settings.get('general.defaultLocale'),
    appBaseUrl: config.APP_BASE_URL,
    mailer: outbox,
    teams,
    orgTimeZone: () => settings.get('general.timeZone'),
  });
  // Before notify: messages about a new ticket see what the rules changed (team, assignee …).
  const automationRepo = new AutomationRepository(database);
  const automation = new AutomationEngine({
    repo: automationRepo,
    tickets,
    notify,
    timeZone: () => settings.get('general.timeZone'),
    log: app.log,
  });
  automation.subscribe(bus);
  automation.register(jobs, scheduler);
  notify.subscribe(bus);
  const userAdminRepo = new UserAdminRepository(database);
  const inbox = new MailInbox({
    repo: mailRepo,
    configs: mailConfigs,
    outbox,
    tickets,
    comments,
    files,
    settings,
    audit,
    i18n,
    principalOf: (userId) => loadPrincipal(rbacRepo, userId),
    createRequester: async (address, name) => {
      const roleId = await mailRepo.roleId('requester');
      const id = await userAdminRepo.create({
        email: address,
        displayName: name.trim() || address,
        firstName: null,
        lastName: null,
        jobTitle: null,
        phone: null,
        employeeId: null,
        departmentId: null,
        locationId: null,
        managerId: null,
        isVip: false,
        accessUntil: null,
        locale: await settings.get('general.defaultLocale'),
        timeZone: await settings.get('general.timeZone'),
        isActive: true,
        roleIds: roleId ? [roleId] : [],
        passwordHash: null,
      });
      await audit.record({
        action: 'user.created',
        actorId: null,
        entity: 'User',
        entityId: id,
        details: { email: address, source: 'email' },
      });
      return id;
    },
    log: app.log,
  });
  inbox.register(jobs, scheduler);
  registerMailRoutes(
    app,
    new MailChannelAdmin({
      repo: mailRepo,
      configs: mailConfigs,
      audit,
      sendTest: async (row, mail) => {
        await outbox.sendNow(row, mail);
      },
    }),
    inbox,
    settings,
  );
  registerNotifyRoutes(
    app,
    notify,
    new NotifyAdmin({
      repo: notifyRepo,
      templates,
      audit,
      locales: () => i18n.available(),
      orgName,
      appBaseUrl: config.APP_BASE_URL,
      webhookName: (id) => teams.name(id),
    }),
  );
  registerTeamsRoutes(app, teams, i18n, settings, config.APP_BASE_URL);
  registerAutomationRoutes(app, new AutomationAdmin({ repo: automationRepo, audit }));
  const catalogRepo = new CatalogRepository(database);
  registerCatalogRoutes(app, new CategoryService({ repo: catalogRepo, audit }));
  registerServiceCatalogRoutes(
    app,
    new CatalogService({
      repo: catalogRepo,
      audit,
      tickets,
      approvals,
      locales: () => i18n.available(),
    }),
  );
  registerKbRoutes(
    app,
    new KbService({
      repo: new KbRepository(database),
      audit,
      tickets,
      locales: () => i18n.available(),
      defaultLocale: () => settings.get('general.defaultLocale'),
    }),
  );
  registerAssetRoutes(
    app,
    new AssetService({ repo: new AssetRepository(database), audit, tickets }),
  );
  const accessRepo = new AccessRepository(database);
  const access = new AccessService({ repo: accessRepo, audit, settings });
  tickets.addCloseCheck((ticketId) => access.beforeClose(ticketId));
  registerAccessRoutes(
    app,
    access,
    new AccessReports(accessRepo),
    new AccessReviewService({ repo: new AccessReviewRepository(database), audit, tickets }),
  );
  registerBudgetRoutes(app, new BudgetService({ repo: new BudgetRepository(database), audit }));
  const budgetPlans = new BudgetPlanRepository(database);
  registerBudgetPlanRoutes(app, new BudgetPlanService({ repo: budgetPlans, audit, settings }));
  const expenseRepo = new ExpenseRepository(database);
  const commitmentRepo = new CommitmentRepository(database);
  const ledger = new BudgetLedger({
    plans: budgetPlans,
    expenses: expenseRepo,
    commitments: commitmentRepo,
  });
  const expenses = new ExpenseService({
    repo: expenseRepo,
    plans: budgetPlans,
    ledger,
    audit,
    settings,
    files,
  });
  const commitments = new CommitmentService({
    repo: commitmentRepo,
    plans: budgetPlans,
    expenses: expenseRepo,
    ledger,
    audit,
    settings,
    bus,
  });
  approvals.useBudget(commitments);
  expenses.onRecorded = (id) => commitments.expenseRecorded(id);
  files.registerAccess(EXPENSE_FILES, (principal) => expenses.canDownload(principal));
  registerExpenseRoutes(app, expenses, commitments);
  const recurringRepo = new RecurringCostRepository(database);
  const recurring = new RecurringCostService({
    repo: recurringRepo,
    plans: budgetPlans,
    expenses: expenseRepo,
    ledger,
    audit,
    settings,
    bus,
    tickets,
  });
  registerRecurringJobs(jobs, scheduler, recurring);
  registerRecurringRoutes(app, recurring);
  const budgetReports = new BudgetReports({
    repo: new BudgetReportRepository(database),
    plans: budgetPlans,
    expenses: expenseRepo,
    recurring: recurringRepo,
    ledger,
    settings,
  });
  registerBudgetReportRoutes(app, budgetReports);
  registerReportRoutes(
    app,
    new ReportService({
      repo: new ReportRepository(database),
      timeZone: () => settings.get('general.timeZone'),
      budgetUsed: async () => {
        const report = await budgetReports.build(
          'budget-vs-actual',
          budgetReportQuerySchema.parse({}),
        );
        const sum = (column: string) => toCents(String(report.totals?.[column] ?? '0'));
        return {
          fiscalYear: report.fiscalYear ?? 0,
          usedPercent: usedPercent(sum('actual') + sum('committed'), sum('budget')),
        };
      },
    }),
  );
  await registerApiDocsUi(app);
  return {
    bus,
    settings,
    auth,
    audit,
    files,
    email,
    jobs,
    scheduler,
    tickets,
    sla,
    recurring,
    mail: { outbox, inbox },
    teams,
    automation,
  };
}

/** The reset mail in the user's language, queued on the email channel. */
function resetByEmail(
  email: EmailRenderer,
  outbox: MailOutbox,
  log: FastifyBaseLogger,
): PasswordResetMailer {
  return async (mail) => {
    const rendered = await email.render('passwordReset', mail.locale, {
      name: mail.displayName,
      resetUrl: mail.resetUrl,
      minutes: mail.expiresMinutes,
    });
    const queued = await outbox.queue({
      to: mail.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      event: 'auth.passwordReset',
    });
    // Never log the link: it is a credential.
    if (!queued) log.warn('password reset requested but no email channel is enabled');
  };
}
