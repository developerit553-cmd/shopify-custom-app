import { customerDataRequestExpiresAt } from "./data-retention.server.js";

export class InvalidPrivacyWebhookError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidPrivacyWebhookError";
  }
}

function toStringId(value) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : null;
}

function getCustomerSelectors(customer = {}) {
  const selectors = [];
  const customerId = toStringId(customer.id);
  const email =
    typeof customer.email === "string" && customer.email.trim()
      ? customer.email.trim()
      : null;
  const phone =
    typeof customer.phone === "string" && customer.phone.trim()
      ? customer.phone.trim()
      : null;

  if (customerId) selectors.push({ shopifyCustomerId: customerId });
  if (email) selectors.push({ customerEmail: email });
  if (phone) selectors.push({ customerPhone: phone });

  return { selectors, customerId, email, phone };
}

function getOrderIds(values) {
  if (!Array.isArray(values)) return [];
  return values.map(toStringId).filter(Boolean);
}

export async function createCustomerDataRequest(prisma, shop, payload, now) {
  const { selectors, customerId, email, phone } = getCustomerSelectors(
    payload?.customer,
  );
  const orderIds = getOrderIds(payload?.orders_requested);
  const requestId = toStringId(payload?.data_request?.id);

  if (!requestId || (!selectors.length && !orderIds.length)) {
    throw new InvalidPrivacyWebhookError(
      "The customer data request is missing its request or customer identifier.",
    );
  }

  await prisma.shop.upsert({
    where: { domain: shop },
    create: { domain: shop },
    update: {},
  });
  await prisma.customerDataRequest.upsert({
    where: {
      shop_shopifyRequestId: { shop, shopifyRequestId: requestId },
    },
    create: {
      shop,
      shopifyRequestId: requestId,
      customerId,
      email,
      phone,
      ordersRequested: JSON.stringify(orderIds),
      expiresAt: customerDataRequestExpiresAt(now),
    },
    update: {},
  });
  await prisma.customerDataAccessLog.create({
    data: {
      shop,
      action: "CUSTOMER_DATA_REQUEST_RECEIVED",
      recordCount: 1,
    },
  });
}

export async function redactCustomerData(prisma, shop, payload) {
  const { selectors, customerId, email, phone } = getCustomerSelectors(
    payload?.customer,
  );
  const orderIds = getOrderIds(payload?.orders_to_redact);
  if (!selectors.length && !orderIds.length) {
    throw new InvalidPrivacyWebhookError(
      "The customer redaction request is missing a customer or order identifier.",
    );
  }

  const bookingWhere = {
    shop,
    OR: [
      ...selectors,
      ...(orderIds.length ? [{ shopifyOrderId: { in: orderIds } }] : []),
    ],
  };
  const requestWhere = {
    shop,
    OR: [
      ...(customerId ? [{ customerId }] : []),
      ...(email ? [{ email }] : []),
      ...(phone ? [{ phone }] : []),
    ],
  };
  const [bookings, requests] = await prisma.$transaction([
    prisma.booking.deleteMany({ where: bookingWhere }),
    ...(requestWhere.OR.length
      ? [prisma.customerDataRequest.deleteMany({ where: requestWhere })]
      : []),
  ]);
  return { bookings: bookings.count, requests: requests?.count ?? 0 };
}

export async function redactShopData(prisma, shop) {
  await prisma.$transaction(async (transaction) => {
    await transaction.booking.deleteMany({ where: { shop } });
    await transaction.customerDataRequest.deleteMany({ where: { shop } });
    await transaction.customerDataAccessLog.deleteMany({ where: { shop } });
    await transaction.tourPackageDestination.deleteMany({ where: { shop } });
    await transaction.tourPackageDistrict.deleteMany({ where: { shop } });
    await transaction.tourPackage.deleteMany({ where: { shop } });
    await transaction.destination.deleteMany({ where: { shop } });
    await transaction.district.deleteMany({ where: { shop } });
    await transaction.session.deleteMany({ where: { shop } });
    await transaction.shop.deleteMany({ where: { domain: shop } });
  });
}

export async function clearShopCustomerData(prisma, shop) {
  await prisma.$transaction(async (transaction) => {
    await transaction.booking.deleteMany({ where: { shop } });
    await transaction.customerDataRequest.deleteMany({ where: { shop } });
    await transaction.customerDataAccessLog.deleteMany({ where: { shop } });
    await transaction.session.deleteMany({ where: { shop } });
    await transaction.shop.deleteMany({ where: { domain: shop } });
  });
}

export async function logCustomerDataAccess(
  prisma,
  { shop, actorId, action, recordCount = 0 },
) {
  await prisma.shop.upsert({
    where: { domain: shop },
    create: { domain: shop },
    update: {},
  });
  return prisma.customerDataAccessLog.create({
    data: {
      shop,
      actorId: actorId == null ? null : String(actorId),
      action,
      recordCount,
    },
  });
}
