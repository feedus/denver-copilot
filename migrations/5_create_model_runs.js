export const shorthands = undefined;

export async function up(pgm) {
  pgm.createTable('model_runs', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: pgm.func('gen_random_uuid()'),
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
    run_type: {
      type: 'text',
      notNull: true,
    },
    run_at: {
      type: 'timestamptz',
      default: pgm.func('now()'),
    },
    as_of_local: {
      type: 'timestamptz',
    },
    inputs: {
      type: 'jsonb',
      notNull: true,
    },
    similar_days: {
      type: 'jsonb',
      notNull: true,
    },
    probabilities: {
      type: 'jsonb',
      notNull: true,
    },
    llm_output: {
      type: 'jsonb',
    },
    llm_model: {
      type: 'text',
    },
    llm_prompt_tokens: {
      type: 'int',
    },
    llm_completion_tokens: {
      type: 'int',
    },
    version: {
      type: 'text',
      notNull: true,
      default: 'v1',
    },
    created_at: {
      type: 'timestamptz',
      default: pgm.func('now()'),
    },
  });

  // Index on station_id, date_local, run_at DESC
  pgm.createIndex('model_runs', ['station_id', 'date_local', { name: 'run_at', sort: 'DESC' }]);
}

export async function down(pgm) {
  pgm.dropTable('model_runs');
}
