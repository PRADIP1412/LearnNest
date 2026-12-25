const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** Ensures value is a safe integer representing paise. */
export function assertPaise(paise, { allowNegative = false } = {}) {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError('Amount in paise must be a safe integer');
  }
  if (!allowNegative && paise < 0) {
    throw new RangeError('Amount in paise cannot be negative');
  }
  return paise;
}

/** Converts rupees (number or numeric string) to integer paise. */
export function rupeesToPaise(rupees) {
  const numeric = typeof rupees === 'string' ? Number(rupees.trim()) : rupees;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
    throw new RangeError('Rupee amount must be a finite number');
  }
  return assertPaise(Math.round(numeric * 100), { allowNegative: true });
}

/** Converts integer paise to rupees (number with up to 2 decimal places). */
export function paiseToRupees(paise) {
  assertPaise(paise, { allowNegative: true });
  return paise / 100;
}

/** Formats integer paise as an Indian Rupee string (e.g. ₹1,250.00). */
export function formatINR(paise, { hideZeroDecimals = false } = {}) {
  assertPaise(paise, { allowNegative: true });
  const rupees = paise / 100;
  if (hideZeroDecimals && paise % 100 === 0) {
    return inrWholeFormatter.format(rupees);
  }
  return inrFormatter.format(rupees);
}

/** Safely sums an array of integer paise amounts. */
export function sumPaise(amounts = []) {
  return amounts.reduce((total, value) => {
    assertPaise(value, { allowNegative: true });
    return assertPaise(total + value, { allowNegative: true });
  }, 0);
}
