/* eslint-disable no-unused-vars */
const Service = require('./Service');
const log = require('../logger');
const util = require('util');
const funcs = require('../funcs');
const { scope_names } = require('../utils/jwtAuth');
const { report_queue } = require('./queue/report_queue');

// Only waiting + active are surfaced. Completed/failed/delayed are ignored.
const VISIBLE_STATES = ['waiting', 'active'];

// Build a short human-readable description of what the job is generating.
function describe(data) {
  if (!data) return '';
  switch (data.report_type) {
    case 'PROCEDURE':
      return `procedure ${data.procedure_id} v${data.version}`;
    case 'EXECUTION':
      return `execution ${data.execution_id}`;
    case 'DIFF':
      return `${data.base_type} ${data.base_id}`
        + (data.base_version != null ? ` v${data.base_version}` : '')
        + ` -> ${data.target_type} ${data.target_id}`
        + (data.target_version != null ? ` v${data.target_version}` : '');
    default:
      return '';
  }
}

function summarize_job(job, state) {
  const data = job.data || {};
  return {
    id: job.id,
    state,
    report_type: data.report_type,
    user: data.user_name,
    subject: describe(data),
    submitted_at: job.timestamp,
    started_at: job.processedOn || null
  };
}

class ReportQueueService {

  /**
   * List jobs that are currently waiting or running.
   * Returns a flat array sorted oldest-first.
   */
  static async list_jobs() {
    try {
      const jobs = [];
      for (const s of VISIBLE_STATES) {
        const state_jobs = await report_queue.getJobs([s], 0, -1, true);
        for (const j of state_jobs) {
          jobs.push(summarize_job(j, s));
        }
      }
      return Service.successResponse({ jobs });
    } catch (err) {
      log.error(`list_jobs error: ${util.inspect(err)}`);
      return Service.rejectResponse(`Failed to list queue jobs`, err, 500);
    }
  }

  /**
   * Kill (remove) a job by id. Works for waiting, delayed, completed,
   * failed, and paused jobs. For an active job we best-effort move it
   * to "failed" state so the worker's success path (and email) does
   * not run; the underlying processor may still finish executing the
   * native work it had already started (e.g. an in-flight Puppeteer
   * render) since bullmq cannot forcibly terminate that.
   *
   * Only admins and the user who submitted the job may kill it.
   */
  static async kill_job({ job_id, authorization_header }) {
    try {
      const job = await report_queue.getJob(job_id);
      if (!job) {
        return Service.rejectResponse(`Job not found: ${job_id}`, new Error('not found'), 404);
      }

      const claims = funcs.parse_claims(authorization_header);
      const owner = job.data && job.data.user_name;
      const is_owner = !!owner && owner === claims.username;
      if (!is_owner && !scope_names(claims).includes('admin')) {
        return Service.rejectResponse(
          'Only admins or the user who requested the report can abort it',
          new Error('forbidden'),
          403
        );
      }

      const prior_state = await job.getState();

      if (prior_state === 'active') {
        try {
          const token = job.token || '0';
          await job.moveToFailed(new Error('Killed by user'), token, false);
          log.info(`Killed active job ${job_id}: marked as failed`);
        } catch (e) {
          log.warning(`Failed to mark active job ${job_id} as failed: ${e.message}`);
        }
      }

      try {
        await job.remove();
      } catch (e) {
        // moveToFailed above may have already removed/locked the job; surface
        // the warning but treat the kill as successful since the job is no
        // longer in a runnable state.
        log.warning(`Failed to remove job ${job_id} after kill: ${e.message}`);
      }

      return Service.successResponse({
        id: job_id,
        prior_state,
        message: prior_state === 'active'
          ? 'Active job marked failed; in-flight work may still finish but its result will be discarded.'
          : 'Job removed from queue.'
      });
    } catch (err) {
      log.error(`kill_job error: ${util.inspect(err)}`);
      return Service.rejectResponse(`Failed to kill job ${job_id}`, err, 500);
    }
  }
}

module.exports = ReportQueueService;
// Exported for unit testing of the internal helpers. Not part of the public API.
module.exports._describe = describe;
module.exports._summarize_job = summarize_job;
