import { getDailyClimateForDoyRange } from '../db/queries.js';
import { getDayOfYear, getSeasonalDoyRange } from '../utils/timeHelpers.js';
import logger from '../utils/logger.js';

const MIN_SAMPLE_SIZE = 15;
const MIN_ABSOLUTE_SIZE = 10;
const WIDEN_INCREMENT = 3;

/**
 * Run the similar-day probability model
 * @param {Object} params
 * @param {string} params.stationId - Station UUID
 * @param {string} params.dateLocal - Local date (YYYY-MM-DD)
 * @param {Object} params.features - Daily features snapshot
 * @param {string} params.runType - 'tmax' or 'tmin' (default 'tmax')
 * @returns {Promise<Object>} Model results with similar_days and probabilities
 */
export async function runModel({ stationId, dateLocal, features, runType = 'tmax' }) {
  logger.info('Running similar-day model', { stationId, dateLocal, runType });

  // Step 1: Get candidate pool based on seasonal window
  const doy = getDayOfYear(dateLocal);
  const { doyStart, doyEnd } = getSeasonalDoyRange(doy, 15);

  const candidatePool = await getDailyClimateForDoyRange(stationId, doyStart, doyEnd, 'noaa_ghcnd');

  logger.info('Candidate pool loaded', { count: candidatePool.length, doyStart, doyEnd });

  if (candidatePool.length === 0) {
    throw new Error('No historical data available for seasonal window');
  }

  // Step 2: Apply conditional filtering based on time of day
  // Parse as numbers to avoid string concatenation bugs
  const localHour = parseFloat(features.local_hour ?? features.localHour ?? 0);
  const rawMaxSoFar = features.max_so_far_f ?? features.maxSoFarF;
  const maxSoFarF = rawMaxSoFar !== null && rawMaxSoFar !== undefined ? parseFloat(rawMaxSoFar) : null;
  const hoursSinceMax = parseFloat(features.hours_since_max ?? features.hoursSinceMax ?? 0);
  const tempTrend60mF = parseFloat(features.temp_trend_60m_f ?? features.tempTrend60mF ?? 0);

  let filteredDays;
  let filterRange;
  let timeRegime;
  let widened = false;

  if (runType === 'tmax') {
    const filterResult = applyTmaxFilters({
      candidatePool,
      localHour,
      maxSoFarF,
      hoursSinceMax,
      tempTrend60mF,
    });

    filteredDays = filterResult.filteredDays;
    filterRange = filterResult.filterRange;
    timeRegime = filterResult.timeRegime;

    // Step 3: Ensure minimum sample size
    if (filteredDays.length < MIN_SAMPLE_SIZE && maxSoFarF !== null) {
      const widenedResult = widenFilter(candidatePool, filterRange, maxSoFarF, 'tmax_f');
      filteredDays = widenedResult.filteredDays;
      filterRange = widenedResult.filterRange;
      widened = true;
    }

    // If still too small, use full pool
    if (filteredDays.length < MIN_ABSOLUTE_SIZE) {
      logger.warn('Using full seasonal pool due to insufficient matches', {
        filteredCount: filteredDays.length,
        poolCount: candidatePool.length,
      });
      filteredDays = candidatePool;
      filterRange = null;
    }
  } else {
    // TMIN logic (similar structure, different field)
    filteredDays = candidatePool;
    filterRange = null;
    timeRegime = 'full_seasonal';
  }

  // Step 4: Build probability distribution
  const tempField = runType === 'tmax' ? 'tmax_f' : 'tmin_f';
  const probabilities = buildProbabilityDistribution(filteredDays, tempField);

  // Step 5: Prepare return data
  const similarDays = filteredDays.map((day) => ({
    date_local: day.date_local instanceof Date
      ? day.date_local.toISOString().slice(0, 10)
      : day.date_local,
    tmax_f: day.tmax_f,
    tmin_f: day.tmin_f,
  })).sort((a, b) => a.date_local.localeCompare(b.date_local));

  const filtersApplied = {
    seasonal_window: `±15 days of DOY ${doy}`,
    temp_range: filterRange ? `[${filterRange[0]}, ${filterRange[1]}]` : 'none',
    time_regime: timeRegime,
    sample_size: filteredDays.length,
    widened,
  };

  logger.info('Model complete', {
    sampleSize: filteredDays.length,
    timeRegime,
    mode: probabilities.stats.mode,
  });

  return {
    similar_days: similarDays,
    probabilities,
    filters_applied: filtersApplied,
  };
}

/**
 * Apply TMAX-specific filtering based on time of day
 */
function applyTmaxFilters({ candidatePool, localHour, maxSoFarF, hoursSinceMax, tempTrend60mF }) {
  let filterRange = null;
  let timeRegime;
  let filteredDays;

  // Early morning (before 10 AM local)
  if (localHour < 10) {
    timeRegime = 'early_morning';
    filteredDays = candidatePool; // Minimal filtering
    filterRange = null;
  }
  // Midday (10 AM – 2 PM local)
  else if (localHour < 14) {
    timeRegime = 'midday';
    if (maxSoFarF !== null) {
      filterRange = [maxSoFarF - 2, maxSoFarF + 12];
      filteredDays = candidatePool.filter(
        (d) => d.tmax_f >= filterRange[0] && d.tmax_f <= filterRange[1]
      );
    } else {
      filteredDays = candidatePool;
    }
  }
  // Afternoon (2 PM – 5 PM local)
  else if (localHour < 17) {
    timeRegime = 'afternoon';
    if (maxSoFarF !== null) {
      filterRange = [maxSoFarF - 1, maxSoFarF + 6];

      // Tighten if temp is falling and max was hours ago
      if (hoursSinceMax > 2 && tempTrend60mF < -1) {
        filterRange = [maxSoFarF - 1, maxSoFarF + 3];
        timeRegime = 'afternoon_tightened';
      }

      filteredDays = candidatePool.filter(
        (d) => d.tmax_f >= filterRange[0] && d.tmax_f <= filterRange[1]
      );
    } else {
      filteredDays = candidatePool;
    }
  }
  // Late day (after 5 PM local)
  else {
    timeRegime = 'late_day';
    if (maxSoFarF !== null) {
      filterRange = [maxSoFarF - 1, maxSoFarF + 2];

      // High confidence: max is very likely final
      if (hoursSinceMax > 3 && tempTrend60mF < -2) {
        filterRange = [maxSoFarF, maxSoFarF + 1];
        timeRegime = 'late_day_high_confidence';
      }

      filteredDays = candidatePool.filter(
        (d) => d.tmax_f >= filterRange[0] && d.tmax_f <= filterRange[1]
      );
    } else {
      filteredDays = candidatePool;
    }
  }

  return { filteredDays, filterRange, timeRegime };
}

/**
 * Widen filter range if sample size is too small
 */
function widenFilter(candidatePool, currentRange, centerValue, tempField) {
  let filterRange = currentRange ? [...currentRange] : [centerValue - 5, centerValue + 5];

  filterRange[0] -= WIDEN_INCREMENT;
  filterRange[1] += WIDEN_INCREMENT;

  const filteredDays = candidatePool.filter(
    (d) => d[tempField] >= filterRange[0] && d[tempField] <= filterRange[1]
  );

  return { filteredDays, filterRange };
}

/**
 * Build probability distribution from filtered days
 */
function buildProbabilityDistribution(days, tempField) {
  const histogram = {};
  const values = [];

  for (const day of days) {
    const temp = day[tempField];
    if (temp !== null && temp !== undefined) {
      histogram[temp] = (histogram[temp] || 0) + 1;
      values.push(temp);
    }
  }

  const totalDays = values.length;

  if (totalDays === 0) {
    return {
      histogram: {},
      total_days: 0,
      probabilities: {},
      cumulative_ge: {},
      stats: {
        mean: null,
        median: null,
        p10: null,
        p25: null,
        p75: null,
        p90: null,
        mode: null,
        min: null,
        max: null,
      },
    };
  }

  // Calculate probabilities
  const probabilities = {};
  for (const [temp, count] of Object.entries(histogram)) {
    probabilities[temp] = Math.round((count / totalDays) * 1000) / 1000;
  }

  // Calculate cumulative P(temp >= X)
  const sortedTemps = Object.keys(histogram).map(Number).sort((a, b) => a - b);
  const cumulativeGe = {};

  for (const temp of sortedTemps) {
    let countGe = 0;
    for (const v of values) {
      if (v >= temp) countGe++;
    }
    cumulativeGe[temp] = Math.round((countGe / totalDays) * 1000) / 1000;
  }

  // Calculate stats
  values.sort((a, b) => a - b);

  const mean = values.reduce((a, b) => a + b, 0) / totalDays;
  const median = percentile(values, 50);
  const p10 = percentile(values, 10);
  const p25 = percentile(values, 25);
  const p75 = percentile(values, 75);
  const p90 = percentile(values, 90);

  // Find mode (most frequent value)
  let mode = null;
  let maxCount = 0;
  for (const [temp, count] of Object.entries(histogram)) {
    if (count > maxCount) {
      maxCount = count;
      mode = parseInt(temp, 10);
    }
  }

  return {
    histogram,
    total_days: totalDays,
    probabilities,
    cumulative_ge: cumulativeGe,
    stats: {
      mean: Math.round(mean * 10) / 10,
      median,
      p10,
      p25,
      p75,
      p90,
      mode,
      min: values[0],
      max: values[values.length - 1],
    },
  };
}

/**
 * Calculate percentile from sorted array
 */
function percentile(sortedArr, p) {
  if (sortedArr.length === 0) return null;

  const index = (p / 100) * (sortedArr.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);

  if (lower === upper) {
    return sortedArr[lower];
  }

  const fraction = index - lower;
  return Math.round(sortedArr[lower] + (sortedArr[upper] - sortedArr[lower]) * fraction);
}

export default runModel;
