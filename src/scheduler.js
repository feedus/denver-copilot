import cron from 'node-cron';
import { pollMetar } from './jobs/pollMetar.js';
import { updateDailyFeatures } from './jobs/updateDailyFeatures.js';
import { captureNwsCli } from './jobs/captureNwsCli.js';
import logger from './utils/logger.js';

logger.info('Initializing scheduler');

// METAR poll: every 5 minutes
cron.schedule('*/5 * * * *', async () => {
  logger.info('Scheduled job: poll-metar');
  try {
    await pollMetar();
  } catch (error) {
    logger.error('Scheduled poll-metar failed', { error: error.message });
  }
});

// Daily features update: every 5 minutes, 30 seconds after METAR poll
// Using setTimeout to offset by 30 seconds
cron.schedule('*/5 * * * *', () => {
  setTimeout(async () => {
    logger.info('Scheduled job: update-features');
    try {
      await updateDailyFeatures();
    } catch (error) {
      logger.error('Scheduled update-features failed', { error: error.message });
    }
  }, 30000); // 30 seconds delay
});

// NWS CLI capture: 5:00 AM UTC (11 PM MT winter / 10 PM MT summer)
cron.schedule('0 5 * * *', async () => {
  logger.info('Scheduled job: capture-cli');
  try {
    await captureNwsCli();
  } catch (error) {
    logger.error('Scheduled capture-cli failed', { error: error.message });
  }
});

logger.info('Scheduler initialized with jobs: poll-metar (*/5), update-features (*/5 +30s), capture-cli (5:00 UTC)');

export default {};
