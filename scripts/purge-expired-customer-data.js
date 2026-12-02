import prisma from "../app/db.server.js";
import { purgeExpiredCustomerData } from "../app/data-retention.server.js";
import process from "node:process";

try {
  const deleted = await purgeExpiredCustomerData(prisma);
  console.info(
    `Deleted ${deleted.bookings} expired booking(s), ${deleted.dataRequests} expired data request(s), and ${deleted.accessLogs} expired access log(s).`,
  );
} catch (error) {
  console.error("Expired customer data cleanup failed.", error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
