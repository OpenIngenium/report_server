'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../funcs', () => ({ parse_username: jest.fn(), send_email: jest.fn() }));
jest.mock('../../services/queue/report_queue', () => require('./mocks/mockQueue').create());
jest.mock('../../services/pdf/proc_export', () => ({
  execution_html: jest.fn(),
  procedure_html: jest.fn()
}));
jest.mock('../../services/email/report_emails', () => ({
  diff_started: jest.fn(() => ({ subject: 'started-s', html_body: 'started-b' })),
  diff_error: jest.fn(() => ({ subject: 'error-s', html_body: 'error-b' }))
}));
jest.mock('../../services/cleanup/cleanup_pdfs', () => ({ trigger_cleanup: jest.fn() }));
jest.mock('uuid', () => ({ v4: jest.fn(() => 'uuid-123') }));

const log = require('../../logger');
const { trigger_cleanup } = require('../../services/cleanup/cleanup_pdfs');
const funcs = require('../../funcs');
const { report_queue } = require('../../services/queue/report_queue');
const proc_export = require('../../services/pdf/proc_export');
const report_emails = require('../../services/email/report_emails');
const DifferenceReportService = require('../../services/DifferenceReportService');

let scheduled;

beforeEach(() => {
  scheduled = [];
  jest.spyOn(global, 'setImmediate').mockImplementation((cb) => { scheduled.push(cb); });
  funcs.parse_username.mockReturnValue('bob');
  funcs.send_email.mockResolvedValue(undefined);
  proc_export.procedure_html.mockResolvedValue({ html_content: 'proc-html' });
  proc_export.execution_html.mockResolvedValue('exec-html');
});

async function runScheduled() {
  for (const cb of scheduled) {
    // eslint-disable-next-line no-await-in-loop
    await cb();
  }
}

describe('validation', () => {
  test('rejects when a PROCEDURE target is missing its version', async () => {
    const res = await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'PROCEDURE', target_id: 't', authorization_header: 'x'
    });
    expect(res.code).toBe(400);
    expect(res.payload.details).toContain('target_version missing for PROCEDURE');
  });

  test('rejects when a PROCEDURE base is missing its version', async () => {
    const res = await DifferenceReportService.get_difference_report({
      base_type: 'PROCEDURE', base_id: 'b', target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    expect(res.code).toBe(400);
    expect(res.payload.details).toContain('base_version missing for PROCEDURE');
  });

  test('warns but proceeds when username parsing fails', async () => {
    funcs.parse_username.mockImplementation(() => { throw new Error('bad'); });
    const res = await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    expect(res.code).toBe(202);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('failed to get user_name'));
    await runScheduled();
  });
});

describe('happy paths', () => {
  test('queues a PROCEDURE vs PROCEDURE diff', async () => {
    const res = await DifferenceReportService.get_difference_report({
      base_type: 'PROCEDURE', base_id: 'b', base_version: 1,
      target_type: 'PROCEDURE', target_id: 't', target_version: 2, authorization_header: 'x'
    });
    expect(res.code).toBe(202);
    expect(res.payload.report_id).toBe('uuid-123');

    await runScheduled();

    expect(proc_export.procedure_html).toHaveBeenCalledTimes(2);
    expect(report_queue.add).toHaveBeenCalledWith(
      'diff_report',
      expect.objectContaining({ report_type: 'DIFF', base_html: 'proc-html', target_html: 'proc-html' }),
      expect.objectContaining({ jobId: 'uuid-123' })
    );
    expect(report_emails.diff_started).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalledWith('bob', 'started-s', 'started-b');
    expect(trigger_cleanup).toHaveBeenCalled();
  });

  test('queues an EXECUTION vs EXECUTION diff', async () => {
    await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    await runScheduled();
    expect(proc_export.execution_html).toHaveBeenCalledTimes(2);
    expect(report_queue.add).toHaveBeenCalledWith(
      'diff_report',
      expect.objectContaining({ base_html: 'exec-html', target_html: 'exec-html' }),
      expect.anything()
    );
  });

  test('skips html generation when a PROCEDURE version is negative', async () => {
    await DifferenceReportService.get_difference_report({
      base_type: 'PROCEDURE', base_id: 'b', base_version: -1,
      target_type: 'PROCEDURE', target_id: 't', target_version: -1, authorization_header: 'x'
    });
    await runScheduled();
    expect(proc_export.procedure_html).not.toHaveBeenCalled();
    expect(report_queue.add).toHaveBeenCalledWith(
      'diff_report',
      expect.objectContaining({ base_html: undefined, target_html: undefined }),
      expect.anything()
    );
  });

  test('warns when the started email fails to send', async () => {
    funcs.send_email.mockRejectedValue(new Error('smtp'));
    await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    await runScheduled();
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('Failed to send report started email'));
  });
});

describe('html generation failures', () => {
  test('target PROCEDURE html failure triggers an error email', async () => {
    proc_export.procedure_html.mockRejectedValue(new Error('boom'));
    await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'PROCEDURE', target_id: 't', target_version: 0, authorization_header: 'x'
    });
    await runScheduled();
    expect(report_emails.diff_error).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalledWith('bob', 'error-s', 'error-b');
  });

  test('target EXECUTION html failure triggers an error email', async () => {
    proc_export.execution_html.mockRejectedValue(new Error('boom'));
    await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    await runScheduled();
    expect(report_emails.diff_error).toHaveBeenCalled();
  });

  test('base PROCEDURE html failure triggers an error email', async () => {
    proc_export.procedure_html.mockRejectedValue(new Error('boom'));
    await DifferenceReportService.get_difference_report({
      base_type: 'PROCEDURE', base_id: 'b', base_version: 1, target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    await runScheduled();
    expect(report_emails.diff_error).toHaveBeenCalled();
  });

  test('base EXECUTION html failure triggers an error email', async () => {
    proc_export.execution_html.mockRejectedValue(new Error('boom'));
    await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'PROCEDURE', target_id: 't', target_version: 1, authorization_header: 'x'
    });
    await runScheduled();
    expect(report_emails.diff_error).toHaveBeenCalled();
  });

  test('logs when the error email itself fails to send', async () => {
    proc_export.execution_html.mockRejectedValue(new Error('boom'));
    funcs.send_email.mockRejectedValue(new Error('smtp'));
    await DifferenceReportService.get_difference_report({
      base_type: 'EXECUTION', base_id: 'b', target_type: 'EXECUTION', target_id: 't', authorization_header: 'x'
    });
    await runScheduled();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('Failed to send error email'));
  });
});
