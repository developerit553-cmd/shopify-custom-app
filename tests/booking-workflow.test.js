import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateBookingTotal,
  validateBookingDetails,
} from "../app/booking-validation.js";
import { persistBookingsFromOrder } from "../app/booking-order.server.js";

const NOW = new Date("2026-01-01T12:00:00.000Z");

test("booking details accept non-past dates, arbitrary times, and positive quantities", () => {
  assert.equal(
    validateBookingDetails(
      {
        bookingDate: "2026-01-02",
        bookingTime: "23:59",
        persons: 42,
      },
      NOW,
    ),
    null,
  );
});

test("booking details reject past or impossible dates and invalid times", () => {
  assert.match(
    validateBookingDetails(
      {
        bookingDate: "2025-12-31",
        bookingTime: "10:00",
        persons: 1,
      },
      NOW,
    ),
    /past/,
  );
  assert.match(
    validateBookingDetails(
      {
        bookingDate: "2026-02-30",
        bookingTime: "10:00",
        persons: 1,
      },
      NOW,
    ),
    /valid booking date/,
  );
  assert.match(
    validateBookingDetails(
      {
        bookingDate: "2026-01-02",
        bookingTime: "24:00",
        persons: 1,
      },
      NOW,
    ),
    /valid booking time/,
  );
});

test("booking totals scale with any safe positive person quantity", () => {
  assert.equal(calculateBookingTotal(12500, 3), 37500);
  assert.equal(calculateBookingTotal(12500, 0), null);
  assert.equal(calculateBookingTotal(Number.MAX_SAFE_INTEGER, 2), null);
});

test("order webhook persistence is idempotent per order line item", async () => {
  const bookings = new Map();
  const tourPackage = {
    id: "package-1",
    shop: "travel-test.myshopify.com",
    shopifyProductId: "gid://shopify/Product/456",
    priceInMinorUnits: 12500,
    districts: [
      {
        destinations: [{ destination: { name: "Blue Bay" } }],
      },
    ],
  };
  const prisma = {
    shop: {
      async upsert() {},
    },
    tourPackage: {
      async findFirst({ where }) {
        return where.id === tourPackage.id &&
          where.shopifyProductId === tourPackage.shopifyProductId
          ? tourPackage
          : null;
      },
    },
    booking: {
      async upsert({ where, create }) {
        const key = [
          where.shop_shopifyOrderId_shopifyLineItemId.shop,
          where.shop_shopifyOrderId_shopifyLineItemId.shopifyOrderId,
          where.shop_shopifyOrderId_shopifyLineItemId.shopifyLineItemId,
        ].join(":");
        if (!bookings.has(key)) bookings.set(key, create);
        return bookings.get(key);
      },
    },
  };
  const order = {
    id: 987,
    name: "#1001",
    currency: "USD",
    email: "traveler@example.com",
    customer: { first_name: "Taylor", last_name: "Traveler" },
    line_items: [
      {
        id: 123,
        product_id: 456,
        quantity: 2,
        price: "125.00",
        total_discount: "0.00",
        discounted_total: "250.00",
        properties: [
          { name: "_Tour Package ID", value: "package-1" },
          { name: "Booking Date", value: "2026-01-02" },
          { name: "Booking Time", value: "09:30" },
          { name: "Destination", value: "Blue Bay" },
          { name: "Number of Persons", value: "2" },
        ],
      },
    ],
  };
  const context = {
    prisma,
    shop: "travel-test.myshopify.com",
    order,
    now: NOW,
  };

  assert.equal(await persistBookingsFromOrder(context), 1);
  assert.equal(await persistBookingsFromOrder(context), 1);
  assert.equal(bookings.size, 1);
  assert.equal([...bookings.values()][0].persons, 2);
  assert.equal([...bookings.values()][0].totalAmountInMinorUnits, 25000);
  assert.equal([...bookings.values()][0].customerEmail, "traveler@example.com");
});

test("order webhook rejects booking properties that don't match the order quantity", async () => {
  const prisma = {
    shop: { async upsert() {} },
    tourPackage: {
      async findFirst() {
        return {
          id: "package-1",
          shopifyProductId: "gid://shopify/Product/456",
          priceInMinorUnits: 12500,
          districts: [
            {
              destinations: [{ destination: { name: "Blue Bay" } }],
            },
          ],
        };
      },
    },
    booking: { async upsert() {} },
  };

  await assert.rejects(
    persistBookingsFromOrder({
      prisma,
      shop: "travel-test.myshopify.com",
      now: NOW,
      order: {
        id: 987,
        currency: "USD",
        line_items: [
          {
            id: 123,
            product_id: 456,
            quantity: 3,
            price: "125.00",
            properties: [
              { name: "_Tour Package ID", value: "package-1" },
              { name: "Booking Date", value: "2026-01-02" },
              { name: "Booking Time", value: "09:30" },
              { name: "Destination", value: "Blue Bay" },
              { name: "Number of Persons", value: "2" },
            ],
          },
        ],
      },
    }),
    /does not match the order quantity/,
  );
});
