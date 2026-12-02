import { authenticate } from "../shopify.server";
import {
  createCustomerDataRequest,
  InvalidPrivacyWebhookError,
} from "../privacy-compliance.server";
import prisma from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  try {
    await createCustomerDataRequest(prisma, shop, payload);
    console.info(`Queued a customer data request for ${shop}.`);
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
