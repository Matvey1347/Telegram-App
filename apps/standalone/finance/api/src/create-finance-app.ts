import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FinanceRuntimeConfig } from "./config/finance-runtime-config";
import { FinanceApiModule } from "./finance-api.module";

/**
 * Creates the Finance HTTP application without binding a TCP listener.
 */
export async function createFinanceApp() {
  const app = await NestFactory.create(FinanceApiModule, { rawBody: true });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  const runtime = app.get(FinanceRuntimeConfig);
  if (runtime.webPublicUrl) {
    app.enableCors({ origin: runtime.webPublicUrl, credentials: true });
  }
  await app.init();
  return app;
}
