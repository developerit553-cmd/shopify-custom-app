import { authenticate } from "../shopify.server";
import {
  InvalidBookingOrderError,
  persistBookingsFromOrder,
} from "../booking-order.server";
import prisma from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  try {
    const count = await persistBookingsFromOrder({
      prisma,
      shop,
      order: payload,
    });
    console.info(
      `Processed ${count} booking line(s) from ${topic} for ${shop}.`,
    );
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof InvalidBookingOrderError) {
      console.error(`Rejected booking data from ${topic} for ${shop}.`, error);
      return Response.json(
        { error: error.message },
        { status: 422, headers: { "Cache-Control": "no-store" } },
      );
    }

    throw error;
  }
};
