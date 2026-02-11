import pool from './pool.js';

// Station queries
export async function getStationByIcao(icao) {
  const result = await pool.query(
    'SELECT * FROM stations WHERE icao = $1',
    [icao]
  );
  return result.rows[0] || null;
}

export async function getStationById(id) {
  const result = await pool.query(
    'SELECT * FROM stations WHERE id = $1',
    [id]
  );
  return result.rows[0] || null;
}

// Daily climate queries
export async function upsertDailyClimate({ stationId, dateLocal, tmaxF, tminF, source, tmaxTimeLocal = null, tminTimeLocal = null }) {
  const result = await pool.query(
    `INSERT INTO daily_climate (station_id, date_local, tmax_f, tmin_f, source, tmax_time_local, tmin_time_local)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (station_id, date_local, source)
     DO UPDATE SET tmax_f = $3, tmin_f = $4, tmax_time_local = $6, tmin_time_local = $7
     RETURNING *`,
    [stationId, dateLocal, tmaxF, tminF, source, tmaxTimeLocal, tminTimeLocal]
  );
  return result.rows[0];
}

export async function getDailyClimateForDoyRange(stationId, doyStart, doyEnd, source = 'noaa_ghcnd') {
  // Handle year wraparound (e.g., DOY 350-15)
  let query;
  let params;

  if (doyStart <= doyEnd) {
    query = `
      SELECT * FROM daily_climate
      WHERE station_id = $1
        AND source = $2
        AND EXTRACT(DOY FROM date_local) BETWEEN $3 AND $4
      ORDER BY date_local`;
    params = [stationId, source, doyStart, doyEnd];
  } else {
    // Wrap around year boundary
    query = `
      SELECT * FROM daily_climate
      WHERE station_id = $1
        AND source = $2
        AND (EXTRACT(DOY FROM date_local) >= $3 OR EXTRACT(DOY FROM date_local) <= $4)
      ORDER BY date_local`;
    params = [stationId, source, doyStart, doyEnd];
  }

  const result = await pool.query(query, params);
  return result.rows;
}

export async function getClimateStatsForMonth(stationId, month) {
  const result = await pool.query(
    `SELECT
       AVG(tmax_f) as tmax_mean,
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY tmax_f) as tmax_median,
       PERCENTILE_CONT(0.1) WITHIN GROUP (ORDER BY tmax_f) as tmax_p10,
       PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY tmax_f) as tmax_p90,
       AVG(tmin_f) as tmin_mean,
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY tmin_f) as tmin_median,
       PERCENTILE_CONT(0.1) WITHIN GROUP (ORDER BY tmin_f) as tmin_p10,
       PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY tmin_f) as tmin_p90,
       COUNT(*) as days
     FROM daily_climate
     WHERE station_id = $1
       AND EXTRACT(MONTH FROM date_local) = $2
       AND source = 'noaa_ghcnd'`,
    [stationId, month]
  );
  return result.rows[0];
}

// METAR observations queries
export async function upsertMetarObservation(obs) {
  const result = await pool.query(
    `INSERT INTO metar_observations (
       station_id, observed_at_utc, raw_metar, temp_c, temp_f,
       dewpoint_c, dewpoint_f, wind_dir_deg, wind_speed_kt, wind_gust_kt,
       wind_variable, visibility_sm, altimeter_inhg, clouds, flight_category
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (station_id, observed_at_utc) DO NOTHING
     RETURNING *`,
    [
      obs.stationId, obs.observedAtUtc, obs.rawMetar, obs.tempC, obs.tempF,
      obs.dewpointC, obs.dewpointF, obs.windDirDeg, obs.windSpeedKt, obs.windGustKt,
      obs.windVariable, obs.visibilitySm, obs.altimeterInhg, JSON.stringify(obs.clouds), obs.flightCategory
    ]
  );
  return result.rows[0];
}

export async function getMetarObservationsInRange(stationId, startUtc, endUtc) {
  const result = await pool.query(
    `SELECT * FROM metar_observations
     WHERE station_id = $1
       AND observed_at_utc >= $2
       AND observed_at_utc < $3
     ORDER BY observed_at_utc ASC`,
    [stationId, startUtc, endUtc]
  );
  return result.rows;
}

export async function getRecentMetarObservations(stationId, hours = 6) {
  const result = await pool.query(
    `SELECT * FROM metar_observations
     WHERE station_id = $1
       AND observed_at_utc >= NOW() - INTERVAL '1 hour' * $2
     ORDER BY observed_at_utc DESC`,
    [stationId, hours]
  );
  return result.rows;
}

export async function getLatestMetarObservations(stationId, limit = 3) {
  const result = await pool.query(
    `SELECT * FROM metar_observations
     WHERE station_id = $1
     ORDER BY observed_at_utc DESC
     LIMIT $2`,
    [stationId, limit]
  );
  return result.rows;
}

// Daily features queries
export async function upsertDailyFeatures(features) {
  const result = await pool.query(
    `INSERT INTO daily_features (
       station_id, date_local, local_hour, current_temp_f, max_so_far_f,
       max_so_far_time_local, hours_since_max, min_so_far_f, min_so_far_time_local,
       temp_trend_60m_f, temp_trend_3h_f, pressure_trend_3h_inhg,
       wind_speed_latest_kt, wind_dir_latest_deg, wind_max_3h_kt,
       dewpoint_latest_f, dewpoint_min_3h_f, metar_count_today, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW())
     ON CONFLICT (station_id, date_local)
     DO UPDATE SET
       local_hour = $3, current_temp_f = $4, max_so_far_f = $5,
       max_so_far_time_local = $6, hours_since_max = $7, min_so_far_f = $8,
       min_so_far_time_local = $9, temp_trend_60m_f = $10, temp_trend_3h_f = $11,
       pressure_trend_3h_inhg = $12, wind_speed_latest_kt = $13, wind_dir_latest_deg = $14,
       wind_max_3h_kt = $15, dewpoint_latest_f = $16, dewpoint_min_3h_f = $17,
       metar_count_today = $18, updated_at = NOW()
     RETURNING *`,
    [
      features.stationId, features.dateLocal, features.localHour, features.currentTempF,
      features.maxSoFarF, features.maxSoFarTimeLocal, features.hoursSinceMax,
      features.minSoFarF, features.minSoFarTimeLocal, features.tempTrend60mF,
      features.tempTrend3hF, features.pressureTrend3hInhg, features.windSpeedLatestKt,
      features.windDirLatestDeg, features.windMax3hKt, features.dewpointLatestF,
      features.dewpointMin3hF, features.metarCountToday
    ]
  );
  return result.rows[0];
}

export async function getLatestDailyFeatures(stationId) {
  const result = await pool.query(
    `SELECT * FROM daily_features
     WHERE station_id = $1
     ORDER BY date_local DESC
     LIMIT 1`,
    [stationId]
  );
  return result.rows[0] || null;
}

export async function getDailyFeaturesForDate(stationId, dateLocal) {
  const result = await pool.query(
    `SELECT * FROM daily_features
     WHERE station_id = $1 AND date_local = $2`,
    [stationId, dateLocal]
  );
  return result.rows[0] || null;
}

// Model runs queries
export async function insertModelRun(run) {
  const result = await pool.query(
    `INSERT INTO model_runs (
       station_id, date_local, run_type, as_of_local, inputs,
       similar_days, probabilities, version
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      run.stationId, run.dateLocal, run.runType, run.asOfLocal,
      JSON.stringify(run.inputs), JSON.stringify(run.similarDays),
      JSON.stringify(run.probabilities), run.version || 'v1'
    ]
  );
  return result.rows[0];
}

export async function updateModelRunLlm(runId, llmOutput, llmModel, promptTokens, completionTokens) {
  const result = await pool.query(
    `UPDATE model_runs
     SET llm_output = $2, llm_model = $3, llm_prompt_tokens = $4, llm_completion_tokens = $5
     WHERE id = $1
     RETURNING *`,
    [runId, JSON.stringify(llmOutput), llmModel, promptTokens, completionTokens]
  );
  return result.rows[0];
}

export async function getRecentModelRuns(stationId, limit = 10) {
  const result = await pool.query(
    `SELECT * FROM model_runs
     WHERE station_id = $1
     ORDER BY run_at DESC
     LIMIT $2`,
    [stationId, limit]
  );
  return result.rows;
}

export { pool };
