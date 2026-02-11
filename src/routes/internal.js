import { Router } from 'express';
import { pollMetar } from '../jobs/pollMetar.js';
import { updateDailyFeatures } from '../jobs/updateDailyFeatures.js';
import { captureNwsCli } from '../jobs/captureNwsCli.js';
import logger from '../utils/logger.js';

const router = Router();

/**
 * Middleware to validate internal job token
 */
function validateToken(req, res, next) {
  const token = process.env.INTERNAL_JOB_TOKEN;

  if (!token) {
    logger.warn('INTERNAL_JOB_TOKEN not configured');
    return res.status(500).json({ error: 'Internal job token not configured' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  const providedToken = authHeader.slice(7);
  if (providedToken !== token) {
    return res.status(403).json({ error: 'Invalid token' });
  }

  next();
}

// Apply token validation to all internal routes
router.use(validateToken);

/**
 * POST /internal/jobs/poll-metar
 * Trigger METAR polling job
 */
router.post('/jobs/poll-metar', async (req, res, next) => {
  try {
    logger.info('Manual trigger: poll-metar');
    const result = await pollMetar();
    res.json({
      success: true,
      job: 'poll-metar',
      result,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /internal/jobs/update-features
 * Trigger daily features update job
 */
router.post('/jobs/update-features', async (req, res, next) => {
  try {
    logger.info('Manual trigger: update-features');
    const result = await updateDailyFeatures();
    res.json({
      success: true,
      job: 'update-features',
      result,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /internal/jobs/capture-cli
 * Trigger NWS CLI capture job
 */
router.post('/jobs/capture-cli', async (req, res, next) => {
  try {
    logger.info('Manual trigger: capture-cli');
    const result = await captureNwsCli();
    res.json({
      success: true,
      job: 'capture-cli',
      result,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /internal/jobs/run-analysis
 * Trigger full analysis (calls /api/kden/run internally)
 */
router.post('/jobs/run-analysis', async (req, res, next) => {
  try {
    logger.info('Manual trigger: run-analysis');

    // Import the kden router and simulate a request
    // For simplicity, we'll just import the logic directly
    const { getStationByIcao, getLatestDailyFeatures, getRecentMetarObservations, insertModelRun, updateModelRunLlm } = await import('../db/queries.js');
    const { runModel } = await import('../services/similarDays.js');
    const { generateAnalysis } = await import('../services/openaiAnalysis.js');
    const { nowLocal, todayLocal, formatLocalIso } = await import('../utils/timeHelpers.js');

    const STATION_ICAO = process.env.STATION_ICAO || 'KDEN';
    const STATION_TZ = process.env.STATION_TZ || 'America/Denver';

    const station = await getStationByIcao(STATION_ICAO);
    if (!station) {
      return res.status(404).json({ error: `Station ${STATION_ICAO} not found` });
    }

    const dateLocal = todayLocal(STATION_TZ);
    const asOfLocal = formatLocalIso(nowLocal(STATION_TZ));

    const features = await getLatestDailyFeatures(station.id);
    if (!features) {
      return res.status(400).json({ error: 'No daily features available' });
    }

    const observations = await getRecentMetarObservations(station.id, 6);

    const modelResult = await runModel({
      stationId: station.id,
      dateLocal,
      features,
      runType: 'tmax',
    });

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

    const llmResult = await generateAnalysis({
      station: STATION_ICAO,
      dateLocal,
      asOfLocal,
      features,
      observations,
      probabilities: modelResult.probabilities,
      filtersApplied: modelResult.filters_applied,
    });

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
      success: true,
      job: 'run-analysis',
      run_id: modelRun.id,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
