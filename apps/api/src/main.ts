import { ValidationPipe } from '@nestjs/common';
import { AiDeploymentConfig } from './domains/operations/ai/ai-deployment-config.service';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { ApplicationLoggerService } from './domains/operations/application-logs/application-logger.service';
import {
  apiCorsAllowedHeaders,
  apiCorsOrigins,
} from './common/http/cors-origins';
import {
  apiPort,
  configuredRuntimeEnvironmentName,
  crmRuntimeProxyOrigin,
  crmLocalReactionAssetsEnabled,
  crmLocalWorkspaceExportEnabled,
  trustedProxyHops,
} from './config/deployment-config';
import { installDevelopmentConnectionDrain } from './common/http/development-connection-drain';
import { createCrmRuntimeProxy } from './common/http/crm-runtime-proxy';
import { serializeBigIntInJson } from './common/http/bigint-json';
import {
  LOCAL_OBJECT_STORAGE_ROUTE,
  localObjectStorageDirectory,
} from './common/object-storage/local-object-storage';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  const crmOwnerOrigin = crmRuntimeProxyOrigin();
  if (crmOwnerOrigin)
    app.use(
      createCrmRuntimeProxy(crmOwnerOrigin, {
        localReactionAssets: crmLocalReactionAssetsEnabled(),
        localWorkspaceExport: crmLocalWorkspaceExportEnabled(),
      }),
    );
  // Unified post imports contain up to 100 posts with their text and media
  // references. Nest's default JSON parser limit (100 KB) rejects these before
  // DTO validation or the import preview handler can run.
  (app as NestExpressApplication).useBodyParser('json', { limit: '8mb' });
  installDevelopmentConnectionDrain(
    app.getHttpServer(),
    configuredRuntimeEnvironmentName(),
  );
  serializeBigIntInJson(app as NestExpressApplication);
  app.enableShutdownHooks();
  app.useLogger(app.get(ApplicationLoggerService));

  const proxyHops = trustedProxyHops();
  if (proxyHops > 0) {
    app.getHttpAdapter().getInstance().set('trust proxy', proxyHops);
  }

  const port = apiPort();
  app.enableCors({
    origin: apiCorsOrigins(),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: apiCorsAllowedHeaders,
    exposedHeaders: ['X-Correlation-Id'],
  });

  app.setGlobalPrefix('api');
  const localMedia = localObjectStorageDirectory(app.get(ConfigService));
  if (localMedia) {
    (app as NestExpressApplication).useStaticAssets(localMedia, {
      prefix: LOCAL_OBJECT_STORAGE_ROUTE,
      immutable: true,
      maxAge: '365d',
    });
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // A stand that runs ChatGPT without per-run isolation answers this machine only.
  await app.listen(port, app.get(AiDeploymentConfig).codexShared ? '127.0.0.1' : '0.0.0.0');
  process.stdout.write(
    `[api] Ready on http://localhost:${port}/api (health: /api/health)\n`,
  );
}

bootstrap();
