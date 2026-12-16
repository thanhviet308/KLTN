import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { json, urlencoded } from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { parseWebOrigins } from './config/environment';
import type { HttpEnvironment } from './config/environment';
import { HttpExceptionFilter } from './common/http-exception.filter';

export function configureApp(
  app: INestApplication,
  env: HttpEnvironment,
): void {
  if (env.TRUST_PROXY)
    (app.getHttpAdapter().getInstance() as Express).set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('x-request-id', randomUUID());
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(helmet());
  const allowedOrigins = parseWebOrigins(env.WEB_ORIGIN);
  app.enableCors({
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    credentials: true,
    exposedHeaders: ['x-request-id'],
    maxAge: 86400,
  });
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: false, limit: '1mb' }));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
}
