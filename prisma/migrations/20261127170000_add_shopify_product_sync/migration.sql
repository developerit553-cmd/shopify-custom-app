ALTER TABLE "TourPackage" ADD COLUMN "shopifyProductId" TEXT;
ALTER TABLE "TourPackage" ADD COLUMN "productSyncStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "TourPackage" ADD COLUMN "productSyncError" TEXT;
ALTER TABLE "TourPackage" ADD COLUMN "productSyncAttemptedAt" DATETIME;

CREATE UNIQUE INDEX "TourPackage_shop_shopifyProductId_key"
ON "TourPackage"("shop", "shopifyProductId");

CREATE INDEX "TourPackage_shop_productSyncStatus_idx"
ON "TourPackage"("shop", "productSyncStatus");
