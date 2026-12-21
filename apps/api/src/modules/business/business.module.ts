import { Module } from '@nestjs/common';
import { AiProviderModule } from '../ai/ai-provider.module';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { BusinessController } from './business.controller';
import { BusinessService } from './business.service';
import { CloudBillingController } from './cloud-billing.controller';
import { CloudAdminController } from './cloud-admin.controller';

@Module({
  imports: [AiProviderModule, RealtimeEventsModule],
  controllers: [
    BusinessController,
    CloudBillingController,
    CloudAdminController,
  ],
  providers: [BusinessService],
  exports: [BusinessService],
})
export class BusinessModule {}
