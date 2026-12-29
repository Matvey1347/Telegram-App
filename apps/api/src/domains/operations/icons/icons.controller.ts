import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  CreateCustomIconDto,
  CreateEmojiIconDto,
  CreateTemporaryImageIconDto,
  ListIconsQueryDto,
} from './dto';
import { IconsService, MAX_ICON_BYTES } from './icons.service';

@UseGuards(JwtAuthGuard)
@Controller('icons')
export class IconsController {
  constructor(
    private readonly service: IconsService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: JwtUser, @Query() query: ListIconsQueryDto) {
    return this.service.findAll(user.sub, query);
  }

  @Get(':id')
  findOne(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.findOne(user.sub, id);
  }

  @Post('upload')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ICON_BYTES },
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('Image file is required');
    const imageUrl = await this.service.uploadImage(file);
    return { imageUrl };
  }

  @Post('custom')
  async createCustom(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateCustomIconDto,
  ) {
    await this.authorization.requireWriter(user.sub);
    return this.service.createCustom(user.sub, dto);
  }

  @Post('temporary-image')
  createTemporaryImage(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTemporaryImageIconDto,
  ) {
    return this.service.createTemporaryImage(user.sub, dto);
  }

  @Post('emoji')
  async createEmoji(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateEmojiIconDto,
  ) {
    // A view-only member still picks an emoji for their own profile picture.
    return (await this.authorization.canWrite(user.sub))
      ? this.service.createEmoji(user.sub, dto)
      : this.service.pickEmoji(user.sub, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.requireWriter(user.sub);
    return this.service.remove(user.sub, id);
  }
}
