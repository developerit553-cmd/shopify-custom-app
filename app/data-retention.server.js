const RETENTION_YEARS = 1;
const REQUEST_RETENTION_DAYS = 30;

function subtractUtcYears(date, years) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCFullYear(result.getUTCFullYear() - years);
  const lastDayOfMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDayOfMonth));
  return result.toISOString().slice(0, 10);
}

export async function purgeExpiredCustomerData(prisma, now = new Date()) {
  const bookingDateCutoff = subtractUtcYears(now, RETENTION_YEARS);
  const accessLogCutoff = new Date(
    now.getTime() - RETENTION_YEARS * 365 * 24 * 60 * 60 * 1000,
  );

  const [bookings, requests, accessLogs] = await prisma.$transaction([
    prisma.booking.deleteMany({
      where: { bookingDate: { lt: bookingDateCutoff } },
    }),
    prisma.customerDataRequest.deleteMany({
      where: { expiresAt: { lte: now } },
    }),
    prisma.customerDataAccessLog.deleteMany({
      where: { createdAt: { lt: accessLogCutoff } },
    }),
  ]);

  return {
    bookings: bookings.count,
    dataRequests: requests.count,
    accessLogs: accessLogs.count,
  };
}

export function customerDataRequestExpiresAt(createdAt = new Date()) {
  return new Date(
    createdAt.getTime() + REQUEST_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
}
