import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarWindow } from '../calendar.mjs';

test('calendar windows include leap day and cross year boundaries', () => {
  assert.equal(calendarWindow('2024-02-29', 'month').dates.length, 29);
  assert.deepEqual(calendarWindow('2027-01-01', 'week').dates, [
    '2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02'
  ]);
  assert.deepEqual(calendarWindow('2026-11-26','day').dates, ['2026-11-26']);
});
