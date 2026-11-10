'use strict';

/**
 * Shared email template builders for report generation.
 *
 * Each builder returns { subject, html_body } so callers only need to pass the
 * result to funcs.send_email. Keeping these here avoids duplicating wording
 * between the request services (DifferenceReportService / PDFService) and the
 * queue workers (process_diff / process_pdf).
 */

function diff_started({ base_id, base_version, target_id, target_version, active_count, waiting_count }) {
  return {
    subject: 'Ingenium Diffing Report Started',
    html_body: `<h2>Report Request</h2> 
                    Base Id: ${base_id} <br>
                    ${base_version >= 0 ? 'Base Version: ' + base_version : ''} <br>
                    Target Id: ${target_id} <br>
                    ${target_version >= 0 ? 'Target Version: ' + target_version : ''} <br><br>
                    Your report generation has started. Another email will be sent when your report is ready.<br>
                    If there are other active/waiting jobs, it may take some time to generate your report.<br><br>
                    Number of active jobs: ${active_count} <br>
                    Number of waiting jobs: ${waiting_count} <br>
                    `
  };
}

function diff_error({ base_id, base_version, target_id, target_version, message }) {
  return {
    subject: 'Ingenium Diffing Report Error',
    html_body: `<h2>Report Generation Error</h2> 
                    Base Id: ${base_id} <br>
                    ${base_version >= 0 ? 'Base Version: ' + base_version : ''} <br>
                    Target Id: ${target_id} <br>
                    ${target_version >= 0 ? 'Target Version: ' + target_version : ''} <br><br>
                    ${message} <br>
                    Please kindly let the Ingenium team know about this error`
  };
}

function pdf_started({ report_type, report_label, active_count, waiting_count }) {
  return {
    subject: report_type === 'PROCEDURE'
      ? 'Ingenium Procedure PDF Report Started'
      : 'Ingenium As Run PDF Report Started',
    html_body: `<h2>Report Request</h2>
                    ${report_label} <br><br>
                    Your report generation has started. Another email will be sent when your report is ready.<br>
                    If there are other active/waiting jobs, it may take some time to generate your report.<br><br>
                    Number of active jobs: ${active_count} <br>
                    Number of waiting jobs: ${waiting_count} <br>
                    `
  };
}

function pdf_error({ report_type, report_label, message }) {
  return {
    subject: report_type === 'PROCEDURE'
      ? 'Ingenium Procedure PDF Report Error'
      : 'Ingenium As Run PDF Report Error',
    html_body: `<h2>Report Generation Error</h2>
                    ${report_label} <br><br>
                    ${message} <br>
                    Please kindly let the Ingenium team know about this error`
  };
}

module.exports = { diff_started, diff_error, pdf_started, pdf_error };
