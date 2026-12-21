import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { AuthService } from './auth.service';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto';
import {
  LoginRateLimitService,
  LoginThrottledException,
} from './login-rate-limit.service';
import { PasswordResetService } from './password-reset.service';
import { PasswordResetRateLimitService } from './password-reset-rate-limit.service';
import { clearSessionCookie, setSessionCookie } from './session-cookie';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
    private readonly passwordResetRateLimit: PasswordResetRateLimitService,
    private readonly loginRateLimit: LoginRateLimitService,
  ) {}

  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      // request.ip honours the configured `trust proxy` hop count; the raw
      // X-Forwarded-For header is never read here because clients can forge it.
      await this.loginRateLimit.consume(request.ip, dto.email);
    } catch (error) {
      if (error instanceof LoginThrottledException) {
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      throw error;
    }
    const auth = await this.authService.login(dto);
    await this.loginRateLimit.reset(dto.email);
    setSessionCookie(request, response, auth.accessToken);
    return auth;
  }

  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const auth = await this.authService.register(dto);
    setSessionCookie(request, response, auth.accessToken);
    return auth;
  }

  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() request: Request) {
    this.passwordResetRateLimit.checkForgot(request.ip, dto.email);
    return this.passwordResetService.request(dto.email);
  }

  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto, @Req() request: Request) {
    this.passwordResetRateLimit.checkReset(request.ip, dto.token);
    return this.passwordResetService.reset(dto.token, dto.password);
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(
    @CurrentUser() user: JwtUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.logout(user.sub);
    clearSessionCookie(response);
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: JwtUser) {
    return this.authService.me(user.sub);
  }
}
