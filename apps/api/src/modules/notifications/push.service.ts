import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { AuthRequest, AuthPrincipal } from '../auth/auth.decorators';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import type { ChatEvent } from '../realtime/realtime-events.module';
import { PushTransport, subscription } from './push-transport';
import type { Platform, Alert } from './push-transport';

class DeviceDto {
  @IsIn(['android', 'web']) platform!: Platform;
  @IsString() @MaxLength(4096) destination!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  muted?: string[];
}

interface Target {
  avatar?: string;
  id: string;
  userId: string;
  sessionId: string;
  platform: Platform;
  destination: string;
  muted: string | null;
  sender: string;
  video?: string;
  deadline?: Date;
  callStatus?: string;
  participant?: string;
}

export function makeAlert(
  event: ChatEvent,
  row: Target,
  now = Date.now(),
): Alert | undefined {
  const message = event.name === 'message:created';
  const recipient = row.userId.toLowerCase(),
    conversationId = event.conversationId.toLowerCase();
  const id = message
    ? event.messageId
    : (event.payload as { call: { id: string } }).call.id;
  if (!id) return;
  let kind: Alert['kind'] = 'message',
    expiresAt = now + 300000;
  if (message) {
    if (
      event.targetUserIds &&
      !event.targetUserIds.some((uid) => uid.toLowerCase() === recipient)
    )
      return;
    if (row.muted && JSON.parse(row.muted).includes(conversationId)) return;
  } else {
    const ringing =
      row.callStatus === 'ringing' && row.participant === 'invited';
    if (event.name === 'call:incoming') {
      if (!ringing || !row.deadline || row.deadline.getTime() <= now) return;
      kind = 'call';
      expiresAt = row.deadline.getTime();
    } else {
      if (ringing) return;
      kind = 'dismiss';
      expiresAt = now + 60000;
    }
  }
  return {
    kind,
    id: id.toLowerCase(),
    conversationId,
    recipient,
    title: row.sender,
    video: row.video === 'video' ? '1' : '0',
    avatar: row.avatar?.startsWith('/users/avatars/') ? row.avatar : '',
    body:
      kind === 'message'
        ? 'Bạn có tin nhắn mới'
        : kind === 'dismiss'
          ? 'Cuộc gọi đã kết thúc'
          : row.video === 'video'
            ? 'Cuộc gọi video đến'
            : 'Cuộc gọi thoại đến',
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

// Resolve visibility at delivery time, including devices that have no live socket.
const memberSql = `
 FROM device_tokens d
 JOIN sessions s ON s.id=d.session_id AND s.user_id=d.user_id AND s.revoked_at IS NULL AND s.expires_at>SYSDATETIMEOFFSET()
 JOIN users u ON u.id=d.user_id AND u.status='active'
 JOIN conversations c ON c.id=@0 AND c.deleted_at IS NULL AND c.type<>'self'
 JOIN conversation_member_periods p ON p.conversation_id=c.id AND p.user_id=d.user_id AND p.left_at IS NULL
 JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=d.user_id`;
const columns = `SELECT d.id,d.user_id AS userId,d.session_id AS sessionId,d.platform,d.destination,d.muted,sender.avatar_key AS avatar, sender.display_name AS sender`;
const active = `WHERE d.revoked_at IS NULL AND d.destination IS NOT NULL AND d.user_id<>sender.id`;
const messages = `${columns} ${memberSql}
 JOIN messages m ON m.id=@1 AND m.conversation_id=c.id AND m.deleted_at IS NULL AND m.type<>'call'
 AND m.sequence>p.joined_after_sequence AND m.sequence>cm.cleared_after_sequence AND m.sequence>COALESCE(cm.last_read_sequence,0)
 JOIN users sender ON sender.id=m.sender_id AND sender.status='active'
 ${active} AND (c.type<>'direct' OR NOT EXISTS (
 SELECT 1 FROM message_requests r WHERE r.requester_id=sender.id AND r.recipient_id=d.user_id AND r.status<>'accepted'))`;
const calls = `${columns}, a.type AS video,a.status AS callStatus,a.ring_expires_at AS deadline,cp.status AS participant
 ${memberSql}
 JOIN calls a ON a.id=@1 AND a.conversation_id=c.id
 JOIN call_participants cp ON cp.call_id=a.id AND cp.user_id=d.user_id
 JOIN users sender ON sender.id=a.initiator_id AND sender.status='active'
 ${active}`;

@Injectable()
export class PushService {
  readonly transport = new PushTransport();
  private readonly logger = new Logger(PushService.name);
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly invites = new Set<string>();
  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
  ) {}
  onModuleInit() {
    if (this.transport.enabled)
      this.events.onPush((event) => this.enqueue(event));
  }
  onModuleDestroy() {
    this.events.onPush(undefined);
  }
  async register({ user, sessionId }: AuthPrincipal, device: DeviceDto) {
    const { platform, destination } = device;
    if (
      platform === 'android' &&
      !/^[a-zA-Z0-9_:-]{32,2048}$/.test(destination)
    )
      throw new BadRequestException('Invalid Android token');
    const web = platform === 'web' ? subscription(destination) : undefined;
    const token = createHash('sha256')
      .update(web?.endpoint ?? destination)
      .digest('hex');
    const muted = JSON.stringify(
      (device.muted ?? []).map((id) => id.toLowerCase()),
    );
    await this.db.transaction(async (manager) => {
      // One active destination per session. Token rotation and account switches replace the previous mapping.
      await manager.query(
        'SELECT id FROM sessions WITH (UPDLOCK,HOLDLOCK) WHERE id=@0',
        [sessionId],
      );
      await manager.query(
        'DELETE FROM device_tokens WHERE session_id=@0 AND token<>@1',
        [sessionId, token],
      );
      await manager.query(
        `MERGE device_tokens WITH (HOLDLOCK) AS d
 USING (SELECT @0 AS fingerprint) AS src ON d.token=src.fingerprint
 WHEN MATCHED THEN UPDATE SET user_id=@1,session_id=@2,platform=@3,destination=@4,muted=@5,revoked_at=NULL,updated_at=SYSDATETIMEOFFSET()
 WHEN NOT MATCHED THEN INSERT(token,user_id,session_id,platform,destination,muted)
 VALUES(@0,@1,@2,@3,@4,@5);`,
        [
          token,
          user.id,
          sessionId,
          platform,
          web ? JSON.stringify(web) : destination,
          muted,
        ],
      );
    });
    return { registered: true };
  }
  async remove({ user, sessionId }: AuthPrincipal) {
    await this.db.query(
      'DELETE FROM device_tokens WHERE session_id=@0 AND user_id=@1',
      [sessionId, user.id],
    );
    return { registered: false };
  }
  private enqueue(event: ChatEvent) {
    const message = event.name === 'message:created';
    if (
      !message &&
      event.name !== 'call:incoming' &&
      event.name !== 'call:updated'
    )
      return;
    const id = message
      ? event.messageId
      : (event.payload as { call?: { id?: string } })?.call?.id;
    if (!id || this.jobs.size >= 1000) return;
    const key = (message ? 'm' : 'c') + id.toLowerCase();
    // Sequence a cancellation after its invite without holding up WebSocket delivery.
    const work = (this.jobs.get(key) ?? Promise.resolve())
      .then(() => this.deliver(event, id, message))
      .catch(() => {
        this.logger.warn('Push delivery unavailable');
      })
      .finally(() => {
        if (this.jobs.get(key) === work) this.jobs.delete(key);
      });
    this.jobs.set(key, work);
  }
  private async deliver(event: ChatEvent, id: string, message: boolean) {
    const rows = await this.db.query<Target[]>(message ? messages : calls, [
      event.conversationId,
      id,
    ]);
    let failures = 0;
    const worker = async () => {
      for (let row = rows.shift(); row; row = rows.shift()) {
        try {
          const data = makeAlert(event, row);
          if (!data) continue;
          if (
            row.platform === 'web' &&
            data.kind !== 'dismiss' &&
            this.events.isViewing(row.sessionId)
          )
            continue;
          const invite = data.id + row.id;
          if (data.kind === 'call') {
            if (this.invites.has(invite)) continue;
            this.invites.add(invite);
            setTimeout(() => this.invites.delete(invite), 90000).unref();
          } else if (data.kind === 'dismiss' && !this.invites.delete(invite))
            continue;
          if (
            !(await this.transport.send(row.platform, row.destination, data))
          ) {
            await this.db.query(
              'DELETE FROM device_tokens WHERE id=@0 AND session_id=@1 AND destination=@2',
              [row.id, row.sessionId, row.destination],
            );
          }
        } catch {
          failures++;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(rows.length, 8) }, worker));
    if (failures) this.logger.warn({ code: 'PUSH_FAILED', count: failures });
  }
}

@Controller('push')
export class PushController {
  constructor(@Inject(PushService) private readonly push: PushService) {}
  @Get('key') key() {
    return { publicKey: this.push.transport.publicKey ?? null };
  }
  @Post('register') register(
    @Req() req: AuthRequest,
    @Body() device: DeviceDto,
  ) {
    return this.push.register(req.principal, device);
  }
  @Post('remove') remove(@Req() req: AuthRequest) {
    return this.push.remove(req.principal);
  }
}
