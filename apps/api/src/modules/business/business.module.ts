import { Module } from '@nestjs/common';
import { AiProviderModule } from '../ai/ai-provider.module';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { BusinessController } from './business.controller';
import { BusinessService } from './business.service';

@Module({
  imports: [AiProviderModule, RealtimeEventsModule],
  controllers: [BusinessController],
  providers: [BusinessService],
  exports: [BusinessService],
})
export class BusinessModule {}
