import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, mondayOf, tasksInWeek, todayMY, weekLabel, OPEN } from '../src/weeks.js';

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
