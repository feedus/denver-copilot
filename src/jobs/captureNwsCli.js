import { DateTime } from 'luxon';
import { getStationByIcao, upsertDailyClimate } from '../db/queries.js';
import logger from '../utils/logger.js';

const NWS_CLI_BASE_URL = 'https://forecast.weather.gov/product.php';

/**
 * Fetch NWS CLI product text
 * @param {string} location - NWS CLI location (e.g., 'DEN')
 * @returns {Promise<string>} CLI product text
 */
async function fetchCliProduct(location) {
  // BOU is the NWS office for Denver
  const url = `${NWS_CLI_BASE_URL}?site=BOU&issuedby=${location}&product=CLI&format=txt`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`NWS CLI fetch failed: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

/**
 * Parse CLI product text for temperature data
 * @param {string} text - CLI product text
 * @returns {Object|null} Parsed data or null if parsing fails
 */
function parseCliProduct(text) {
  const result = {
    date: null,
    tmaxF: null,
    tminF: null,
    tmaxTime: null,
    tminTime: null,
  };

  // Find the date from the header
  // Example: "CLIMATE REPORT FOR DENVER INTERNATIONAL AP"
  // The date is usually in the format: "CLIMATE REPORT" followed by date info

  // Look for date pattern like "MARCH 15 2025" or similar
  const datePatterns = [
    /CLIMATE REPORT.*?(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+(\d{4})/i,
    /FOR\s+(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s+(\d{4})/i,
    /(\d{1,2})\s+(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+(\d{4})/i,
  ];

  const monthMap = {
    JAN: 1, JANUARY: 1,
    FEB: 2, FEBRUARY: 2,
    MAR: 3, MARCH: 3,
    APR: 4, APRIL: 4,
    MAY: 5,
    JUN: 6, JUNE: 6,
    JUL: 7, JULY: 7,
    AUG: 8, AUGUST: 8,
    SEP: 9, SEPTEMBER: 9,
    OCT: 10, OCTOBER: 10,
    NOV: 11, NOVEMBER: 11,
    DEC: 12, DECEMBER: 12,
  };

  for (const pattern of datePatterns) {
    const match = text.match(pattern);
    if (match) {
      const day = parseInt(match[1], 10);
      const monthStr = match[2].toUpperCase();
      const year = parseInt(match[3], 10);
      const month = monthMap[monthStr];

      if (month) {
        result.date = DateTime.fromObject({ year, month, day }).toISODate();
        break;
      }
    }
  }

  // If no date found, assume yesterday (CLI is typically for the previous day)
  if (!result.date) {
    result.date = DateTime.now()
      .setZone('America/Denver')
      .minus({ days: 1 })
      .toISODate();
  }

  // Parse maximum temperature
  // Format: "MAXIMUM TEMPERATURE (F)       63" or similar
  const tmaxMatch = text.match(/MAXIMUM\s+TEMPERATURE\s*\(F\)\s+(-?\d+)/i);
  if (tmaxMatch) {
    result.tmaxF = parseInt(tmaxMatch[1], 10);
  }

  // Parse minimum temperature
  const tminMatch = text.match(/MINIMUM\s+TEMPERATURE\s*\(F\)\s+(-?\d+)/i);
  if (tminMatch) {
    result.tminF = parseInt(tminMatch[1], 10);
  }

  // Try to parse time of max/min if available
  // Format varies, e.g., "TIME OF MAX TEMPERATURE  1:23 PM"
  const tmaxTimeMatch = text.match(/TIME\s+OF\s+MAX(?:IMUM)?\s+(?:TEMPERATURE)?\s*(\d{1,2}):?(\d{2})?\s*(AM|PM)/i);
  if (tmaxTimeMatch) {
    let hour = parseInt(tmaxTimeMatch[1], 10);
    const minute = tmaxTimeMatch[2] ? parseInt(tmaxTimeMatch[2], 10) : 0;
    const ampm = tmaxTimeMatch[3].toUpperCase();

    if (ampm === 'PM' && hour !== 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;

    result.tmaxTime = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}:00`;
  }

  const tminTimeMatch = text.match(/TIME\s+OF\s+MIN(?:IMUM)?\s+(?:TEMPERATURE)?\s*(\d{1,2}):?(\d{2})?\s*(AM|PM)/i);
  if (tminTimeMatch) {
    let hour = parseInt(tminTimeMatch[1], 10);
    const minute = tminTimeMatch[2] ? parseInt(tminTimeMatch[2], 10) : 0;
    const ampm = tminTimeMatch[3].toUpperCase();

    if (ampm === 'PM' && hour !== 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;

    result.tminTime = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}:00`;
  }

  // Validate we got the essential data
  if (result.tmaxF === null || result.tminF === null) {
    return null;
  }

  return result;
}

/**
 * Capture NWS CLI data for a station
 * @param {string} icao - Station ICAO code (default KDEN)
 * @returns {Promise<Object|null>} Captured data or null if failed
 */
export async function captureNwsCli(icao = process.env.STATION_ICAO || 'KDEN') {
  const nwsLocation = process.env.NWS_CLI_LOCATION || 'DEN';

  logger.info('Starting NWS CLI capture', { icao, nwsLocation });

  const station = await getStationByIcao(icao);
  if (!station) {
    throw new Error(`Station ${icao} not found in database`);
  }

  let cliText;
  try {
    cliText = await fetchCliProduct(nwsLocation);
  } catch (error) {
    logger.error('Failed to fetch NWS CLI', { nwsLocation, error: error.message });
    return null;
  }

  const parsed = parseCliProduct(cliText);
  if (!parsed) {
    logger.error('Failed to parse NWS CLI', { nwsLocation });
    return null;
  }

  logger.info('Parsed NWS CLI', {
    date: parsed.date,
    tmaxF: parsed.tmaxF,
    tminF: parsed.tminF,
  });

  // Upsert into daily_climate
  const result = await upsertDailyClimate({
    stationId: station.id,
    dateLocal: parsed.date,
    tmaxF: parsed.tmaxF,
    tminF: parsed.tminF,
    source: 'nws_cli',
    tmaxTimeLocal: parsed.tmaxTime,
    tminTimeLocal: parsed.tminTime,
  });

  logger.info('NWS CLI data stored', { icao, date: parsed.date });
  return result;
}

export default captureNwsCli;
