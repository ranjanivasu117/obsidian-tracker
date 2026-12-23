// Capacity is kept as three figures per project: solar in MWac and in MWp, and battery storage in MWh.
export const UNITS = [['mwac', 'Solar', 'MWac'], ['mwp', 'Solar', 'MWp'], ['mwh', 'BESS', 'MWh']];
export const show = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: 3 });
export const total = (projects, key) => projects.reduce((sum, p) => sum + (p[key] || 0), 0);
export const recorded = (p) => UNITS.some(([key]) => p[key] != null);

// Blank clears the figure. Anything that is not a plain positive number is refused.
export function parseCapacity(text) {
  const clean = text.replace(/[\s,]/g, '');
  if (!clean) return null;
  const n = Number(clean);
  if (!/^\d*\.?\d+$/.test(clean) || n > 1e6) throw new Error('Enter a number only, such as 100 or 99.5.');
  return n;
}

// Offers the figures in the background text, only when it is clear which ones apply.
export function suggestCapacity(text = '') {
  const find = (unit) => [...text.matchAll(new RegExp(`(\\d+\\s*(?:MW\\w*)?\\s*(?:and|or|to|-|/)\\s*)?(\\d[\\d,]*(?:\\.\\d+)?)\\s*${unit}\\b`, 'gi'))];
  const found = { mwac: find('MW(?:ac)?'), mwp: find('MWp'), mwh: find('MWh') };
  if (Object.values(found).some((l) => l.length > 1 || l.some((m) => m[1]))) return null;
  const out = {};
  for (const [key, [m]] of Object.entries(found)) if (m) out[key] = parseCapacity(m[2]);
  return Object.keys(out).length ? out : null;
}
