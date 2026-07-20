/* eslint-disable no-unused-vars */
const Service = require('./Service');
const log = require('../logger');
const util = require('util');
const funcs = require('../funcs');
const { report_queue } = require('./queue/report_queue');

class DifferenceReportService {

  /**
   * Difference Report Request
   *
   * base_type String The type of the report only following value accepted PROCEDURE/EXECUTION
   * base_id String The id of the procedure/execution 
   * base_version Integer The version of procedure (optional)
   * target_type String The type of the report only following value accepted PROCEDURE/EXECUTION
   * target_id String The id of the procedure/execution 
   * target_version Integer The version of procedure (optional)
   * returns report_id and message
   **/

  static async get_difference_report({base_type, base_id, base_version, target_type, target_id, target_version, authorization_header}) {
    let user_name = '';
    try {
      user_name = funcs.parse_username(authorization_header);
    } catch (err) {
      log.warning(`failed to get user_name. err: ${util.inspect(err)}`);    
    }
    try {
      const job_counts = await report_queue.getJobCounts('completed', 'failed', 'active', 'delayed', 'paused', 'repeat');
      log.info(`job_counts: ${JSON.stringify(job_counts)}`);

      const active_count = await report_queue.getActiveCount();
      log.info(`active_count: ${active_count}`);

      const waiting_count = await report_queue.getWaitingCount();
      log.info(`waiting_count: ${waiting_count}`);

      const job = await report_queue.add('diff_report',
        {report_type: 'DIFF', base_type, base_id, base_version, target_type, target_id, target_version, active_count, waiting_count, authorization_header, user_name},
        {attempts: 1}
      );

      log.info(`submitted job.id: ${job.id}`)

      return Service.successResponse({'report_id': job.id, 'message':'Diffing Report Request Accepted'}, 202)
    } catch (err) {
      return Service.rejectResponse(
        `Failed to accept request for difference report`,
        err,
        400
      );
    }
  }
}

module.exports = DifferenceReportService;
