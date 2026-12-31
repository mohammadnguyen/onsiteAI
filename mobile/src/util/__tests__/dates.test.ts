/** Counting in calendar days, and the short form of a day. */
import { addDaysISO, daysBetweenISO, formatDayShort } from '../dates';

it('counts whole days, also over a month, a year, and a night the clock changes', () => {
  expect(daysBetweenISO('2026-12-28', '2027-01-04')).toBe(7);
  expect(daysBetweenISO('2027-01-04', '2026-12-28')).toBe(-7);
  expect(daysBetweenISO('2027-01-01', '2027-01-01')).toBe(0);
  // Sydney: 23 and 25 hours long.
  expect(daysBetweenISO('2026-10-03', '2026-10-05')).toBe(2);
  expect(daysBetweenISO('2027-04-03', '2027-04-05')).toBe(2);
});

it('adds days the same way', () => {
  expect(addDaysISO('2026-12-28', 7)).toBe('2027-01-04');
  expect(addDaysISO('2028-02-28', 1)).toBe('2028-02-29');
  expect(addDaysISO('2026-10-03', 2)).toBe('2026-10-05');
  expect(addDaysISO('2027-01-01', -1)).toBe('2026-12-31');
});

it('leaves the year out only while there is no doubt which one is meant', () => {
  expect(formatDayShort('2026-12-22', '2027-01-01')).toBe('22/12');
  expect(formatDayShort('2027-06-30', '2027-01-01')).toBe('30/6');
  expect(formatDayShort('2027-07-01', '2027-01-01')).toBe('1/7/2027');
  expect(formatDayShort('2026-02-03', '2027-01-01')).toBe('3/2/2026');
});
