// Small UTC date helpers. All simulation dates are ISO strings (YYYY-MM-DD) in UTC.

export function parseISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function toISO(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  return toISO(parseISO(iso) + n * 86400000);
}

export function daysBetween(a, b) {
  return Math.round((parseISO(b) - parseISO(a)) / 86400000);
}

export function dayOfYear(iso) {
  const ms = parseISO(iso);
  const y = new Date(ms).getUTCFullYear();
  return Math.round((ms - Date.UTC(y, 0, 1)) / 86400000) + 1;
}

// "MM-DD" relative to a season year -> ISO
export function mdToISO(md, year) {
  if (/^\d{4}-/.test(md)) return md;
  return `${year}-${md}`;
}

export function monthIndex(iso) {
  return Number(iso.slice(5, 7)) - 1;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function prettyDate(iso) {
  return `${MONTHS[monthIndex(iso)]} ${Number(iso.slice(8, 10))}`;
}
