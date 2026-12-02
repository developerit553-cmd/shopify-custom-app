CREATE TABLE "_TourPackageAssignments" (
    "tourPackageId" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL
);

INSERT INTO "_TourPackageAssignments" ("tourPackageId", "shop", "districtId", "destinationId")
SELECT "id", "shop", "districtId", "destinationId"
FROM "TourPackage";

CREATE TABLE "new_TourPackage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priceInMinorUnits" INTEGER NOT NULL,
    "originalPriceInMinorUnits" INTEGER,
    "durationDays" INTEGER NOT NULL,
    "durationNights" INTEGER,
    "imageFileId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

INSERT INTO "new_TourPackage" (
    "id",
    "shop",
    "name",
    "description",
    "priceInMinorUnits",
    "originalPriceInMinorUnits",
    "durationDays",
    "durationNights",
    "imageFileId",
    "isActive",
    "createdAt",
    "updatedAt"
)
SELECT
    "id",
    "shop",
    "name",
    "description",
    "priceInMinorUnits",
    "originalPriceInMinorUnits",
    "durationDays",
    "durationNights",
    "imageFileId",
    "isActive",
    "createdAt",
    "updatedAt"
FROM "TourPackage";

DROP TABLE "TourPackage";
ALTER TABLE "new_TourPackage" RENAME TO "TourPackage";

CREATE UNIQUE INDEX "TourPackage_id_shop_key" ON "TourPackage"("id", "shop");
CREATE INDEX "TourPackage_shop_name_idx" ON "TourPackage"("shop", "name");
CREATE INDEX "TourPackage_shop_isActive_idx" ON "TourPackage"("shop", "isActive");

CREATE TABLE "TourPackageDistrict" (
    "tourPackageId" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    PRIMARY KEY ("tourPackageId", "districtId"),
    CONSTRAINT "TourPackageDistrict_tourPackageId_shop_fkey"
        FOREIGN KEY ("tourPackageId", "shop") REFERENCES "TourPackage" ("id", "shop")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TourPackageDistrict_districtId_shop_fkey"
        FOREIGN KEY ("districtId", "shop") REFERENCES "District" ("id", "shop")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TourPackageDistrict_tourPackageId_shop_districtId_key"
    ON "TourPackageDistrict"("tourPackageId", "shop", "districtId");
CREATE INDEX "TourPackageDistrict_shop_districtId_idx"
    ON "TourPackageDistrict"("shop", "districtId");

CREATE TABLE "TourPackageDestination" (
    "tourPackageId" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    PRIMARY KEY ("tourPackageId", "destinationId"),
    CONSTRAINT "TourPackageDestination_tourPackageId_shop_districtId_fkey"
        FOREIGN KEY ("tourPackageId", "shop", "districtId")
        REFERENCES "TourPackageDistrict" ("tourPackageId", "shop", "districtId")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TourPackageDestination_destinationId_shop_districtId_fkey"
        FOREIGN KEY ("destinationId", "shop", "districtId")
        REFERENCES "Destination" ("id", "shop", "districtId")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "TourPackageDestination_shop_destinationId_idx"
    ON "TourPackageDestination"("shop", "destinationId");
CREATE INDEX "TourPackageDestination_shop_districtId_idx"
    ON "TourPackageDestination"("shop", "districtId");

INSERT INTO "TourPackageDistrict" ("tourPackageId", "shop", "districtId")
SELECT "tourPackageId", "shop", "districtId"
FROM "_TourPackageAssignments";

INSERT INTO "TourPackageDestination" ("tourPackageId", "shop", "districtId", "destinationId")
SELECT "tourPackageId", "shop", "districtId", "destinationId"
FROM "_TourPackageAssignments";

DROP TABLE "_TourPackageAssignments";
