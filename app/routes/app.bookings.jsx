import { Form, useActionData, useLoaderData } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import { purgeExpiredCustomerData } from "../data-retention.server";
import { logCustomerDataAccess } from "../privacy-compliance.server";

const BOOKING_STATUSES = new Set(["CONFIRMED", "CANCELLED", "COMPLETED"]);

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  await purgeExpiredCustomerData(prisma);
  const bookings = await prisma.booking.findMany({
    where: { shop: session.shop },
    include: {
      tourPackage: { select: { name: true } },
    },
    orderBy: [{ bookingDate: "asc" }, { createdAt: "desc" }],
  });
  await logCustomerDataAccess(prisma, {
    shop: session.shop,
    actorId: session.userId,
    action: "VIEW_BOOKINGS",
    recordCount: bookings.length,
  });

  return { bookings };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const bookingId = formData.get("bookingId");
  const status = formData.get("status");

  if (typeof bookingId !== "string" || !bookingId) {
    return { error: "Select a booking to update." };
  }
  if (typeof status !== "string" || !BOOKING_STATUSES.has(status)) {
    return { error: "Choose a valid booking status." };
  }

  const result = await prisma.booking.updateMany({
    where: { id: bookingId, shop: session.shop },
    data: { status },
  });
  if (!result.count) {
    return { error: "Booking not found for this shop." };
  }
  await logCustomerDataAccess(prisma, {
    shop: session.shop,
    actorId: session.userId,
    action: "UPDATE_BOOKING_STATUS",
    recordCount: result.count,
  });

  return { updated: true };
};

function formatAmount(amountInMinorUnits, currencyCode) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currencyCode,
  }).format(amountInMinorUnits / 100);
}

export default function Bookings() {
  const { bookings } = useLoaderData();
  const actionData = useActionData();

  return (
    <s-page heading="Bookings" inlineSize="large">
      <s-section heading="Booking management">
        <s-paragraph>
          Review traveler reservations created from Shopify orders and update
          their status.
        </s-paragraph>
        {actionData?.error ? (
          <s-banner heading="Booking could not be updated" tone="critical">
            {actionData.error}
          </s-banner>
        ) : null}
        {actionData?.updated ? (
          <s-banner heading="Booking status updated" tone="success">
            The booking status has been saved.
          </s-banner>
        ) : null}
        {!bookings.length ? (
          <s-banner heading="No bookings yet" tone="info">
            Bookings will appear here after a customer completes checkout for a
            tour package.
          </s-banner>
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header listSlot="primary">Booking</s-table-header>
              <s-table-header listSlot="labeled">Customer</s-table-header>
              <s-table-header listSlot="labeled">Tour package</s-table-header>
              <s-table-header listSlot="labeled">Date and time</s-table-header>
              <s-table-header listSlot="labeled">Persons</s-table-header>
              <s-table-header listSlot="labeled">Total amount</s-table-header>
              <s-table-header listSlot="labeled">Shopify order</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Update</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {bookings.map((booking) => (
                <s-table-row key={booking.id}>
                  <s-table-cell>{booking.id}</s-table-cell>
                  <s-table-cell>
                    <strong>{booking.customerName || "Customer"}</strong>
                    <br />
                    {booking.customerEmail || "No email"}
                    <br />
                    {booking.customerPhone || "No phone"}
                  </s-table-cell>
                  <s-table-cell>
                    <strong>{booking.tourPackage.name}</strong>
                    <br />
                    {booking.destination}
                  </s-table-cell>
                  <s-table-cell>
                    {booking.bookingDate}
                    <br />
                    {booking.bookingTime}
                  </s-table-cell>
                  <s-table-cell>{booking.persons}</s-table-cell>
                  <s-table-cell>
                    {formatAmount(
                      booking.totalAmountInMinorUnits,
                      booking.currencyCode,
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    {booking.shopifyOrderName || booking.shopifyOrderId}
                  </s-table-cell>
                  <s-table-cell>{booking.status}</s-table-cell>
                  <s-table-cell>
                    <Form method="post">
                      <input
                        type="hidden"
                        name="bookingId"
                        value={booking.id}
                      />
                      <s-select
                        label="Booking status"
                        name="status"
                        value={booking.status}
                      >
                        <s-option value="CONFIRMED">Confirmed</s-option>
                        <s-option value="CANCELLED">Cancelled</s-option>
                        <s-option value="COMPLETED">Completed</s-option>
                      </s-select>
                      <s-button type="submit" variant="primary">
                        Save
                      </s-button>
                    </Form>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}
