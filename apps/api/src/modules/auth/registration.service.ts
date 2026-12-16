import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { RegistrationVerification } from '../database/entities/registration-verification.entity';
import { User } from '../database/entities/user.entity';
import { VerificationMailService } from './verification-mail.service';
import { authError } from './auth-error';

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
export class RegistrationService {
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(VerificationMailService)
    private readonly mail: VerificationMailService,
  ) {}

  private codeHash(challenge: string, code: string) {
    return createHmac(
      'sha256',
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    )
      .update(`registration:${challenge.toLowerCase()}:${code}`)
      .digest('hex');
  }
  private proofHash(proof: string) {
    return createHash('sha256').update(proof).digest('hex');
  }

  async requestCode(rawEmail: string) {
    const email = rawEmail.trim().toLowerCase();
    if (await this.db.getRepository(User).exists({ where: { email } }))
      throw authError(
        409,
        'EMAIL_ALREADY_REGISTERED',
        'Email is already registered',
      );
    this.mail.assertConfigured();
    const challengeId = randomUUID().toLowerCase();
    const code = randomInt(0, 1000000).toString().padStart(6, '0');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60000);
    const prior = await this.db.transaction(async (manager) => {
      if (typeof manager.query === 'function') {
        await manager.query(
          "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
          [`reg:${email}`],
        );
      }
      const repository = manager.getRepository(RegistrationVerification);
      let existing = await repository
        .createQueryBuilder('verification')
        .addSelect(['verification.codeHash', 'verification.proofHash'])
        .setLock('pessimistic_write')
        .where('verification.email = :email', { email })
        .getOne();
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
          return null;
        } catch (error) {
          if (!isDuplicateKeyError(error)) throw error;
          existing = await repository
            .createQueryBuilder('verification')
            .addSelect(['verification.codeHash', 'verification.proofHash'])
            .setLock('pessimistic_write')
            .where('verification.email = :email', { email })
            .getOneOrFail();
        }
      }
      const elapsed = now.getTime() - existing.sentAt.getTime();
      if (elapsed < 60000)
        throw authError(
          429,
          'VERIFICATION_COOLDOWN',
          'Wait 60 seconds before requesting another code',
        );
      const reset =
        now.getTime() - existing.windowStartedAt.getTime() >= 60 * 60000;
      if (!reset && existing.sendCount >= 5)
        throw authError(
          429,
          'VERIFICATION_SEND_LIMIT',
          'Too many verification emails; try again later',
        );
      const snapshot = {
        challengeId: existing.challengeId,
        codeHash: existing.codeHash,
        proofHash: existing.proofHash,
        attempts: existing.attempts,
        sendCount: existing.sendCount,
        windowStartedAt: existing.windowStartedAt,
        sentAt: existing.sentAt,
        expiresAt: existing.expiresAt,
        verifiedAt: existing.verifiedAt,
        consumedAt: existing.consumedAt,
        delivered: existing.delivered,
      };
      await repository.update(email, {
        challengeId,
        codeHash: this.codeHash(challengeId, code),
        proofHash: null,
        attempts: 0,
        sendCount: reset ? 1 : existing.sendCount + 1,
        windowStartedAt: reset ? now : existing.windowStartedAt,
        sentAt: now,
        expiresAt,
        verifiedAt: null,
        consumedAt: null,
        delivered: false,
      });
      return snapshot;
    });
    // Do not hold a database transaction open while contacting SMTP.
    // If delivery fails, revert cooldown/quota so the user can retry cleanly.
    try {
      await this.mail.sendCode(email, code);
    } catch (error) {
      await this.db
        .transaction(async (manager) => {
          if (typeof manager.query === 'function') {
            await manager.query(
              "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
              [`reg:${email}`],
            );
          }
          const repository = manager.getRepository(RegistrationVerification);
          const latest = await repository.findOne({
            where: { email },
            lock: { mode: 'pessimistic_write' },
          });
          if (
            !latest ||
            latest.challengeId.toLowerCase() !== challengeId ||
            latest.delivered
          ) {
            return;
          }
          if (!prior) {
            await repository.delete({ email });
          } else {
            await repository.update(email, prior);
          }
        })
        .catch(() => undefined);
      throw error;
    }
    const saved = await this.db
      .getRepository(RegistrationVerification)
      .update({ email, challengeId }, { delivered: true });
    if (!saved.affected)
      throw authError(
        409,
        'VERIFICATION_REPLACED',
        'Request a new verification code',
      );
    return { challengeId, expiresAt, resendAfterSeconds: 60 };
  }

  async verifyCode(rawChallengeId: string, code: string) {
    const challengeId = rawChallengeId.trim().toLowerCase();
    const result = await this.db.transaction(async (manager) => {
      const repository = manager.getRepository(RegistrationVerification);
      const record = await repository
        .createQueryBuilder('verification')
        .addSelect('verification.codeHash')
        .setLock('pessimistic_write')
        .where('verification.challengeId = :challengeId', { challengeId })
        .getOne();
      if (
        !record ||
        !record.delivered ||
        record.consumedAt ||
        record.verifiedAt ||
        record.expiresAt.getTime() <= Date.now() ||
        record.attempts >= 5
      )
        return null;
      if (
        !timingSafeEqual(
          Buffer.from(record.codeHash, 'hex'),
          Buffer.from(
            this.codeHash(record.challengeId.toLowerCase(), code),
            'hex',
          ),
        )
      ) {
        await repository.update(record.email, {
          attempts: record.attempts + 1,
        });
        return null; // Commit failed attempts before returning an error.
      }
      const verificationToken = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + 10 * 60000);
      await repository.update(record.email, {
        verifiedAt: new Date(),
        proofHash: this.proofHash(verificationToken),
        expiresAt,
      });
      return { verificationToken, expiresAt };
    });
    if (!result)
      throw authError(
        400,
        'INVALID_VERIFICATION_CODE',
        'Code is incorrect, expired or already used',
      );
    return result;
  }

  async consume(
    email: string,
    verificationToken: string,
    manager: EntityManager,
  ) {
    const repository = manager.getRepository(RegistrationVerification);
    const record = await repository
      .createQueryBuilder('verification')
      .addSelect('verification.proofHash')
      .setLock('pessimistic_write')
      .where('verification.email = :email', { email })
      .getOne();
    if (
      !record ||
      !record.verifiedAt ||
      record.consumedAt ||
      record.expiresAt.getTime() <= Date.now() ||
      !record.proofHash ||
      record.proofHash !== this.proofHash(verificationToken)
    ) {
      throw authError(
        400,
        'EMAIL_VERIFICATION_REQUIRED',
        'Verify your email before registering',
      );
    }
    await repository.update(email, { consumedAt: new Date() });
  }
}
