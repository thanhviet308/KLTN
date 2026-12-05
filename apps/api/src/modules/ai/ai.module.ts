import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module';
import { MessagesModule } from '../messages/messages.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiProviderModule } from './ai-provider.module';

@Module({
  imports: [ConversationsModule, MessagesModule, AiProviderModule],
  controllers: [AiController],
  providers: [AiService],
})
export class AiModule {}
