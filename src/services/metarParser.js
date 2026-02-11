import { celsiusToFahrenheit } from '../utils/conversions.js';
import { parseMetarTimestamp } from '../utils/timeHelpers.js';

/**
 * Parse a METAR string into structured data
 * @param {string} rawMetar - Raw METAR string
 * @param {Date} referenceDate - Reference date for timestamp parsing
 * @returns {Object} Parsed METAR data
 */
export function parseMetar(rawMetar, referenceDate = new Date()) {
  const result = {
    type: 'METAR',
    station: null,
    observedAtUtc: null,
    tempC: null,
    tempF: null,
    dewpointC: null,
    dewpointF: null,
    windDirDeg: null,
    windSpeedKt: null,
    windGustKt: null,
    windVariable: false,
    visibilitySm: null,
    altimeterInhg: null,
    clouds: [],
    flightCategory: null,
    rawMetar,
  };

  const parts = rawMetar.trim().split(/\s+/);

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];

    // Type: METAR or SPECI
    if (part === 'METAR' || part === 'SPECI') {
      result.type = part;
      continue;
    }

    // Station identifier (4-letter ICAO)
    if (/^[A-Z]{4}$/.test(part) && !result.station) {
      result.station = part;
      continue;
    }

    // Timestamp (DDHHMMz)
    if (/^\d{6}Z$/i.test(part)) {
      result.observedAtUtc = parseMetarTimestamp(part, referenceDate).toJSDate();
      continue;
    }

    // Wind
    if (/^(VRB|\d{3})\d{2}(G\d{2,3})?KT$/i.test(part) || part === '00000KT') {
      parseWind(part, result);
      continue;
    }

    // Visibility (statute miles)
    if (/^\d+SM$/.test(part) || /^\d+\/\d+SM$/.test(part) || /^\d+\s+\d+\/\d+SM$/.test(part)) {
      result.visibilitySm = parseVisibility(part);
      continue;
    }

    // Check for fractional visibility (e.g., "1 1/2SM" split across parts)
    if (/^\d+$/.test(part) && parts[i + 1] && /^\d+\/\d+SM$/.test(parts[i + 1])) {
      result.visibilitySm = parseVisibility(`${part} ${parts[i + 1]}`);
      i++; // Skip next part
      continue;
    }

    // Clouds
    if (/^(SKC|CLR|FEW|SCT|BKN|OVC|VV)\d{0,3}$/i.test(part)) {
      const cloud = parseCloud(part);
      if (cloud) {
        result.clouds.push(cloud);
      }
      continue;
    }

    // Temperature/Dewpoint (TT/DD or Mxx/Myy)
    if (/^M?\d{2}\/M?\d{2}$/.test(part)) {
      parseTempDew(part, result);
      continue;
    }

    // Altimeter (Annnn)
    if (/^A\d{4}$/i.test(part)) {
      result.altimeterInhg = parseInt(part.slice(1), 10) / 100;
      continue;
    }
  }

  // Derive flight category from visibility and ceiling
  result.flightCategory = deriveFlightCategory(result.visibilitySm, result.clouds);

  return result;
}

/**
 * Parse wind from METAR
 * @param {string} windStr - Wind string (e.g., "22016G25KT", "VRB03KT", "00000KT")
 * @param {Object} result - Result object to modify
 */
function parseWind(windStr, result) {
  // Calm wind
  if (windStr === '00000KT') {
    result.windDirDeg = null;
    result.windSpeedKt = 0;
    result.windGustKt = null;
    result.windVariable = false;
    return;
  }

  // Variable wind (VRBssKT)
  const vrbMatch = windStr.match(/^VRB(\d{2,3})(G(\d{2,3}))?KT$/i);
  if (vrbMatch) {
    result.windDirDeg = null;
    result.windSpeedKt = parseInt(vrbMatch[1], 10);
    result.windGustKt = vrbMatch[3] ? parseInt(vrbMatch[3], 10) : null;
    result.windVariable = true;
    return;
  }

  // Standard wind (dddssGggKT)
  const stdMatch = windStr.match(/^(\d{3})(\d{2,3})(G(\d{2,3}))?KT$/i);
  if (stdMatch) {
    result.windDirDeg = parseInt(stdMatch[1], 10);
    result.windSpeedKt = parseInt(stdMatch[2], 10);
    result.windGustKt = stdMatch[4] ? parseInt(stdMatch[4], 10) : null;
    result.windVariable = false;
  }
}

/**
 * Parse visibility from METAR
 * @param {string} visStr - Visibility string (e.g., "10SM", "1/2SM", "1 1/2SM")
 * @returns {number|null} Visibility in statute miles
 */
function parseVisibility(visStr) {
  // Remove SM suffix
  const cleaned = visStr.replace(/SM$/i, '').trim();

  // Check for mixed number (e.g., "1 1/2")
  const mixedMatch = cleaned.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixedMatch) {
    const whole = parseInt(mixedMatch[1], 10);
    const num = parseInt(mixedMatch[2], 10);
    const denom = parseInt(mixedMatch[3], 10);
    return whole + num / denom;
  }

  // Check for fraction only (e.g., "1/2")
  const fracMatch = cleaned.match(/^(\d+)\/(\d+)$/);
  if (fracMatch) {
    return parseInt(fracMatch[1], 10) / parseInt(fracMatch[2], 10);
  }

  // Whole number
  const whole = parseFloat(cleaned);
  return isNaN(whole) ? null : whole;
}

/**
 * Parse cloud layer from METAR
 * @param {string} cloudStr - Cloud string (e.g., "SCT045", "BKN120", "CLR")
 * @returns {Object|null} Cloud layer or null
 */
function parseCloud(cloudStr) {
  // Clear sky types - return null (empty clouds array)
  if (/^(SKC|CLR)$/i.test(cloudStr)) {
    return null;
  }

  // Vertical visibility (VV)
  const vvMatch = cloudStr.match(/^VV(\d{3})$/i);
  if (vvMatch) {
    return {
      cover: 'VV',
      base_ft: parseInt(vvMatch[1], 10) * 100,
    };
  }

  // Standard cloud layers
  const match = cloudStr.match(/^(FEW|SCT|BKN|OVC)(\d{3})$/i);
  if (match) {
    return {
      cover: match[1].toUpperCase(),
      base_ft: parseInt(match[2], 10) * 100,
    };
  }

  return null;
}

/**
 * Parse temperature and dewpoint from METAR
 * @param {string} tempStr - Temp/dewpoint string (e.g., "16/M08", "M05/M12")
 * @param {Object} result - Result object to modify
 */
function parseTempDew(tempStr, result) {
  const [tempPart, dewPart] = tempStr.split('/');

  result.tempC = parseTemp(tempPart);
  result.dewpointC = parseTemp(dewPart);

  result.tempF = celsiusToFahrenheit(result.tempC);
  result.dewpointF = celsiusToFahrenheit(result.dewpointC);
}

/**
 * Parse single temperature value
 * @param {string} str - Temperature string (e.g., "16", "M08")
 * @returns {number} Temperature in Celsius
 */
function parseTemp(str) {
  const isNegative = str.startsWith('M');
  const value = parseInt(str.replace(/^M/, ''), 10);
  return isNegative ? -value : value;
}

/**
 * Derive flight category from visibility and ceiling
 * @param {number|null} visibility - Visibility in statute miles
 * @param {Array} clouds - Array of cloud layers
 * @returns {string|null} Flight category (VFR, MVFR, IFR, LIFR)
 */
function deriveFlightCategory(visibility, clouds) {
  // Find ceiling (first BKN, OVC, or VV)
  let ceiling = null;
  for (const cloud of clouds) {
    if (['BKN', 'OVC', 'VV'].includes(cloud.cover)) {
      ceiling = cloud.base_ft;
      break;
    }
  }

  // LIFR: ceiling < 500ft or visibility < 1sm
  if ((ceiling !== null && ceiling < 500) || (visibility !== null && visibility < 1)) {
    return 'LIFR';
  }

  // IFR: ceiling 500-999ft or visibility 1-3sm
  if ((ceiling !== null && ceiling < 1000) || (visibility !== null && visibility < 3)) {
    return 'IFR';
  }

  // MVFR: ceiling 1000-3000ft or visibility 3-5sm
  if ((ceiling !== null && ceiling < 3000) || (visibility !== null && visibility <= 5)) {
    return 'MVFR';
  }

  // VFR: ceiling >= 3000ft and visibility > 5sm (or no ceiling)
  return 'VFR';
}

export default parseMetar;
