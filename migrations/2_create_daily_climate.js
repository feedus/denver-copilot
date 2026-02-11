export const shorthands = undefined;

export async function up(pgm) {
  pgm.createTable('daily_climate', {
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
    tmax_f: {
      type: 'int',
      notNull: true,
    },
    tmin_f: {
      type: 'int',
      notNull: true,
    },
    source: {
      type: 'text',
      notNull: true,
    },
    tmax_time_local: {
      type: 'time',
    },
    tmin_time_local: {
      type: 'time',
    },
    created_at: {
      type: 'timestamptz',
      default: pgm.func('now()'),
    },
  });

  // Unique constraint on station_id, date_local, source
  pgm.addConstraint('daily_climate', 'daily_climate_station_date_source_unique', {
    unique: ['station_id', 'date_local', 'source'],
  });

  // Index on station_id, date_local
  pgm.createIndex('daily_climate', ['station_id', 'date_local']);
}

export async function down(pgm) {
  pgm.dropTable('daily_climate');
}
