import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { clearShopCustomerData } from "../privacy-compliance.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  await clearShopCustomerData(prisma, shop);

  return new Response();
};
