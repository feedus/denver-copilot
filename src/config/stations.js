// Station configuration
// Currently hardcoded for KDEN, but schema supports multi-station

export const KDEN = {
  icao: 'KDEN',
  name: 'Denver International Airport',
  timezone: 'America/Denver',
  noaaStationId: 'USW00003017',
  nwsCliLocation: 'DEN',
  lat: 39.8561,
  lon: -104.6737,
};

export const stations = {
  KDEN,
};

export default stations;
