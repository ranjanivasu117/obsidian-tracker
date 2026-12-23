// Capacity is kept as two figures per project: solar in MWac and battery storage in MWh.
export const UNITS = [['mwac', 'Solar', 'MWac'], ['mwh', 'BESS', 'MWh']];
export const show = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: 3 });
export const total = (projects, key) => projects.reduce((sum, p) => sum + (p[key] || 0), 0);
export const recorded = (p) => p.mwac != null || p.mwh != null;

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
  const [mw, mwh] = [find('MW(?:ac)?'), find('MWh')];
  if (mw.length > 1 || mwh.length > 1 || [...mw, ...mwh].some((m) => m[1])) return null;
  const out = {};
  if (mw[0]) out.mwac = parseCapacity(mw[0][2]);
  if (mwh[0]) out.mwh = parseCapacity(mwh[0][2]);
  return Object.keys(out).length ? out : null;
}
