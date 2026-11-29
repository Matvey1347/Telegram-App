CREATE TYPE "TelegramAdSaleReturnType" AS ENUM ('UNSPECIFIED', 'GOOD', 'POOR');

ALTER TABLE "TelegramAdSale"
  ADD COLUMN "returnType" "TelegramAdSaleReturnType" NOT NULL DEFAULT 'UNSPECIFIED',
  ADD COLUMN "returnComment" VARCHAR(2000);
