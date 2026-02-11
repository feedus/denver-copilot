import { DateTime } from 'luxon';

/**
 * Get the current local time for a timezone
 * @param {string} timezone - IANA timezone string (e.g., 'America/Denver')
 * @returns {DateTime} Luxon DateTime object
 */
export function nowLocal(timezone = 'America/Denver') {
  return DateTime.now().setZone(timezone);
}

/**
 * Get the local date string (YYYY-MM-DD) for a timezone
 * @param {string} timezone - IANA timezone string
 * @returns {string} Date string in YYYY-MM-DD format
 */
export function todayLocal(timezone = 'America/Denver') {
  return nowLocal(timezone).toISODate();
}

/**
 * Get the fractional local hour (e.g., 14:30 = 14.5)
 * @param {string} timezone - IANA timezone string
 * @returns {number} Fractional hour
 */
export function currentLocalHour(timezone = 'America/Denver') {
  const now = nowLocal(timezone);
  return now.hour + now.minute / 60;
}

/**
 * Get the UTC window (start and end) for a local date
 * @param {string} dateLocal - Local date string (YYYY-MM-DD)
 * @param {string} timezone - IANA timezone string
 * @returns {{startUtc: DateTime, endUtc: DateTime}} Start and end UTC DateTimes
 */
export function getUtcWindowForLocalDate(dateLocal, timezone = 'America/Denver') {
  const [year, month, day] = dateLocal.split('-').map(Number);

  const startLocal = DateTime.fromObject(
    { year, month, day, hour: 0, minute: 0, second: 0 },
    { zone: timezone }
  );

  const endLocal = startLocal.plus({ days: 1 });

  return {
    startUtc: startLocal.toUTC(),
    endUtc: endLocal.toUTC(),
  };
}

/**
 * Convert a UTC timestamp to local time
 * @param {Date|string} utcTimestamp - UTC timestamp
 * @param {string} timezone - IANA timezone string
 * @returns {DateTime} Luxon DateTime in local timezone
 */
export function utcToLocal(utcTimestamp, timezone = 'America/Denver') {
  return DateTime.fromJSDate(
    utcTimestamp instanceof Date ? utcTimestamp : new Date(utcTimestamp)
  ).setZone(timezone);
}

/**
 * Get day of year (1-366) for a date
 * @param {string} dateLocal - Local date string (YYYY-MM-DD)
 * @returns {number} Day of year
 */
export function getDayOfYear(dateLocal) {
  const [year, month, day] = dateLocal.split('-').map(Number);
  const dt = DateTime.fromObject({ year, month, day });
  return dt.ordinal;
}

/**
 * Get the DOY range for seasonal matching
 * @param {number} doy - Day of year
 * @param {number} windowDays - Days on either side (default 15)
 * @returns {{doyStart: number, doyEnd: number}} Start and end DOY (may wrap)
 */
export function getSeasonalDoyRange(doy, windowDays = 15) {
  let doyStart = doy - windowDays;
  let doyEnd = doy + windowDays;

  // Handle wraparound
  if (doyStart < 1) doyStart += 365;
  if (doyEnd > 365) doyEnd -= 365;

  return { doyStart, doyEnd };
}

/**
 * Parse METAR timestamp to full UTC DateTime
 * Handles month/year rollover
 * @param {string} timeStr - METAR time string (DDHHMMz)
 * @param {Date} referenceDate - Reference date for year/month context
 * @returns {DateTime} Full UTC DateTime
 */
export function parseMetarTimestamp(timeStr, referenceDate = new Date()) {
  // Remove the 'Z' suffix if present
  const cleaned = timeStr.replace(/z$/i, '');

  const day = parseInt(cleaned.slice(0, 2), 10);
  const hour = parseInt(cleaned.slice(2, 4), 10);
  const minute = parseInt(cleaned.slice(4, 6), 10);

  const ref = DateTime.fromJSDate(referenceDate).toUTC();
  let result = DateTime.utc(ref.year, ref.month, day, hour, minute);

  // Handle month rollover: if the METAR day is much greater than reference day,
  // the METAR is probably from the previous month
  if (day > ref.day + 15) {
    result = result.minus({ months: 1 });
  }
  // If the METAR day is much less than reference day, it might be next month
  else if (day < ref.day - 15) {
    result = result.plus({ months: 1 });
  }

  return result;
}

/**
 * Find the observation nearest to a target time
 * @param {Array} observations - Array of observations with observed_at_utc
 * @param {DateTime} targetUtc - Target UTC time
 * @param {number} toleranceMinutes - Maximum tolerance in minutes
 * @returns {Object|null} Nearest observation or null if none within tolerance
 */
export function findNearestObservation(observations, targetUtc, toleranceMinutes = 15) {
  let nearest = null;
  let nearestDiff = Infinity;

  for (const obs of observations) {
    const obsTime = DateTime.fromJSDate(
      obs.observed_at_utc instanceof Date ? obs.observed_at_utc : new Date(obs.observed_at_utc)
    );
    const diff = Math.abs(obsTime.diff(targetUtc, 'minutes').minutes);

    if (diff < nearestDiff && diff <= toleranceMinutes) {
      nearest = obs;
      nearestDiff = diff;
    }
  }

  return nearest;
}

/**
 * Calculate hours between two timestamps
 * @param {Date|string} start - Start timestamp
 * @param {Date|string} end - End timestamp
 * @returns {number} Hours (rounded to 1 decimal)
 */
export function hoursBetween(start, end) {
  const startDt = DateTime.fromJSDate(
    start instanceof Date ? start : new Date(start)
  );
  const endDt = DateTime.fromJSDate(
    end instanceof Date ? end : new Date(end)
  );

  const hours = endDt.diff(startDt, 'hours').hours;
  return Math.round(hours * 10) / 10;
}

/**
 * Format a DateTime as ISO string with timezone
 * @param {DateTime} dt - Luxon DateTime
 * @returns {string} ISO format string with offset
 */
export function formatLocalIso(dt) {
  return dt.toISO();
}
