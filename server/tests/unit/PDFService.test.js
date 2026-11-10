'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../funcs', () => ({ parse_username: jest.fn(), send_email: jest.fn() }));
jest.mock('../../services/queue/report_queue', () => require('./mocks/mockQueue').create());
jest.mock('../../services/pdf/proc_export', () => ({
  execution_html: jest.fn(),
  procedure_html: jest.fn()
}));
jest.mock('../../services/email/report_emails', () => ({
  pdf_started: jest.fn(() => ({ subject: 'started-s', html_body: 'started-b' })),
  pdf_error: jest.fn(() => ({ subject: 'error-s', html_body: 'error-b' }))
}));
jest.mock('../../services/cleanup/cleanup_pdfs', () => ({ trigger_cleanup: jest.fn() }));
jest.mock('uuid', () => ({ v4: jest.fn(() => 'uuid-123') }));

const log = require('../../logger');
const { trigger_cleanup } = require('../../services/cleanup/cleanup_pdfs');
const funcs = require('../../funcs');
const { report_queue } = require('../../services/queue/report_queue');
const proc_export = require('../../services/pdf/proc_export');
const report_emails = require('../../services/email/report_emails');
const uuid = require('uuid');
const PDFService = require('../../services/PDFService');

let scheduled;

beforeEach(() => {
  scheduled = [];
  jest.spyOn(global, 'setImmediate').mockImplementation((cb) => { scheduled.push(cb); });
  funcs.parse_username.mockReturnValue('bob');
  funcs.send_email.mockResolvedValue(undefined);
});

async function runScheduled() {
  for (const cb of scheduled) {
    // eslint-disable-next-line no-await-in-loop
    await cb();
  }
}

describe('pdf_execution_get', () => {
  test('accepts the request and queues the execution job (all options truthy)', async () => {
    proc_export.execution_html.mockResolvedValue('<html>exec</html>');

    const res = await PDFService.pdf_execution_get({
      execution_id: 'e1', toc_level: 0, comment: 1, activity_report_comment: 1,
      data_review_comment: 1, all_steps: 1, authorization_header: 'Bearer t'
    });

    expect(res.code).toBe(202);
    expect(res.payload.report_id).toBe('uuid-123');

    await runScheduled();

    expect(proc_export.execution_html).toHaveBeenCalledWith(
      expect.any(String), expect.any(String), 'e1',
      { toc_level: 0, comment: true, activity_report_comment: true, data_review_comment: true, all_steps: true },
      'Bearer t'
    );
    expect(report_queue.add).toHaveBeenCalledWith(
      'pdf_report',
      expect.objectContaining({ report_type: 'EXECUTION', execution_id: 'e1', user_name: 'bob', execution_html_data: '<html>exec</html>' }),
      expect.objectContaining({ attempts: 1, jobId: 'uuid-123', removeOnComplete: true, removeOnFail: true })
    );
    expect(report_emails.pdf_started).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalledWith('bob', 'started-s', 'started-b');
    expect(trigger_cleanup).toHaveBeenCalled();
  });

  test('coerces falsy options to false', async () => {
    proc_export.execution_html.mockResolvedValue('<html>');
    await PDFService.pdf_execution_get({
      execution_id: 'e1', toc_level: -1, comment: 0, activity_report_comment: 0,
      data_review_comment: 0, all_steps: 0, authorization_header: ''
    });
    await runScheduled();
    expect(proc_export.execution_html).toHaveBeenCalledWith(
      expect.any(String), expect.any(String), 'e1',
      { toc_level: -1, comment: false, activity_report_comment: false, data_review_comment: false, all_steps: false },
      ''
    );
  });

  test('warns but still accepts when username parsing fails', async () => {
    funcs.parse_username.mockImplementation(() => { throw new Error('bad token'); });
    proc_export.execution_html.mockResolvedValue('<html>');
    const res = await PDFService.pdf_execution_get({ execution_id: 'e1', authorization_header: 'x' });
    expect(res.code).toBe(202);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('failed to get user_name'));
    await runScheduled();
  });

  test('sends an error email when html generation fails', async () => {
    proc_export.execution_html.mockRejectedValue(new Error('html fail'));
    await PDFService.pdf_execution_get({ execution_id: 'e1', authorization_header: 'x' });
    await runScheduled();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('Failed to generate HTML'));
    expect(report_emails.pdf_error).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalledWith('bob', 'error-s', 'error-b');
  });

  test('warns when the started email fails to send', async () => {
    proc_export.execution_html.mockResolvedValue('<html>');
    funcs.send_email.mockRejectedValue(new Error('smtp'));
    await PDFService.pdf_execution_get({ execution_id: 'e1', authorization_header: 'x' });
    await runScheduled();
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('Failed to send report started email'));
  });

  test('logs when the error email itself fails to send', async () => {
    proc_export.execution_html.mockRejectedValue(new Error('html fail'));
    funcs.send_email.mockRejectedValue(new Error('smtp'));
    await PDFService.pdf_execution_get({ execution_id: 'e1', authorization_header: 'x' });
    await runScheduled();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('Failed to send error email'));
  });

  test('returns a 400 rejection when scheduling throws synchronously', async () => {
    uuid.v4.mockImplementationOnce(() => { throw new Error('no uuid'); });
    const res = await PDFService.pdf_execution_get({ execution_id: 'e1', authorization_header: 'x' });
    expect(res.code).toBe(400);
    expect(res.payload.message).toContain('Failed to accept request for As Run PDF report');
  });
});

describe('pdf_procedure_get', () => {
  test('accepts the request and queues the procedure job', async () => {
    proc_export.procedure_html.mockResolvedValue({ html_content: '<html>proc</html>' });

    const res = await PDFService.pdf_procedure_get({
      procedure_id: 'p1', version: 2, toc_level: 0, comment: 1, authorization_header: 'Bearer t'
    });

    expect(res.code).toBe(202);
    await runScheduled();

    expect(proc_export.procedure_html).toHaveBeenCalledWith(
      expect.any(String), expect.any(String), 'p1', 2, { toc_level: 0, comment: true }, 'Bearer t'
    );
    expect(report_queue.add).toHaveBeenCalledWith(
      'pdf_report',
      expect.objectContaining({ report_type: 'PROCEDURE', procedure_id: 'p1', version: 2 }),
      expect.objectContaining({ jobId: 'uuid-123' })
    );
    expect(funcs.send_email).toHaveBeenCalledWith('bob', 'started-s', 'started-b');
  });

  test('coerces a falsy comment option to false and warns on parse failure', async () => {
    funcs.parse_username.mockImplementation(() => { throw new Error('bad'); });
    proc_export.procedure_html.mockResolvedValue({ html_content: '<html>' });
    await PDFService.pdf_procedure_get({ procedure_id: 'p1', version: 0, comment: 0, authorization_header: '' });
    await runScheduled();
    expect(proc_export.procedure_html).toHaveBeenCalledWith(
      expect.any(String), expect.any(String), 'p1', 0, { toc_level: undefined, comment: false }, ''
    );
    expect(log.warning).toHaveBeenCalled();
  });

  test('sends an error email when procedure html generation fails', async () => {
    proc_export.procedure_html.mockRejectedValue(new Error('html fail'));
    await PDFService.pdf_procedure_get({ procedure_id: 'p1', version: 1, authorization_header: 'x' });
    await runScheduled();
    expect(report_emails.pdf_error).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalledWith('bob', 'error-s', 'error-b');
  });

  test('warns when the started email fails', async () => {
    proc_export.procedure_html.mockResolvedValue({ html_content: '<html>' });
    funcs.send_email.mockRejectedValue(new Error('smtp'));
    await PDFService.pdf_procedure_get({ procedure_id: 'p1', version: 1, authorization_header: 'x' });
    await runScheduled();
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('Failed to send report started email'));
  });

  test('logs when the error email itself fails', async () => {
    proc_export.procedure_html.mockRejectedValue(new Error('html fail'));
    funcs.send_email.mockRejectedValue(new Error('smtp'));
    await PDFService.pdf_procedure_get({ procedure_id: 'p1', version: 1, authorization_header: 'x' });
    await runScheduled();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('Failed to send error email'));
  });

  test('returns a 400 rejection when scheduling throws synchronously', async () => {
    uuid.v4.mockImplementationOnce(() => { throw new Error('no uuid'); });
    const res = await PDFService.pdf_procedure_get({ procedure_id: 'p1', version: 1, authorization_header: 'x' });
    expect(res.code).toBe(400);
    expect(res.payload.message).toContain('Failed to accept request for Procedure PDF report');
  });
});
