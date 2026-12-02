import assert from "node:assert/strict";
import test from "node:test";
import {
  clearShopCustomerData,
  createCustomerDataRequest,
  redactCustomerData,
  redactShopData,
} from "../app/privacy-compliance.server.js";
import { purgeExpiredCustomerData } from "../app/data-retention.server.js";

test("customer data requests are queued idempotently with bounded retention", async () => {
  const calls = [];
  const prisma = {
    shop: {
      async upsert(args) {
        calls.push(["shop", args]);
      },
    },
    customerDataRequest: {
      async upsert(args) {
        calls.push(["request", args]);
      },
    },
    customerDataAccessLog: {
      async create(args) {
        calls.push(["log", args]);
      },
    },
  };
  const now = new Date("2026-01-01T00:00:00.000Z");
  await createCustomerDataRequest(
    prisma,
    "travel-test.myshopify.com",
    {
      customer: { id: 123, email: "traveler@example.com" },
      orders_requested: [456],
      data_request: { id: 789 },
    },
    now,
  );

  const request = calls.find(([kind]) => kind === "request")[1];
  assert.equal(request.where.shop_shopifyRequestId.shopifyRequestId, "789");
  assert.equal(request.create.customerId, "123");
  assert.deepEqual(JSON.parse(request.create.ordersRequested), ["456"]);
  assert.equal(
    request.create.expiresAt.toISOString(),
    "2026-01-31T00:00:00.000Z",
  );
  const log = calls.find(([kind]) => kind === "log")[1];
  assert.deepEqual(log.data, {
    shop: "travel-test.myshopify.com",
    action: "CUSTOMER_DATA_REQUEST_RECEIVED",
    recordCount: 1,
  });
});

test("customer redaction deletes matching booking, order, and request data", async () => {
  const transactionCalls = [];
  const prisma = {
    $transaction: async (operations) => Promise.all(operations),
    booking: {
      async deleteMany(args) {
        transactionCalls.push(["booking", args]);
        return { count: 2 };
      },
    },
    customerDataRequest: {
      async deleteMany(args) {
        transactionCalls.push(["request", args]);
        return { count: 1 };
      },
    },
  };

  const result = await redactCustomerData(prisma, "shop.example", {
    customer: { id: 123, email: "traveler@example.com" },
    orders_to_redact: [456],
  });

  assert.deepEqual(result, { bookings: 2, requests: 1 });
  assert.deepEqual(transactionCalls[0][1].where.OR, [
    { shopifyCustomerId: "123" },
    { customerEmail: "traveler@example.com" },
    { shopifyOrderId: { in: ["456"] } },
  ]);
  assert.equal(transactionCalls[1][1].where.shop, "shop.example");
});

test("shop redaction removes shop-owned app data in foreign-key-safe order", async () => {
  const deleted = [];
  const transaction = {
    booking: {
      async deleteMany() {
        deleted.push("booking");
      },
    },
    customerDataRequest: {
      async deleteMany() {
        deleted.push("customerDataRequest");
      },
    },
    customerDataAccessLog: {
      async deleteMany() {
        deleted.push("customerDataAccessLog");
      },
    },
    tourPackageDestination: {
      async deleteMany() {
        deleted.push("tourPackageDestination");
      },
    },
    tourPackageDistrict: {
      async deleteMany() {
        deleted.push("tourPackageDistrict");
      },
    },
    tourPackage: {
      async deleteMany() {
        deleted.push("tourPackage");
      },
    },
    destination: {
      async deleteMany() {
        deleted.push("destination");
      },
    },
    district: {
      async deleteMany() {
        deleted.push("district");
      },
    },
    session: {
      async deleteMany() {
        deleted.push("session");
      },
    },
    shop: {
      async deleteMany() {
        deleted.push("shop");
      },
    },
  };

  await redactShopData(
    { $transaction: async (callback) => callback(transaction) },
    "shop.example",
  );

  assert.deepEqual(deleted, [
    "booking",
    "customerDataRequest",
    "customerDataAccessLog",
    "tourPackageDestination",
    "tourPackageDistrict",
    "tourPackage",
    "destination",
    "district",
    "session",
    "shop",
  ]);
});

test("uninstall removes customer data but preserves package setup", async () => {
  const deleted = [];
  const transaction = {
    booking: {
      async deleteMany() {
        deleted.push("booking");
      },
    },
    customerDataRequest: {
      async deleteMany() {
        deleted.push("customerDataRequest");
      },
    },
    customerDataAccessLog: {
      async deleteMany() {
        deleted.push("customerDataAccessLog");
      },
    },
    session: {
      async deleteMany() {
        deleted.push("session");
      },
    },
    shop: {
      async deleteMany() {
        deleted.push("shop");
      },
    },
  };

  await clearShopCustomerData(
    { $transaction: async (callback) => callback(transaction) },
    "shop.example",
  );

  assert.deepEqual(deleted, [
    "booking",
    "customerDataRequest",
    "customerDataAccessLog",
    "session",
    "shop",
  ]);
});

test("retention cleanup deletes expired bookings, data requests, and access logs", async () => {
  const deletes = [];
  const prisma = {
    $transaction: async (operations) => Promise.all(operations),
    booking: {
      async deleteMany(args) {
        deletes.push(["booking", args]);
        return { count: 3 };
      },
    },
    customerDataRequest: {
      async deleteMany(args) {
        deletes.push(["request", args]);
        return { count: 1 };
      },
    },
    customerDataAccessLog: {
      async deleteMany(args) {
        deletes.push(["accessLog", args]);
        return { count: 4 };
      },
    },
  };

  const result = await purgeExpiredCustomerData(
    prisma,
    new Date("2026-03-01T12:00:00.000Z"),
  );

  assert.deepEqual(result, { bookings: 3, dataRequests: 1, accessLogs: 4 });
  assert.equal(deletes[0][1].where.bookingDate.lt, "2025-03-01");
  assert.equal(
    deletes[1][1].where.expiresAt.lte.toISOString(),
    "2026-03-01T12:00:00.000Z",
  );
});
