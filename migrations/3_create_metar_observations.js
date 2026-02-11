export const shorthands = undefined;

export async function up(pgm) {
  pgm.createTable('metar_observations', {
    id: {
      type: 'bigserial',
      primaryKey: true,
    },
    station_id: {
      type: 'uuid',
      notNull: true,
      references: 'stations(id)',
      onDelete: 'CASCADE',
    },
    observed_at_utc: {
      type: 'timestamptz',
      notNull: true,
    },
    raw_metar: {
      type: 'text',
      notNull: true,
    },
    temp_c: {
      type: 'numeric',
    },
    temp_f: {
      type: 'numeric',
    },
    dewpoint_c: {
      type: 'numeric',
    },
    dewpoint_f: {
      type: 'numeric',
    },
    wind_dir_deg: {
      type: 'int',
    },
    wind_speed_kt: {
      type: 'numeric',
    },
    wind_gust_kt: {
      type: 'numeric',
    },
    wind_variable: {
      type: 'boolean',
      default: false,
    },
    visibility_sm: {
      type: 'numeric',
    },
    altimeter_inhg: {
      type: 'numeric',
    },
    clouds: {
      type: 'jsonb',
    },
    flight_category: {
      type: 'text',
    },
    created_at: {
      type: 'timestamptz',
      default: pgm.func('now()'),
    },
  });

  // Unique constraint on station_id, observed_at_utc
  pgm.addConstraint('metar_observations', 'metar_observations_station_time_unique', {
    unique: ['station_id', 'observed_at_utc'],
  });

  // Index on station_id, observed_at_utc DESC
  pgm.createIndex('metar_observations', ['station_id', { name: 'observed_at_utc', sort: 'DESC' }]);
}

export async function down(pgm) {
  pgm.dropTable('metar_observations');
}
