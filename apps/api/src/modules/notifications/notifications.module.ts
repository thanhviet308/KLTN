import { DatabaseIdPipe } from '../../common/database-id';
import {
  Controller,
  Get,
  Inject,
  Module,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators';
import type { User } from '../database/entities/user.entity';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- ValidationPipe metadata.
import { PageDto } from '../../common/page.dto';
import { NotificationsService } from './notifications.service';
import { RealtimeEventsModule } from '../realtime/realtime-events.module';
import { PushController, PushService } from './push.service';

@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(NotificationsService)
    private readonly service: NotificationsService,
  ) {}
  @Get()
  list(@CurrentUser() user: User, @Query() input: PageDto) {
    return this.service.list(user.id, input);
  }
  @Patch('read-all')
  readAll(@CurrentUser() user: User) {
    return this.service.read(user.id);
  }
  @Patch(':id/read')
  read(
    @CurrentUser() user: User,
    @Param('id', new DatabaseIdPipe()) id: string,
  ) {
    return this.service.read(user.id, id);
  }
}

@Module({
  imports: [RealtimeEventsModule],
  controllers: [NotificationsController, PushController],
  providers: [NotificationsService, PushService],
})
export class NotificationsModule {}
