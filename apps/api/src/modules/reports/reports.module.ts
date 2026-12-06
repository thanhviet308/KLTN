import { randomUUID } from 'node:crypto';
import { DatabaseIdPipe } from '../../common/database-id';
import {
  Body,
  Controller,
  Get,
  Inject,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ChatFilesService } from '../messages/chat-files.service';
import { CurrentUser } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
import { ConversationsModule } from '../conversations/conversations.module';
import { AiProviderModule } from '../ai/ai-provider.module';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { ReportsService } from './reports.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- Validation metadata.
import {
  AdminReportsDto,
  CreateReportDto,
  ReviewReportDto,
} from './reports.dto';

@Controller()
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(ChatFilesService) private readonly files: ChatFilesService,
  ) {}
  @Post('reports')
  create(@CurrentUser() user: User, @Body() input: CreateReportDto) {
    return this.reports.create(user.id, input);
  }
  @Post('reports/:id/evidence')
  async uploadEvidence(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
    @Query('fileName') fileName: string | undefined,
    @Req() request: Request,
  ) {
    await this.reports.assertCanAttachEvidence(user.id, id);
    const safeName =
      typeof fileName === 'string' && fileName.trim()
        ? fileName.trim().slice(0, 200)
        : 'evidence.webp';
    const uploaded = await this.files.receive(request, {
      clientMessageId: randomUUID(),
      fileName: safeName,
      type: 'image',
    });
    try {
      const outcome = await this.reports.attachEvidenceImage(user.id, id, {
        objectKey: uploaded.objectKey,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        size: uploaded.size,
      });
      if (outcome.previousObjectKey) {
        await this.files
          .remove(outcome.previousObjectKey)
          .catch(() => undefined);
      }
      return { attached: true, evidenceImage: outcome.evidenceImage };
    } catch (error) {
      await this.files.remove(uploaded.objectKey).catch(() => undefined);
      throw error;
    }
  }
  @Get('admin/reports')
  queue(@CurrentUser() user: User, @Query() input: AdminReportsDto) {
    return this.reports.queue(user, input);
  }
  @Post('admin/reports/:id/ai-analyze')
  analyzeWithAi(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
  ) {
    return this.reports.analyzeWithAi(user, id);
  }
  @Patch('admin/reports/:id')
  review(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
    @Body() input: ReviewReportDto,
  ) {
    return this.reports.review(user, id, input);
  }
  @Get('admin/reports/:id/image')
  async image(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
    @Query('source') source: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const attachment = await this.reports.image(user, id, { source });
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(await this.files.stream(attachment.objectKey), {
      type: attachment.mimeType,
      disposition: 'inline',
      length: Number(attachment.size),
    });
  }
}

@Module({
  imports: [ConversationsModule, AiProviderModule, RealtimeEventsModule],
  controllers: [ReportsController],
  providers: [ReportsService, ChatFilesService],
})
export class ReportsModule {}
