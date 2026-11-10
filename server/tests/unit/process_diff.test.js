'use strict';

// Config env must be set before the module (and config) is first required,
// because the worker captures the file-server credentials at import time.
process.env.FILE_SERVER_ACCESS_KEY = 'access-key';
process.env.FILE_SERVER_SECRET_KEY = 'secret-key';
process.env.MEDIA_BUCKET = 'media-bucket';
process.env.ING_SERVER = 'http://ing';
process.env.FILE_SERVER_API_HOST = 'http://files';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('axios', () => ({ put: jest.fn() }));
jest.mock('uuid', () => ({ v4: jest.fn(() => 'uuid-xyz') }));
jest.mock('../../services/htmldiff/htmldiff', () => jest.fn(() => '<diff>'));
jest.mock('../../services/pdf/proc_export', () => ({ to_pdf: jest.fn() }));
jest.mock('../../funcs', () => ({ send_email: jest.fn(), was_aborted: jest.fn() }));

const axios = require('axios');
const log = require('../../logger');
const diff = require('../../services/htmldiff/htmldiff');
const proc_export = require('../../services/pdf/proc_export');
const funcs = require('../../funcs');
const generate_diff_report = require('../../services/workers/process_diff');

function makeJob(overrides = {}) {
  return {
    id: 'job-1',
    name: 'diff_report',
    data: Object.assign({
      base_type: 'PROCEDURE', base_id: 'b', base_version: 1,
      target_type: 'PROCEDURE', target_id: 't', target_version: 2,
      active_count: 0, waiting_count: 0, user_name: 'u',
      target_html: 'th', base_html: 'bh'
    }, overrides)
  };
}

beforeEach(() => {
  funcs.was_aborted.mockResolvedValue(false);
  funcs.send_email.mockResolvedValue(undefined);
  diff.mockReturnValue('<diff>');
  proc_export.to_pdf.mockResolvedValue(Buffer.from('pdf-bytes'));
  axios.put.mockResolvedValue({ status: 200, headers: {}, data: '' });
});

describe('generate_diff_report', () => {
  test('generates, uploads, and emails the completed diff report', async () => {
    await generate_diff_report(makeJob());
    expect(diff).toHaveBeenCalledWith('bh', 'th');
    expect(proc_export.to_pdf).toHaveBeenCalled();
    expect(axios.put).toHaveBeenCalledWith(
      expect.stringContaining('b_1_vs_t_2.pdf'),
      expect.any(Buffer),
      expect.objectContaining({ maxBodyLength: Infinity })
    );
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Diffing Report', expect.stringContaining('CLICK HERE'));
  });

  test('omits versions from the filename when negative', async () => {
    await generate_diff_report(makeJob({ base_version: -1, target_version: -1 }));
    expect(axios.put).toHaveBeenCalledWith(expect.stringContaining('b_vs_t.pdf'), expect.any(Buffer), expect.any(Object));
  });

  test('sends an error email when diffing fails', async () => {
    diff.mockImplementation(() => { throw new Error('dfail'); });
    await generate_diff_report(makeJob());
    expect(log.error).toHaveBeenCalled();
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Diffing Report Error', expect.any(String));
  });

  test('sends an error email when pdf rendering fails', async () => {
    proc_export.to_pdf.mockRejectedValue(new Error('pdffail'));
    await generate_diff_report(makeJob());
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Diffing Report Error', expect.any(String));
  });

  test('sends an error email when the upload fails', async () => {
    axios.put.mockRejectedValue({ message: 'net', code: 'ECONNREFUSED' });
    await generate_diff_report(makeJob());
    expect(funcs.send_email).toHaveBeenCalledWith('u', 'Ingenium Diffing Report Error', expect.any(String));
  });

  test('falls back to an error email when the completion email fails', async () => {
    funcs.send_email.mockRejectedValueOnce(new Error('smtp')).mockResolvedValue(undefined);
    await generate_diff_report(makeJob());
    expect(funcs.send_email).toHaveBeenCalledTimes(2);
    expect(funcs.send_email).toHaveBeenLastCalledWith('u', 'Ingenium Diffing Report Error', expect.any(String));
  });

  test('suppresses the error email when the job was aborted', async () => {
    diff.mockImplementation(() => { throw new Error('dfail'); });
    funcs.was_aborted.mockResolvedValue(true);
    await generate_diff_report(makeJob());
    expect(funcs.send_email).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('aborted by user'));
  });
});
