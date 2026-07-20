'use strict';

const log = require('../../logger');
const config = require('../../config');
const proc_export = require('../pdf/proc_export');
const path = require('path');
const uuid = require('uuid');
const funcs = require('../../funcs');
const util = require('util');
const crypto = require('crypto');
const axios = require('axios');
const { getUploadErrorMessage } = require('../../utils/errorMessages');

const accessKey = config.FILE_SERVER_ACCESS_KEY;
const secretKey = config.FILE_SERVER_SECRET_KEY;

// Function to create the signature
function createSignature(secretKey, stringToSign) {
  return crypto.createHmac('sha1', secretKey).update(stringToSign).digest('base64');
}

async function upload_file(bucket, filename, buffer) {
  let prefix = (new Date()).toISOString().split('T')[0];
  let foldername = uuid.v4();
  let objectKey = path.join('reports', prefix, foldername, filename);
  let fileUrl = (new URL(path.join('file_server', config.MEDIA_BUCKET, 'reports', prefix, foldername, filename), config.ING_SERVER)).href;
  await upload_to_file_server(bucket, objectKey, buffer);

  return fileUrl;
}

async function upload_to_file_server(bucket, objectKey, buffer) {
  let method = 'PUT';
  let contentType = 'application/pdf';
  let date = new Date().toUTCString();
  let resource = `/${config.MEDIA_BUCKET}/${objectKey}`;

  let stringToSign = `${method}\n\n${contentType}\n${date}\n${resource}`;
  let signature = createSignature(secretKey, stringToSign);
  let authorizationHeader = `AWS ${accessKey}:${signature}`;

  let headers = {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Date': date,
    'Authorization': authorizationHeader,
    'Expect': '100-continue'
  };

  let url = `${config.FILE_SERVER_API_HOST}/${bucket}/${objectKey}`;
  try {
    let response = await axios.put(url, buffer, {
      headers,
      maxBodyLength: Infinity,
      maxContentLength: Infinity
    });
    log.info(`STATUS: ${response.status}`);
    log.info(`HEADERS: ${JSON.stringify(response.headers)}`);
    log.info(`BODY: ${response.data}`);
  } catch (error) {
    const bufferSizeMB = (buffer.length / (1024 * 1024)).toFixed(2);
    const errorMsg = getUploadErrorMessage(error, bufferSizeMB, 'PDF');
    log.error(`Upload error (size: ${bufferSizeMB} MB): ${errorMsg}`);
    throw Error(errorMsg);
  }
};

module.exports = async function generate_pdf_report(job) {
  const {
    report_type,
    procedure_id,
    version,
    execution_id,
    options,
    active_count,
    waiting_count,
    authorization_header,
    user_name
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
    subject = report_type === 'PROCEDURE'
      ? 'Ingenium Procedure PDF Request Confirmation'
      : 'Ingenium As Run PDF Request Confirmation';

    html_body = `<h2>Report Request</h2>
                    ${report_label} <br><br>
                    Thank you for your request. Another email will be sent when your report is ready.<br>
                    If there are other active/waiting jobs, it may take some time to generate your report.<br><br>
                    Number of active jobs: ${active_count} <br>
                    Number of waiting jobs: ${waiting_count} <br>
                    `;
    try {
      log.debug(`JobId ${job.id}: Sending request confirmation email`);
      await funcs.send_email(user_name, subject, html_body);
    } catch (err) {
      log.warning(`JobId ${job.id}: Failed to send request confirmation email. error: ${util.inspect(err)}`);
    }

    try {
      log.debug(`JobId ${job.id}: Generating pdf_buffer for ${report_label}`);
      if (report_type === 'PROCEDURE') {
        if (procedure_id == undefined || version == undefined) {
          throw Error(`procedure_id or version missing for PROCEDURE`);
        }
        pdf_buffer = await proc_export.procedure_pdf(
          config.ING_SERVER,
          config.CORE_API_URL,
          procedure_id,
          version,
          options,
          authorization_header
        );
      } else if (report_type === 'EXECUTION') {
        if (execution_id == undefined) {
          throw Error(`execution_id missing for EXECUTION`);
        }
        pdf_buffer = await proc_export.execution_pdf(
          config.ING_SERVER,
          config.CORE_API_URL,
          execution_id,
          options,
          authorization_header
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
      fileUrl = await upload_file(config.MEDIA_BUCKET, filename, pdf_buffer);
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
    let err_subject = report_type === 'PROCEDURE'
      ? 'Ingenium Procedure PDF Report Error'
      : 'Ingenium As Run PDF Report Error';
    let err_html_body = `<h2>Report Generation Error</h2>
                    ${report_label} <br><br>
                    ${err.message} <br>
                    Please kindly let the Ingenium team know about this error`;
    log.error(`JobId ${job.id}: Sending Error Email. err: ${util.inspect(err)}`);
    await funcs.send_email(user_name, err_subject, err_html_body);
  }
}
