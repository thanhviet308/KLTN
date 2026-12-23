import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { Environment } from '../../config/environment';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
import { AuthRateLimit, AuthRateLimitGuard } from './auth-rate-limit';
import { PasswordService } from './password.service';
import { UsersModule } from '../users/users.module';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { RegistrationService } from './registration.service';
import { VerificationMailService } from './verification-mail.service';
import { PasswordResetService } from './password-reset.service';
import { RefreshTokenCleanup } from './refresh-token-cleanup';

@Module({
  imports: [
    UsersModule,
    RealtimeEventsModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    RefreshTokenCleanup,
    PasswordResetService,
    RegistrationService,
    VerificationMailService,
    AuthService,
    PasswordService,
    AuthRateLimit,
    AuthRateLimitGuard,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
