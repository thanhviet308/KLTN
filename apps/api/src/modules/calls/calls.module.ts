import { Module } from '@nestjs/common';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { MessagesModule } from '../messages/messages.module';

@Module({
  imports: [RealtimeEventsModule, MessagesModule],
  controllers: [CallsController],
  providers: [CallsService],
})
export class CallsModule {}
