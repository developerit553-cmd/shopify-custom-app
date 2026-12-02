-- CreateTable
CREATE TABLE "Destination" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "districtId" TEXT NOT NULL,
    "imageFileId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Destination_districtId_shop_fkey" FOREIGN KEY ("districtId", "shop") REFERENCES "District" ("id", "shop") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Destination_shop_name_idx" ON "Destination"("shop", "name");

-- CreateIndex
CREATE INDEX "Destination_shop_districtId_idx" ON "Destination"("shop", "districtId");

-- CreateIndex
CREATE INDEX "Destination_shop_isActive_idx" ON "Destination"("shop", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "District_id_shop_key" ON "District"("id", "shop");
