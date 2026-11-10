'use strict';

process.env.FILE_SERVER_ACCESS_KEY = 'access-key';
process.env.FILE_SERVER_SECRET_KEY = 'secret-key';
process.env.MEDIA_BUCKET = 'media-bucket';
process.env.ING_SERVER = 'http://ing';
process.env.FILE_SERVER_API_HOST = 'http://files';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('axios', () => ({ put: jest.fn() }));
jest.mock('uuid', () => ({ v4: jest.fn(() => 'uuid-xyz') }));
jest.mock('../../services/pdf/proc_export', () => ({ procedure_pdf: jest.fn(), execution_pdf: jest.fn() }));
jest.mock('../../funcs', () => ({ send_email: jest.fn(), was_aborted: jest.fn() }));

const axios = require('axios');
const log = require('../../logger');
const proc_export = require('../../services/pdf/proc_export');
const funcs = require('../../funcs');
const generate_pdf_report = require('../../services/workers/process_pdf');

function procJob(overrides = {}) {
  return { id: 'j1', name: 'pdf_report', data: Object.assign({
    report_type: 'PROCEDURE', procedure_id: 'p1', version: 2, user_name: 'u',
    procedure_html_data: { html_content: '<h/>' }, active_count: 0, waiting_count: 0
  }, overrides) };
}

function execJob(overrides = {}) {
  return { id: 'j2', name: 'pdf_report', data: Object.assign({
    report_type: 'EXECUTION', execution_id: 'e1', user_name: 'u',
    execution_html_data: '<h/>', active_count: 0, waiting_count: 0
  }, overrides) };
}

beforeEach(() => {
  funcs.was_aborted.mockResolvedValue(false);
  funcs.send_email.mockResolvedValue(undefined);
  proc_export.procedure_pdf.mockResolvedValue(Buffer.from('pdf'));
  proc_export.execution_pdf.mockResolvedValue(Buffer.from('pdf'));
  axios.put.mockResolvedValue({ status: 200, headers: {}, data: '' });
});

describe('generate_pdf_report', () => {
  test('renders, uploads and emails a PROCEDURE report', async () => {
    await generate_pdf_report(procJob());
    expect(proc_export.procedure_pdf).toHaveBeenCalledWith('p1', 2, { html_content: '<h/>' });
    expect(axios.put).toHaveBeenCalledWith(expect.stringContaining('p1_v2.pdf'), expect.any(Buffer), expect.any(Object));
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Procedure PDF Report', expect.stringContaining('CLICK HERE'));
  });

  test('renders, uploads and emails an EXECUTION report', async () => {
    await generate_pdf_report(execJob());
    expect(proc_export.execution_pdf).toHaveBeenCalledWith('e1', '<h/>');
    expect(axios.put).toHaveBeenCalledWith(expect.stringContaining('e1.pdf'), expect.any(Buffer), expect.any(Object));
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium As Run PDF Report', expect.any(String));
  });

  test('errors when a PROCEDURE job is missing its id or version', async () => {
    await generate_pdf_report(procJob({ version: undefined }));
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Procedure PDF Report Error', expect.any(String));
  });

  test('errors when an EXECUTION job is missing its id', async () => {
    await generate_pdf_report(execJob({ execution_id: undefined }));
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium As Run PDF Report Error', expect.any(String));
  });

  test('errors for an unknown report type', async () => {
    await generate_pdf_report(procJob({ report_type: 'MYSTERY' }));
    expect(log.error).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalled();
  });

  test('sends an error email when pdf rendering fails', async () => {
    proc_export.procedure_pdf.mockRejectedValue(new Error('render fail'));
    await generate_pdf_report(procJob());
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Procedure PDF Report Error', expect.any(String));
  });

  test('sends an error email when the upload fails', async () => {
    axios.put.mockRejectedValue({ message: 'net' });
    await generate_pdf_report(execJob());
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium As Run PDF Report Error', expect.any(String));
  });

  test('falls back to an error email when the completion email fails', async () => {
    funcs.send_email.mockRejectedValueOnce(new Error('smtp')).mockResolvedValue(undefined);
    await generate_pdf_report(procJob());
    expect(funcs.send_email).toHaveBeenCalledTimes(2);
    expect(funcs.send_email).toHaveBeenLastCalledWith('u', 'Ingenium Procedure PDF Report Error', expect.any(String));
  });

  test('suppresses the error email when the job was aborted', async () => {
    proc_export.procedure_pdf.mockRejectedValue(new Error('render fail'));
    funcs.was_aborted.mockResolvedValue(true);
    await generate_pdf_report(procJob());
    expect(funcs.send_email).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('aborted by user'));
  });
});
