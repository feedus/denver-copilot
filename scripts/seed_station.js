import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function seedKden() {
  console.log('Seeding KDEN station...');

  const result = await pool.query(
    `INSERT INTO stations (icao, name, timezone, noaa_station_id, nws_cli_location, lat, lon)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (icao) DO UPDATE SET
       name = $2,
       timezone = $3,
       noaa_station_id = $4,
       nws_cli_location = $5,
       lat = $6,
       lon = $7
     RETURNING *`,
    [
      'KDEN',
      'Denver International Airport',
      'America/Denver',
      'USW00003017',
      'DEN',
      39.8561,
      -104.6737,
    ]
  );

  console.log('Station seeded:', result.rows[0]);
  await pool.end();
}

seedKden().catch((err) => {
  console.error('Error seeding station:', err);
  process.exit(1);
});
