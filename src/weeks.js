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
// Open steps carry forward each week until they are done.
export const tasksInWeek = (tasks, week) => tasks.filter((t) => t.week <= week && t.closedWeek >= week);
