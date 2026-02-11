import { describe, it } from 'node:test';
import assert from 'node:assert';
import { DateTime } from 'luxon';
import {
  getUtcWindowForLocalDate,
  getDayOfYear,
  getSeasonalDoyRange,
  parseMetarTimestamp,
  findNearestObservation,
  hoursBetween,
} from '../src/utils/timeHelpers.js';

describe('Time Helpers', () => {
  describe('getUtcWindowForLocalDate', () => {
    it('should return correct UTC window for standard time', () => {
      // January 15 in Denver (MST = UTC-7)
      const { startUtc, endUtc } = getUtcWindowForLocalDate('2025-01-15', 'America/Denver');

      // Midnight local = 7:00 AM UTC
      assert.strictEqual(startUtc.hour, 7);
      assert.strictEqual(startUtc.day, 15);

      // Midnight next day local = 7:00 AM UTC next day
      assert.strictEqual(endUtc.hour, 7);
      assert.strictEqual(endUtc.day, 16);
    });

    it('should return correct UTC window for daylight time', () => {
      // July 15 in Denver (MDT = UTC-6)
      const { startUtc, endUtc } = getUtcWindowForLocalDate('2025-07-15', 'America/Denver');

      // Midnight local = 6:00 AM UTC
      assert.strictEqual(startUtc.hour, 6);
      assert.strictEqual(startUtc.day, 15);

      // Midnight next day local = 6:00 AM UTC next day
      assert.strictEqual(endUtc.hour, 6);
      assert.strictEqual(endUtc.day, 16);
    });

    it('should handle DST transition (spring forward)', () => {
      // March 9, 2025 is DST transition day in Denver
      const { startUtc, endUtc } = getUtcWindowForLocalDate('2025-03-09', 'America/Denver');

      // Start of day is still MST (UTC-7)
      assert.strictEqual(startUtc.hour, 7);

      // End of day is MDT (UTC-6), but should still be 24 hours later
      const hoursDiff = endUtc.diff(startUtc, 'hours').hours;
      // DST day is 23 hours long
      assert.strictEqual(hoursDiff, 23);
    });

    it('should handle DST transition (fall back)', () => {
      // November 2, 2025 is DST transition day in Denver
      const { startUtc, endUtc } = getUtcWindowForLocalDate('2025-11-02', 'America/Denver');

      const hoursDiff = endUtc.diff(startUtc, 'hours').hours;
      // Fall back day is 25 hours long
      assert.strictEqual(hoursDiff, 25);
    });
  });

  describe('getDayOfYear', () => {
    it('should return correct DOY for Jan 1', () => {
      assert.strictEqual(getDayOfYear('2025-01-01'), 1);
    });

    it('should return correct DOY for Dec 31 non-leap year', () => {
      assert.strictEqual(getDayOfYear('2025-12-31'), 365);
    });

    it('should return correct DOY for Dec 31 leap year', () => {
      assert.strictEqual(getDayOfYear('2024-12-31'), 366);
    });

    it('should return correct DOY for mid-year', () => {
      // July 4, 2025 = day 185
      assert.strictEqual(getDayOfYear('2025-07-04'), 185);
    });
  });

  describe('getSeasonalDoyRange', () => {
    it('should return correct range for mid-year', () => {
      const { doyStart, doyEnd } = getSeasonalDoyRange(100, 15);
      assert.strictEqual(doyStart, 85);
      assert.strictEqual(doyEnd, 115);
    });

    it('should wrap around at year start', () => {
      const { doyStart, doyEnd } = getSeasonalDoyRange(5, 15);
      // 5 - 15 = -10 + 365 = 355
      assert.strictEqual(doyStart, 355);
      assert.strictEqual(doyEnd, 20);
    });

    it('should wrap around at year end', () => {
      const { doyStart, doyEnd } = getSeasonalDoyRange(360, 15);
      assert.strictEqual(doyStart, 345);
      // 360 + 15 = 375 - 365 = 10
      assert.strictEqual(doyEnd, 10);
    });
  });

  describe('parseMetarTimestamp', () => {
    it('should parse standard timestamp', () => {
      const result = parseMetarTimestamp('051853Z', new Date('2025-03-05T20:00:00Z'));
      assert.strictEqual(result.day, 5);
      assert.strictEqual(result.hour, 18);
      assert.strictEqual(result.minute, 53);
      assert.strictEqual(result.month, 3);
    });

    it('should handle month rollover (METAR from previous month)', () => {
      // Reference is March 2, but METAR says day 28 (February)
      const result = parseMetarTimestamp('281500Z', new Date('2025-03-02T12:00:00Z'));
      assert.strictEqual(result.month, 2); // February
      assert.strictEqual(result.day, 28);
    });

    it('should handle month rollover (METAR from next month)', () => {
      // Reference is Feb 28, but METAR says day 1 (March)
      const result = parseMetarTimestamp('010200Z', new Date('2025-02-28T23:00:00Z'));
      assert.strictEqual(result.month, 3); // March
      assert.strictEqual(result.day, 1);
    });
  });

  describe('findNearestObservation', () => {
    const observations = [
      { observed_at_utc: new Date('2025-03-05T12:00:00Z'), temp_f: 50 },
      { observed_at_utc: new Date('2025-03-05T12:55:00Z'), temp_f: 52 },
      { observed_at_utc: new Date('2025-03-05T13:53:00Z'), temp_f: 55 },
      { observed_at_utc: new Date('2025-03-05T14:53:00Z'), temp_f: 58 },
    ];

    it('should find exact match', () => {
      const target = DateTime.fromISO('2025-03-05T12:55:00Z');
      const result = findNearestObservation(observations, target, 15);
      assert.strictEqual(result.temp_f, 52);
    });

    it('should find nearest within tolerance', () => {
      const target = DateTime.fromISO('2025-03-05T13:00:00Z');
      const result = findNearestObservation(observations, target, 15);
      // 12:55 is 5 minutes away, 13:53 is 53 minutes away
      assert.strictEqual(result.temp_f, 52);
    });

    it('should return null if none within tolerance', () => {
      const target = DateTime.fromISO('2025-03-05T11:00:00Z');
      const result = findNearestObservation(observations, target, 15);
      assert.strictEqual(result, null);
    });
  });

  describe('hoursBetween', () => {
    it('should calculate hours between timestamps', () => {
      const start = new Date('2025-03-05T10:00:00Z');
      const end = new Date('2025-03-05T13:30:00Z');
      assert.strictEqual(hoursBetween(start, end), 3.5);
    });

    it('should handle negative differences', () => {
      const start = new Date('2025-03-05T13:30:00Z');
      const end = new Date('2025-03-05T10:00:00Z');
      assert.strictEqual(hoursBetween(start, end), -3.5);
    });
  });
});
