export const shorthands = undefined;

export async function up(pgm) {
  pgm.createTable('stations', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: pgm.func('gen_random_uuid()'),
    },
    icao: {
      type: 'text',
      notNull: true,
      unique: true,
    },
    name: {
      type: 'text',
    },
    timezone: {
      type: 'text',
      notNull: true,
    },
    noaa_station_id: {
      type: 'text',
    },
    nws_cli_location: {
      type: 'text',
    },
    lat: {
      type: 'numeric',
    },
    lon: {
      type: 'numeric',
    },
    created_at: {
      type: 'timestamptz',
      default: pgm.func('now()'),
    },
  });
}

export async function down(pgm) {
  pgm.dropTable('stations');
}
