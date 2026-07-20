/* eslint-disable no-unused-vars */
const Service = require('./Service');
const log = require('../logger');
const util = require('util');
const funcs = require('../funcs');
const { report_queue } = require('./queue/report_queue');

class PDFService {

  /**
   * Download As Run in PDF format
   *
   * execution_id String The id of the execution
   * toc_level Integer levels of table of contents. Use 0 for all levels (default). Use -1 for no TOC. (optional)
   * comment Boolean include general comments. default is false. (optional)
   * activity_report_comment Boolean include activity report comments. default is false. (optional)
   * data_review_comment Boolean include data review comments. default is false. (optional)
   * all_steps Boolean include all steps regardless of associated comments. default is true. (optional)
   * returns File
   **/
  static async pdf_execution_get({ execution_id, toc_level, comment, activity_report_comment, data_review_comment, all_steps, authorization_header }) {
    let user_name = '';
    try {
      user_name = funcs.parse_username(authorization_header);
    } catch (err) {
      log.warning(`failed to get user_name. err: ${util.inspect(err)}`);
    }
    try {
      const options = {
        toc_level: toc_level,
        comment: comment ? true : false,
        activity_report_comment: activity_report_comment ? true : false,
        data_review_comment: data_review_comment ? true : false,
        all_steps: all_steps ? true : false
      };
      log.debug(`pdf_execution_get options: ${JSON.stringify(options)}`);

      const job_counts = await report_queue.getJobCounts('completed', 'failed', 'active', 'delayed', 'paused', 'repeat');
      log.info(`pdf job_counts: ${JSON.stringify(job_counts)}`);

      const active_count = await report_queue.getActiveCount();
      log.info(`pdf active_count: ${active_count}`);

      const waiting_count = await report_queue.getWaitingCount();
      log.info(`pdf waiting_count: ${waiting_count}`);

      const job = await report_queue.add('pdf_report',
        {
          report_type: 'EXECUTION',
          execution_id,
          options,
          active_count,
          waiting_count,
          authorization_header,
          user_name
        },
        { attempts: 1 }
      );

      log.info(`submitted pdf execution job.id: ${job.id}`);

      return Service.successResponse({ 'report_id': job.id, 'message': 'As Run PDF Report Request Accepted' }, 202);
    } catch (err) {
      return Service.rejectResponse(
        `Failed to accept request for As Run PDF report: ${execution_id}`,
        err,
        400
      );
    }
  }

  /**
   * Download procedure in PDF format
   *
   * procedure_id String The id of the procedure
   * version Integer version the procedure
   * toc_level Integer levels of table of contents. Use 0 for all levels (default). Use -1 for no TOC. (optional)
   * comment Boolean include general comments. default is false. (optional)
   * returns File
   **/
  static async pdf_procedure_get({ procedure_id, version, toc_level, comment, authorization_header }) {
    let user_name = '';
    try {
      user_name = funcs.parse_username(authorization_header);
    } catch (err) {
      log.warning(`failed to get user_name. err: ${util.inspect(err)}`);
    }
    try {
      const options = {
        toc_level: toc_level,
        comment: comment ? true : false
      };
      log.debug(`pdf_procedure_get options: ${JSON.stringify(options)}`);

      const job_counts = await report_queue.getJobCounts('completed', 'failed', 'active', 'delayed', 'paused', 'repeat');
      log.info(`pdf job_counts: ${JSON.stringify(job_counts)}`);

      const active_count = await report_queue.getActiveCount();
      log.info(`pdf active_count: ${active_count}`);

      const waiting_count = await report_queue.getWaitingCount();
      log.info(`pdf waiting_count: ${waiting_count}`);

      const job = await report_queue.add('pdf_report',
        {
          report_type: 'PROCEDURE',
          procedure_id,
          version,
          options,
          active_count,
          waiting_count,
          authorization_header,
          user_name
        },
        { attempts: 1 }
      );

      log.info(`submitted pdf procedure job.id: ${job.id}`);

      return Service.successResponse({ 'report_id': job.id, 'message': 'Procedure PDF Report Request Accepted' }, 202);
    } catch (err) {
      return Service.rejectResponse(
        `Failed to accept request for Procedure PDF report: ${procedure_id} v: ${version}`,
        err,
        400
      );
    }
  }
}

module.exports = PDFService;
