// A week is identified by the ISO date of its Monday, e.g. "2026-12-21".
export const OPEN = '9999-12-31';
const DAY = 864e5;
const parse = (iso) => new Date(iso + 'T00:00:00Z');
export const addDays = (iso, n) => new Date(+parse(iso) + n * DAY).toISOString().slice(0, 10);
export const todayMY = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const mondayOf = (iso) => addDays(iso, -((parse(iso).getUTCDay() + 6) % 7));
export const fmt = (iso, opts = { day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(parse(iso));
export const weekLabel = (week, closeOffset) => {
  const end = addDays(week, closeOffset);
  return `${fmt(week, { weekday: 'short', day: 'numeric', month: 'short' })} to ${fmt(end, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`.replaceAll(',', '');
};
export const CLOSE_DAYS = [
  [1, 'Tuesday, same week'], [2, 'Wednesday'], [3, 'Thursday'], [4, 'Friday'], [5, 'Saturday'], [6, 'Sunday'], [8, 'Tuesday, following week'],
];
export const stamp = (ms) =>
  ms ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ms)) : '';
// Open steps carry forward each week until they are done, unless carrying is switched off.
export const tasksInWeek = (tasks, week, carry = true) => tasks.filter((t) => (carry ? t.week <= week : t.week === week) && t.closedWeek >= week);

// The latest unresolved entry before this week, if it is still running.
export const priorEntry = (updates, projectId, week) =>
  updates.filter((u) => u.projectId === projectId && u.week < week && u.progress && !u.resolved && u.closedWeek >= week)
    .sort((a, b) => b.week.localeCompare(a.week))[0];

// One entry per project: this week's own, otherwise the unresolved one carried in.
export function progressInWeek(updates, week, carry = true) {
  const out = new Map();
  for (const id of new Set(updates.map((u) => u.projectId))) {
    const own = updates.find((u) => u.projectId === id && u.week === week && u.progress);
    const prior = !own && carry && priorEntry(updates, id, week);
    if (own) out.set(id, own); else if (prior) out.set(id, { ...prior, carried: true });
  }
  return out;
}

// An entry runs until it is resolved or a later entry replaces it.
export function lastWeekOf(updates, projectId, week, text, resolved) {
  if (resolved || !text) return week;
  const later = updates.filter((u) => u.projectId === projectId && u.week > week).map((u) => u.week).sort()[0];
  return later ? addDays(later, -7) : OPEN;
}
