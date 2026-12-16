import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { parseWebOrigins } from '../../config/environment';
import type { Environment } from '../../config/environment';
import { AuthService } from './auth.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- ValidationPipe needs runtime DTO metadata.
import {
  LoginDto,
  RefreshDto,
  RegisterDto,
  RequestRegistrationCodeDto,
  VerifyRegistrationCodeDto,
  ChangePasswordDto,
  RequestPasswordResetDto,
  ResetPasswordDto,
} from './auth.dto';
import { RegistrationService } from './registration.service';
import { PasswordResetService } from './password-reset.service';
import { Public, CurrentUser } from './auth.decorators';
import type { User } from '../database/entities/user.entity';
import { AuthRateLimit, AuthRateLimitGuard } from './auth-rate-limit';
import { authError } from './auth-error';

const COOKIE = 'refresh_token';
const COOKIE_PATH = '/api/v1/auth';

function inferDeviceNameFromUserAgent(
  rawUa: string | undefined,
  client: 'web' | 'android',
): string {
  if (client === 'android') return 'PingPong Android';
  const ua = rawUa ?? '';
  if (!ua) return 'Trình duyệt web';
  const os = /iPad/i.test(ua)
    ? 'iPadOS'
    : /iPhone|iPod/i.test(ua)
      ? 'iPhone (iOS)'
      : /Android/i.test(ua)
        ? 'Android'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Macintosh|Mac OS X/i.test(ua)
            ? 'macOS'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Máy tính';
  if (/PingPongDesktop\//i.test(ua)) {
    return `PingPong Desktop · ${os}`;
  }
  const browser = /Zalo/i.test(ua)
    ? 'Zalo'
    : /FBAN|FBIOS|Messenger/i.test(ua)
      ? 'Messenger'
      : /coc_coc_browser/i.test(ua)
        ? 'Cốc Cốc'
        : /EdgA?\/|EdgiOS\//i.test(ua)
          ? 'Edge'
          : /OPR\/|OPiOS\//i.test(ua)
            ? 'Opera'
            : /Firefox\/|FxiOS\//i.test(ua)
              ? 'Firefox'
              : /CriOS\/|Chrome\//i.test(ua)
                ? 'Chrome'
                : /Safari\//i.test(ua)
                  ? 'Safari'
                  : 'Trình duyệt';
  return `${browser} · ${os}`;
}

@UseGuards(AuthRateLimitGuard)
@Controller('auth')
export class AuthController {
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: User,
    @Body() input: ChangePasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const client = this.client(request, response);
    this.limiter.take(`password:${user.id}`, 5, 15 * 60 * 1000, response);
    await this.auth.changePassword(user.id, input);
    if (client === 'web') response.clearCookie(COOKIE, this.cookieOptions());
  }
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ConfigService)
    private readonly config: ConfigService<Environment, true>,
    @Inject(AuthRateLimit) private readonly limiter: AuthRateLimit,
    @Inject(RegistrationService)
    private readonly registration: RegistrationService,
    @Inject(PasswordResetService)
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Post('password-reset/request-code')
  @Public()
  @HttpCode(200)
  requestPasswordReset(
    @Body() input: RequestPasswordResetDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.client(request, response);
    return this.passwordReset.requestCode(input.email);
  }

  @Post('password-reset/confirm')
  @Public()
  @HttpCode(204)
  async resetPassword(
    @Body() input: ResetPasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const client = this.client(request, response);
    await this.passwordReset.reset(input);
    if (client === 'web') response.clearCookie(COOKIE, this.cookieOptions());
  }

  private client(request: Request, response: Response): 'web' | 'android' {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    const client = request.headers['x-auth-client'];
    const origin = request.headers.origin;
    const allowedWebOrigins = parseWebOrigins(
      this.config.get('WEB_ORIGIN', { infer: true }),
    );
    if (
      client === 'web' &&
      typeof origin === 'string' &&
      allowedWebOrigins.includes(origin)
    )
      return client;
    // Native clients have no browser Origin, Fetch Metadata or cookies.
    // Reject browser requests even if they claim to be Android.
    if (
      client === 'android' &&
      !origin &&
      !request.headers['sec-fetch-site'] &&
      !request.headers.cookie
    )
      return client;
    throw authError(
      403,
      'AUTH_CLIENT_REJECTED',
      'Invalid auth client or request origin',
    );
  }

  private cookieOptions() {
    const production =
      this.config.get('NODE_ENV', { infer: true }) === 'production';
    return {
      httpOnly: true,
      secure: production,
      // The deployed web and API currently use different registrable sites.
      // Strict/Lax cookies are not sent during the cross-site refresh request,
      // so a reload loses the in-memory access token and appears to log out.
      // CSRF remains constrained by the exact WEB_ORIGIN and X-Auth-Client
      // checks in client(), plus credentialed CORS with no wildcard origin.
      sameSite: production ? ('none' as const) : ('lax' as const),
      path: COOKIE_PATH,
    };
  }

  private token(
    input: RefreshDto,
    request: Request,
    client: 'web' | 'android',
  ) {
    if (client === 'android') {
      if (!input.refreshToken)
        throw authError(
          400,
          'REFRESH_TOKEN_REQUIRED',
          'Refresh token is required',
        );
      return input.refreshToken;
    }
    if (input.refreshToken !== undefined)
      throw authError(
        400,
        'REFRESH_COOKIE_REQUIRED',
        'Web refresh tokens must use the HttpOnly cookie',
      );
    const values = (request.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.startsWith(`${COOKIE}=`));
    const value =
      values.length === 1 ? values[0]!.slice(COOKIE.length + 1) : '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(value))
      throw authError(
        401,
        'INVALID_REFRESH_TOKEN',
        'Refresh cookie is missing or invalid',
      );
    return value;
  }

  private respond(
    result: Awaited<ReturnType<AuthService['login']>>,
    client: 'web' | 'android',
    response: Response,
  ) {
    const { refreshToken, ...body } = result;
    if (client === 'android') return result;
    response.cookie(COOKIE, refreshToken, {
      ...this.cookieOptions(),
      expires: result.sessionExpiresAt,
    });
    return body;
  }

  @Post('register/request-code')
  @Public()
  @HttpCode(200)
  requestRegistrationCode(
    @Body() input: RequestRegistrationCodeDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.client(request, response);
    return this.registration.requestCode(input.email);
  }

  @Post('register/verify-code')
  @Public()
  @HttpCode(200)
  verifyRegistrationCode(
    @Body() input: VerifyRegistrationCodeDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.client(request, response);
    return this.registration.verifyCode(input.challengeId, input.code);
  }

  @Post('register')
  @Public()
  register(
    @Body() input: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.client(request, response);
    return this.auth.register(
      input,
      String(response.getHeader('x-request-id')),
    );
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  async login(
    @Body() input: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const client = this.client(request, response);
    this.limiter.login(input.email, response);
    const resolvedDeviceName =
      !input.deviceName || input.deviceName.startsWith('Trình duyệt · ')
        ? inferDeviceNameFromUserAgent(request.headers['user-agent'], client)
        : input.deviceName;
    return this.respond(
      await this.auth.login(
        { ...input, deviceName: resolvedDeviceName },
        String(response.getHeader('x-request-id')),
      ),
      client,
      response,
    );
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  async refresh(
    @Body() input: RefreshDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const client = this.client(request, response);
    try {
      return this.respond(
        await this.auth.refresh(
          this.token(input, request, client),
          String(response.getHeader('x-request-id')),
        ),
        client,
        response,
      );
    } catch (error) {
      if (
        client === 'web' &&
        error instanceof HttpException &&
        error.getStatus() === 401
      )
        response.clearCookie(COOKIE, this.cookieOptions());
      throw error;
    }
  }

  @Post('logout')
  @Public()
  @HttpCode(204)
  async logout(
    @Body() input: RefreshDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const client = this.client(request, response);
    await this.auth.logout(
      this.token(input, request, client),
      String(response.getHeader('x-request-id')),
    );
    if (client === 'web') response.clearCookie(COOKIE, this.cookieOptions());
  }
}
