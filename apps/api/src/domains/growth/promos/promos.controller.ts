import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  CreatePromoDto,
  CreatePromoLeadTypeDto,
  PromoQueryDto,
  UpdatePromoDto,
} from './dto';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { PromosService } from './promos.service';

@UseGuards(JwtAuthGuard)
@Controller('promos')
export class PromosController {
  constructor(
    private service: PromosService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}
  @Get() findAll(@CurrentUser() user: JwtUser, @Query() query: PromoQueryDto) {
    return this.service.findAll(user.sub, query);
  }
  @Post() async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreatePromoDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.create');
    return this.service.create(user.sub, dto);
  }
  @Post('upload-image')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadImage(
    @CurrentUser() user: JwtUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    await this.authorization.require(user.sub, 'advertising.create');
    if (!file) throw new BadRequestException('Image file is required');
    const imageUrl = await this.service.uploadPromoImage(file);
    return { imageUrl };
  }
  @Patch(':id/archive') async archive(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body('archived') archived: boolean,
  ) {
    await this.authorization.require(user.sub, 'advertising.editAny');
    return this.service.setArchived(user.sub, id, archived);
  }
  @Get('lead-types') leadTypes(@CurrentUser() user: JwtUser) {
    return this.service.leadTypes(user.sub);
  }
  @Get('lead-type-catalog') leadTypeCatalog(@CurrentUser() user: JwtUser) {
    return this.service.leadTypeCatalog(user.sub);
  }
  @Get('lead-type-capabilities') leadTypeCapabilities() {
    return { color: true, rename: true };
  }
  @Post('lead-types') async createLeadType(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreatePromoLeadTypeDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.create');
    return this.service.createLeadType(user.sub, dto);
  }
  @Patch('lead-types') async updateLeadType(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreatePromoLeadTypeDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.editAny');
    return this.service.updateLeadType(user.sub, dto);
  }
  @Get(':id') findOne(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.findOne(user.sub, id);
  }
  @Patch(':id') async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdatePromoDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.editAny');
    return this.service.update(user.sub, id, dto);
  }
  @Delete(':id') async remove(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'advertising.deleteAny');
    return this.service.remove(user.sub, id);
  }
}
