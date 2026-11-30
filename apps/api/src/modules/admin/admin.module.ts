import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { AccountsService } from './accounts.service';
import { AdminController } from './admin.controller';

@Module({
  imports: [MessagesModule, RealtimeEventsModule],
  controllers: [AdminController],
  providers: [AccountsService],
})
export class AdminModule {}
