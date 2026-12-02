import { Form, useActionData, useLoaderData } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import { purgeExpiredCustomerData } from "../data-retention.server";
import { logCustomerDataAccess } from "../privacy-compliance.server";

function getCustomerSelectors(dataRequest) {
  const OR = [];
  if (dataRequest.customerId) {
    OR.push({ shopifyCustomerId: dataRequest.customerId });
  }
  if (dataRequest.email) OR.push({ customerEmail: dataRequest.email });
  if (dataRequest.phone) OR.push({ customerPhone: dataRequest.phone });
  return OR;
}

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  await purgeExpiredCustomerData(prisma);

  const dataRequests = await prisma.customerDataRequest.findMany({
    where: { shop: session.shop },
    orderBy: { createdAt: "asc" },
  });
  const requests = await Promise.all(
    dataRequests.map(async (dataRequest) => {
      const ordersRequested = JSON.parse(dataRequest.ordersRequested);
      const selectors = getCustomerSelectors(dataRequest);
      const bookings = await prisma.booking.findMany({
        where: {
          shop: session.shop,
          ...(ordersRequested.length
            ? { shopifyOrderId: { in: ordersRequested } }
            : {}),
          ...(selectors.length ? { OR: selectors } : {}),
        },
        select: {
          shopifyOrderName: true,
          shopifyOrderId: true,
          tourPackage: { select: { name: true } },
          destination: true,
          bookingDate: true,
          bookingTime: true,
          persons: true,
          totalAmountInMinorUnits: true,
          currencyCode: true,
          customerName: true,
          customerEmail: true,
          customerPhone: true,
        },
      });

      return {
        id: dataRequest.id,
        shopifyRequestId: dataRequest.shopifyRequestId,
        customerEmail: dataRequest.email,
        receivedAt: dataRequest.createdAt.toISOString(),
        expiresAt: dataRequest.expiresAt.toISOString(),
        bookings,
      };
    }),
  );
  await logCustomerDataAccess(prisma, {
    shop: session.shop,
    actorId: session.userId,
    action: "VIEW_CUSTOMER_DATA_REQUESTS",
    recordCount: requests.reduce(
      (total, dataRequest) => total + dataRequest.bookings.length,
      0,
    ),
  });

  return { requests };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const requestId = formData.get("requestId");
  if (typeof requestId !== "string" || !requestId) {
    return { error: "Select a customer data request to complete." };
  }

  const result = await prisma.customerDataRequest.deleteMany({
    where: { id: requestId, shop: session.shop },
  });
  if (!result.count) {
    return { error: "Customer data request not found or already expired." };
  }
  await logCustomerDataAccess(prisma, {
    shop: session.shop,
    actorId: session.userId,
    action: "COMPLETE_CUSTOMER_DATA_REQUEST",
    recordCount: result.count,
  });

  return { completed: true };
};

export default function PrivacyRequests() {
  const { requests } = useLoaderData();
  const actionData = useActionData();

  return (
    <s-page heading="Customer privacy requests" inlineSize="large">
      <s-section heading="Customer data requests">
        <s-paragraph>
          Shopify customer data requests are listed here with matching tour
          booking records. Provide the information to the store owner for
          delivery to the customer, then mark the request complete to delete its
          identifiers. Requests expire after 30 days.
        </s-paragraph>
        {actionData?.error ? (
          <s-banner heading="Request could not be completed" tone="critical">
            {actionData.error}
          </s-banner>
        ) : null}
        {actionData?.completed ? (
          <s-banner heading="Request completed" tone="success">
            The temporary request and its identifiers have been deleted.
          </s-banner>
        ) : null}
        {!requests.length ? (
          <s-banner heading="No open requests" tone="info">
            New Shopify customer data requests will appear here.
          </s-banner>
        ) : (
          requests.map((dataRequest) => (
            <s-section
              key={dataRequest.id}
              heading={`Request ${dataRequest.shopifyRequestId}`}
            >
              <s-paragraph>
                Customer email: {dataRequest.customerEmail || "Not provided"}
                <br />
                Received: {new Date(dataRequest.receivedAt).toLocaleString()}
                <br />
                Expires: {new Date(dataRequest.expiresAt).toLocaleString()}
              </s-paragraph>
              {!dataRequest.bookings.length ? (
                <s-paragraph>
                  No matching tour bookings were found in this app.
                </s-paragraph>
              ) : (
                <pre>
                  <code>{JSON.stringify(dataRequest.bookings, null, 2)}</code>
                </pre>
              )}
              <Form method="post">
                <input type="hidden" name="requestId" value={dataRequest.id} />
                <s-button type="submit" variant="primary">
                  Mark delivered and delete request data
                </s-button>
              </Form>
            </s-section>
          ))
        )}
      </s-section>
    </s-page>
  );
}
