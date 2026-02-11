import dotenv from 'dotenv';

// Load environment variables first
dotenv.config();

import app from './app.js';
import logger from './utils/logger.js';

const PORT = process.env.PORT || 3000;

// Start scheduler if running locally
if (process.env.RUN_JOBS_LOCALLY === 'true') {
  import('./scheduler.js')
    .then(() => {
      logger.info('Local scheduler started');
    })
    .catch((err) => {
      logger.error('Failed to start scheduler', { error: err.message });
    });
}

app.listen(PORT, () => {
  logger.info('Server started', {
    port: PORT,
    nodeEnv: process.env.NODE_ENV || 'development',
    runJobsLocally: process.env.RUN_JOBS_LOCALLY === 'true',
  });
});
