CREATE TABLE "Shop" (
  "domain" TEXT NOT NULL PRIMARY KEY,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

INSERT OR IGNORE INTO "Shop" ("domain", "updatedAt")
SELECT "shop", CURRENT_TIMESTAMP FROM "Session"
UNION
SELECT "shop", CURRENT_TIMESTAMP FROM "District"
UNION
SELECT "shop", CURRENT_TIMESTAMP FROM "Destination"
UNION
SELECT "shop", CURRENT_TIMESTAMP FROM "TourPackage";

CREATE TABLE "Booking" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shop" TEXT NOT NULL,
  "tourPackageId" TEXT NOT NULL,
  "shopifyOrderId" TEXT NOT NULL,
  "shopifyOrderName" TEXT,
  "shopifyLineItemId" TEXT NOT NULL,
  "customerName" TEXT,
  "customerEmail" TEXT,
  "customerPhone" TEXT,
  "destination" TEXT NOT NULL,
  "bookingDate" TEXT NOT NULL,
  "bookingTime" TEXT NOT NULL,
  "persons" INTEGER NOT NULL,
  "unitPriceInMinorUnits" INTEGER NOT NULL,
  "totalAmountInMinorUnits" INTEGER NOT NULL,
  "currencyCode" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Booking_shop_fkey"
    FOREIGN KEY ("shop") REFERENCES "Shop" ("domain")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Booking_tourPackageId_shop_fkey"
    FOREIGN KEY ("tourPackageId", "shop") REFERENCES "TourPackage" ("id", "shop")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "Booking_shop_shopifyOrderId_shopifyLineItemId_key"
ON "Booking"("shop", "shopifyOrderId", "shopifyLineItemId");

CREATE INDEX "Booking_shop_bookingDate_idx"
ON "Booking"("shop", "bookingDate");

CREATE INDEX "Booking_shop_status_idx"
ON "Booking"("shop", "status");
