ALTER TABLE "Booking" ADD COLUMN "shopifyCustomerId" TEXT;

CREATE INDEX "Booking_shop_shopifyCustomerId_idx"
ON "Booking"("shop", "shopifyCustomerId");

CREATE INDEX "Booking_shop_customerEmail_idx"
ON "Booking"("shop", "customerEmail");

CREATE TABLE "CustomerDataRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shop" TEXT NOT NULL,
  "shopifyRequestId" TEXT,
  "customerId" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "ordersRequested" TEXT NOT NULL DEFAULT '[]',
  "expiresAt" DATETIME NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerDataRequest_shop_fkey"
    FOREIGN KEY ("shop") REFERENCES "Shop" ("domain")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CustomerDataRequest_shop_shopifyRequestId_key"
ON "CustomerDataRequest"("shop", "shopifyRequestId");

CREATE INDEX "CustomerDataRequest_shop_expiresAt_idx"
ON "CustomerDataRequest"("shop", "expiresAt");

CREATE TABLE "CustomerDataAccessLog" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shop" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "recordCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerDataAccessLog_shop_fkey"
    FOREIGN KEY ("shop") REFERENCES "Shop" ("domain")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "CustomerDataAccessLog_shop_createdAt_idx"
ON "CustomerDataAccessLog"("shop", "createdAt");
