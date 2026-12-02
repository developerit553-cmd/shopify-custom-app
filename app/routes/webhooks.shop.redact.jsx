import { authenticate } from "../shopify.server";
import { redactShopData } from "../privacy-compliance.server";
import prisma from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  await redactShopData(prisma, shop);
  console.info(`Completed ${topic} redaction for ${shop}.`);
  return new Response(null, { status: 200 });
};
