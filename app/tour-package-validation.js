const MAX_INT = 2_147_483_647;

export function parseAmountInMinorUnits(value, label) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) {
    return {
      error: `${label} must be a non-negative amount with up to 2 decimals.`,
    };
  }

  const amount = Number(value.trim());
  const minorUnits = Math.round(amount * 100);
  if (!Number.isSafeInteger(minorUnits) || minorUnits > MAX_INT) {
    return { error: `${label} is too large.` };
  }

  return { value: minorUnits };
}

export function parsePositiveInteger(value, label, optional = false) {
  if (optional && value === "") return { value: null };
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value.trim())) {
    return {
      error: optional
        ? `${label} must be a non-negative whole number.`
        : `${label} must be a positive whole number.`,
    };
  }

  const number = Number(value);
  if (
    !Number.isSafeInteger(number) ||
    number > MAX_INT ||
    (!optional && number < 1)
  ) {
    return {
      error: optional
        ? `${label} is outside the supported range.`
        : `${label} must be a positive whole number in the supported range.`,
    };
  }

  return { value: number };
}
