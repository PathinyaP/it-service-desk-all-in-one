import { BaseRepository, notDeleted, type DbTx } from '@itdesk/db';

export interface AuthUserRow {
  id: string;
  email: string | null;
  displayName: string;
  locale: string;
  timeZone: string;
  passwordHash: string | null;
  isActive: boolean;
  /** Sign-in refused after this (time-limited accounts). */
  accessUntil: Date | null;
  failedLogins: number;
  lockedUntil: Date | null;
  roles: string[];
}

export interface SessionRow {
  id: string;
  userId: string;
  mfaVerified: boolean;
  rememberMe: boolean;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

export interface MfaSecretRow {
  id: string;
  secretEncrypted: string;
  lastUsedStep: number | null;
  confirmedAt: Date | null;
}

const userSelect = {
  id: true,
  email: true,
  displayName: true,
  locale: true,
  timeZone: true,
  passwordHash: true,
  isActive: true,
  accessUntil: true,
  failedLogins: true,
  lockedUntil: true,
  roles: { select: { role: { select: { key: true, deletedAt: true } } } },
} as const;

const sessionSelect = {
  id: true,
  userId: true,
  mfaVerified: true,
  rememberMe: true,
  createdAt: true,
  lastSeenAt: true,
  expiresAt: true,
} as const;

/** Users, sessions, MFA and reset tokens. Only `modules/identity` uses it. */
export class IdentityRepository extends BaseRepository {
  async findUserByEmail(emailNormalized: string): Promise<AuthUserRow | null> {
    const row = await this.db.user.findFirst({
      where: { emailNormalized, ...notDeleted },
      select: userSelect,
    });
    return row ? toAuthUser(row) : null;
  }

  async findUserById(id: string): Promise<AuthUserRow | null> {
    const row = await this.db.user.findFirst({ where: { id, ...notDeleted }, select: userSelect });
    return row ? toAuthUser(row) : null;
  }

  /** First run: true once any user row exists (deleted users count too). */
  async hasAnyUser(): Promise<boolean> {
    return (await this.db.user.findFirst({ select: { id: true } })) !== null;
  }

  /**
   * Create the first user with the `admin` role. Returns false (and creates nothing) when a user
   * already exists, checked inside the transaction.
   */
  async createFirstAdmin(data: {
    id: string;
    email: string;
    displayName: string;
    locale: string;
    timeZone: string;
    passwordHash: string;
  }): Promise<boolean> {
    return this.transaction(async (tx) => {
      if ((await tx.user.findFirst({ select: { id: true } })) !== null) return false;
      const role = await tx.role.findFirst({ where: { key: 'admin', ...notDeleted } });
      if (!role) throw new Error('The admin role is missing: run the seed (pnpm db:seed)');
      await tx.user.create({
        data: { ...data, emailNormalized: data.email },
      });
      await tx.userRole.create({ data: { userId: data.id, roleId: role.id } });
      return true;
    });
  }

  /** Atomic increment; returns the new count. */
  async recordFailedLogin(userId: string): Promise<number> {
    const row = await this.db.user.update({
      where: { id: userId },
      data: { failedLogins: { increment: 1 } },
      select: { failedLogins: true },
    });
    return row.failedLogins;
  }

  async lockUser(userId: string, until: Date): Promise<void> {
    await this.db.user.update({
      where: { id: userId },
      data: { lockedUntil: until, failedLogins: 0 },
    });
  }

  async recordSuccessfulLogin(userId: string, at: Date, newPasswordHash?: string): Promise<void> {
    await this.db.user.update({
      where: { id: userId },
      data: {
        lastLoginAt: at,
        failedLogins: 0,
        lockedUntil: null,
        ...(newPasswordHash ? { passwordHash: newPasswordHash } : {}),
      },
    });
  }

  async setPasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.db.user.update({
      where: { id: userId },
      data: { passwordHash, failedLogins: 0, lockedUntil: null },
    });
  }

  // --- sessions ---

  async createSession(data: {
    userId: string;
    tokenHash: string;
    mfaVerified: boolean;
    rememberMe: boolean;
    ip: string | null;
    userAgent: string | null;
    expiresAt: Date;
  }): Promise<SessionRow> {
    return this.db.session.create({
      data: { id: this.newId(), ...data, userAgent: data.userAgent?.slice(0, 450) ?? null },
      select: sessionSelect,
    });
  }

  findActiveSession(tokenHash: string, now: Date): Promise<SessionRow | null> {
    return this.db.session.findFirst({
      where: { tokenHash, revokedAt: null, expiresAt: { gt: now } },
      select: sessionSelect,
    });
  }

  async touchSession(id: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
    await this.db.session.update({ where: { id }, data: { lastSeenAt, expiresAt } });
  }

  async revokeSession(id: string, at: Date): Promise<void> {
    await this.db.session.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: at } });
  }

  async revokeSessionByTokenHash(tokenHash: string, at: Date): Promise<void> {
    await this.db.session.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: at },
    });
  }

  /** "Logout everywhere"; `exceptId` keeps the caller's own session. */
  async revokeUserSessions(userId: string, at: Date, exceptId?: string): Promise<void> {
    await this.db.session.updateMany({
      where: { userId, revokedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { revokedAt: at },
    });
  }

  /** Signed-in users who have no confirmed authenticator. */
  async signedInWithoutMfa(now: Date): Promise<{ id: string; roles: string[] }[]> {
    const rows = await this.db.user.findMany({
      where: {
        sessions: { some: { revokedAt: null, expiresAt: { gt: now } } },
        mfaSecrets: { none: { confirmedAt: { not: null }, disabledAt: null } },
      },
      select: { id: true, roles: userSelect.roles },
    });
    return rows.map((row) => ({ id: row.id, roles: activeRoles(row.roles) }));
  }

  /** Housekeeping: sessions and reset links that ended before `before` are no longer needed. */
  async deleteEndedSessionsAndTokens(before: Date): Promise<number> {
    const sessions = await this.db.session.deleteMany({
      where: { OR: [{ expiresAt: { lt: before } }, { revokedAt: { lt: before } }] },
    });
    const tokens = await this.db.passwordResetToken.deleteMany({
      where: { expiresAt: { lt: before } },
    });
    return sessions.count + tokens.count;
  }
  // --- MFA ---

  findConfirmedMfa(userId: string): Promise<MfaSecretRow | null> {
    return this.db.mfaSecret.findFirst({
      where: { userId, confirmedAt: { not: null }, disabledAt: null },
      orderBy: { confirmedAt: 'desc' },
      select: { id: true, secretEncrypted: true, lastUsedStep: true, confirmedAt: true },
    });
  }

  findPendingMfa(userId: string): Promise<MfaSecretRow | null> {
    return this.db.mfaSecret.findFirst({
      where: { userId, confirmedAt: null, disabledAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, secretEncrypted: true, lastUsedStep: true, confirmedAt: true },
    });
  }

  /** Replaces any unconfirmed secret; a confirmed one stays active until the new one is confirmed. */
  async createPendingMfa(userId: string, secretEncrypted: string, at: Date): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.mfaSecret.updateMany({
        where: { userId, confirmedAt: null, disabledAt: null },
        data: { disabledAt: at },
      });
      await tx.mfaSecret.create({ data: { id: this.newId(), userId, secretEncrypted } });
    });
  }

  /** Accept a TOTP step only if it is newer than the last one (guards concurrent replays too). */
  async useMfaStep(mfaId: string, step: number): Promise<boolean> {
    const updated = await this.db.mfaSecret.updateMany({
      where: { id: mfaId, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] },
      data: { lastUsedStep: step },
    });
    return updated.count === 1;
  }

  /** Confirm the pending secret, retire older ones, and replace the recovery codes. */
  async confirmMfa(
    userId: string,
    mfaId: string,
    step: number,
    recoveryCodeHashes: string[],
    at: Date,
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.mfaSecret.updateMany({
        where: { userId, id: { not: mfaId }, disabledAt: null },
        data: { disabledAt: at },
      });
      await tx.mfaSecret.update({
        where: { id: mfaId },
        data: { confirmedAt: at, lastUsedStep: step },
      });
      await replaceRecoveryCodes(tx, userId, recoveryCodeHashes, at, () => this.newId());
    });
  }

  async disableMfa(userId: string, at: Date): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.mfaSecret.updateMany({
        where: { userId, disabledAt: null },
        data: { disabledAt: at },
      });
      await tx.mfaRecoveryCode.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: at },
      });
    });
  }

  async replaceRecoveryCodes(userId: string, hashes: string[], at: Date): Promise<void> {
    await this.transaction((tx) =>
      replaceRecoveryCodes(tx, userId, hashes, at, () => this.newId()),
    );
  }

  /** Marks the code used; false if unknown or already used (single use, race-safe). */
  async useRecoveryCode(userId: string, codeHash: string, at: Date): Promise<boolean> {
    const updated = await this.db.mfaRecoveryCode.updateMany({
      where: { userId, codeHash, usedAt: null },
      data: { usedAt: at },
    });
    return updated.count > 0;
  }

  countUnusedRecoveryCodes(userId: string): Promise<number> {
    return this.db.mfaRecoveryCode.count({ where: { userId, usedAt: null } });
  }

  // --- password reset ---

  async createResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    ip: string | null,
  ): Promise<void> {
    await this.db.passwordResetToken.create({
      data: { id: this.newId(), userId, tokenHash, expiresAt, ip },
    });
  }

  /** The user a still-valid token belongs to, without using it up (policy check first). */
  async findResetTokenUser(tokenHash: string, now: Date): Promise<string | null> {
    const token = await this.db.passwordResetToken.findFirst({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      select: { userId: true },
    });
    return token?.userId ?? null;
  }

  /** Marks the token used and returns its user id, or null (unknown, expired or used). */
  async consumeResetToken(tokenHash: string, now: Date): Promise<string | null> {
    return this.transaction(async (tx) => {
      const token = await tx.passwordResetToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
        select: { id: true, userId: true },
      });
      if (!token) return null;
      const updated = await tx.passwordResetToken.updateMany({
        where: { id: token.id, usedAt: null },
        data: { usedAt: now },
      });
      return updated.count === 1 ? token.userId : null;
    });
  }

  /** Older unused links stop working when a new one is sent or the password changes. */
  async invalidateResetTokens(userId: string, at: Date): Promise<void> {
    await this.db.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: at },
    });
  }
}

async function replaceRecoveryCodes(
  tx: DbTx,
  userId: string,
  hashes: string[],
  at: Date,
  newId: () => string,
): Promise<void> {
  await tx.mfaRecoveryCode.updateMany({ where: { userId, usedAt: null }, data: { usedAt: at } });
  await tx.mfaRecoveryCode.createMany({
    data: hashes.map((codeHash) => ({ id: newId(), userId, codeHash })),
  });
}

function toAuthUser(row: {
  id: string;
  email: string | null;
  displayName: string;
  locale: string;
  timeZone: string;
  passwordHash: string | null;
  isActive: boolean;
  accessUntil: Date | null;
  failedLogins: number;
  lockedUntil: Date | null;
  roles: { role: { key: string; deletedAt: Date | null } }[];
}): AuthUserRow {
  const { roles, ...user } = row;
  return {
    ...user,
    roles: activeRoles(roles),
  };
}

function activeRoles(roles: { role: { key: string; deletedAt: Date | null } }[]): string[] {
  return roles.filter((r) => r.role.deletedAt === null).map((r) => r.role.key);
}
