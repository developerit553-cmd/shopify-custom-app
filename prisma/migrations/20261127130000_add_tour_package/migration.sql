-- CreateTable
CREATE TABLE "TourPackage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priceInMinorUnits" INTEGER NOT NULL,
    "originalPriceInMinorUnits" INTEGER,
    "districtId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "durationNights" INTEGER,
    "imageFileId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TourPackage_districtId_shop_fkey" FOREIGN KEY ("districtId", "shop") REFERENCES "District" ("id", "shop") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TourPackage_destinationId_shop_districtId_fkey" FOREIGN KEY ("destinationId", "shop", "districtId") REFERENCES "Destination" ("id", "shop", "districtId") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "TourPackage_shop_name_idx" ON "TourPackage"("shop", "name");

-- CreateIndex
CREATE INDEX "TourPackage_shop_districtId_idx" ON "TourPackage"("shop", "districtId");

-- CreateIndex
CREATE INDEX "TourPackage_shop_destinationId_idx" ON "TourPackage"("shop", "destinationId");

-- CreateIndex
CREATE INDEX "TourPackage_shop_isActive_idx" ON "TourPackage"("shop", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Destination_id_shop_districtId_key" ON "Destination"("id", "shop", "districtId");
