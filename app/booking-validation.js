export function validateBookingDetails(
  { bookingDate, bookingTime, persons },
  now = new Date(),
) {
  if (
    typeof bookingDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(bookingDate)
  ) {
    return "Choose a valid booking date.";
  }

  const parsedDate = new Date(`${bookingDate}T00:00:00.000Z`);
  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== bookingDate
  ) {
    return "Choose a valid booking date.";
  }
  if (bookingDate < now.toISOString().slice(0, 10)) {
    return "Booking date cannot be in the past.";
  }

  if (
    typeof bookingTime !== "string" ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(bookingTime)
  ) {
    return "Choose a valid booking time.";
  }

  const count = typeof persons === "number" ? persons : Number(persons);
  if (!Number.isSafeInteger(count) || count < 1) {
    return "Number of persons must be a positive whole number.";
  }

  return null;
}

export function calculateBookingTotal(unitPriceInMinorUnits, persons) {
  if (
    !Number.isSafeInteger(unitPriceInMinorUnits) ||
    unitPriceInMinorUnits < 0 ||
    !Number.isSafeInteger(persons) ||
    persons < 1
  ) {
    return null;
  }

  const total = unitPriceInMinorUnits * persons;
  return Number.isSafeInteger(total) ? total : null;
}
