'use strict';

const log = require('../../logger');
const config = require('../../config');
const proc_export = require('../pdf/proc_export');
const funcs = require('../../funcs');
const util = require('util');
const report_emails = require('../email/report_emails');
const { upload_file } = require('../fileserver/file_server_client');

module.exports = async function generate_pdf_report(job) {
  const {
    report_type,
    procedure_id,
    version,
    execution_id,
    active_count,
    waiting_count,
    user_name,
    procedure_html_data,
    execution_html_data
  } = job.data;

  log.info(`generate_pdf_report job.id: ${job.id} job.name: ${job.name} report_type: ${report_type} user_name: ${user_name} active_count: ${active_count} waiting_count: ${waiting_count}`);

  // Identify the report subject for emails / filename.
  const report_label = report_type === 'PROCEDURE'
    ? `Procedure ${procedure_id} (Version: ${version})`
    : `As Run ${execution_id}`;

  const filename = report_type === 'PROCEDURE'
    ? `${procedure_id}_v${version}.pdf`
    : `${execution_id}.pdf`;

  let subject = '';
  let html_body = '';
  let pdf_buffer = '';
  let fileUrl = '';

  try {
    try {
      log.debug(`JobId ${job.id}: Generating pdf_buffer for ${report_label}`);
      if (report_type === 'PROCEDURE') {
        if (procedure_id == undefined || version == undefined) {
          throw Error(`procedure_id or version missing for PROCEDURE`);
        }
        pdf_buffer = await proc_export.procedure_pdf(
          procedure_id,
          version,
          procedure_html_data
        );
      } else if (report_type === 'EXECUTION') {
        if (execution_id == undefined) {
          throw Error(`execution_id missing for EXECUTION`);
        }
        pdf_buffer = await proc_export.execution_pdf(
          execution_id,
          execution_html_data
        );
      } else {
        throw Error(`Unknown report_type: ${report_type}`);
      }
    } catch (err) {
      const msg = `JobId ${job.id}: Failed to generate pdf_buffer. error: ${util.inspect(err)}`;
      log.error(msg);
      throw Error(msg);
    }

    try {
      log.debug(`JobId ${job.id}: Uploading File and Getting URL. filename: ${filename}`);
      fileUrl = await upload_file(config.MEDIA_BUCKET, filename, pdf_buffer, 'PDF');
    } catch (err) {
      const msg = `JobId ${job.id}: Failed to upload file. error: ${util.inspect(err)}`;
      log.error(msg);
      throw Error(msg);
    }

    subject = report_type === 'PROCEDURE'
      ? 'Ingenium Procedure PDF Report'
      : 'Ingenium As Run PDF Report';

    html_body = `<h2>Report Information</h2>
                    ${report_label} <br>
                    To Download the Report from Ingenium: <a href='${fileUrl}'>CLICK HERE</a><br><br>
                    If the above link does not work copy paste this link in the browser:<br><br>
                    ${fileUrl}`;

    try {
      log.debug(`JobId ${job.id}: Sending Email with file URL: ${fileUrl}`);
      await funcs.send_email(user_name, subject, html_body);
    } catch (err) {
      const msg = `JobId ${job.id}: Failed to send completion email. error: ${util.inspect(err)}`;
      log.error(msg);
      throw Error(msg);
    }
  } catch (err) {
    if (await funcs.was_aborted(job)) {
      log.info(`JobId ${job.id}: aborted by user; suppressing error email. underlying err: ${err.message}`);
      return;
    }
    const { subject: err_subject, html_body: err_html_body } = report_emails.pdf_error({
      report_type, report_label, message: err.message
    });
    log.error(`JobId ${job.id}: Sending Error Email. err: ${util.inspect(err)}`);
    await funcs.send_email(user_name, err_subject, err_html_body);
  }
}
