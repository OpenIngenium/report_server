'use strict';

const log = require('../../logger');
const config = require('../../config'); 
const diff = require('../htmldiff/htmldiff');
const proc_export = require('../pdf/proc_export');
const funcs = require('../../funcs');
const util = require('util');
const report_emails = require('../email/report_emails');
const { upload_file } = require('../fileserver/file_server_client');

module.exports = async function generate_diff_report(job) {

    const { base_type, base_id, base_version, target_type, target_id, target_version, active_count, waiting_count, user_name, target_html, base_html} = job.data;
    log.info(`generate_diff_report job.id: ${job.id} job.name: ${job.name} user_name: ${user_name} active_count: ${active_count} waiting_count: ${waiting_count}`);
    log.info(`generate_diff_report base_id: ${base_id} base_version: ${base_version} target_id: ${target_id} target_version: ${target_version}`);

    let subject = '';
    let html_body = '';
    let html_diff = '';
    let pdf_buffer = '';
    let fileUrl = '';

    const STYLE_STR = 'text-align: center; font-size: 7px; font-style: italic; font-family: Arial, Helvetica, sans-serif;'
    const pdf_header = `<div style="width: 100%"><p style="${STYLE_STR}">Difference Report</p></div>`;

    try {
      try {
        log.debug(`JobId ${job.id}: Getting html_diff`);
        html_diff = diff(base_html, target_html);
        // To simulate a long running process (only for tests)
        // if (target_version == 0) {
        //   await new Promise(r => setTimeout(r, 60000));
        // }
      } catch (err) {
        const msg = `JobId ${job.id}: Failed to get html_diff. error: ${util.inspect(err)}`;
        log.error(msg);
        throw Error(msg);
      }

      try {
        log.debug(`JobId ${job.id}: Getting pdf_buffer`);
        pdf_buffer = await proc_export.to_pdf(html_diff, pdf_header);
      } catch (err) {
        const msg = `JobId ${job.id}: Failed to get pdf_buffer. error: ${util.inspect(err)}`;
        log.error(msg);
        throw Error(msg);
      }

      let filename = `${base_id}${base_version >= 0 ? '_' + base_version : ''}_vs_${target_id}${target_version >= 0 ? '_' + target_version : ''}.pdf`;

      try {
        log.debug(`JobId ${job.id}: Uploading File and Getting URL. filename: ${filename}`)
        fileUrl = await upload_file(config.MEDIA_BUCKET, filename, pdf_buffer, 'Diff report');
      } catch (err) {
        const msg = `JobId ${job.id}: Failed to upload file. error: ${util.inspect(err)}`;
        log.error(msg);
        throw Error(msg);
      }

      subject = 'Ingenium Diffing Report';
      html_body = `<h2>Report Information</h2> 
                      Base Id: ${base_id} <br>
                      ${base_version >=0 ? 'Base Version: ' + base_version : ''} <br>
                      Target Id: ${target_id} <br>
                      ${target_version >=0 ? 'Target Version: ' + target_version : ''} <br>
                      To Download the Report from Ingenium: <a href='${fileUrl}'>CLICK HERE</a><br><br>
                      If the above link does not work copy paste this link in the browser:<br><br>
                      ${fileUrl}`;

      try {
        log.debug(`JobId ${job.id}: Sending Email with file URL: ${fileUrl}`)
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
      const { subject: err_subject, html_body: err_html_body } = report_emails.diff_error({
        base_id, base_version, target_id, target_version, message: err.message
      });
      log.error(`JobId ${job.id}: Sending Error Email. err: ${util.inspect(err)}`)
      await funcs.send_email(user_name, err_subject, err_html_body);
    }
}
