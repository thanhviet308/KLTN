import { Module } from '@nestjs/common';
import { AiProviderService } from './ai-provider.service';
import { PingPongRagService } from './pingpong-rag.service';

@Module({
  providers: [
    {
      provide: PingPongRagService,
      useFactory: () => new PingPongRagService(),
    },
    AiProviderService,
  ],
  exports: [PingPongRagService, AiProviderService],
})
export class AiProviderModule {}
