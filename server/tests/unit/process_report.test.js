'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services/workers/process_diff', () => jest.fn().mockResolvedValue('diff-result'));
jest.mock('../../services/workers/process_pdf', () => jest.fn().mockResolvedValue('pdf-result'));

const log = require('../../logger');
const process_diff = require('../../services/workers/process_diff');
const process_pdf = require('../../services/workers/process_pdf');
const process_report = require('../../services/queue/process_report');

describe('process_report dispatcher', () => {
  test('routes DIFF jobs to process_diff', async () => {
    const job = { id: '1', data: { report_type: 'DIFF' } };
    await expect(process_report(job)).resolves.toBe('diff-result');
    expect(process_diff).toHaveBeenCalledWith(job);
  });

  test('routes PROCEDURE jobs to process_pdf', async () => {
    const job = { id: '2', data: { report_type: 'PROCEDURE' } };
    await expect(process_report(job)).resolves.toBe('pdf-result');
    expect(process_pdf).toHaveBeenCalledWith(job);
  });

  test('routes EXECUTION jobs to process_pdf', async () => {
    const job = { id: '3', data: { report_type: 'EXECUTION' } };
    await expect(process_report(job)).resolves.toBe('pdf-result');
    expect(process_pdf).toHaveBeenCalledWith(job);
  });

  test('throws for an unknown report type', async () => {
    const job = { id: '4', data: { report_type: 'MYSTERY' } };
    await expect(process_report(job)).rejects.toThrow('unknown report_type: MYSTERY');
    expect(log.error).toHaveBeenCalled();
  });

  test('throws when job data is missing', async () => {
    const job = { id: '5' };
    await expect(process_report(job)).rejects.toThrow('unknown report_type: undefined');
  });
});
