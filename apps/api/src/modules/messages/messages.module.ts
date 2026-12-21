import { ChatFilesService } from './chat-files.service';
import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module';
import { AiProviderModule } from '../ai/ai-provider.module';
import { MessagesController } from './messages.controller';
import { CloudItemsController } from './cloud-items.controller';
import { MessagesService } from './messages.service';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { MessageRateLimit } from './message-rate-limit';
import { SpamDetectionService } from './spam-detection.service';

@Module({
  imports: [ConversationsModule, RealtimeEventsModule, AiProviderModule],
  controllers: [MessagesController, CloudItemsController],
  providers: [
    MessagesService,
    MessageRateLimit,
    ChatFilesService,
    SpamDetectionService,
  ],
  exports: [MessagesService, ChatFilesService, MessageRateLimit],
})
export class MessagesModule {}
