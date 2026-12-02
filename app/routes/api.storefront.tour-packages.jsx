import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import {
  calculateBookingTotal,
  validateBookingDetails,
} from "../booking-validation";

const LOAD_STOREFRONT_PACKAGE_DATA = `#graphql
  query StorefrontTourPackageData($ids: [ID!]!) {
    shop {
      currencyCode
    }
    nodes(ids: $ids) {
      ... on MediaImage {
        id
        image {
          url
        }
      }
      ... on Product {
        id
        onlineStoreUrl
      }
    }
  }
`;

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.public.appProxy(request);
  if (!session || !admin) {
    return Response.json(
      { error: "This shop is not authorized to access tour packages." },
      {
        status: 401,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  const packages = await prisma.tourPackage.findMany({
    where: { shop: session.shop, isActive: true },
    select: {
      id: true,
      name: true,
      description: true,
      priceInMinorUnits: true,
      originalPriceInMinorUnits: true,
      durationDays: true,
      durationNights: true,
      imageFileId: true,
      shopifyProductId: true,
      districts: {
        where: { shop: session.shop },
        select: {
          district: { select: { name: true } },
          destinations: {
            where: { shop: session.shop },
            select: {
              destination: { select: { name: true } },
            },
          },
        },
      },
    },
    orderBy: [{ name: "asc" }, { updatedAt: "desc" }],
  });

  const shopifyNodeIds = packages
    .flatMap(({ imageFileId, shopifyProductId }) => [
      imageFileId,
      shopifyProductId,
    ])
    .filter(Boolean);
  const response = await admin.graphql(LOAD_STOREFRONT_PACKAGE_DATA, {
    variables: { ids: [...new Set(shopifyNodeIds)] },
  });
  const result = await response.json();

  if (!response.ok || result.errors?.length) {
    throw new Response(
      result.errors?.map(({ message }) => message).join(", ") ||
        "Shopify could not load tour package storefront data.",
      { status: 502 },
    );
  }

  const imageUrls = Object.fromEntries(
    result.data.nodes
      .filter((node) => node?.id && node?.image?.url)
      .map((node) => [node.id, node.image.url]),
  );
  const productUrls = Object.fromEntries(
    result.data.nodes
      .filter((node) => node?.id && node.onlineStoreUrl)
      .map((node) => [node.id, node.onlineStoreUrl]),
  );
  const data = {
    currencyCode: result.data.shop.currencyCode,
    packages: packages.map((tourPackage) => ({
      id: tourPackage.id,
      name: tourPackage.name,
      description: tourPackage.description,
      price: tourPackage.priceInMinorUnits / 100,
      originalPrice:
        tourPackage.originalPriceInMinorUnits == null
          ? null
          : tourPackage.originalPriceInMinorUnits / 100,
      imageUrl: tourPackage.imageFileId
        ? (imageUrls[tourPackage.imageFileId] ?? null)
        : null,
      productUrl: tourPackage.shopifyProductId
        ? (productUrls[tourPackage.shopifyProductId] ?? null)
        : null,
      districts: tourPackage.districts.map(({ district }) => district.name),
      destinations: tourPackage.districts.flatMap(({ destinations }) =>
        destinations.map(({ destination }) => destination.name),
      ),
      days: tourPackage.durationDays,
      nights: tourPackage.durationNights,
    })),
  };

  return Response.json(data, {
    headers: { "Cache-Control": "private, no-store" },
  });
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.public.appProxy(request);
  if (!session || !admin) {
    return Response.json(
      { error: "This shop is not authorized to validate bookings." },
      {
        status: 401,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  let input;
  try {
    input = await request.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return Response.json(
      { error: "Booking details must be valid JSON." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (
    !input ||
    typeof input.packageId !== "string" ||
    typeof input.productId !== "string" ||
    !/^\d+$/.test(input.productId) ||
    typeof input.destination !== "string"
  ) {
    return Response.json(
      { error: "Complete all booking details before continuing." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const selectionError = validateBookingDetails(input);
  if (selectionError) {
    return Response.json(
      { error: selectionError },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const tourPackage = await prisma.tourPackage.findFirst({
    where: {
      id: input.packageId,
      shop: session.shop,
      isActive: true,
      shopifyProductId: `gid://shopify/Product/${input.productId}`,
    },
    select: {
      id: true,
      priceInMinorUnits: true,
      districts: {
        where: { shop: session.shop },
        select: {
          destinations: {
            where: { shop: session.shop },
            select: { destination: { select: { name: true } } },
          },
        },
      },
    },
  });

  if (!tourPackage) {
    return Response.json(
      { error: "This tour package is not available for booking." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const destinationNames = new Set(
    tourPackage.districts.flatMap(({ destinations }) =>
      destinations.map(({ destination }) => destination.name),
    ),
  );
  if (!destinationNames.has(input.destination)) {
    return Response.json(
      { error: "Select a destination included in this tour package." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const totalAmountInMinorUnits = calculateBookingTotal(
    tourPackage.priceInMinorUnits,
    Number(input.persons),
  );
  if (totalAmountInMinorUnits === null) {
    return Response.json(
      { error: "The total booking price is outside the supported range." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return Response.json(
    {
      booking: {
        destination: input.destination,
        bookingDate: input.bookingDate,
        bookingTime: input.bookingTime,
        persons: Number(input.persons),
        unitPriceInMinorUnits: tourPackage.priceInMinorUnits,
        totalAmountInMinorUnits,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
};
