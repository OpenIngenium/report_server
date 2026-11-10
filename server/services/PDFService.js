/* eslint-disable no-unused-vars */
const Service = require('./Service');
const log = require('../logger');
const util = require('util');
const funcs = require('../funcs');
const { report_queue } = require('./queue/report_queue');
const { procedure_html, execution_html } = require('./pdf/proc_export');
const report_emails = require('./email/report_emails');
const { trigger_cleanup } = require('./cleanup/cleanup_pdfs');
const config = require('../config');
const { v4: uuidv4 } = require('uuid');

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

      const report_id = uuidv4();

      setImmediate(async () => {
        try {
          const job_counts = await report_queue.getJobCounts('completed', 'failed', 'active', 'delayed', 'paused', 'repeat');
          log.info(`pdf job_counts: ${JSON.stringify(job_counts)}`);

          const active_count = await report_queue.getActiveCount();
          log.info(`pdf active_count: ${active_count}`);

          const waiting_count = await report_queue.getWaitingCount();
          log.info(`pdf waiting_count: ${waiting_count}`);

          const ingenium_server = config.ING_SERVER;
          const core_api_url = config.CORE_API_URL;

          const execution_html_data = await execution_html(
            ingenium_server,
            core_api_url,
            execution_id,
            options,
            authorization_header
          );
          log.info(`execution html generated`);

          // Opportunistic removal of expired generated report PDFs. Runs at
          // most once per 24h and never blocks this request.
          trigger_cleanup();

          const job = await report_queue.add(
            'pdf_report',
            {
              report_type: 'EXECUTION',
              execution_id,
              active_count,
              waiting_count,
              user_name,
              execution_html_data
            },
            {
              attempts: 1,
              jobId: report_id,
              removeOnComplete: true,
              removeOnFail: true
            }
          );

          log.info(`submitted pdf execution job.id: ${job.id}`);

          try {
            log.debug(`ReportId ${report_id}: Sending report started email`);
            const { subject, html_body } = report_emails.pdf_started({
              report_type: 'EXECUTION',
              report_label: `As Run ${execution_id}`,
              active_count,
              waiting_count
            });
            await funcs.send_email(user_name, subject, html_body);
          } catch (err) {
            log.warning(`ReportId ${report_id}: Failed to send report started email. error: ${util.inspect(err)}`);
          }
        } catch (err) {
          log.error(`Failed to generate HTML or queue As Run PDF report: ${execution_id}, report_id: ${report_id}, err: ${util.inspect(err)}`);
          try {
            const { subject, html_body } = report_emails.pdf_error({
              report_type: 'EXECUTION',
              report_label: `As Run ${execution_id}`,
              message: err.message
            });
            await funcs.send_email(user_name, subject, html_body);
          } catch (email_err) {
            log.error(`ReportId ${report_id}: Failed to send error email. error: ${util.inspect(email_err)}`);
          }
        }
      });

      return Service.successResponse({report_id, message: 'As Run PDF Report Request Accepted' }, 202);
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

      const report_id = uuidv4();

      setImmediate(async () => {
        try {
          const job_counts = await report_queue.getJobCounts('completed', 'failed', 'active', 'delayed', 'paused', 'repeat');
          log.info(`pdf job_counts: ${JSON.stringify(job_counts)}`);

          const active_count = await report_queue.getActiveCount();
          log.info(`pdf active_count: ${active_count}`);

          const waiting_count = await report_queue.getWaitingCount();
          log.info(`pdf waiting_count: ${waiting_count}`);

          const ingenium_server = config.ING_SERVER;
          const core_api_url = config.CORE_API_URL;

          const procedure_html_data = await procedure_html(
            ingenium_server,
            core_api_url,
            procedure_id,
            version,
            options,
            authorization_header
          );

          log.info(`procedure html generated`);

          // Opportunistic removal of expired generated report PDFs. Runs at
          // most once per 24h and never blocks this request.
          trigger_cleanup();

          const job = await report_queue.add(
            'pdf_report',
            {
              report_type: 'PROCEDURE',
              procedure_id,
              version,
              active_count,
              waiting_count,
              user_name,
              procedure_html_data
            },
            {
              attempts: 1,
              jobId: report_id,
              removeOnComplete: true,
              removeOnFail: true
            }
          );

          log.info(`submitted pdf procedure job.id: ${job.id}`);

          try {
            log.debug(`ReportId ${report_id}: Sending report started email`);
            const { subject, html_body } = report_emails.pdf_started({
              report_type: 'PROCEDURE',
              report_label: `Procedure ${procedure_id} (Version: ${version})`,
              active_count,
              waiting_count
            });
            await funcs.send_email(user_name, subject, html_body);
          } catch (err) {
            log.warning(`ReportId ${report_id}: Failed to send report started email. error: ${util.inspect(err)}`);
          }
        } catch (err) {
          log.error(`Failed to generate HTML or queue Procedure PDF report: ${procedure_id} v: ${version}, report_id: ${report_id}, err: ${util.inspect(err)}`);
          try {
            const { subject, html_body } = report_emails.pdf_error({
              report_type: 'PROCEDURE',
              report_label: `Procedure ${procedure_id} (Version: ${version})`,
              message: err.message
            });
            await funcs.send_email(user_name, subject, html_body);
          } catch (email_err) {
            log.error(`ReportId ${report_id}: Failed to send error email. error: ${util.inspect(email_err)}`);
          }
        }
      });

      return Service.successResponse({ report_id, message: 'Procedure PDF Report Request Accepted' }, 202);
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