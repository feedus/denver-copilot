import dotenv from 'dotenv';
import pg from 'pg';
import { DateTime } from 'luxon';
import { noaaTenthsCToFahrenheit } from '../src/utils/conversions.js';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const NOAA_BASE_URL = 'https://www.ncei.noaa.gov/cdo-web/api/v2/data';
const DATASET_ID = 'GHCND';
const DATATYPES = 'TMAX,TMIN';
const LIMIT = 1000;
const DELAY_MS = 250; // 250ms between requests (4 req/sec, under NOAA's 5/sec limit)
const MAX_RETRIES = 3;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchNoaaData(stationId, startDate, endDate, offset = 0) {
  const url = new URL(NOAA_BASE_URL);
  url.searchParams.set('datasetid', DATASET_ID);
  url.searchParams.set('stationid', `GHCND:${stationId}`);
  url.searchParams.set('datatypeid', DATATYPES);
  url.searchParams.set('startdate', startDate);
  url.searchParams.set('enddate', endDate);
  url.searchParams.set('units', 'metric');
  url.searchParams.set('limit', LIMIT.toString());
  url.searchParams.set('offset', offset.toString());

  const response = await fetch(url.toString(), {
    headers: {
      token: process.env.NOAA_TOKEN,
    },
  });

  if (!response.ok) {
    throw new Error(`NOAA API error: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

async function fetchYearChunk(stationId, startDate, endDate, retryCount = 0) {
  try {
    const allResults = [];
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const data = await fetchNoaaData(stationId, startDate, endDate, offset);

      if (data.results && data.results.length > 0) {
        allResults.push(...data.results);
        offset += LIMIT;

        // Check if there are more results
        if (data.metadata && data.metadata.resultset) {
          hasMore = offset < data.metadata.resultset.count;
        } else {
          hasMore = data.results.length === LIMIT;
        }

        if (hasMore) {
          await sleep(DELAY_MS);
        }
      } else {
        hasMore = false;
      }
    }

    return allResults;
  } catch (error) {
    if (retryCount < MAX_RETRIES) {
      console.log(`Retrying ${startDate} to ${endDate} (attempt ${retryCount + 2}/${MAX_RETRIES + 1})...`);
      await sleep(DELAY_MS * Math.pow(2, retryCount + 1)); // Exponential backoff
      return fetchYearChunk(stationId, startDate, endDate, retryCount + 1);
    }
    throw error;
  }
}

function groupByDate(results) {
  const grouped = {};

  for (const record of results) {
    const date = record.date.slice(0, 10); // YYYY-MM-DD

    if (!grouped[date]) {
      grouped[date] = {};
    }

    if (record.datatype === 'TMAX') {
      // NOAA returns values in tenths of Celsius
      grouped[date].tmaxTenthsC = record.value;
    } else if (record.datatype === 'TMIN') {
      grouped[date].tminTenthsC = record.value;
    }
  }

  return grouped;
}

async function upsertClimateData(stationUuid, groupedData) {
  let inserted = 0;
  let updated = 0;

  for (const [date, data] of Object.entries(groupedData)) {
    if (data.tmaxTenthsC === undefined || data.tminTenthsC === undefined) {
      console.log(`Skipping ${date}: missing TMAX or TMIN`);
      continue;
    }

    const tmaxF = noaaTenthsCToFahrenheit(data.tmaxTenthsC);
    const tminF = noaaTenthsCToFahrenheit(data.tminTenthsC);

    const result = await pool.query(
      `INSERT INTO daily_climate (station_id, date_local, tmax_f, tmin_f, source)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (station_id, date_local, source)
       DO UPDATE SET tmax_f = $3, tmin_f = $4
       RETURNING (xmax = 0) AS is_insert`,
      [stationUuid, date, tmaxF, tminF, 'noaa_ghcnd']
    );

    if (result.rows[0].is_insert) {
      inserted++;
    } else {
      updated++;
    }
  }

  return { inserted, updated };
}

async function getStationUuid(icao) {
  const result = await pool.query('SELECT id FROM stations WHERE icao = $1', [icao]);
  if (result.rows.length === 0) {
    throw new Error(`Station ${icao} not found. Run 'npm run seed' first.`);
  }
  return result.rows[0].id;
}

async function main() {
  // Parse command line arguments
  const args = process.argv.slice(2);
  let years = 20;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--years' && args[i + 1]) {
      years = parseInt(args[i + 1], 10);
    }
  }

  console.log(`Backfilling ${years} years of NOAA daily climate data...`);

  if (!process.env.NOAA_TOKEN) {
    console.error('Error: NOAA_TOKEN environment variable is required');
    console.error('Get a token at: https://www.ncdc.noaa.gov/cdo-web/token');
    process.exit(1);
  }

  const noaaStationId = process.env.NOAA_STATION_ID || 'USW00003017';
  const icao = process.env.STATION_ICAO || 'KDEN';

  // Get station UUID
  const stationUuid = await getStationUuid(icao);
  console.log(`Station ${icao} UUID: ${stationUuid}`);

  // Calculate date range
  const endDate = DateTime.now().minus({ days: 1 }).toISODate(); // Yesterday
  const startDate = DateTime.now().minus({ years }).toISODate();

  console.log(`Date range: ${startDate} to ${endDate}`);

  let totalInserted = 0;
  let totalUpdated = 0;
  let failedChunks = [];

  // Process in yearly chunks
  let currentStart = DateTime.fromISO(startDate);
  const finalEnd = DateTime.fromISO(endDate);

  while (currentStart < finalEnd) {
    let currentEnd = currentStart.plus({ years: 1 }).minus({ days: 1 });
    if (currentEnd > finalEnd) {
      currentEnd = finalEnd;
    }

    const chunkStart = currentStart.toISODate();
    const chunkEnd = currentEnd.toISODate();

    console.log(`\nFetching ${chunkStart} to ${chunkEnd}...`);

    try {
      const results = await fetchYearChunk(noaaStationId, chunkStart, chunkEnd);
      console.log(`  Received ${results.length} records`);

      const grouped = groupByDate(results);
      const { inserted, updated } = await upsertClimateData(stationUuid, grouped);

      console.log(`  Inserted: ${inserted}, Updated: ${updated}`);
      totalInserted += inserted;
      totalUpdated += updated;
    } catch (error) {
      console.error(`  Failed: ${error.message}`);
      failedChunks.push({ start: chunkStart, end: chunkEnd, error: error.message });
    }

    currentStart = currentEnd.plus({ days: 1 });
    await sleep(DELAY_MS);
  }

  console.log('\n=== Backfill Complete ===');
  console.log(`Total inserted: ${totalInserted}`);
  console.log(`Total updated: ${totalUpdated}`);

  if (failedChunks.length > 0) {
    console.log('\nFailed chunks:');
    for (const chunk of failedChunks) {
      console.log(`  ${chunk.start} to ${chunk.end}: ${chunk.error}`);
    }
  }

  await pool.end();
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
