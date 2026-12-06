CREATE TABLE "TelegramAdSaleCheckoutWorkflowBinding" (
  "telegramAdSaleId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "requestFingerprint" VARCHAR(64) NOT NULL,
  "placementIds" TEXT[] NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TelegramAdSaleCheckoutWorkflowBinding_pkey"
    PRIMARY KEY ("telegramAdSaleId", "workspaceId"),
  CONSTRAINT "TelegramAdSaleCheckoutWorkflowBinding_sale_fkey"
    FOREIGN KEY ("telegramAdSaleId", "workspaceId")
    REFERENCES "TelegramAdSale"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TelegramAdSaleCheckoutWorkflowBinding_placement_ordinals_check"
    CHECK (cardinality("placementIds") BETWEEN 1 AND 100 AND array_position("placementIds", NULL) IS NULL)
);
