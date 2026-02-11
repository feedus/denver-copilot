import { DateTime } from 'luxon';
import {
  getStationByIcao,
  getMetarObservationsInRange,
  upsertDailyFeatures,
} from '../db/queries.js';
import {
  nowLocal,
  todayLocal,
  currentLocalHour,
  getUtcWindowForLocalDate,
  utcToLocal,
  hoursBetween,
  findNearestObservation,
} from '../utils/timeHelpers.js';
import logger from '../utils/logger.js';

/**
 * Update daily features for a station
 * @param {string} icao - Station ICAO code (default KDEN)
 * @returns {Promise<Object>} Updated daily features
 */
export async function updateDailyFeatures(icao = process.env.STATION_ICAO || 'KDEN') {
  const timezone = process.env.STATION_TZ || 'America/Denver';

  logger.info('Starting daily features update', { icao });

  const station = await getStationByIcao(icao);
  if (!station) {
    throw new Error(`Station ${icao} not found in database`);
  }

  const dateLocal = todayLocal(timezone);
  const { startUtc, endUtc } = getUtcWindowForLocalDate(dateLocal, timezone);

  // Get all METAR observations for today
  const observations = await getMetarObservationsInRange(
    station.id,
    startUtc.toJSDate(),
    endUtc.toJSDate()
  );

  if (observations.length === 0) {
    logger.warn('No observations found for today', { icao, dateLocal });
    return null;
  }

  logger.info('Processing observations', { icao, count: observations.length });

  const now = DateTime.utc();
  const localHour = currentLocalHour(timezone);

  // Get latest observation
  const latestObs = observations[observations.length - 1];

  // Calculate max and min so far
  let maxSoFarF = -Infinity;
  let maxSoFarObs = null;
  let minSoFarF = Infinity;
  let minSoFarObs = null;

  for (const obs of observations) {
    if (obs.temp_f !== null) {
      const tempF = parseFloat(obs.temp_f);
      if (tempF > maxSoFarF) {
        maxSoFarF = tempF;
        maxSoFarObs = obs;
      }
      if (tempF < minSoFarF) {
        minSoFarF = tempF;
        minSoFarObs = obs;
      }
    }
  }

  // Handle case where no valid temps found
  if (maxSoFarF === -Infinity) maxSoFarF = null;
  if (minSoFarF === Infinity) minSoFarF = null;

  // Calculate hours since max
  let hoursSinceMax = null;
  let maxSoFarTimeLocal = null;
  if (maxSoFarObs) {
    maxSoFarTimeLocal = utcToLocal(maxSoFarObs.observed_at_utc, timezone).toJSDate();
    hoursSinceMax = hoursBetween(maxSoFarObs.observed_at_utc, now.toJSDate());
  }

  let minSoFarTimeLocal = null;
  if (minSoFarObs) {
    minSoFarTimeLocal = utcToLocal(minSoFarObs.observed_at_utc, timezone).toJSDate();
  }

  // Calculate trends (need at least 2 observations)
  let tempTrend60mF = null;
  let tempTrend3hF = null;
  let pressureTrend3hInhg = null;

  if (observations.length >= 2) {
    const latestTemp = latestObs.temp_f !== null ? parseFloat(latestObs.temp_f) : null;
    const latestAltimeter = latestObs.altimeter_inhg !== null ? parseFloat(latestObs.altimeter_inhg) : null;

    // Find observation ~60 minutes ago
    const target60m = now.minus({ minutes: 60 });
    const obs60m = findNearestObservation(observations, target60m, 20);
    if (obs60m && latestTemp !== null && obs60m.temp_f !== null) {
      tempTrend60mF = Math.round((latestTemp - parseFloat(obs60m.temp_f)) * 10) / 10;
    }

    // Find observation ~3 hours ago
    const target3h = now.minus({ hours: 3 });
    const obs3h = findNearestObservation(observations, target3h, 30);
    if (obs3h && latestTemp !== null && obs3h.temp_f !== null) {
      tempTrend3hF = Math.round((latestTemp - parseFloat(obs3h.temp_f)) * 10) / 10;
    }
    if (obs3h && latestAltimeter !== null && obs3h.altimeter_inhg !== null) {
      pressureTrend3hInhg = Math.round((latestAltimeter - parseFloat(obs3h.altimeter_inhg)) * 100) / 100;
    }
  }

  // Calculate wind max in last 3 hours
  const threeHoursAgo = now.minus({ hours: 3 });
  let windMax3hKt = 0;
  let dewpointMin3hF = Infinity;

  for (const obs of observations) {
    const obsTime = DateTime.fromJSDate(
      obs.observed_at_utc instanceof Date ? obs.observed_at_utc : new Date(obs.observed_at_utc)
    );

    if (obsTime >= threeHoursAgo) {
      const speed = obs.wind_speed_kt !== null ? parseFloat(obs.wind_speed_kt) : 0;
      const gust = obs.wind_gust_kt !== null ? parseFloat(obs.wind_gust_kt) : 0;
      const maxWind = Math.max(speed, gust);
      if (maxWind > windMax3hKt) {
        windMax3hKt = maxWind;
      }

      if (obs.dewpoint_f !== null) {
        const dewF = parseFloat(obs.dewpoint_f);
        if (dewF < dewpointMin3hF) {
          dewpointMin3hF = dewF;
        }
      }
    }
  }

  if (dewpointMin3hF === Infinity) dewpointMin3hF = null;

  // Build features object
  const features = {
    stationId: station.id,
    dateLocal,
    localHour: Math.round(localHour * 10) / 10,
    currentTempF: latestObs.temp_f !== null ? parseFloat(latestObs.temp_f) : null,
    maxSoFarF,
    maxSoFarTimeLocal,
    hoursSinceMax,
    minSoFarF,
    minSoFarTimeLocal,
    tempTrend60mF,
    tempTrend3hF,
    pressureTrend3hInhg,
    windSpeedLatestKt: latestObs.wind_speed_kt !== null ? parseFloat(latestObs.wind_speed_kt) : null,
    windDirLatestDeg: latestObs.wind_dir_deg,
    windMax3hKt: windMax3hKt > 0 ? windMax3hKt : null,
    dewpointLatestF: latestObs.dewpoint_f !== null ? parseFloat(latestObs.dewpoint_f) : null,
    dewpointMin3hF,
    metarCountToday: observations.length,
  };

  const result = await upsertDailyFeatures(features);
  logger.info('Daily features updated', { icao, dateLocal, metarCount: observations.length });

  return result;
}

export default updateDailyFeatures;
