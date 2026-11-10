'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('axios', () => ({ get: jest.fn() }));
jest.mock('../../funcs', () => ({
  parse_username: jest.fn(() => 'bob'),
  transform_axios_error: jest.fn(() => ({ message: 'transformed' }))
}));

const axios = require('axios');
const log = require('../../logger');
const funcs = require('../../funcs');
const excel_export = require('../../services/executions/excel_export');

function makeExecution(overrides = {}) {
  return Object.assign({
    execution_id: 'e1',
    venue_name: 'V',
    description: 'd',
    test_conductors: ['tc1', 'tc2'],
    run_for_score: true,
    used_procedures: [{ procedure_id: 'p1', version: 1, institutional_id: 'i1', institutional_release_id: 'r1' }],
    unresolved_conversations_count: 1,
    conversations_count: 3,
    time_started: '2020-01-01',
    time_completed: '2020-01-02',
    status: 'CLOSED',
    flight_dictionary_version: 'fdv',
    sse_dictionary_version: 'sdv',
    num_steps_executed: 10,
    num_steps_failed: 1,
    num_steps_passed: 8,
    num_steps_errored: 1
  }, overrides);
}

describe('executions_report', () => {
  test('builds an excel buffer from executions with filters applied', async () => {
    const execution = makeExecution({
      used_procedures: [
        { procedure_id: 'p1', version: 1, institutional_id: 'i1', institutional_release_id: 'r1' },
        { procedure_id: '', version: -1, institutional_id: '', institutional_release_id: '' }
      ]
    });
    axios.get.mockResolvedValue({ data: [execution] });

    const buffer = await excel_export.executions_report(
      'http://core/', { format: 'EXCEL', execution_id: 'e1', status: undefined }, 'Bearer t'
    );

    // getFilterList() mutates options (deletes format) before the workbook is
    // built, so only assert on the stable execution_id parameter here.
    expect(axios.get).toHaveBeenCalledWith('http://core/executions', {
      headers: { Authorization: 'Bearer t' },
      params: expect.objectContaining({ execution_id: 'e1' })
    });
    expect(buffer).toBeTruthy();
    expect(buffer.length).toBeGreaterThan(0);
  });

  test('builds an excel buffer when there are no executions and no filters', async () => {
    axios.get.mockResolvedValue({ data: [] });
    const buffer = await excel_export.executions_report('http://core/', { format: 'EXCEL' }, 'Bearer t');
    expect(buffer).toBeTruthy();
  });

  test('rejects with a transformed error when the core API call fails', async () => {
    const err = new Error('core down');
    axios.get.mockRejectedValue(err);
    await expect(excel_export.executions_report('http://core/', { format: 'EXCEL' }, 'x'))
      .rejects.toEqual({ message: 'transformed' });
    expect(funcs.transform_axios_error).toHaveBeenCalledWith(err);
  });

  test('warns but still returns a buffer when username parsing fails', async () => {
    axios.get.mockResolvedValue({ data: [makeExecution()] });
    funcs.parse_username.mockImplementationOnce(() => { throw new Error('bad'); });
    const buffer = await excel_export.executions_report('http://core/', { format: 'EXCEL' }, 'x');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('failed to get user_name'));
    expect(buffer).toBeTruthy();
  });

  test('returns null and warns when workbook generation throws', async () => {
    axios.get.mockResolvedValue({ data: [{}] }); // malformed execution -> map() on undefined
    const buffer = await excel_export.executions_report('http://core/', { format: 'EXCEL' }, 'x');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('failed to get excel workbook'));
    expect(buffer).toBeNull();
  });
});
