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
      /*
       * Keep basic validation before returning the response.
       */
      if (target_type == 'PROCEDURE' && target_version == undefined) {
        throw Error('target_version missing for PROCEDURE');
      }

      if (base_type == 'PROCEDURE' && base_version == undefined) {
        throw Error('base_version missing for PROCEDURE');
      }

      const report_id = uuidv4();

      const procedure_options = {
        toc_level: null,
        comment: false
      };

      const execution_options = {
        toc_level: null,
        comment: false,
        activity_report_comment: false,
        data_review_comment: false,
        all_steps: false
      };

      setImmediate(async () => {
        try {
          const job_counts = await report_queue.getJobCounts('completed', 'failed', 'active', 'delayed', 'paused', 'repeat');
          log.info(`job_counts: ${JSON.stringify(job_counts)}`);

          const active_count = await report_queue.getActiveCount();
          log.info(`active_count: ${active_count}`);

          const waiting_count = await report_queue.getWaitingCount();
          log.info(`waiting_count: ${waiting_count}`);

          const ingenium_server = config.ING_SERVER;
          const core_api_url = config.CORE_API_URL;

          let target_html;
          let base_html;

          if (target_type == 'PROCEDURE' && target_version >= 0) {
            log.debug(`ReportId ${report_id}: Getting target_html for PROCEDURE`);
            try {
              const { html_content } = await procedure_html(
                ingenium_server,
                core_api_url,
                target_id,
                target_version,
                procedure_options,
                authorization_header
              );
              target_html = html_content;
            } catch (err) {
              const msg =`ReportId ${report_id}: Failed to get target_html PROCEDURE. error: ${util.inspect(err)}`;
              log.error(msg);
              throw Error(msg);
            }
          } else if (target_type == 'EXECUTION') {
            log.debug(`ReportId ${report_id}: Getting target_html for EXECUTION`);
            try {
              target_html = await execution_html(
                ingenium_server,
                core_api_url,
                target_id,
                execution_options,
                authorization_header
              );
            } catch (err) {
              const msg =`ReportId ${report_id}: Failed to get target_html EXECUTION. error: ${util.inspect(err)}`;
              log.error(msg);
              throw Error(msg);
            }
          }

          if (base_type == 'PROCEDURE' && base_version >= 0) {
            log.debug(`ReportId ${report_id}: Getting base_html for PROCEDURE`);
            try {
              const { html_content } = await procedure_html(
                ingenium_server,
                core_api_url,
                base_id,
                base_version,
                procedure_options,
                authorization_header
              );
              base_html = html_content;
            } catch (err) {
              const msg = `ReportId ${report_id}: Failed to get base_html PROCEDURE. error: ${util.inspect(err)}`;
              log.error(msg);
              throw Error(msg);
            }
          } else if (base_type == 'EXECUTION') {
            log.debug(`ReportId ${report_id}: Getting base_html for EXECUTION`);
            try {
              base_html = await execution_html(
                ingenium_server,
                core_api_url,
                base_id,
                execution_options,
                authorization_header
              );
            } catch (err) {
              const msg = `ReportId ${report_id}: Failed to get base_html EXECUTION. error: ${util.inspect(err)}`;
              log.error(msg);
              throw Error(msg);
            }
          }

          // Opportunistic removal of expired generated report PDFs. Runs at
          // most once per 24h and never blocks this request.
          trigger_cleanup();

          const job = await report_queue.add(
            'diff_report',
            {
              report_type: 'DIFF',
              base_type,
              base_id,
              base_version,
              target_type,
              target_id,
              target_version,
              active_count,
              waiting_count,
              user_name,
              target_html,
              base_html
            },
            {
              attempts: 1,
              jobId: report_id,
              removeOnComplete: true,
              removeOnFail: true
            }
          );

          log.info(`submitted job.id: ${job.id}`);

          try {
            log.debug(`ReportId ${report_id}: Sending report started email`);
            const { subject, html_body } = report_emails.diff_started({
              base_id, base_version, target_id, target_version, active_count, waiting_count
            });
            await funcs.send_email(user_name, subject, html_body);
          } catch (err) {
            log.warning(`ReportId ${report_id}: Failed to send report started email. error: ${util.inspect(err)}`);
          }
        } catch (err) {
          log.error(`Failed to generate HTML or queue difference report. report_id: ${report_id}, error: ${util.inspect(err)}`);
          try {
            const { subject, html_body } = report_emails.diff_error({
              base_id, base_version, target_id, target_version, message: err.message
            });
            await funcs.send_email(user_name, subject, html_body);
          } catch (email_err) {
            log.error(`ReportId ${report_id}: Failed to send error email. error: ${util.inspect(email_err)}`);
          }
        }
      });

      return Service.successResponse({report_id, message: 'Diffing Report Request Accepted'}, 202);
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