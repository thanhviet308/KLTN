import { BadRequestException } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';
import { readFileSync } from 'node:fs';
import webPush from 'web-push';

export interface Alert {
  kind: 'message' | 'call' | 'dismiss';
  id: string;
  conversationId: string;
  recipient: string;
  title: string;
  body: string;
  expiresAt: string;
  video: string;
  avatar: string;
}
export type Platform = 'android' | 'web';
const webHosts = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'push.services.mozilla.com',
  'wns2-bl2p.notify.windows.com',
]);
export function subscription(raw: string): webPush.PushSubscription {
  try {
    const { endpoint, keys } = JSON.parse(raw);
    const url = new URL(endpoint);
    // Only known push vendors may receive outbound requests from the API.
    if (
      typeof endpoint === 'string' &&
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      (webHosts.has(url.hostname) ||
        url.hostname.endsWith('.notify.windows.com') ||
        url.hostname.endsWith('.push.apple.com')) &&
      /^B[\w-]{86}$/.test(keys.p256dh) &&
      /^[\w-]{22}$/.test(keys.auth) &&
      typeof keys.auth === 'string' &&
      typeof keys.p256dh === 'string'
    ) {
      return {
        endpoint: url.href,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      };
    }
  } catch {
    /* invalid subscription */
  }
  throw new BadRequestException('Invalid browser subscription');
}

export function fcmMessage(token: string, data: Alert, ttl: number) {
  return {
    message: {
      token,
      data,
      android: {
        priority: 'HIGH',
        ttl: `${ttl}s`,
        ...(data.kind !== 'message' ? { collapse_key: data.id } : {}),
      },
    },
  };
}

export class PushTransport {
  private readonly google = process.env.FCM_CREDENTIALS_FILE
    ? new GoogleAuth({
        keyFile: process.env.FCM_CREDENTIALS_FILE,
        scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
      })
    : undefined;
  private readonly vapid:
    { publicKey: string; privateKey: string; subject: string } | undefined;
  constructor() {
    const path = process.env.WEB_PUSH_CREDENTIALS_FILE;
    if (path) {
      const { publicKey, privateKey } = JSON.parse(readFileSync(path, 'utf8'));
      this.vapid = {
        publicKey,
        privateKey,
        subject: 'https://pingpongapi.id.vn',
      };
    }
  }
  get publicKey() {
    return this.vapid?.publicKey;
  }
  get enabled() {
    return !!(this.google || this.vapid);
  }
  // false means a permanent invalidation. Transient failures never revoke a device.
  async send(
    platform: Platform,
    destination: string,
    data: Alert,
  ): Promise<boolean> {
    const ttl = Math.ceil((Date.parse(data.expiresAt) - Date.now()) / 1000);
    if (ttl <= 0) return true;
    if (platform === 'web') {
      if (!this.vapid) return true;
      try {
        await webPush.sendNotification(
          subscription(destination),
          JSON.stringify(data),
          {
            vapidDetails: this.vapid,
            TTL: ttl,
            urgency: 'high',
            timeout: 7000,
            ...(data.kind === 'message'
              ? {}
              : { topic: data.id.replaceAll('-', '') }),
          },
        );
      } catch (e) {
        if (
          e instanceof webPush.WebPushError &&
          [404, 410].includes(e.statusCode)
        )
          return false;
        throw e;
      }
    } else if (this.google) {
      const project = await this.google.getProjectId();
      try {
        await this.google.request({
          url: `https://fcm.googleapis.com/v1/projects/${project}/messages:send`,
          method: 'POST',
          data: fcmMessage(destination, data, ttl),
          timeout: 7000,
          retry: false,
        });
      } catch (error) {
        const failure = error as {
          response?: {
            data?: { error?: { details?: { errorCode?: string }[] } };
          };
        };
        if (
          failure.response?.data?.error?.details?.some(
            (item) => item.errorCode === 'UNREGISTERED',
          )
        )
          return false;
        throw error;
      }
    }
    return true;
  }
}
