import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, mondayOf, lastWeekOf, progressInWeek, tasksInWeek, todayMY, weekLabel, OPEN } from '../src/weeks.js';

test('weeks run from Monday', () => {
  assert.equal(mondayOf('2026-12-22'), '2026-12-21');
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');
  assert.equal(mondayOf('2027-01-03'), '2026-12-28');
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.equal(weekLabel('2026-12-21', 4), 'Mon 21 Dec to Fri 25 Dec 2026');
});
test('the day follows Malaysia time', () => assert.equal(todayMY(new Date('2026-12-20T16:30:00Z')), '2026-12-21'));
test('open steps carry forward until done', () => {
  const t = [{ id: 1, week: '2026-12-07', closedWeek: OPEN }, { id: 2, week: '2026-12-07', closedWeek: '2026-12-14' }, { id: 3, week: '2026-12-28', closedWeek: OPEN }];
  assert.deepEqual(tasksInWeek(t, '2026-12-14').map((x) => x.id), [1, 2]);
  assert.deepEqual(tasksInWeek(t, '2026-12-21').map((x) => x.id), [1]);
});
test('progress carries until resolved or replaced', () => {
  const u = (week, closedWeek, extra) => ({ projectId: 'p', week, progress: week, closedWeek, ...extra });
  const list = [u('2026-12-07', '2026-12-14'), u('2026-12-21', OPEN)];
  assert.equal(progressInWeek(list, '2026-12-14').get('p').carried, true);
  assert.equal(progressInWeek(list, '2026-12-14', false).size, 0);
  assert.equal(progressInWeek(list, '2026-12-21').get('p').carried, undefined);
  assert.equal(progressInWeek(list, '2026-12-28').get('p').progress, '2026-12-21');
  assert.equal(progressInWeek([u('2026-12-21', '2026-12-21', { resolved: true })], '2026-12-28').size, 0);
  assert.equal(lastWeekOf(list, 'p', '2026-11-30', 'x', false), '2026-11-30');
  assert.equal(lastWeekOf(list, 'p', '2026-12-28', 'x', false), OPEN);
  assert.equal(lastWeekOf(list, 'p', '2026-12-28', 'x', true), '2026-12-28');
});
