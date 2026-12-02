import assert from "node:assert/strict";
import test from "node:test";
import {
  archiveShopifyTourProduct,
  syncShopifyTourPackage,
} from "../app/shopify-tour-product.server.js";

const SHOP = "travel-test.myshopify.com";
const PACKAGE_ID = "tour-package-test";
const PRODUCT_ID = "gid://shopify/Product/123";
const VARIANT_ID = "gid://shopify/ProductVariant/456";
const PUBLICATION_ID = "gid://shopify/Publication/789";

function createFixture() {
  const tourPackage = {
    id: PACKAGE_ID,
    shop: SHOP,
    name: "Coastal escape",
    description: "A <safe> trip\nwith two locations.",
    priceInMinorUnits: 12500,
    originalPriceInMinorUnits: 15000,
    durationDays: 3,
    durationNights: 2,
    imageFileId: "gid://shopify/MediaImage/file-1",
    isActive: true,
    shopifyProductId: null,
    districts: [
      {
        district: { id: "district-1", name: "North Coast" },
        destinations: [
          {
            destination: {
              id: "destination-1",
              name: "Blue Bay",
            },
          },
        ],
      },
      {
        district: { id: "district-2", name: "South Coast" },
        destinations: [
          {
            destination: {
              id: "destination-2",
              name: "Coral Point",
            },
          },
        ],
      },
    ],
  };
  const state = {
    product: null,
    productCreates: 0,
    variantInputs: [],
    metafieldSets: [],
    metafieldDeletes: [],
    productUpdates: [],
    publicationLookups: 0,
    published: false,
    nextMediaId: 1,
    fileUrls: {
      "gid://shopify/MediaImage/file-1":
        "https://cdn.shopify.com/files/package-image-1.jpg",
      "gid://shopify/MediaImage/file-2":
        "https://cdn.shopify.com/files/package-image-2.jpg",
    },
  };
  const db = {
    tourPackage: {
      async findFirst() {
        return structuredClone(tourPackage);
      },
      async updateMany({ data }) {
        Object.assign(tourPackage, data);
        return { count: 1 };
      },
    },
  };
  const admin = {
    async graphql(query, { variables }) {
      let data;
      if (query.includes("query TourPackageShopCurrency")) {
        data = { shop: { currencyCode: "USD" } };
      } else if (query.includes("query TourPackageOnlineStorePublication")) {
        state.publicationLookups += 1;
        data = {
          publications: {
            nodes: [{ id: PUBLICATION_ID, name: "Online Store" }],
          },
        };
      } else if (query.includes("query TourPackageProductPublication")) {
        data = {
          product: {
            id: PRODUCT_ID,
            publishedOnPublication: state.published,
          },
        };
      } else if (query.includes("query TourPackageProductImage")) {
        data = {
          nodes: variables.ids.map((id) => ({
            id,
            fileStatus: "READY",
            image: { url: state.fileUrls[id] },
          })),
        };
      } else if (query.includes("query FindTourPackageProduct")) {
        data = {
          products: {
            nodes:
              state.product?.handle ===
              `tour-package-${PACKAGE_ID.toLowerCase()}`
                ? [structuredClone(state.product)]
                : [],
          },
        };
      } else if (query.includes("query TourPackageProduct(")) {
        data = {
          product:
            variables.id === state.product?.id
              ? structuredClone(state.product)
              : null,
        };
      } else if (query.includes("mutation CreateTourPackageProduct")) {
        state.productCreates += 1;
        state.product = {
          id: PRODUCT_ID,
          handle: variables.product.handle,
          status: variables.product.status,
          tags: variables.product.tags,
          tourPackageId: null,
          variants: { nodes: [{ id: VARIANT_ID }] },
          media: {
            nodes: variables.media.map((media) => ({
              id: `gid://shopify/MediaImage/${state.nextMediaId++}`,
              alt: media.alt,
              status: "READY",
              mediaContentType: media.mediaContentType,
              image: { url: media.originalSource },
            })),
          },
        };
        data = { productCreate: { product: { id: PRODUCT_ID }, userErrors: [] } };
      } else if (query.includes("mutation UpdateTourPackageProduct")) {
        state.productUpdates.push(variables.product);
        Object.assign(state.product, variables.product);
        state.product.media.nodes.push(
          ...variables.media.map((media) => ({
            id: `gid://shopify/MediaImage/${state.nextMediaId++}`,
            alt: media.alt,
            status: "READY",
            mediaContentType: media.mediaContentType,
            image: { url: media.originalSource },
          })),
        );
        data = {
          productUpdate: {
            product: { id: PRODUCT_ID },
            userErrors: [],
            mediaUserErrors: [],
          },
        };
      } else if (query.includes("mutation DeleteStaleTourPackageImages")) {
        const ids = new Set(variables.mediaIds);
        state.product.media.nodes = state.product.media.nodes.filter(
          ({ id }) => !ids.has(id),
        );
        data = {
          productDeleteMedia: {
            deletedMediaIds: variables.mediaIds,
            userErrors: [],
            mediaUserErrors: [],
          },
        };
      } else if (query.includes("mutation UpdateTourPackageVariant")) {
        state.variantInputs.push(variables.variants[0]);
        data = {
          productVariantsBulkUpdate: {
            productVariants: [{ id: VARIANT_ID }],
            userErrors: [],
          },
        };
      } else if (query.includes("mutation SetTourPackageMetafields")) {
        state.metafieldSets.push(variables.metafields);
        const identity = variables.metafields.find(
          ({ key }) => key === "tour_package_id",
        );
        state.product.tourPackageId = { value: identity.value };
        data = { metafieldsSet: { metafields: [], userErrors: [] } };
      } else if (query.includes("mutation DeleteTourPackageMetafields")) {
        state.metafieldDeletes.push(variables.metafields);
        data = { metafieldsDelete: { userErrors: [] } };
      } else if (query.includes("mutation PublishTourPackageProduct")) {
        state.published = true;
        data = { publishablePublish: { userErrors: [] } };
      } else if (query.includes("mutation UnpublishTourPackageProduct")) {
        state.published = false;
        data = { publishableUnpublish: { userErrors: [] } };
      } else {
        throw new Error(`Unexpected GraphQL operation: ${query}`);
      }

      return new Response(JSON.stringify({ data }), {
        headers: { "Content-Type": "application/json" },
      });
    },
  };

  return { admin, db, state, tourPackage };
}

test("creates and updates one shop-scoped product with package metafields", async () => {
  const { admin, db, state, tourPackage } = createFixture();

  const productId = await syncShopifyTourPackage(admin, {
    id: PACKAGE_ID,
    shop: SHOP,
    db,
  });

  assert.equal(productId, PRODUCT_ID);
  assert.equal(tourPackage.shopifyProductId, PRODUCT_ID);
  assert.equal(state.productCreates, 1);
  assert.equal(state.product.title, tourPackage.name);
  assert.equal(
    state.product.descriptionHtml,
    "A &lt;safe&gt; trip<br>with two locations.",
  );
  assert.equal(state.product.status, "ACTIVE");
  assert.equal(state.published, true);
  assert.equal(
    state.product.media.nodes[0].image.url,
    state.fileUrls[tourPackage.imageFileId],
  );
  assert.deepEqual(state.variantInputs[0], {
    id: VARIANT_ID,
    price: "125.00",
    compareAtPrice: "150.00",
    inventoryItem: { requiresShipping: false, tracked: false },
  });
  assert.equal(
    JSON.parse(
      state.metafieldSets[0].find(
        ({ key }) => key === "tour_package_district_names",
      ).value,
    ).length,
    2,
  );
  assert.equal(
    JSON.parse(
      state.metafieldSets[0].find(
        ({ key }) => key === "tour_package_destination_ids",
      ).value,
    ).length,
    2,
  );

  tourPackage.shopifyProductId = null;
  await syncShopifyTourPackage(admin, { id: PACKAGE_ID, shop: SHOP, db });
  assert.equal(state.productCreates, 1);
  assert.equal(tourPackage.shopifyProductId, PRODUCT_ID);

  tourPackage.name = "Coastal escape updated";
  tourPackage.priceInMinorUnits = 13500;
  tourPackage.imageFileId = "gid://shopify/MediaImage/file-2";
  const updatedProductId = await syncShopifyTourPackage(admin, {
    id: PACKAGE_ID,
    shop: SHOP,
    db,
  });

  assert.equal(updatedProductId, PRODUCT_ID);
  assert.equal(state.productCreates, 1);
  assert.equal(state.product.title, "Coastal escape updated");
  assert.equal(state.variantInputs[2].price, "135.00");
  assert.equal(state.product.media.nodes.length, 1);
  assert.equal(
    state.product.media.nodes[0].image.url,
    state.fileUrls[tourPackage.imageFileId],
  );
});

test("deactivates to draft, clears optional metafields, then archives on package deletion", async () => {
  const { admin, db, state, tourPackage } = createFixture();
  await syncShopifyTourPackage(admin, { id: PACKAGE_ID, shop: SHOP, db });

  tourPackage.isActive = false;
  tourPackage.durationNights = null;
  tourPackage.originalPriceInMinorUnits = null;
  await syncShopifyTourPackage(admin, { id: PACKAGE_ID, shop: SHOP, db });

  assert.equal(state.product.status, "DRAFT");
  assert.equal(state.publicationLookups, 2);
  assert.equal(state.published, false);
  assert.deepEqual(
    state.metafieldDeletes[0].map(({ key }) => key).sort(),
    ["tour_duration_nights", "tour_original_price"],
  );

  await archiveShopifyTourProduct(admin, {
    id: PACKAGE_ID,
    shop: SHOP,
    productId: PRODUCT_ID,
    db,
  });
  assert.equal(state.product.status, "ARCHIVED");
  assert.equal(state.publicationLookups, 3);
});

test("keeps the product in draft when Online Store publishing is unavailable", async () => {
  const { admin: fixtureAdmin, db, state, tourPackage } = createFixture();
  const admin = {
    async graphql(query, options) {
      if (query.includes("query TourPackageOnlineStorePublication")) {
        return new Response(
          JSON.stringify({ errors: [{ message: "Access denied" }] }),
          { headers: { "Content-Type": "application/json" } },
        );
      }

      return fixtureAdmin.graphql(query, options);
    },
  };

  await assert.rejects(
    syncShopifyTourPackage(admin, { id: PACKAGE_ID, shop: SHOP, db }),
    /Access denied/,
  );
  assert.equal(tourPackage.shopifyProductId, PRODUCT_ID);
  assert.equal(state.product.status, "DRAFT");
});
