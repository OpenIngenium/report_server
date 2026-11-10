'use strict';

const bullmq = require('bullmq');
const path = require('path');
const util = require('util');

const log = require('../../logger');
const config = require('../../config');

const report_queue = new bullmq.Queue('report_queue', {
  connection: {
    port: config.REDIS_PORT,
    host: config.REDIS_HOST
  }
});

async function reset_queue() {
  const before_job_count = await report_queue.getJobCountByTypes();
  log.info(`job count before resetting queue: ${before_job_count}`);
  log.info('resetting queue');
  await report_queue.pause();
  await report_queue.clean(0, 0, 'completed');
  await report_queue.clean(0, 0, 'failed');
  await report_queue.clean(0, 0, 'active');
  await report_queue.clean(0, 0, 'delayed');
  await report_queue.clean(0, 0, 'paused');
  await report_queue.resume();
  const after_job_count = await report_queue.getJobCountByTypes();
  log.info(`job count after resetting queue: ${after_job_count}`);
}

async function init_queue() {
  // remove old jobs
  await reset_queue();

  // register event listeners
  report_queue.on('error', function(error) {
    log.error(`Error: ${util.inspect(error)}`);
  });

  report_queue.on('waiting', function(job){
    log.info(`Waiting in Queue JobID: ${job.id}`);
  });

  report_queue.on('active', async function(job, jobPromise){
    log.info(`Active in Queue JobID: ${job.id}`);
    let count = await job.queue.getJobCounts();
    log.info(`job count: ${count}`);
  });

  report_queue.on('stalled', async function(job){
    log.info(`Stalled in Queue JobID: ${job.id}`);
    let count = await job.queue.getJobCounts();
    log.info(`job count: ${count}`);
  });

  report_queue.on('completed', async function(job, result){
    log.info(`Completed in Queue JobID: ${job.id}. Result: ${result}`);
    let count = await job.queue.getJobCounts();
    log.info(`job count: ${count}`);
  });

  report_queue.on('failed', async function(job, err){
    log.info(`Failed in Queue JobID: ${job.id}. Error: ${util.inspect(err)}`);
    let count = await job.queue.getJobCounts();
    log.info(`job count: ${count}`);
  });

  // add workers
  const processor_file = path.join(__dirname, '/process_report.js');
  log.info(`NUM_WORKERS: ${config.NUM_WORKERS} processor_file: ${processor_file}`);
  for (let i = 0; i < config.NUM_WORKERS; i++) {
    const worker = new bullmq.Worker('report_queue', processor_file, {
      connection: {
        port: config.REDIS_PORT,
        host: config.REDIS_HOST
      }
    });
    worker.on('completed', job => {
      log.info(`worker ${i}: JobId ${job.id} has completed!`);
    });
    worker.on('failed', (job, err) => {
      log.info(`worker ${i}: JobId ${job.id} has failed with ${err.message}`);
    });
    worker.on('error', (err) => {
      // "Missing lock for job N" is the expected race when the API kills an
      // active job (kill_job moves it to failed + removes it before the
      // worker's own failure path can finalize). Log as warn rather than
      // letting bullmq print an unhandled stack trace.
      if (err && /Missing lock for job/.test(err.message)) {
        log.info(`worker ${i}: ${err.message} (expected after abort)`);
        return;
      }
      log.error(`worker ${i} error: ${util.inspect(err)}`);
    });
  }
}

// initialize the shared report job queue once per process
init_queue();

module.exports = { report_queue };
