/**
 * Strict integer rupee-string -> integer paise converter (max 2 decimal places).
 * Avoids floating-point bugs like 19.99 * 100 = 1998.9999999999998.
 * Returns null if invalid.
 */
export function parseRupeesToPaise(input, { allowZero = false } = {}) {
  const str = String(input ?? '').trim();
  if (!str) return allowZero ? 0 : null;
  if (!/^\d+(\.\d{1,2})?$/.test(str)) return null;

  const [wholePart, fracPart = ''] = str.split('.');
  const whole = Number(wholePart);
  const frac = Number(fracPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(frac)) return null;

  const paise = whole * 100 + frac;
  if (!Number.isSafeInteger(paise)) return null;
  if (!allowZero && paise <= 0) return null;
  return paise;
}

export function paiseToInputString(paise) {
  if (!Number.isSafeInteger(paise) || paise === 0) return '0';
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}

export function invoiceStatusMeta(displayStatus) {
  switch (displayStatus) {
    case 'paid':
      return { label: 'Paid', variant: 'success' };
    case 'overdue':
      return { label: 'Overdue', variant: 'danger' };
    case 'partial':
      return { label: 'Partially Paid', variant: 'accent' };
    case 'cancelled':
      return { label: 'Cancelled', variant: 'neutral' };
    default:
      return { label: 'Pending', variant: 'neutral' };
  }
}

export function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pay_${crypto.randomUUID()}`;
  }
  return `pay_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}
