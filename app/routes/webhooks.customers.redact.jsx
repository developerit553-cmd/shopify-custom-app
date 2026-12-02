import { authenticate } from "../shopify.server";
import {
  InvalidPrivacyWebhookError,
  redactCustomerData,
} from "../privacy-compliance.server";
import prisma from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  try {
    const deleted = await redactCustomerData(prisma, shop, payload);
    console.info(
      `Redacted ${deleted.bookings} booking(s) for a customer at ${shop}.`,
    );
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof InvalidPrivacyWebhookError) {
      console.error(`Invalid ${topic} webhook received for ${shop}.`, error);
      return Response.json(
        { error: error.message },
        { status: 422, headers: { "Cache-Control": "no-store" } },
      );
    }

    throw error;
  }
};
