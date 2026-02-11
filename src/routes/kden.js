import { Router } from 'express';
import { DateTime } from 'luxon';
import {
  getStationByIcao,
  getLatestDailyFeatures,
  getLatestMetarObservations,
  getRecentMetarObservations,
  getClimateStatsForMonth,
  getRecentModelRuns,
  insertModelRun,
  updateModelRunLlm,
} from '../db/queries.js';
import { runModel } from '../services/similarDays.js';
import { generateAnalysis } from '../services/openaiAnalysis.js';
import { nowLocal, todayLocal, formatLocalIso } from '../utils/timeHelpers.js';
import logger from '../utils/logger.js';

const router = Router();

const STATION_ICAO = process.env.STATION_ICAO || 'KDEN';
const STATION_TZ = process.env.STATION_TZ || 'America/Denver';

/**
 * GET /api/kden/today
 * Returns latest daily_features + last 3 METAR observations
 */
router.get('/today', async (req, res, next) => {
  try {
    const station = await getStationByIcao(STATION_ICAO);
    if (!station) {
      return res.status(404).json({ error: `Station ${STATION_ICAO} not found` });
    }

    const features = await getLatestDailyFeatures(station.id);
    const observations = await getLatestMetarObservations(station.id, 3);

    res.json({
      station: STATION_ICAO,
      features,
      recent_observations: observations.map(formatObservation),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/kden/metar?hours=6
 * Returns all METAR observations for the last N hours
 */
router.get('/metar', async (req, res, next) => {
  try {
    const hours = Math.min(parseInt(req.query.hours, 10) || 6, 24);

    const station = await getStationByIcao(STATION_ICAO);
    if (!station) {
      return res.status(404).json({ error: `Station ${STATION_ICAO} not found` });
    }

    const observations = await getRecentMetarObservations(station.id, hours);

    res.json({
      station: STATION_ICAO,
      hours,
      count: observations.length,
      observations: observations.map(formatObservation),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/kden/climate?month=3
 * Returns summary stats from daily_climate for the given month
 */
router.get('/climate', async (req, res, next) => {
  try {
    const month = parseInt(req.query.month, 10) || new Date().getMonth() + 1;

    if (month < 1 || month > 12) {
      return res.status(400).json({ error: 'Month must be between 1 and 12' });
    }

    const station = await getStationByIcao(STATION_ICAO);
    if (!station) {
      return res.status(404).json({ error: `Station ${STATION_ICAO} not found` });
    }

    const stats = await getClimateStatsForMonth(station.id, month);

    res.json({
      station: STATION_ICAO,
      month,
      stats: {
        tmax: {
          mean: stats.tmax_mean ? parseFloat(stats.tmax_mean).toFixed(1) : null,
          median: stats.tmax_median ? parseFloat(stats.tmax_median) : null,
          p10: stats.tmax_p10 ? parseFloat(stats.tmax_p10) : null,
          p90: stats.tmax_p90 ? parseFloat(stats.tmax_p90) : null,
        },
        tmin: {
          mean: stats.tmin_mean ? parseFloat(stats.tmin_mean).toFixed(1) : null,
          median: stats.tmin_median ? parseFloat(stats.tmin_median) : null,
          p10: stats.tmin_p10 ? parseFloat(stats.tmin_p10) : null,
          p90: stats.tmin_p90 ? parseFloat(stats.tmin_p90) : null,
        },
        days_in_sample: parseInt(stats.days, 10) || 0,
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/kden/model-runs?limit=10
 * Returns last N model runs
 */
router.get('/model-runs', async (req, res, next) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 10, 100);

    const station = await getStationByIcao(STATION_ICAO);
    if (!station) {
      return res.status(404).json({ error: `Station ${STATION_ICAO} not found` });
    }

    const runs = await getRecentModelRuns(station.id, limit);

    res.json({
      station: STATION_ICAO,
      count: runs.length,
      runs: runs.map((run) => ({
        id: run.id,
        date_local: run.date_local,
        run_type: run.run_type,
        run_at: run.run_at,
        as_of_local: run.as_of_local,
        probabilities: run.probabilities,
        llm_output: run.llm_output,
        llm_model: run.llm_model,
        version: run.version,
      })),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/kden/run
 * Main analysis endpoint
 */
router.post('/run', async (req, res, next) => {
  try {
    const station = await getStationByIcao(STATION_ICAO);
    if (!station) {
      return res.status(404).json({ error: `Station ${STATION_ICAO} not found` });
    }

    const dateLocal = todayLocal(STATION_TZ);
    const asOfLocal = formatLocalIso(nowLocal(STATION_TZ));

    // Load latest features
    const features = await getLatestDailyFeatures(station.id);
    if (!features) {
      return res.status(400).json({
        error: 'No daily features available. Ensure METAR data has been polled.',
      });
    }

    // Load recent observations
    const observations = await getRecentMetarObservations(station.id, 6);

    // Run deterministic model
    logger.info('Running model', { station: STATION_ICAO, dateLocal });

    const modelResult = await runModel({
      stationId: station.id,
      dateLocal,
      features,
      runType: 'tmax',
    });

    // Save model run (without LLM output)
    const modelRun = await insertModelRun({
      stationId: station.id,
      dateLocal,
      runType: 'tmax',
      asOfLocal,
      inputs: features,
      similarDays: modelResult.similar_days,
      probabilities: modelResult.probabilities,
      version: 'v1',
    });

    // Generate LLM analysis
    const llmResult = await generateAnalysis({
      station: STATION_ICAO,
      dateLocal,
      asOfLocal,
      features,
      observations,
      probabilities: modelResult.probabilities,
      filtersApplied: modelResult.filters_applied,
    });

    // Update model run with LLM output
    if (llmResult.analysis) {
      await updateModelRunLlm(
        modelRun.id,
        llmResult.analysis,
        llmResult.model,
        llmResult.promptTokens,
        llmResult.completionTokens
      );
    }

    res.json({
      run_id: modelRun.id,
      station: STATION_ICAO,
      date_local: dateLocal,
      as_of_local: asOfLocal,
      features,
      probabilities: modelResult.probabilities,
      filters_applied: modelResult.filters_applied,
      analysis: llmResult.analysis,
      recent_metar: observations.map(formatObservation),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Format observation for API response
 */
function formatObservation(obs) {
  return {
    observed_at_utc: obs.observed_at_utc,
    raw_metar: obs.raw_metar,
    temp_f: obs.temp_f !== null ? parseFloat(obs.temp_f) : null,
    temp_c: obs.temp_c !== null ? parseFloat(obs.temp_c) : null,
    dewpoint_f: obs.dewpoint_f !== null ? parseFloat(obs.dewpoint_f) : null,
    wind_dir_deg: obs.wind_dir_deg,
    wind_speed_kt: obs.wind_speed_kt !== null ? parseFloat(obs.wind_speed_kt) : null,
    wind_gust_kt: obs.wind_gust_kt !== null ? parseFloat(obs.wind_gust_kt) : null,
    wind_variable: obs.wind_variable,
    visibility_sm: obs.visibility_sm !== null ? parseFloat(obs.visibility_sm) : null,
    altimeter_inhg: obs.altimeter_inhg !== null ? parseFloat(obs.altimeter_inhg) : null,
    clouds: obs.clouds,
    flight_category: obs.flight_category,
  };
}

export default router;
