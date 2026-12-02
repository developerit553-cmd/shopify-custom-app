import prisma from "./db.server.js";

const SHOP_CURRENCY = `#graphql
  query TourPackageShopCurrency {
    shop {
      currencyCode
    }
  }
`;

const ONLINE_STORE_PUBLICATION = `#graphql
  query TourPackageOnlineStorePublication {
    publications(first: 100) {
      nodes {
        id
        name
      }
    }
  }
`;

const LOAD_PACKAGE_IMAGE = `#graphql
  query TourPackageProductImage($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on MediaImage {
        id
        fileStatus
        image {
          url
        }
      }
    }
  }
`;

const PRODUCT_FIELDS = `
  id
  handle
  status
  tags
  tourPackageId: metafield(namespace: "$app", key: "tour_package_id") {
    value
  }
  variants(first: 10) {
    nodes {
      id
    }
  }
  media(first: 100) {
    nodes {
      id
      alt
      status
      mediaContentType
      ... on MediaImage {
        image {
          url
        }
      }
    }
  }
`;

const LOAD_PRODUCT = `#graphql
  query TourPackageProduct($id: ID!) {
    product(id: $id) {
      ${PRODUCT_FIELDS}
    }
  }
`;

const FIND_PRODUCT_BY_HANDLE = `#graphql
  query FindTourPackageProduct($query: String!) {
    products(first: 2, query: $query) {
      nodes {
        ${PRODUCT_FIELDS}
      }
    }
  }
`;

const PRODUCT_PUBLICATION_STATE = `#graphql
  query TourPackageProductPublication($id: ID!, $publicationId: ID!) {
    product(id: $id) {
      id
      publishedOnPublication(publicationId: $publicationId)
    }
  }
`;

const CREATE_PRODUCT = `#graphql
  mutation CreateTourPackageProduct(
    $product: ProductCreateInput!
    $media: [CreateMediaInput!]
  ) {
    productCreate(product: $product, media: $media) {
      product {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const UPDATE_PRODUCT = `#graphql
  mutation UpdateTourPackageProduct(
    $product: ProductUpdateInput!
    $media: [CreateMediaInput!]
  ) {
    productUpdate(product: $product, media: $media) {
      product {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const UPDATE_VARIANT = `#graphql
  mutation UpdateTourPackageVariant(
    $productId: ID!
    $variants: [ProductVariantsBulkInput!]!
  ) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const SET_METAFIELDS = `#graphql
  mutation SetTourPackageMetafields($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const DELETE_METAFIELDS = `#graphql
  mutation DeleteTourPackageMetafields(
    $metafields: [MetafieldIdentifierInput!]!
  ) {
    metafieldsDelete(metafields: $metafields) {
      userErrors {
        field
        message
      }
    }
  }
`;

const PUBLISH_PRODUCT = `#graphql
  mutation PublishTourPackageProduct($id: ID!, $publicationId: ID!) {
    publishablePublish(
      id: $id
      input: [{ publicationId: $publicationId }]
    ) {
      userErrors {
        field
        message
      }
    }
  }
`;

const UNPUBLISH_PRODUCT = `#graphql
  mutation UnpublishTourPackageProduct($id: ID!, $publicationId: ID!) {
    publishableUnpublish(
      id: $id
      input: [{ publicationId: $publicationId }]
    ) {
      userErrors {
        field
        message
      }
    }
  }
`;

function packageHandle(id) {
  return `tour-package-${id.toLowerCase()}`;
}

function packageIdentityTag(id) {
  return `travel-tour-package-id:${id}`;
}

function packageImageAlt(id) {
  return `Travel tour package ${id}`;
}

function toShopifyPrice(minorUnits) {
  return (minorUnits / 100).toFixed(2);
}

function escapeDescription(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replace(/\r\n?|\n/g, "<br>");
}

function packageLocations(tourPackage) {
  const districts = tourPackage.districts.map(({ district }) => district);
  const destinations = tourPackage.districts.flatMap(
    ({ destinations: packageDestinations }) =>
      packageDestinations.map(({ destination }) => destination),
  );

  return { districts, destinations };
}

function packageMetafields(tourPackage, currencyCode) {
  const { districts, destinations } = packageLocations(tourPackage);
  const values = [
    {
      key: "tour_package_id",
      type: "single_line_text_field",
      value: tourPackage.id,
    },
    {
      key: "tour_package_district_ids",
      type: "list.single_line_text_field",
      value: JSON.stringify(districts.map(({ id }) => id)),
    },
    {
      key: "tour_package_district_names",
      type: "list.single_line_text_field",
      value: JSON.stringify(districts.map(({ name }) => name)),
    },
    {
      key: "tour_package_destination_ids",
      type: "list.single_line_text_field",
      value: JSON.stringify(destinations.map(({ id }) => id)),
    },
    {
      key: "tour_package_destination_names",
      type: "list.single_line_text_field",
      value: JSON.stringify(destinations.map(({ name }) => name)),
    },
    {
      key: "tour_duration_days",
      type: "number_integer",
      value: String(tourPackage.durationDays),
    },
  ];

  if (tourPackage.durationNights !== null) {
    values.push({
      key: "tour_duration_nights",
      type: "number_integer",
      value: String(tourPackage.durationNights),
    });
  }

  if (tourPackage.originalPriceInMinorUnits !== null) {
    values.push({
      key: "tour_original_price",
      type: "money",
      value: JSON.stringify({
        amount: toShopifyPrice(tourPackage.originalPriceInMinorUnits),
        currency_code: currencyCode,
      }),
    });
  }

  return values;
}

async function graphqlData(admin, query, variables = {}) {
  const response = await admin.graphql(query, { variables });
  const result = await response.json();

  if (!response.ok || result.errors?.length) {
    const messages = result.errors?.map(({ message }) => message).join("; ");
    throw new Error(messages || "Shopify could not complete product sync.");
  }

  return result.data;
}

function throwUserErrors(payload, operation, additionalErrors = []) {
  const errors = [...(payload?.userErrors ?? []), ...additionalErrors];
  if (errors.length) {
    throw new Error(
      `${operation}: ${errors.map(({ message }) => message).join("; ")}`,
    );
  }
}

function shopifyCurrency(data) {
  if (!data.shop?.currencyCode) {
    throw new Error("Shopify did not return the shop currency.");
  }

  return data.shop.currencyCode;
}

async function loadShopifyCurrency(admin) {
  return shopifyCurrency(await graphqlData(admin, SHOP_CURRENCY));
}

async function loadOnlineStorePublication(admin) {
  const data = await graphqlData(admin, ONLINE_STORE_PUBLICATION);
  return (
    data.publications?.nodes?.find(
      ({ name }) => name.trim().toLowerCase() === "online store",
    ) ?? null
  );
}

async function loadProduct(admin, id) {
  const data = await graphqlData(admin, LOAD_PRODUCT, { id });
  return data.product;
}

async function findProductByHandle(admin, id) {
  const data = await graphqlData(admin, FIND_PRODUCT_BY_HANDLE, {
    query: `handle:${packageHandle(id)}`,
  });
  const products = data.products.nodes;

  if (products.length > 1) {
    throw new Error("Multiple Shopify products use this tour package handle.");
  }

  return products[0] ?? null;
}

function assertProductIdentity(product, tourPackage, foundByHandle) {
  const marker = packageIdentityTag(tourPackage.id);
  const metafieldValue = product.tourPackageId?.value;

  if (metafieldValue && metafieldValue !== tourPackage.id) {
    throw new Error("The linked Shopify product belongs to another package.");
  }

  if (
    foundByHandle &&
    metafieldValue !== tourPackage.id &&
    !product.tags.includes(marker)
  ) {
    throw new Error(
      "A Shopify product already uses this package handle but is not linked to this package.",
    );
  }
}

async function loadImageUrl(admin, imageFileId) {
  if (!imageFileId) return null;

  const data = await graphqlData(admin, LOAD_PACKAGE_IMAGE, {
    ids: [imageFileId],
  });
  const image = data.nodes.find((node) => node?.id === imageFileId);

  if (!image?.image?.url) {
    throw new Error(
      "The Shopify Files image is not ready. Retry product synchronization shortly.",
    );
  }

  return image.image.url;
}

async function createProduct(admin, tourPackage, imageUrl) {
  const media = imageUrl
    ? [
        {
          originalSource: imageUrl,
          mediaContentType: "IMAGE",
          alt: packageImageAlt(tourPackage.id),
        },
      ]
    : [];
  const data = await graphqlData(admin, CREATE_PRODUCT, {
    product: {
      title: tourPackage.name,
      descriptionHtml: escapeDescription(tourPackage.description ?? ""),
      handle: packageHandle(tourPackage.id),
      productType: "Tour Package",
      tags: [packageIdentityTag(tourPackage.id)],
      status: "DRAFT",
    },
    media,
  });
  const payload = data.productCreate;
  throwUserErrors(payload, "Shopify product creation failed");

  if (!payload.product?.id) {
    throw new Error("Shopify did not return the created product ID.");
  }

  return payload.product;
}

async function persistProductId(db, id, shop, productId) {
  const result = await db.tourPackage.updateMany({
    where: { id, shop },
    data: { shopifyProductId: productId },
  });

  if (!result.count) {
    throw new Error("Tour package not found while saving its Shopify product.");
  }
}

async function updateProduct(admin, id, fields, media = []) {
  const data = await graphqlData(admin, UPDATE_PRODUCT, {
    product: { id, ...fields },
    media,
  });
  throwUserErrors(data.productUpdate, "Shopify product update failed");

  if (!data.productUpdate.product?.id) {
    throw new Error("Shopify did not return the updated product.");
  }
}

async function syncProductImage(admin, productId, tourPackage, imageUrl) {
  if (!imageUrl) return;

  const imageAlt = packageImageAlt(tourPackage.id);
  let product = await loadProduct(admin, productId);
  let packageImages = product.media.nodes.filter(
    (media) =>
      media.mediaContentType === "IMAGE" && media.alt === imageAlt,
  );
  let matchingImage = packageImages.find(
    (media) => media.status === "READY" && media.image?.url === imageUrl,
  );

  const failedImageIds = packageImages
    .filter((media) => media.status === "FAILED")
    .map(({ id }) => id);
  if (!matchingImage && failedImageIds.length) {
    const data = await graphqlData(
      admin,
      `#graphql
        mutation DeleteFailedTourPackageImages(
          $productId: ID!
          $mediaIds: [ID!]!
        ) {
          productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
            deletedMediaIds
            userErrors {
              field
              message
            }
            mediaUserErrors {
              field
              message
            }
          }
        }
      `,
      { productId, mediaIds: failedImageIds },
    );
    throwUserErrors(
      data.productDeleteMedia,
      "Failed package image cleanup failed",
      data.productDeleteMedia.mediaUserErrors,
    );
    product = await loadProduct(admin, productId);
    packageImages = product.media.nodes.filter(
      (media) =>
        media.mediaContentType === "IMAGE" && media.alt === imageAlt,
    );
  }

  if (!matchingImage) {
    const processingImage = packageImages.find(
      (media) => media.status !== "READY",
    );
    if (processingImage) {
      throw new Error(
        "Shopify is still processing the package image. Retry synchronization shortly.",
      );
    }

    await updateProduct(
      admin,
      productId,
      {},
      [
        {
          originalSource: imageUrl,
          mediaContentType: "IMAGE",
          alt: imageAlt,
        },
      ],
    );
    product = await loadProduct(admin, productId);
    packageImages = product.media.nodes.filter(
      (media) =>
        media.mediaContentType === "IMAGE" && media.alt === imageAlt,
    );
    matchingImage = packageImages.find(
      (media) => media.status === "READY" && media.image?.url === imageUrl,
    );

    if (!matchingImage) {
      throw new Error(
        "Shopify is still processing the package image. Retry synchronization shortly.",
      );
    }
  }

  const staleMediaIds = packageImages
    .filter((media) => media.id !== matchingImage.id)
    .map(({ id }) => id);

  if (staleMediaIds.length) {
    const data = await graphqlData(
      admin,
      `#graphql
        mutation DeleteStaleTourPackageImages(
          $productId: ID!
          $mediaIds: [ID!]!
        ) {
          productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
            deletedMediaIds
            userErrors {
              field
              message
            }
            mediaUserErrors {
              field
              message
            }
          }
        }
      `,
      { productId, mediaIds: staleMediaIds },
    );
    throwUserErrors(
      data.productDeleteMedia,
      "Old package image removal failed",
      data.productDeleteMedia.mediaUserErrors,
    );
  }
}

async function updateVariant(admin, product, tourPackage) {
  const variant = product.variants.nodes[0];
  if (!variant?.id) {
    throw new Error("The Shopify product has no variant to synchronize.");
  }

  const data = await graphqlData(admin, UPDATE_VARIANT, {
    productId: product.id,
    variants: [
      {
        id: variant.id,
        price: toShopifyPrice(tourPackage.priceInMinorUnits),
        compareAtPrice:
          tourPackage.originalPriceInMinorUnits === null
            ? null
            : toShopifyPrice(tourPackage.originalPriceInMinorUnits),
        inventoryItem: {
          requiresShipping: false,
          tracked: false,
        },
      },
    ],
  });
  throwUserErrors(
    data.productVariantsBulkUpdate,
    "Shopify variant update failed",
  );
}

async function updateProductMetafields(
  admin,
  productId,
  tourPackage,
  currencyCode,
) {
  const metafields = packageMetafields(tourPackage, currencyCode).map(
    (metafield) => ({
      ownerId: productId,
      ...metafield,
    }),
  );
  const data = await graphqlData(admin, SET_METAFIELDS, { metafields });
  throwUserErrors(data.metafieldsSet, "Shopify metafield update failed");

  const optionalKeys = [];
  if (tourPackage.durationNights === null) {
    optionalKeys.push("tour_duration_nights");
  }
  if (tourPackage.originalPriceInMinorUnits === null) {
    optionalKeys.push("tour_original_price");
  }

  if (optionalKeys.length) {
    const deleted = await graphqlData(admin, DELETE_METAFIELDS, {
      metafields: optionalKeys.map((key) => ({
        ownerId: productId,
        namespace: "$app",
        key,
      })),
    });
    throwUserErrors(
      deleted.metafieldsDelete,
      "Optional Shopify metafield cleanup failed",
    );
  }
}

async function productIsPublished(admin, productId, publicationId) {
  const data = await graphqlData(admin, PRODUCT_PUBLICATION_STATE, {
    id: productId,
    publicationId,
  });
  return data.product?.publishedOnPublication === true;
}

async function publishProduct(admin, productId, publicationId) {
  const data = await graphqlData(admin, PUBLISH_PRODUCT, {
    id: productId,
    publicationId,
  });
  throwUserErrors(data.publishablePublish, "Product publishing failed");
}

async function unpublishProduct(admin, productId, publicationId) {
  const data = await graphqlData(admin, UNPUBLISH_PRODUCT, {
    id: productId,
    publicationId,
  });
  throwUserErrors(data.publishableUnpublish, "Product unpublishing failed");
}

async function loadTourPackage(db, id, shop) {
  const tourPackage = await db.tourPackage.findFirst({
    where: { id, shop },
    include: {
      districts: {
        where: { shop },
        include: {
          district: {
            select: {
              id: true,
              name: true,
            },
          },
          destinations: {
            where: { shop },
            include: {
              destination: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!tourPackage) {
    throw new Error("Tour package not found for this Shopify shop.");
  }

  return tourPackage;
}

export async function syncShopifyTourPackage(
  admin,
  { id, shop, db = prisma },
) {
  const tourPackage = await loadTourPackage(db, id, shop);
  const marker = packageIdentityTag(tourPackage.id);
  let product = tourPackage.shopifyProductId
    ? await loadProduct(admin, tourPackage.shopifyProductId)
    : null;
  let foundByHandle = false;

  if (!product) {
    product = await findProductByHandle(admin, tourPackage.id);
    foundByHandle = Boolean(product);
    if (product) {
      assertProductIdentity(product, tourPackage, true);
    }
  } else {
    assertProductIdentity(product, tourPackage, false);
  }

  if (!product) {
    try {
      product = await createProduct(admin, tourPackage, null);
    } catch (error) {
      const recovered = await findProductByHandle(admin, tourPackage.id);
      if (!recovered) throw error;
      assertProductIdentity(recovered, tourPackage, true);
      product = recovered;
      foundByHandle = true;
    }
  }

  product = await loadProduct(admin, product.id);
  if (!product) {
    throw new Error("The Shopify product could not be loaded for synchronization.");
  }

  if (foundByHandle || product.id !== tourPackage.shopifyProductId) {
    await persistProductId(db, tourPackage.id, shop, product.id);
  }

  await updateProduct(admin, product.id, { status: "DRAFT" });
  const currencyCode = await loadShopifyCurrency(admin);
  const imageUrl = await loadImageUrl(admin, tourPackage.imageFileId);

  const hadIdentityTag = product.tags.includes(marker);
  const productTags = hadIdentityTag
    ? product.tags
    : [...product.tags, marker];

  await updateProduct(admin, product.id, {
    title: tourPackage.name,
    descriptionHtml: escapeDescription(tourPackage.description ?? ""),
    handle: packageHandle(tourPackage.id),
    tags: productTags,
    status: "DRAFT",
  });

  const currentProduct = await loadProduct(admin, product.id);
  await updateVariant(admin, currentProduct, tourPackage);
  await syncProductImage(admin, product.id, tourPackage, imageUrl);
  await updateProductMetafields(
    admin,
    product.id,
    tourPackage,
    currencyCode,
  );

  if (tourPackage.isActive) {
    const publication = await loadOnlineStorePublication(admin);
    if (!publication) {
      throw new Error(
        "The Online Store publication is unavailable, so this product cannot be published.",
      );
    }
    await updateProduct(admin, product.id, { status: "ACTIVE" });
    if (!(await productIsPublished(admin, product.id, publication.id))) {
      await publishProduct(admin, product.id, publication.id);
    }
  } else {
    const publication = await loadOnlineStorePublication(admin);
    if (
      publication &&
      (await productIsPublished(admin, product.id, publication.id))
    ) {
      await unpublishProduct(admin, product.id, publication.id);
    }
  }

  return product.id;
}

export async function archiveShopifyTourProduct(
  admin,
  { id, shop, productId, db = prisma },
) {
  const tourPackage = await db.tourPackage.findFirst({
    where: { id, shop },
    select: { id: true },
  });
  if (!tourPackage) {
    throw new Error("Tour package not found for this Shopify shop.");
  }

  const product = await loadProduct(admin, productId);
  if (!product) return;
  assertProductIdentity(product, tourPackage, false);

  await updateProduct(admin, productId, { status: "ARCHIVED" });

  const publication = await loadOnlineStorePublication(admin);
  if (
    publication &&
    (await productIsPublished(admin, productId, publication.id))
  ) {
    await unpublishProduct(admin, productId, publication.id);
  }
}
