'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services/executions/excel_export', () => ({ executions_report: jest.fn() }));

const log = require('../../logger');
const excel_export = require('../../services/executions/excel_export');
const ExecutionService = require('../../services/ExecutionService');

describe('ExecutionService.get_executions', () => {
  test('resolves an excel buffer response on success', async () => {
    const buffer = Buffer.from('xlsx');
    excel_export.executions_report.mockResolvedValue(buffer);

    const res = await ExecutionService.get_executions({
      format: 'EXCEL',
      execution_id: 'e1',
      authorization_header: 'Bearer t'
    });

    expect(res.code).toBe(200);
    expect(res.payload._excel_buffer).toBe(buffer);
    expect(res.payload.fileName).toBe('executions_report.xlsx');
    expect(excel_export.executions_report).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ format: 'EXCEL', execution_id: 'e1', limit: 100000 }),
      'Bearer t'
    );
  });

  test('resolves a 400 rejection and logs on failure', async () => {
    const err = new Error('core down');
    excel_export.executions_report.mockRejectedValue(err);

    const res = await ExecutionService.get_executions({ format: 'EXCEL', authorization_header: '' });

    expect(res.code).toBe(400);
    expect(res.payload.message).toBe('Failed to generate Excel for executions');
    expect(log.error).toHaveBeenCalledWith('get_execution error', err);
  });
});
