const IST_TIMEZONE = 'Asia/Kolkata';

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

const istDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

export function formatPaise(paise, { hideZeroDecimals = false } = {}) {
  if (!Number.isFinite(paise)) return '—';
  const rupees = paise / 100;
  if (hideZeroDecimals && paise % 100 === 0) {
    return inrWholeFormatter.format(rupees);
  }
  return inrFormatter.format(rupees);
}

export function formatISTDate(value) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return istDateFormatter.format(date);
}
