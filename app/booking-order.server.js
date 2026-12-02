import {
  calculateBookingTotal,
  validateBookingDetails,
} from "./booking-validation.js";

export class InvalidBookingOrderError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidBookingOrderError";
  }
}

function getProperties(lineItem) {
  if (!Array.isArray(lineItem.properties)) return {};

  return Object.fromEntries(
    lineItem.properties
      .filter(
        (property) =>
          property &&
          typeof property.name === "string" &&
          typeof property.value === "string",
      )
      .map(({ name, value }) => [name, value]),
  );
}

function toMinorUnits(amount) {
  if (typeof amount !== "string" && typeof amount !== "number") return null;

  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount < 0) return null;

  const minorUnits = Math.round(numericAmount * 100);
  return Number.isSafeInteger(minorUnits) ? minorUnits : null;
}

function getOrderCustomer(order) {
  const customerName =
    [order.customer?.first_name, order.customer?.last_name]
      .filter((name) => typeof name === "string" && name.trim())
      .join(" ") ||
    order.shipping_address?.name ||
    order.billing_address?.name ||
    null;

  return {
    customerName,
    customerEmail: order.customer?.email || order.email || null,
    customerPhone:
      order.customer?.phone ||
      order.phone ||
      order.shipping_address?.phone ||
      order.billing_address?.phone ||
      null,
  };
}

export async function persistBookingsFromOrder({
  prisma,
  shop,
  order,
  now = new Date(),
}) {
  if (
    !order ||
    (typeof order.id !== "string" && typeof order.id !== "number") ||
    !Array.isArray(order.line_items)
  ) {
    throw new InvalidBookingOrderError("The order webhook payload is invalid.");
  }

  const bookingLines = order.line_items
    .map((lineItem) => ({ lineItem, properties: getProperties(lineItem) }))
    .filter(({ properties }) => properties["_Tour Package ID"]);
  if (!bookingLines.length) return 0;

  await prisma.shop.upsert({
    where: { domain: shop },
    create: { domain: shop },
    update: {},
  });

  const orderId = String(order.id);
  const customer = getOrderCustomer(order);
  const currencyCode = order.currency;
  if (typeof currencyCode !== "string" || !/^[A-Z]{3}$/.test(currencyCode)) {
    throw new InvalidBookingOrderError("The order currency is invalid.");
  }

  let persistedCount = 0;
  for (const { lineItem, properties } of bookingLines) {
    const tourPackageId = properties["_Tour Package ID"];
    const productId = String(lineItem.product_id || "");
    const tourPackage = await prisma.tourPackage.findFirst({
      where: {
        id: tourPackageId,
        shop,
        shopifyProductId: `gid://shopify/Product/${productId}`,
      },
      include: {
        districts: {
          where: { shop },
          include: {
            destinations: {
              where: { shop },
              include: { destination: { select: { name: true } } },
            },
          },
        },
      },
    });

    if (!tourPackage || !productId || !lineItem.id) {
      throw new InvalidBookingOrderError(
        "A booking line item is not linked to its tour package.",
      );
    }

    const bookingDate = properties["Booking Date"];
    const bookingTime = properties["Booking Time"];
    const persons = Number(properties["Number of Persons"]);
    const selectionError = validateBookingDetails(
      { bookingDate, bookingTime, persons },
      now,
    );
    if (selectionError) throw new InvalidBookingOrderError(selectionError);
    if (
      !Number.isSafeInteger(lineItem.quantity) ||
      lineItem.quantity !== persons
    ) {
      throw new InvalidBookingOrderError(
        "The booking person count does not match the order quantity.",
      );
    }

    const destinationNames = new Set(
      tourPackage.districts.flatMap(({ destinations }) =>
        destinations.map(({ destination }) => destination.name),
      ),
    );
    const destination = properties.Destination;
    if (!destinationNames.has(destination)) {
      throw new InvalidBookingOrderError(
        "The selected destination is not part of this tour package.",
      );
    }

    const unitPriceInMinorUnits =
      toMinorUnits(lineItem.price) ?? tourPackage.priceInMinorUnits;
    const fallbackTotal = calculateBookingTotal(unitPriceInMinorUnits, persons);
    const discountedTotal = toMinorUnits(lineItem.discounted_total);
    const totalDiscount = toMinorUnits(lineItem.total_discount) ?? 0;
    const totalAmountInMinorUnits =
      discountedTotal ??
      (fallbackTotal === null
        ? null
        : Math.max(0, fallbackTotal - totalDiscount));
    if (
      totalAmountInMinorUnits === null ||
      !Number.isSafeInteger(unitPriceInMinorUnits) ||
      unitPriceInMinorUnits < 0
    ) {
      throw new InvalidBookingOrderError(
        "The booking price in the order is invalid.",
      );
    }

    await prisma.booking.upsert({
      where: {
        shop_shopifyOrderId_shopifyLineItemId: {
          shop,
          shopifyOrderId: orderId,
          shopifyLineItemId: String(lineItem.id),
        },
      },
      create: {
        shop,
        tourPackageId: tourPackage.id,
        shopifyOrderId: orderId,
        shopifyOrderName: typeof order.name === "string" ? order.name : null,
        shopifyLineItemId: String(lineItem.id),
        shopifyCustomerId:
          order.customer?.id == null ? null : String(order.customer.id),
        ...customer,
        destination,
        bookingDate,
        bookingTime,
        persons,
        unitPriceInMinorUnits,
        totalAmountInMinorUnits,
        currencyCode,
        status: "CONFIRMED",
      },
      update: {},
    });
    persistedCount += 1;
  }

  return persistedCount;
}
