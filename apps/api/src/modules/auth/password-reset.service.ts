import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { DataSource, IsNull, QueryFailedError } from 'typeorm';
import { PasswordReset } from '../database/entities/password-reset.entity';
import { User } from '../database/entities/user.entity';
import { Session } from '../database/entities/session.entity';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import { PasswordService } from './password.service';
import { VerificationMailService } from './verification-mail.service';
import { authError } from './auth-error';
import type { ResetPasswordDto } from './auth.dto';

function isDuplicateKeyError(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { number?: number; code?: string } | undefined;
  return (
    driver?.number === 2627 ||
    driver?.number === 2601 ||
    driver?.code === '23505'
  );
}

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly resetLocks = new Map<string, Promise<void>>();

  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(VerificationMailService)
    private readonly mail: VerificationMailService,
    @Optional()
    @Inject(RealtimeEvents)
    private readonly events?: RealtimeEvents,
  ) {}

  private codeHash(challengeId: string, code: string) {
    return createHmac(
      'sha256',
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    )
      .update(`password-reset:${challengeId.toLowerCase()}:${code}`)
      .digest('hex');
  }

  private credentialHash(passwordHash: string) {
    return createHash('sha256').update(passwordHash).digest('hex');
  }

  async requestCode(rawEmail: string) {
    const email = rawEmail.trim().toLowerCase();
    this.mail.assertConfigured();
    const challengeId = randomUUID().toLowerCase();
    const code = randomInt(0, 1000000).toString().padStart(6, '0');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60000);
    const eligible = await this.db.transaction(async (manager) => {
      if (typeof manager.query === 'function') {
        await manager.query(
          "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
          [`reset:${email}`],
        );
      }
      const repository = manager.getRepository(PasswordReset);
      // Store the same challenge and limits even for unknown/inactive emails.
      let existing = await repository.findOne({
        where: { email },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existing) {
        try {
          await repository.insert({
            email,
            challengeId,
            codeHash: this.codeHash(challengeId, code),
            attempts: 0,
            sendCount: 1,
            windowStartedAt: now,
            sentAt: now,
            expiresAt,
          });
        } catch (error) {
          if (!isDuplicateKeyError(error)) throw error;
          existing = await repository.findOneOrFail({
            where: { email },
            lock: { mode: 'pessimistic_write' },
          });
        }
      }
      const current =
        existing ??
        (await repository.findOneOrFail({
          where: { email },
          lock: { mode: 'pessimistic_write' },
        }));
      const first =
        !existing && current.challengeId.toLowerCase() === challengeId;
      const resetWindow =
        now.getTime() - current.windowStartedAt.getTime() >= 60 * 60000;
      if (!first && now.getTime() - current.sentAt.getTime() < 60000)
        throw authError(
          429,
          'VERIFICATION_COOLDOWN',
          'Wait before requesting another code',
        );
      if (!first && !resetWindow && current.sendCount >= 5)
        throw authError(
          429,
          'VERIFICATION_SEND_LIMIT',
          'Too many recovery emails',
        );
      const user = await manager
        .getRepository(User)
        .createQueryBuilder('user')
        .addSelect('user.passwordHash')
        .where('user.email = :email', { email })
        .getOne();
      const active = user?.status === 'active' ? user : null;
      await repository.update(email, {
        challengeId,
        codeHash: this.codeHash(challengeId, code),
        userId: active?.id ?? null,
        credentialHash: active
          ? this.credentialHash(active.passwordHash)
          : null,
        attempts: 0,
        sendCount: first || resetWindow ? 1 : current.sendCount + 1,
        windowStartedAt: first || resetWindow ? now : current.windowStartedAt,
        sentAt: now,
        expiresAt,
        consumedAt: null,
        delivered: false,
      });
      return !!active;
    });
    // SMTP must not make the public response reveal whether an account exists.
    // Never log the address or code. A failed/restarted delivery can be retried.
    if (eligible)
      setImmediate(() => {
        void this.deliver(email, challengeId, code).catch(() => {
          this.logger.error({ code: 'PASSWORD_RESET_DELIVERY_FAILED' });
        });
      });
    return { challengeId, expiresAt, resendAfterSeconds: 60 };
  }

  private async deliver(email: string, challengeId: string, code: string) {
    await this.mail.sendCode(email, code, 'password-reset');
    await this.db
      .getRepository(PasswordReset)
      .update({ email, challengeId }, { delivered: true });
  }

  async reset(input: ResetPasswordDto) {
    if (input.newPassword !== input.confirmPassword)
      throw authError(
        400,
        'PASSWORD_CONFIRMATION_MISMATCH',
        'Passwords do not match',
      );
    const challengeId = input.challengeId.trim().toLowerCase();
    const previous = this.resetLocks.get(challengeId) ?? Promise.resolve();
    let release!: () => void;
    const currentLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => currentLock);
    this.resetLocks.set(challengeId, tail);
    await previous;
    let outcome: { email: string; userId: string } | null;
    try {
      // Pre-validate outside the write transaction so invalid requests do not
      // trigger expensive Argon2 hashing and valid requests never hold DB locks
      // while hashing.
      const preRecord = await this.db
        .getRepository(PasswordReset)
        .createQueryBuilder('reset')
        .addSelect(['reset.codeHash', 'reset.credentialHash'])
        .where('reset.challengeId = :challengeId', { challengeId })
        .getOne();
      if (
        !preRecord ||
        !preRecord.delivered ||
        preRecord.consumedAt ||
        !preRecord.userId ||
        preRecord.attempts >= 5 ||
        preRecord.expiresAt.getTime() <= Date.now()
      ) {
        outcome = null;
      } else {
        const codeMatches = timingSafeEqual(
          Buffer.from(preRecord.codeHash, 'hex'),
          Buffer.from(
            this.codeHash(preRecord.challengeId.toLowerCase(), input.code),
            'hex',
          ),
        );
        let passwordHash: string | null = null;
        if (codeMatches) {
          const preUser = await this.db
            .getRepository(User)
            .createQueryBuilder('user')
            .addSelect('user.passwordHash')
            .where('user.id = :userId', { userId: preRecord.userId })
            .getOne();
          if (
            !preUser ||
            preUser.status !== 'active' ||
            preUser.email !== preRecord.email ||
            this.credentialHash(preUser.passwordHash) !==
              preRecord.credentialHash
          ) {
            outcome = null;
          } else {
            passwordHash = await this.passwords.hash(input.newPassword);
          }
        }
        if (codeMatches && !passwordHash) {
          outcome = null;
        } else {
          outcome = await this.db.transaction(async (manager) => {
            const repository = manager.getRepository(PasswordReset);
            const record = await repository
              .createQueryBuilder('reset')
              .addSelect(['reset.codeHash', 'reset.credentialHash'])
              .where('reset.challengeId = :challengeId', { challengeId })
              .setLock('pessimistic_write')
              .getOne();
            if (
              !record ||
              !record.delivered ||
              record.consumedAt ||
              !record.userId ||
              record.attempts >= 5 ||
              record.expiresAt.getTime() <= Date.now()
            )
              return null;
            if (
              !timingSafeEqual(
                Buffer.from(record.codeHash, 'hex'),
                Buffer.from(
                  this.codeHash(record.challengeId.toLowerCase(), input.code),
                  'hex',
                ),
              )
            ) {
              await repository.update(record.email, {
                attempts: record.attempts + 1,
              });
              return null; // Commit the failed attempt, then return the public error.
            }
            if (!passwordHash) return null;
            // Follow refresh/change-password's session-before-user lock order.
            await manager
              .getRepository(Session)
              .createQueryBuilder('session')
              .where('session.userId = :userId AND session.revokedAt IS NULL', {
                userId: record.userId,
              })
              .orderBy('session.id', 'ASC')
              .setLock('pessimistic_write')
              .getMany();
            const user = await manager
              .getRepository(User)
              .createQueryBuilder('user')
              .addSelect('user.passwordHash')
              .where('user.id = :userId', { userId: record.userId })
              .setLock('pessimistic_write')
              .getOne();
            if (
              !user ||
              user.status !== 'active' ||
              user.email !== record.email ||
              this.credentialHash(user.passwordHash) !== record.credentialHash
            )
              return null;
            if (record.expiresAt.getTime() <= Date.now()) return null;
            await manager.getRepository(User).update(user.id, { passwordHash });
            await manager.getRepository(Session).update(
              { userId: user.id, revokedAt: IsNull() },
              {
                revokedAt: () =>
                  'CASE WHEN SYSDATETIMEOFFSET() > created_at THEN SYSDATETIMEOFFSET() ELSE created_at END',
              },
            );
            await repository.update(record.email, { consumedAt: new Date() });
            return { email: record.email, userId: user.id };
          });
        }
      }
    } finally {
      release();
      if (this.resetLocks.get(challengeId) === tail) {
        this.resetLocks.delete(challengeId);
      }
    }
    if (!outcome)
      throw authError(
        400,
        'INVALID_PASSWORD_RESET_CODE',
        'Code is incorrect, expired or already used',
      );
    this.events?.accessChanged(outcome.userId);
    void this.mail.sendPasswordResetNotice(outcome.email).catch(() => {
      this.logger.error({ code: 'PASSWORD_RESET_NOTICE_FAILED' });
    });
  }
}
