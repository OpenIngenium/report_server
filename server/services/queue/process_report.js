'use strict';

const log = require('../../logger');

/**
 * Dispatcher worker for the shared report_queue.
 *
 * Routes jobs to the appropriate processor based on `job.data.report_type`:
 *   - 'DIFF'                     -> workers/process_diff
 *   - 'PROCEDURE' | 'EXECUTION'  -> workers/process_pdf
 */
module.exports = async function process_report(job) {
  const report_type = job.data && job.data.report_type;
  log.info(`process_report dispatching job.id: ${job.id} report_type: ${report_type}`);

  if (report_type === 'DIFF') {
    const process_diff = require('../workers/process_diff');
    return process_diff(job);
  }

  if (report_type === 'PROCEDURE' || report_type === 'EXECUTION') {
    const process_pdf = require('../workers/process_pdf');
    return process_pdf(job);
  }

  const msg = `JobId ${job.id}: unknown report_type: ${report_type}`;
  log.error(msg);
  throw Error(msg);
};
