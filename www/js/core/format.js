// Display formatting helpers for numbers, dates, currency and counts.
// The UI is in Spanish; numbers use dot decimals and comma thousands to
// match the technical notation used in the specification (12.29', 3.75 m).

const NUMBER_LOCALE = 'en-US';

const MONTHS_SHORT_ES = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function formatNumber(value, decimals = 2) {
  const number = toFiniteNumber(value);
  if (number === null) return '—';
  const digits = Number.isInteger(decimals) && decimals >= 0 ? decimals : 2;
  try {
    return new Intl.NumberFormat(NUMBER_LOCALE, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(number);
  } catch (err) {
    return number.toFixed(digits);
  }
}

export function formatCount(value) {
  return formatNumber(value, 0);
}

// Money is always shown in US dollars: "$1,234.50". Any legacy currency
// argument is ignored (the app has a single fixed currency, USD).
export function formatCurrency(value) {
  const number = toFiniteNumber(value);
  if (number === null) return '—';
  try {
    return new Intl.NumberFormat(NUMBER_LOCALE, {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(number);
  } catch (err) {
    return `$${formatNumber(number, 2)}`;
  }
}

function toDate(value) {
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    // Plain ISO dates (YYYY-MM-DD) are treated as local calendar dates.
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  if (value === null || value === undefined || value === '') return null;
  return new Date(value);
}

export function formatDate(value) {
  const date = toDate(value);
  if (!date || Number.isNaN(date.getTime())) return '—';
  return `${date.getDate()} ${MONTHS_SHORT_ES[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatDateTime(value) {
  const date = toDate(value);
  if (!date || Number.isNaN(date.getTime())) return '—';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${formatDate(date)}, ${hours}:${minutes}`;
}

export function pluralize(count, singular, plural) {
  const number = toFiniteNumber(count) ?? 0;
  return `${formatCount(number)} ${number === 1 ? singular : plural}`;
}
