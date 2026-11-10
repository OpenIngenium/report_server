'use strict';

const util = require('util');

const log = require('../../logger');
const config = require('../../config');
const file_server = require('../fileserver/file_server_client');

// A full scan is expensive, so it runs at most once per 24 hours even though
// it is triggered opportunistically on every report request.
const MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const REPORTS_PREFIX = `${file_server.REPORTS_PREFIX}/`;

// Guard rail: only keys that look exactly like an Ingenium-generated report
// (reports/<YYYY-MM-DD>/<uuid>/<filename>.pdf) are ever deleted. Anything else
// under the prefix is left untouched.
const REPORT_KEY_PATTERN = new RegExp(
  `^${file_server.REPORTS_PREFIX}/\\d{4}-\\d{2}-\\d{2}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+\\.pdf$`
);

let last_cleanup_run_at = 0;
let cleanup_in_flight = false;

/**
 * Resolve the age of an object. Prefers the file server's LastModified and
 * falls back to the date folder embedded in the key.
 */
function get_object_time_ms(object) {
  if (object.last_modified) {
    const parsed = Date.parse(object.last_modified);
    if (!isNaN(parsed)) return parsed;
  }
  const match = object.key.match(/^[^/]+\/(\d{4}-\d{2}-\d{2})\//);
  if (match) {
    const parsed = Date.parse(`${match[1]}T00:00:00Z`);
    if (!isNaN(parsed)) return parsed;
  }
  return null;
}

/**
 * Delete Ingenium-generated report PDFs older than PDF_RETENTION_DAYS.
 *
 * Only touches objects under the "reports/" prefix of MEDIA_BUCKET, which is
 * exclusively written by this service. Attachments uploaded against procedures
 * and as-runs live outside that prefix and are never considered.
 *
 * Never throws: any failure is logged and reported in the returned summary so
 * that report generation is unaffected.
 */
async function cleanup_old_pdfs() {
  if (!config.PDF_CLEANUP_ENABLED) {
    return { ran: false, reason: 'disabled' };
  }

  if (cleanup_in_flight) {
    return { ran: false, reason: 'in_progress' };
  }

  const since_last_run = Date.now() - last_cleanup_run_at;
  if (last_cleanup_run_at > 0 && since_last_run < MIN_INTERVAL_MS) {
    log.debug(`PDF cleanup skipped: last run was ${Math.round(since_last_run / 60000)} min ago`);
    return { ran: false, reason: 'throttled' };
  }

  cleanup_in_flight = true;
  last_cleanup_run_at = Date.now();

  const retention_days = config.PDF_RETENTION_DAYS;
  const cutoff_ms = Date.now() - retention_days * MS_PER_DAY;
  const summary = { ran: true, scanned: 0, deleted: 0, skipped: 0, errors: 0 };

  log.info(`PDF cleanup starting. prefix: ${REPORTS_PREFIX} retention_days: ${retention_days} cutoff: ${new Date(cutoff_ms).toISOString()}`);

  try {
    let continuation_token = undefined;
    do {
      const page = await file_server.list_objects(config.MEDIA_BUCKET, REPORTS_PREFIX, continuation_token);

      for (const object of page.objects) {
        summary.scanned++;

        if (!REPORT_KEY_PATTERN.test(object.key)) {
          log.debug(`PDF cleanup skipping unrecognized key: ${object.key}`);
          summary.skipped++;
          continue;
        }

        const object_time_ms = get_object_time_ms(object);
        if (object_time_ms === null) {
          log.warning(`PDF cleanup skipping key with undeterminable age: ${object.key}`);
          summary.skipped++;
          continue;
        }

        if (object_time_ms >= cutoff_ms) continue;

        try {
          await file_server.delete_object(config.MEDIA_BUCKET, object.key);
          summary.deleted++;
          const age_days = Math.floor((Date.now() - object_time_ms) / MS_PER_DAY);
          log.info(`PDF cleanup deleted ${object.key} (age: ${age_days} days, retention: ${retention_days} days)`);
        } catch (err) {
          summary.errors++;
          log.error(`PDF cleanup failed to delete ${object.key}: ${util.inspect(err)}`);
        }
      }

      continuation_token = page.is_truncated ? page.next_token : undefined;
    } while (continuation_token);
  } catch (err) {
    summary.errors++;
    log.error(`PDF cleanup failed: ${util.inspect(err)}`);
  } finally {
    cleanup_in_flight = false;
  }

  log.info(`PDF cleanup finished. scanned: ${summary.scanned} deleted: ${summary.deleted} skipped: ${summary.skipped} errors: ${summary.errors}`);
  return summary;
}

/**
 * Fire-and-forget trigger used from the report request path so that cleanup
 * can never delay or fail a report submission.
 */
function trigger_cleanup() {
  cleanup_old_pdfs().catch((err) => {
    log.error(`PDF cleanup trigger error: ${util.inspect(err)}`);
  });
}

module.exports = { cleanup_old_pdfs, trigger_cleanup };
// Exported for unit testing of the throttle window. Not part of the public API.
module.exports._reset_throttle = function _reset_throttle() {
  last_cleanup_run_at = 0;
  cleanup_in_flight = false;
};
module.exports._MIN_INTERVAL_MS = MIN_INTERVAL_MS;
module.exports._get_object_time_ms = get_object_time_ms;
