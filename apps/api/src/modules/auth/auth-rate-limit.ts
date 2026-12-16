import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { authError } from './auth-error';

const MAX_BUCKET_ENTRIES = 10000;

@Injectable()
export class AuthRateLimit {
  private readonly ipEntries = new Map<
    string,
    { count: number; until: number }
  >();
  private readonly emailEntries = new Map<
    string,
    { count: number; until: number }
  >();
  private readonly accountEntries = new Map<
    string,
    { count: number; until: number }
  >();

  private bucketFor(key: string) {
    if (key.startsWith('ip:')) {
      return { map: this.ipEntries, evictOldestOnFull: false };
    }
    if (key.startsWith('email:')) {
      return { map: this.emailEntries, evictOldestOnFull: true };
    }
    return { map: this.accountEntries, evictOldestOnFull: true };
  }

  take(key: string, limit: number, windowMs: number, response: Response) {
    const now = Date.now();
    const { map, evictOldestOnFull } = this.bucketFor(key);
    let entry = map.get(key);
    if (entry && entry.until > now) {
      // Refresh LRU position for active keys.
      map.delete(key);
      map.set(key, entry);
    } else {
      if (entry) map.delete(key);
      if (map.size >= MAX_BUCKET_ENTRIES) {
        for (const [storedKey, stored] of map) {
          if (stored.until <= now) map.delete(storedKey);
        }
        if (map.size >= MAX_BUCKET_ENTRIES) {
          if (evictOldestOnFull) {
            const oldestKey = map.keys().next().value;
            if (oldestKey !== undefined) map.delete(oldestKey);
          } else {
            throw authError(
              503,
              'AUTH_BUSY',
              'Authentication is busy; try again later',
            );
          }
        }
      }
      entry = { count: 0, until: now + windowMs };
      map.set(key, entry);
    }
    if (entry.count >= limit) {
      response.setHeader('Retry-After', Math.ceil((entry.until - now) / 1000));
      throw authError(
        429,
        'AUTH_RATE_LIMITED',
        'Too many attempts; try again later',
      );
    }
    entry.count++;
  }

  login(email: string, response: Response) {
    const key = createHash('sha256').update(email).digest('hex');
    this.take(`email:${key}`, 10, 15 * 60 * 1000, response);
  }
}

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(private readonly limiter: AuthRateLimit) {}

  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    // Proxy trust is off by default; enable only for one verified reverse proxy.
    this.limiter.take(
      `ip:${request.ip ?? request.socket.remoteAddress}`,
      30,
      60000,
      http.getResponse<Response>(),
    );
    return true;
  }
}
