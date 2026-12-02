import { useEffect, useState } from "react";
import { Form, redirect, useActionData, useLoaderData } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import {
  parseAmountInMinorUnits,
  parsePositiveInteger,
} from "../tour-package-validation";
import {
  archiveShopifyTourProduct,
  syncShopifyTourPackage,
} from "../shopify-tour-product.server";

const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const CREATE_STAGED_UPLOAD = `#graphql
  mutation CreateTourPackageImageUpload($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets {
        url
        resourceUrl
        parameters {
          name
          value
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const CREATE_FILE = `#graphql
  mutation CreateTourPackageImage($files: [FileCreateInput!]!) {
    fileCreate(files: $files) {
      files {
        id
        fileStatus
        alt
        ... on MediaImage {
          image {
            url
            altText
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const LOAD_PACKAGE_SHOPIFY_DATA = `#graphql
  query TourPackageShopifyData($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on MediaImage {
        id
        fileStatus
        image {
          url
          altText
        }
      }
      ... on Product {
        id
        onlineStoreUrl
      }
    }
  }
`;

async function graphqlData(admin, query, variables) {
  const response = await admin.graphql(query, { variables });
  const result = await response.json();

  if (!response.ok || result.errors?.length) {
    throw new Response(
      result.errors?.map((error) => error.message).join(", ") ||
        "Shopify could not complete the image request.",
      { status: 502 },
    );
  }

  return result.data;
}

async function uploadTourPackageImage(admin, file, alt) {
  const filename = file.name.replace(/[^\w.-]/g, "_").slice(0, 120);
  const stagedData = await graphqlData(admin, CREATE_STAGED_UPLOAD, {
    input: [
      {
        filename,
        mimeType: file.type,
        fileSize: String(file.size),
        httpMethod: "POST",
        resource: "IMAGE",
      },
    ],
  });
  const stagedPayload = stagedData.stagedUploadsCreate;

  if (stagedPayload.userErrors.length) {
    return {
      error: stagedPayload.userErrors.map((error) => error.message).join(", "),
    };
  }

  const target = stagedPayload.stagedTargets[0];
  if (!target) {
    throw new Response("Shopify did not return an image upload target.", {
      status: 502,
    });
  }

  const uploadData = new FormData();
  for (const parameter of target.parameters) {
    uploadData.append(parameter.name, parameter.value);
  }
  uploadData.append("file", file, filename);

  const uploadResponse = await fetch(target.url, {
    method: "POST",
    body: uploadData,
  });
  if (!uploadResponse.ok) {
    throw new Response("The image could not be uploaded to Shopify Files.", {
      status: 502,
    });
  }

  const fileData = await graphqlData(admin, CREATE_FILE, {
    files: [
      {
        originalSource: target.resourceUrl,
        alt,
        contentType: "IMAGE",
      },
    ],
  });
  const filePayload = fileData.fileCreate;

  if (filePayload.userErrors.length) {
    return {
      error: filePayload.userErrors.map((error) => error.message).join(", "),
    };
  }

  const createdFile = filePayload.files[0];
  if (!createdFile?.id) {
    throw new Response("Shopify did not create the tour package image.", {
      status: 502,
    });
  }

  return { imageFileId: createdFile.id };
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim().slice(0, 100) || "";
  const requestedStatus = url.searchParams.get("status");
  const status =
    requestedStatus === "ACTIVE" || requestedStatus === "INACTIVE"
      ? requestedStatus
      : "";
  const requestedDistrictIds = [
    ...url.searchParams.getAll("districtIds"),
    ...url.searchParams.getAll("districtId"),
  ];
  const requestedDestinationId = url.searchParams.get("destinationId") || "";

  const [districts, destinations] = await Promise.all([
    prisma.district.findMany({
      where: { shop: session.shop },
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true },
    }),
    prisma.destination.findMany({
      where: { shop: session.shop },
      orderBy: { name: "asc" },
      select: { id: true, name: true, districtId: true, isActive: true },
    }),
  ]);
  const districtFilters = requestedDistrictIds.filter((districtId) =>
    districts.some((district) => district.id === districtId),
  );
  const destinationFilter = destinations.some(
    (destination) =>
      destination.id === requestedDestinationId &&
      (!districtFilters.length ||
        districtFilters.includes(destination.districtId)),
  )
    ? requestedDestinationId
    : "";

  const matchingPackageDistricts =
    districtFilters.length || destinationFilter
      ? await prisma.tourPackageDistrict.findMany({
          where: {
            shop: session.shop,
            ...(districtFilters.length
              ? { districtId: { in: districtFilters } }
              : {}),
            ...(destinationFilter
              ? {
                  destinations: {
                    some: { destinationId: destinationFilter },
                  },
                }
              : {}),
          },
          select: { tourPackageId: true },
        })
      : null;

  const tourPackages = await prisma.tourPackage.findMany({
    where: {
      shop: session.shop,
      ...(matchingPackageDistricts
        ? {
            id: {
              in: [
                ...new Set(
                  matchingPackageDistricts.map(
                    ({ tourPackageId }) => tourPackageId,
                  ),
                ),
              ],
            },
          }
        : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query } },
              { description: { contains: query } },
            ],
          }
        : {}),
      ...(status === "ACTIVE"
        ? { isActive: true }
        : status === "INACTIVE"
          ? { isActive: false }
          : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { name: "asc" }],
  });

  const packageDistricts = tourPackages.length
    ? await prisma.tourPackageDistrict.findMany({
        where: {
          shop: session.shop,
          tourPackageId: { in: tourPackages.map(({ id }) => id) },
        },
        include: {
          district: { select: { id: true, name: true } },
          destinations: {
            include: {
              destination: { select: { id: true, name: true } },
            },
          },
        },
      })
    : [];
  const packageDistrictsByPackageId = Map.groupBy(
    packageDistricts,
    ({ tourPackageId }) => tourPackageId,
  );

  const shopifyNodeIds = tourPackages
    .flatMap((tourPackage) => [
      tourPackage.imageFileId,
      tourPackage.shopifyProductId,
    ])
    .filter(Boolean);
  let imageUrls = {};
  let productUrls = {};

  if (shopifyNodeIds.length) {
    const shopifyData = await graphqlData(admin, LOAD_PACKAGE_SHOPIFY_DATA, {
      ids: [...new Set(shopifyNodeIds)],
    });
    imageUrls = Object.fromEntries(
      shopifyData.nodes
        .filter((image) => image?.id && image?.image?.url)
        .map((image) => [image.id, image.image.url]),
    );
    productUrls = Object.fromEntries(
      shopifyData.nodes
        .filter((product) => product?.id && product.onlineStoreUrl)
        .map((product) => [product.id, product.onlineStoreUrl]),
    );
  }

  return {
    tourPackages: tourPackages.map((tourPackage) => ({
      ...tourPackage,
      packageDistricts:
        packageDistrictsByPackageId.get(tourPackage.id) || [],
      districtNames: (
        packageDistrictsByPackageId.get(tourPackage.id) || []
      ).map(({ district }) => district.name),
      destinationNames: (
        packageDistrictsByPackageId.get(tourPackage.id) || []
      ).flatMap(({ destinations }) =>
        destinations.map(({ destination }) => destination.name),
      ),
      imageUrl: tourPackage.imageFileId
        ? imageUrls[tourPackage.imageFileId] || null
        : null,
      productUrl: tourPackage.shopifyProductId
        ? productUrls[tourPackage.shopifyProductId] || null
        : null,
    })),
    districts,
    destinations,
    filters: {
      query,
      status,
      districtIds: districtFilters,
      destinationId: destinationFilter,
    },
  };
};

async function syncAndRecord(admin, tourPackageId, shop) {
  const staleSyncBefore = new Date(Date.now() - 10 * 60 * 1000);
  const claim = await prisma.tourPackage.updateMany({
    where: {
      id: tourPackageId,
      shop,
      OR: [
        { productSyncStatus: { not: "SYNCING" } },
        { productSyncAttemptedAt: null },
        { productSyncAttemptedAt: { lt: staleSyncBefore } },
      ],
    },
    data: {
      productSyncStatus: "SYNCING",
      productSyncError: null,
      productSyncAttemptedAt: new Date(),
    },
  });
  if (!claim.count) {
    return { busy: true };
  }

  try {
    const shopifyProductId = await syncShopifyTourPackage(admin, {
      id: tourPackageId,
      shop,
    });
    await prisma.tourPackage.updateMany({
      where: { id: tourPackageId, shop },
      data: {
        shopifyProductId,
        productSyncStatus: "SYNCED",
        productSyncError: null,
        productSyncAttemptedAt: new Date(),
      },
    });
    return { busy: false };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Shopify product synchronization failed unexpectedly.";
    await prisma.tourPackage.updateMany({
      where: { id: tourPackageId, shop },
      data: {
        productSyncStatus: "FAILED",
        productSyncError: message.slice(0, 2000),
        productSyncAttemptedAt: new Date(),
      },
    });
    return { busy: false, error: message };
  }
}

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");
  const tourPackageId = formData.get("tourPackageId");
  const url = new URL(request.url);

  if (intent === "delete") {
    if (typeof tourPackageId !== "string" || !tourPackageId) {
      return { error: "Select a tour package to delete." };
    }

    const tourPackage = await prisma.tourPackage.findFirst({
      where: { id: tourPackageId, shop: session.shop },
    });
    if (!tourPackage) {
      return { error: "Tour package not found." };
    }
    if (tourPackage.productSyncStatus === "SYNCING") {
      return {
        error:
          "Wait for the Shopify product sync to finish before deleting this package.",
      };
    }
    if (
      (await prisma.booking.count({
        where: { tourPackageId: tourPackage.id, shop: session.shop },
      })) > 0
    ) {
      return {
        error:
          "This tour package can't be deleted while it has bookings. Archive its Shopify product instead.",
      };
    }

    if (tourPackage.shopifyProductId) {
      try {
        await archiveShopifyTourProduct(admin, {
          id: tourPackage.id,
          shop: session.shop,
          productId: tourPackage.shopifyProductId,
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Shopify could not archive the linked product.";
        await prisma.tourPackage.updateMany({
          where: { id: tourPackage.id, shop: session.shop },
          data: {
            productSyncStatus: "FAILED",
            productSyncError: message.slice(0, 2000),
            productSyncAttemptedAt: new Date(),
          },
        });
        return {
          error: `The linked Shopify product could not be archived, so the tour package was not deleted. ${message}`,
        };
      }
    }

    const result = await prisma.tourPackage.deleteMany({
      where: { id: tourPackageId, shop: session.shop },
    });
    if (result.count === 0) {
      return { error: "Tour package not found." };
    }

    return redirect(`/app/tour-packages${url.search}`);
  }

  if (intent === "sync") {
    if (typeof tourPackageId !== "string" || !tourPackageId) {
      return { error: "Select a tour package to synchronize." };
    }
    const tourPackage = await prisma.tourPackage.findFirst({
      where: { id: tourPackageId, shop: session.shop },
      select: { id: true },
    });
    if (!tourPackage) {
      return { error: "Tour package not found." };
    }

    const result = await syncAndRecord(admin, tourPackage.id, session.shop);
    if (result.busy) {
      return { error: "This tour package is already syncing. Try again shortly." };
    }
    return redirect(`/app/tour-packages${url.search}`);
  }

  if (intent !== "create" && intent !== "update") {
    return { error: "Choose a valid tour package action." };
  }

  const name = formData.get("name");
  const description = formData.get("description");
  const price = formData.get("price");
  const originalPrice = formData.get("originalPrice");
  const rawDistrictIds = formData.getAll("districtIds");
  const rawDestinationIds = formData.getAll("destinationIds");
  if (
    rawDistrictIds.some((districtId) => typeof districtId !== "string") ||
    rawDestinationIds.some(
      (destinationId) => typeof destinationId !== "string",
    )
  ) {
    return { error: "Select valid districts and destinations." };
  }
  const districtIds = [
    ...new Set(rawDistrictIds.map((districtId) => districtId.trim())),
  ].filter(Boolean);
  const destinationIds = [
    ...new Set(
      rawDestinationIds.map((destinationId) => destinationId.trim()),
    ),
  ].filter(Boolean);
  const durationDays = formData.get("durationDays");
  const durationNights = formData.get("durationNights");
  const status = formData.get("status");
  const image = formData.get("image");

  if (typeof name !== "string" || !name.trim()) {
    return { error: "Package name is required." };
  }
  if (name.trim().length > 120) {
    return { error: "Package name must be 120 characters or fewer." };
  }
  if (typeof description !== "string" || description.length > 2000) {
    return { error: "Description must be 2,000 characters or fewer." };
  }
  if (!districtIds.length) {
    return { error: "Select at least one district for this package." };
  }
  if (!destinationIds.length) {
    return { error: "Select at least one destination for this package." };
  }
  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return { error: "Choose Active or Inactive for the package status." };
  }

  const parsedPrice = parseAmountInMinorUnits(price, "Price");
  if (parsedPrice.error) return { error: parsedPrice.error };

  let originalPriceInMinorUnits = null;
  if (originalPrice !== null && originalPrice !== "") {
    const parsedOriginalPrice = parseAmountInMinorUnits(
      originalPrice,
      "Original price",
    );
    if (parsedOriginalPrice.error) {
      return { error: parsedOriginalPrice.error };
    }
    originalPriceInMinorUnits = parsedOriginalPrice.value;
    if (originalPriceInMinorUnits < parsedPrice.value) {
      return { error: "Original price must be greater than or equal to price." };
    }
  }

  const parsedDays = parsePositiveInteger(durationDays, "Duration in days");
  if (parsedDays.error) return { error: parsedDays.error };
  const parsedNights = parsePositiveInteger(
    durationNights === null ? "" : durationNights,
    "Duration in nights",
    true,
  );
  if (parsedNights.error) return { error: parsedNights.error };

  const [selectedDistricts, selectedDestinations] = await Promise.all([
    prisma.district.findMany({
      where: { id: { in: districtIds }, shop: session.shop },
      select: { id: true },
    }),
    prisma.destination.findMany({
      where: { id: { in: destinationIds }, shop: session.shop },
      select: { id: true, districtId: true },
    }),
  ]);
  if (selectedDistricts.length !== districtIds.length) {
    return { error: "Select valid districts belonging to this shop." };
  }
  if (selectedDestinations.length !== destinationIds.length) {
    return { error: "Select valid destinations belonging to this shop." };
  }
  if (
    selectedDestinations.some(
      (destination) => !districtIds.includes(destination.districtId),
    )
  ) {
    return {
      error: "Every selected destination must belong to a selected district.",
    };
  }

  const file =
    image && typeof image !== "string" && image.size > 0 ? image : null;
  if (file && !IMAGE_TYPES.has(file.type)) {
    return { error: "Use a JPG, PNG, WebP, or GIF image." };
  }
  if (file && file.size > IMAGE_MAX_BYTES) {
    return { error: "Tour package images must be 5 MB or smaller." };
  }

  let existingTourPackage = null;
  if (intent === "update") {
    if (typeof tourPackageId !== "string" || !tourPackageId) {
      return { error: "Select a tour package to update." };
    }
    existingTourPackage = await prisma.tourPackage.findFirst({
      where: { id: tourPackageId, shop: session.shop },
    });
    if (!existingTourPackage) {
      return { error: "Tour package not found." };
    }
    if (existingTourPackage.productSyncStatus === "SYNCING") {
      return {
        error:
          "Wait for the Shopify product sync to finish before editing this package.",
      };
    }
  }

  let imageFileId = existingTourPackage?.imageFileId ?? null;
  if (file) {
    const uploadResult = await uploadTourPackageImage(admin, file, name.trim());
    if (uploadResult.error) {
      return { error: uploadResult.error };
    }
    imageFileId = uploadResult.imageFileId;
  }

  const packageData = {
    name: name.trim(),
    description: description.trim() || null,
    priceInMinorUnits: parsedPrice.value,
    originalPriceInMinorUnits,
    durationDays: parsedDays.value,
    durationNights: parsedNights.value,
    imageFileId,
    isActive: status === "ACTIVE",
  };
  let savedTourPackageId;

  if (intent === "create") {
    savedTourPackageId = await prisma.$transaction(async (transaction) => {
      const createdPackage = await transaction.tourPackage.create({
        data: { ...packageData, shop: session.shop },
      });
      await transaction.tourPackageDistrict.createMany({
        data: districtIds.map((districtId) => ({
          tourPackageId: createdPackage.id,
          shop: session.shop,
          districtId,
        })),
      });
      await transaction.tourPackageDestination.createMany({
        data: selectedDestinations.map((destination) => ({
          tourPackageId: createdPackage.id,
          shop: session.shop,
          districtId: destination.districtId,
          destinationId: destination.id,
        })),
      });
      return createdPackage.id;
    });
  } else {
    const updated = await prisma.$transaction(async (transaction) => {
      const result = await transaction.tourPackage.updateMany({
        where: { id: existingTourPackage.id, shop: session.shop },
        data: packageData,
      });
      if (result.count === 0) return false;

      await transaction.tourPackageDestination.deleteMany({
        where: { tourPackageId: existingTourPackage.id, shop: session.shop },
      });
      await transaction.tourPackageDistrict.deleteMany({
        where: { tourPackageId: existingTourPackage.id, shop: session.shop },
      });
      await transaction.tourPackageDistrict.createMany({
        data: districtIds.map((districtId) => ({
          tourPackageId: existingTourPackage.id,
          shop: session.shop,
          districtId,
        })),
      });
      await transaction.tourPackageDestination.createMany({
        data: selectedDestinations.map((destination) => ({
          tourPackageId: existingTourPackage.id,
          shop: session.shop,
          districtId: destination.districtId,
          destinationId: destination.id,
        })),
      });
      return true;
    });
    if (!updated) {
      return { error: "Tour package not found." };
    }
    savedTourPackageId = existingTourPackage.id;
  }

  const syncResult = await syncAndRecord(
    admin,
    savedTourPackageId,
    session.shop,
  );
  if (syncResult.busy) {
    return {
      error:
        "The tour package was saved, but its Shopify product is already syncing. Try syncing again shortly.",
    };
  }

  return redirect(`/app/tour-packages${url.search}`);
};

function formatAmount(minorUnits) {
  return (minorUnits / 100).toFixed(2);
}

export default function TourPackages() {
  const { tourPackages, districts, destinations, filters } = useLoaderData();
  const actionData = useActionData();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [formValues, setFormValues] = useState({
    name: "",
    description: "",
    price: "",
    originalPrice: "",
    districtIds: [],
    destinationIds: [],
    durationDays: "1",
    durationNights: "",
    status: "ACTIVE",
  });
  const [filterValues, setFilterValues] = useState({
    districtIds: filters.districtIds,
    destinationId: filters.destinationId,
  });

  useEffect(() => {
    setFilterValues({
      districtIds: filters.districtIds,
      destinationId: filters.destinationId,
    });
  }, [filters.districtIds, filters.destinationId]);

  const openCreateForm = () => {
    setEditing(null);
    setFormValues({
      name: "",
      description: "",
      price: "",
      originalPrice: "",
      districtIds: [],
      destinationIds: [],
      durationDays: "1",
      durationNights: "",
      status: "ACTIVE",
    });
    setFormOpen(true);
  };

  const openEditForm = (tourPackage) => {
    setEditing(tourPackage);
    setFormValues({
      name: tourPackage.name,
      description: tourPackage.description || "",
      price: formatAmount(tourPackage.priceInMinorUnits),
      originalPrice:
        tourPackage.originalPriceInMinorUnits == null
          ? ""
          : formatAmount(tourPackage.originalPriceInMinorUnits),
      districtIds: tourPackage.packageDistricts.map(({ district }) => district.id),
      destinationIds: tourPackage.packageDistricts.flatMap(({ destinations }) =>
        destinations.map(({ destination }) => destination.id),
      ),
      durationDays: String(tourPackage.durationDays),
      durationNights:
        tourPackage.durationNights == null
          ? ""
          : String(tourPackage.durationNights),
      status: tourPackage.isActive ? "ACTIVE" : "INACTIVE",
    });
    setFormOpen(true);
  };

  const closeForm = () => {
    setEditing(null);
    setFormOpen(false);
  };

  const updateFormField = (field) => (event) => {
    const target = event?.currentTarget;
    if (!target) return;

    const value = target.value;
    setFormValues((values) => ({
      ...values,
      [field]: value,
    }));
  };

  const updateFilterDistrict = (event) => {
    const selectedDistrictIds = event?.currentTarget?.values;
    if (!Array.isArray(selectedDistrictIds)) return;

    setFilterValues((values) => ({
      ...values,
      districtIds: selectedDistrictIds,
      destinationId: destinations.some(
        (destination) =>
          destination.id === values.destinationId &&
          selectedDistrictIds.includes(destination.districtId),
      )
        ? values.destinationId
        : "",
    }));
  };

  const updateFormDistricts = (event) => {
    const selectedDistrictIds = event?.currentTarget?.values;
    if (!Array.isArray(selectedDistrictIds)) return;

    setFormValues((values) => ({
      ...values,
      districtIds: selectedDistrictIds,
      destinationIds: values.destinationIds.filter((destinationId) =>
        destinations.some(
          (destination) =>
            destination.id === destinationId &&
            selectedDistrictIds.includes(destination.districtId),
        ),
      ),
    }));
  };

  const updateFormDestinations = (event) => {
    const selectedDestinationIds = event?.currentTarget?.values;
    if (!Array.isArray(selectedDestinationIds)) return;

    setFormValues((values) => ({
      ...values,
      destinationIds: selectedDestinationIds,
    }));
  };

  const updateFilterDestination = (event) => {
    const target = event?.currentTarget;
    if (!target) return;

    const destinationId = target.value;
    setFilterValues((values) => ({ ...values, destinationId }));
  };

  const formDestinations = destinations.filter(
    (destination) =>
      formValues.districtIds.includes(destination.districtId),
  );
  const filterDestinations = destinations.filter(
    (destination) =>
      !filterValues.districtIds.length ||
      filterValues.districtIds.includes(destination.districtId),
  );

  return (
    <s-page heading="Tour packages" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={openCreateForm}
        disabled={districts.length === 0 || destinations.length === 0}
      >
        Add Tour Package
      </s-button>

      <s-section heading="Tour package directory">
        <s-paragraph>
          Create travel experiences across districts and destinations, with
          duration and pricing.
        </s-paragraph>

        {actionData?.error && (
          <s-banner heading="Tour package action failed" tone="critical">
            {actionData.error}
          </s-banner>
        )}

        {(!districts.length || !destinations.length) && (
          <s-banner heading="Add a district and destination first" tone="info">
            Tour packages need an existing district and destination. Create
            those records before adding packages.
          </s-banner>
        )}

        <Form method="get" role="search">
          <s-grid
            gridTemplateColumns="minmax(200px, 1fr) minmax(150px, 190px) minmax(170px, 220px) minmax(150px, 190px) auto auto"
            gap="base"
            alignItems="end"
          >
            <s-text-field
              label="Search packages"
              labelAccessibilityVisibility="exclusive"
              name="q"
              placeholder="Search by name or description"
              value={filters.query}
            />
            <s-choice-list
              label="Districts"
              name="districtFilterPicker"
              multiple
              values={filterValues.districtIds}
              onChange={updateFilterDistrict}
            >
              {districts.map((district) => (
                <s-choice key={district.id} value={district.id}>
                  {district.name}
                </s-choice>
              ))}
            </s-choice-list>
            {filterValues.districtIds.map((districtId) => (
              <input
                key={districtId}
                type="hidden"
                name="districtIds"
                value={districtId}
              />
            ))}
            <s-select
              label="Destination"
              name="destinationId"
              value={filterValues.destinationId}
              onChange={updateFilterDestination}
            >
              <s-option value="">All destinations</s-option>
              {filterDestinations.map((destination) => (
                <s-option key={destination.id} value={destination.id}>
                  {destination.name}
                </s-option>
              ))}
            </s-select>
            <s-select label="Status" name="status" value={filters.status}>
              <s-option value="">All statuses</s-option>
              <s-option value="ACTIVE">Active</s-option>
              <s-option value="INACTIVE">Inactive</s-option>
            </s-select>
            <s-button type="submit">Search</s-button>
            <s-link href="/app/tour-packages">Clear</s-link>
          </s-grid>
        </Form>

        {formOpen && (
          <s-section
            heading={editing ? "Edit tour package" : "Add tour package"}
            padding="base"
          >
            <Form method="post" encType="multipart/form-data">
              <input
                type="hidden"
                name="intent"
                value={editing ? "update" : "create"}
              />
              {editing && (
                <input
                  type="hidden"
                  name="tourPackageId"
                  value={editing.id}
                />
              )}
              <s-stack direction="block" gap="base">
                <s-text-field
                  label="Package name"
                  name="name"
                  value={formValues.name}
                  onChange={updateFormField("name")}
                  maxLength={120}
                  required
                />
                <s-text-area
                  label="Description"
                  name="description"
                  value={formValues.description}
                  onChange={updateFormField("description")}
                  rows={4}
                  maxLength={2000}
                />
                <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                  <s-number-field
                    label="Price (shop currency)"
                    name="price"
                    value={formValues.price}
                    min={0}
                    step={0.01}
                    inputMode="decimal"
                    onChange={updateFormField("price")}
                    required
                  />
                  <s-number-field
                    label="Original price (optional)"
                    name="originalPrice"
                    value={formValues.originalPrice}
                    min={0}
                    step={0.01}
                    inputMode="decimal"
                    onChange={updateFormField("originalPrice")}
                  />
                </s-grid>
                <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                  <s-choice-list
                    label="Districts"
                    name="districtPicker"
                    values={formValues.districtIds}
                    multiple
                    onChange={updateFormDistricts}
                  >
                    {districts.map((district) => (
                      <s-choice key={district.id} value={district.id}>
                        {district.name}
                        {district.isActive ? "" : " (Inactive)"}
                      </s-choice>
                    ))}
                  </s-choice-list>
                  {formValues.districtIds.map((districtId) => (
                    <input
                      key={districtId}
                      type="hidden"
                      name="districtIds"
                      value={districtId}
                    />
                  ))}
                  <s-choice-list
                    label="Destinations"
                    name="destinationPicker"
                    values={formValues.destinationIds}
                    multiple
                    onChange={updateFormDestinations}
                    disabled={!formValues.districtIds.length}
                  >
                    {formDestinations.map((destination) => (
                      <s-choice key={destination.id} value={destination.id}>
                        {destination.name}
                        {destination.isActive ? "" : " (Inactive)"}
                      </s-choice>
                    ))}
                  </s-choice-list>
                  {formValues.destinationIds.map((destinationId) => (
                    <input
                      key={destinationId}
                      type="hidden"
                      name="destinationIds"
                      value={destinationId}
                    />
                  ))}
                </s-grid>
                <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="base">
                  <s-number-field
                    label="Duration in days"
                    name="durationDays"
                    value={formValues.durationDays}
                    min={1}
                    step={1}
                    inputMode="numeric"
                    onChange={updateFormField("durationDays")}
                    required
                  />
                  <s-number-field
                    label="Duration in nights (optional)"
                    name="durationNights"
                    value={formValues.durationNights}
                    min={0}
                    step={1}
                    inputMode="numeric"
                    onChange={updateFormField("durationNights")}
                  />
                  <s-select
                    label="Status"
                    name="status"
                    value={formValues.status}
                    onChange={updateFormField("status")}
                  >
                    <s-option value="ACTIVE">Active</s-option>
                    <s-option value="INACTIVE">Inactive</s-option>
                  </s-select>
                </s-grid>
                {editing?.imageUrl && (
                  <s-stack direction="inline" gap="base" alignItems="center">
                    <s-thumbnail
                      src={editing.imageUrl}
                      alt={`${editing.name} tour package`}
                      size="large"
                    />
                    <s-paragraph>
                      Current image. Choose a new image below to replace it.
                    </s-paragraph>
                  </s-stack>
                )}
                <s-drop-zone
                  label="Package image (JPG, PNG, WebP, or GIF; up to 5 MB)"
                  name="image"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                />
                <s-stack direction="inline" gap="base">
                  <s-button type="submit" variant="primary">
                    {editing ? "Save changes" : "Create tour package"}
                  </s-button>
                  <s-button type="button" onClick={closeForm}>
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            </Form>
          </s-section>
        )}

        {tourPackages.length ? (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header listSlot="primary">Package</s-table-header>
              <s-table-header listSlot="labeled">Price</s-table-header>
              <s-table-header listSlot="labeled">District</s-table-header>
              <s-table-header listSlot="labeled">Destination</s-table-header>
              <s-table-header listSlot="labeled">Duration</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Shopify product</s-table-header>
              <s-table-header listSlot="labeled">Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {tourPackages.map((tourPackage) => (
                <s-table-row key={tourPackage.id}>
                  <s-table-cell>
                    <s-stack direction="inline" gap="base" alignItems="center">
                      {tourPackage.imageUrl && (
                        <s-thumbnail
                          src={tourPackage.imageUrl}
                          alt={`${tourPackage.name} tour package`}
                          size="small"
                        />
                      )}
                      <s-text type="strong">{tourPackage.name}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="block" gap="small">
                      <s-text>{formatAmount(tourPackage.priceInMinorUnits)}</s-text>
                      {tourPackage.originalPriceInMinorUnits != null && (
                        <s-text color="subdued">
                          Original{" "}
                          {formatAmount(tourPackage.originalPriceInMinorUnits)}
                        </s-text>
                      )}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    {tourPackage.districtNames.join(", ")}
                  </s-table-cell>
                  <s-table-cell>
                    {tourPackage.destinationNames.join(", ")}
                  </s-table-cell>
                  <s-table-cell>
                    {tourPackage.durationDays}{" "}
                    {tourPackage.durationDays === 1 ? "day" : "days"}
                    {tourPackage.durationNights != null &&
                      ` / ${tourPackage.durationNights} ${
                        tourPackage.durationNights === 1 ? "night" : "nights"
                      }`}
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge
                      tone={tourPackage.isActive ? "success" : "warning"}
                    >
                      {tourPackage.isActive ? "Active" : "Inactive"}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="block" gap="small">
                      <s-badge
                        tone={
                          tourPackage.productSyncStatus === "SYNCED"
                            ? "success"
                            : tourPackage.productSyncStatus === "FAILED"
                              ? "critical"
                              : "attention"
                        }
                      >
                        {tourPackage.productSyncStatus === "SYNCED"
                          ? "Synced"
                          : tourPackage.productSyncStatus === "FAILED"
                            ? "Sync failed"
                            : tourPackage.productSyncStatus === "SYNCING"
                              ? "Syncing"
                              : "Not synced"}
                      </s-badge>
                      {tourPackage.productUrl && (
                        <s-link href={tourPackage.productUrl} target="_blank">
                          View product
                        </s-link>
                      )}
                      {tourPackage.productSyncError && (
                        <s-text color="critical">
                          {tourPackage.productSyncError}
                        </s-text>
                      )}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="base">
                      <s-button
                        type="button"
                        variant="tertiary"
                        onClick={() => openEditForm(tourPackage)}
                      >
                        Edit
                      </s-button>
                      <Form method="post">
                        <input type="hidden" name="intent" value="sync" />
                        <input
                          type="hidden"
                          name="tourPackageId"
                          value={tourPackage.id}
                        />
                        <s-button
                          type="submit"
                          variant="tertiary"
                          disabled={
                            tourPackage.productSyncStatus === "SYNCING" &&
                            Date.now() -
                              new Date(
                                tourPackage.productSyncAttemptedAt,
                              ).getTime() <
                              10 * 60 * 1000
                          }
                        >
                          {tourPackage.productSyncStatus === "SYNCED"
                            ? "Sync now"
                            : tourPackage.shopifyProductId
                              ? "Retry sync"
                              : "Create product"}
                        </s-button>
                      </Form>
                      <Form method="post">
                        <input type="hidden" name="intent" value="delete" />
                        <input
                          type="hidden"
                          name="tourPackageId"
                          value={tourPackage.id}
                        />
                        <s-button
                          type="submit"
                          tone="critical"
                          onClick={(event) => {
                            if (
                              !window.confirm(
                                `Delete the tour package "${tourPackage.name}"? Its linked Shopify product will be archived, not permanently deleted.`,
                              )
                            ) {
                              event.preventDefault();
                            }
                          }}
                        >
                          Delete
                        </s-button>
                      </Form>
                    </s-stack>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-banner heading="No tour packages found" tone="info">
            {filters.query ||
            filters.status ||
            filters.districtIds.length ||
            filters.destinationId
              ? "Try changing or clearing your filters."
              : "Add your first tour package to start offering travel experiences."}
          </s-banner>
        )}
      </s-section>
    </s-page>
  );
}
