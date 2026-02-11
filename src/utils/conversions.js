/**
 * Convert Celsius to Fahrenheit, rounded to nearest integer
 * @param {number} tempC - Temperature in Celsius
 * @returns {number} Temperature in Fahrenheit
 */
export function celsiusToFahrenheit(tempC) {
  if (tempC === null || tempC === undefined) return null;
  return Math.round((tempC * 9) / 5 + 32);
}

/**
 * Convert Fahrenheit to Celsius
 * @param {number} tempF - Temperature in Fahrenheit
 * @returns {number} Temperature in Celsius
 */
export function fahrenheitToCelsius(tempF) {
  if (tempF === null || tempF === undefined) return null;
  return ((tempF - 32) * 5) / 9;
}

/**
 * Convert NOAA GHCND temperature (tenths of Celsius) to Fahrenheit
 * @param {number} value - Temperature in tenths of Celsius
 * @returns {number} Temperature in Fahrenheit
 */
export function noaaTenthsCToFahrenheit(value) {
  if (value === null || value === undefined) return null;
  const tempC = value / 10;
  return Math.round((tempC * 9) / 5 + 32);
}

/**
 * Convert NOAA GHCND temperature (tenths of Celsius) to Celsius
 * @param {number} value - Temperature in tenths of Celsius
 * @returns {number} Temperature in Celsius
 */
export function noaaTenthsCToCelsius(value) {
  if (value === null || value === undefined) return null;
  return value / 10;
}

/**
 * Convert knots to mph
 * @param {number} knots - Speed in knots
 * @returns {number} Speed in mph
 */
export function knotsToMph(knots) {
  if (knots === null || knots === undefined) return null;
  return Math.round(knots * 1.15078);
}

/**
 * Convert meters to statute miles
 * @param {number} meters - Distance in meters
 * @returns {number} Distance in statute miles
 */
export function metersToStatuteMiles(meters) {
  if (meters === null || meters === undefined) return null;
  return meters / 1609.344;
}

/**
 * Convert hectopascals to inches of mercury
 * @param {number} hpa - Pressure in hectopascals
 * @returns {number} Pressure in inches of mercury
 */
export function hpaToInhg(hpa) {
  if (hpa === null || hpa === undefined) return null;
  return hpa * 0.02953;
}
