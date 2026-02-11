import { getStationByIcao, upsertMetarObservation } from '../db/queries.js';
import parseMetar from '../services/metarParser.js';
import logger from '../utils/logger.js';

const METAR_SOURCE_URL = process.env.METAR_SOURCE_URL || 'https://aviationweather.gov/api/data/metar';

/**
 * Fetch METAR data from Aviation Weather Center
 * @param {string} icao - Station ICAO code
 * @param {number} hours - Hours of data to fetch (default 2)
 * @returns {Promise<string[]>} Array of raw METAR strings
 */
async function fetchMetarData(icao, hours = 2) {
  const url = `${METAR_SOURCE_URL}?ids=${icao}&hours=${hours}&format=raw`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`METAR fetch failed: ${response.status} ${response.statusText}`);
  }

  const text = await response.text();

  // Split by newlines and filter empty lines
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && (line.startsWith('METAR') || line.startsWith('SPECI') || line.startsWith(icao)));
}

/**
 * Poll METAR observations for a station
 * @param {string} icao - Station ICAO code (default KDEN)
 * @returns {Promise<{inserted: number, total: number}>}
 */
export async function pollMetar(icao = process.env.STATION_ICAO || 'KDEN') {
  logger.info('Starting METAR poll', { icao });

  const station = await getStationByIcao(icao);
  if (!station) {
    throw new Error(`Station ${icao} not found in database`);
  }

  let metarStrings;
  try {
    metarStrings = await fetchMetarData(icao);
  } catch (error) {
    logger.error('Failed to fetch METAR data', { icao, error: error.message });
    return { inserted: 0, total: 0 };
  }

  logger.info('Fetched METAR data', { icao, count: metarStrings.length });

  let inserted = 0;

  for (const rawMetar of metarStrings) {
    try {
      const parsed = parseMetar(rawMetar);

      if (!parsed.observedAtUtc) {
        logger.warn('Skipping METAR without timestamp', { rawMetar });
        continue;
      }

      const result = await upsertMetarObservation({
        stationId: station.id,
        observedAtUtc: parsed.observedAtUtc,
        rawMetar: parsed.rawMetar,
        tempC: parsed.tempC,
        tempF: parsed.tempF,
        dewpointC: parsed.dewpointC,
        dewpointF: parsed.dewpointF,
        windDirDeg: parsed.windDirDeg,
        windSpeedKt: parsed.windSpeedKt,
        windGustKt: parsed.windGustKt,
        windVariable: parsed.windVariable,
        visibilitySm: parsed.visibilitySm,
        altimeterInhg: parsed.altimeterInhg,
        clouds: parsed.clouds,
        flightCategory: parsed.flightCategory,
      });

      if (result) {
        inserted++;
      }
    } catch (error) {
      logger.warn('Failed to parse/store METAR', { rawMetar, error: error.message });
    }
  }

  logger.info('METAR poll complete', { icao, inserted, total: metarStrings.length });
  return { inserted, total: metarStrings.length };
}

export default pollMetar;
