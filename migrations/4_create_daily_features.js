export const shorthands = undefined;

export async function up(pgm) {
  pgm.createTable('daily_features', {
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
    date_local: {
      type: 'date',
      notNull: true,
    },
    local_hour: {
      type: 'numeric',
    },
    current_temp_f: {
      type: 'numeric',
    },
    max_so_far_f: {
      type: 'numeric',
    },
    max_so_far_time_local: {
      type: 'timestamptz',
    },
    hours_since_max: {
      type: 'numeric',
    },
    min_so_far_f: {
      type: 'numeric',
    },
    min_so_far_time_local: {
      type: 'timestamptz',
    },
    temp_trend_60m_f: {
      type: 'numeric',
    },
    temp_trend_3h_f: {
      type: 'numeric',
    },
    pressure_trend_3h_inhg: {
      type: 'numeric',
    },
    wind_speed_latest_kt: {
      type: 'numeric',
    },
    wind_dir_latest_deg: {
      type: 'int',
    },
    wind_max_3h_kt: {
      type: 'numeric',
    },
    dewpoint_latest_f: {
      type: 'numeric',
    },
    dewpoint_min_3h_f: {
      type: 'numeric',
    },
    metar_count_today: {
      type: 'int',
    },
    updated_at: {
      type: 'timestamptz',
      default: pgm.func('now()'),
    },
  });

  // Unique constraint on station_id, date_local
  pgm.addConstraint('daily_features', 'daily_features_station_date_unique', {
    unique: ['station_id', 'date_local'],
  });
}

export async function down(pgm) {
  pgm.dropTable('daily_features');
}
