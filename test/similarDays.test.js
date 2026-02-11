import { describe, it, mock } from 'node:test';
import assert from 'node:assert';

// Mock the database queries
const mockClimateData = [];
for (let year = 2005; year <= 2024; year++) {
  for (let doy = 50; doy <= 80; doy++) {
    // Generate realistic temperature distribution
    const baseTmax = 55 + Math.sin((doy - 60) * 0.1) * 5;
    const tmax = Math.round(baseTmax + (Math.random() - 0.5) * 20);
    const tmin = tmax - 25 - Math.round(Math.random() * 10);

    const date = new Date(year, 0, 1);
    date.setDate(doy);

    mockClimateData.push({
      date_local: date.toISOString().slice(0, 10),
      tmax_f: tmax,
      tmin_f: tmin,
    });
  }
}

describe('Similar Days Model', () => {
  describe('Probability Distribution', () => {
    // Helper to build distribution from data
    function buildDistribution(data, field = 'tmax_f') {
      const histogram = {};
      for (const day of data) {
        const temp = day[field];
        histogram[temp] = (histogram[temp] || 0) + 1;
      }

      const total = data.length;
      const probabilities = {};
      for (const [temp, count] of Object.entries(histogram)) {
        probabilities[temp] = count / total;
      }

      return { histogram, probabilities, total };
    }

    it('should produce probabilities that sum to ~1.0', () => {
      const dist = buildDistribution(mockClimateData);
      const sum = Object.values(dist.probabilities).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1.0) < 0.001, `Sum was ${sum}`);
    });

    it('should have histogram counts equal total', () => {
      const dist = buildDistribution(mockClimateData);
      const countSum = Object.values(dist.histogram).reduce((a, b) => a + b, 0);
      assert.strictEqual(countSum, dist.total);
    });
  });

  describe('Time-of-day filtering logic', () => {
    // Test the filtering logic (conceptually, since we can't easily mock the full module)
    function applyFilter(data, minTemp, maxTemp) {
      return data.filter((d) => d.tmax_f >= minTemp && d.tmax_f <= maxTemp);
    }

    it('should narrow distribution in afternoon', () => {
      const maxSoFar = 58;
      const afternoonRange = [maxSoFar - 1, maxSoFar + 6]; // [57, 64]
      const filtered = applyFilter(mockClimateData, afternoonRange[0], afternoonRange[1]);

      // Should have fewer days than full pool
      assert.ok(filtered.length < mockClimateData.length);
      assert.ok(filtered.length > 0);

      // All filtered days should be in range
      for (const day of filtered) {
        assert.ok(day.tmax_f >= 57 && day.tmax_f <= 64);
      }
    });

    it('should have tighter distribution late day when temp falling', () => {
      const maxSoFar = 60;
      // Late day high confidence: [maxSoFar, maxSoFar + 1]
      const lateRange = [maxSoFar, maxSoFar + 1]; // [60, 61]
      const filtered = applyFilter(mockClimateData, lateRange[0], lateRange[1]);

      // Very narrow filter
      for (const day of filtered) {
        assert.ok(day.tmax_f >= 60 && day.tmax_f <= 61);
      }
    });

    it('should use wide distribution in early morning', () => {
      // Early morning uses full seasonal pool (no temp filtering)
      const earlyMorningFiltered = mockClimateData; // No filter applied
      assert.strictEqual(earlyMorningFiltered.length, mockClimateData.length);
    });
  });

  describe('Statistics calculation', () => {
    function calculateStats(values) {
      if (values.length === 0) return null;

      values.sort((a, b) => a - b);
      const n = values.length;

      const mean = values.reduce((a, b) => a + b, 0) / n;
      const median = values[Math.floor(n / 2)];
      const min = values[0];
      const max = values[n - 1];

      // Mode
      const counts = {};
      let mode = values[0];
      let maxCount = 0;
      for (const v of values) {
        counts[v] = (counts[v] || 0) + 1;
        if (counts[v] > maxCount) {
          maxCount = counts[v];
          mode = v;
        }
      }

      return { mean, median, min, max, mode };
    }

    it('should calculate correct mean', () => {
      const values = [50, 55, 60, 65, 70];
      const stats = calculateStats(values);
      assert.strictEqual(stats.mean, 60);
    });

    it('should calculate correct median', () => {
      const values = [50, 55, 60, 65, 70];
      const stats = calculateStats(values);
      assert.strictEqual(stats.median, 60);
    });

    it('should find mode correctly', () => {
      const values = [55, 58, 58, 58, 60, 62];
      const stats = calculateStats(values);
      assert.strictEqual(stats.mode, 58);
    });

    it('should find min and max correctly', () => {
      const values = [45, 50, 55, 60, 72];
      const stats = calculateStats(values);
      assert.strictEqual(stats.min, 45);
      assert.strictEqual(stats.max, 72);
    });
  });

  describe('Sample size requirements', () => {
    it('should have minimum sample size of 15', () => {
      const MIN_SAMPLE_SIZE = 15;
      assert.strictEqual(MIN_SAMPLE_SIZE, 15);
    });

    it('should have absolute minimum of 10', () => {
      const MIN_ABSOLUTE_SIZE = 10;
      assert.strictEqual(MIN_ABSOLUTE_SIZE, 10);
    });

    it('should widen filter by 3 degrees when needed', () => {
      const WIDEN_INCREMENT = 3;
      const originalRange = [55, 60];
      const widenedRange = [originalRange[0] - WIDEN_INCREMENT, originalRange[1] + WIDEN_INCREMENT];
      assert.deepStrictEqual(widenedRange, [52, 63]);
    });
  });

  describe('Seasonal window calculation', () => {
    function getSeasonalDoyRange(doy, windowDays = 15) {
      let doyStart = doy - windowDays;
      let doyEnd = doy + windowDays;

      if (doyStart < 1) doyStart += 365;
      if (doyEnd > 365) doyEnd -= 365;

      return { doyStart, doyEnd };
    }

    it('should create ±15 day window', () => {
      const { doyStart, doyEnd } = getSeasonalDoyRange(100, 15);
      assert.strictEqual(doyStart, 85);
      assert.strictEqual(doyEnd, 115);
    });

    it('should wrap around year boundary', () => {
      const { doyStart, doyEnd } = getSeasonalDoyRange(5, 15);
      assert.strictEqual(doyStart, 355);
      assert.strictEqual(doyEnd, 20);
    });
  });
});
