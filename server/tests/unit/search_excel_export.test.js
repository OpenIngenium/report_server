'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('axios', () => ({ post: jest.fn() }));
jest.mock('../../funcs', () => ({
  parse_username: jest.fn(() => 'bob'),
  transform_axios_error: jest.fn(() => ({ message: 'transformed' }))
}));

const axios = require('axios');
const log = require('../../logger');
const funcs = require('../../funcs');
const excel_export = require('../../services/search_report/excel_export');

let consoleSpy;
beforeEach(() => { consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { consoleSpy.mockRestore(); });

const richResult = {
  number: 1, title: 't1', description: 'd1', step_type: 'CMD',
  executionDetails: { venue_name: 'V1', test_conductors: ['x'] },
  procedure_id: 'p1',
  procedureVersionDetails: { version: 2, tags: [{ tag_id: 'tg1', name: 'TagOne' }] },
  execution_id: 'exec1',
  runRecordDetails: { _to: 'prev' },
  execution: { meta_data: { time_started: '2020-01-01', time_completed: '2020-01-02', test_conductor: 'mc' } },
  procedureDetails: { author: 'auth' },
  tag_ids: ['tg1', 'missing']
};

const sparseResult = {
  number: 2, title: 't2', description: 'd2', elem_type: 'ELEM',
  executionDetails: { test_conductors: ['a', 'b'] },
  procedure_id: 'p2',
  procedureVersionDetails: { version: 0, tags: [] },
  // execution_id present but no previous-run link -> exercises the false side of
  // the "(Previous Run)" ternary.
  execution_id: 'exec2',
  runRecordDetails: {},
  execution: { meta_data: {} },
  tag_ids: []
};

// No execution/executionDetails test_conductors -> getTestConductor returns ''
const noConductorResult = {
  number: 3, title: 't3', description: 'd3', step_type: 'CMD',
  procedure_id: 'p3',
  procedureVersionDetails: { version: 1, tags: [] },
  execution: { meta_data: {} },
  tag_ids: []
};

function options() {
  // `extra: undefined` exercises the value-defined guard in getOptionsList().
  return { format: 'EXCEL', queryBuilderParams: { q: 1 }, index: 'all', extra: undefined };
}

describe('search_report', () => {
  test('paginates results and builds an excel buffer', async () => {
    axios.post
      .mockResolvedValueOnce({ data: { results: [richResult, noConductorResult], total: 5 } })
      .mockResolvedValueOnce({ data: { results: [sparseResult], total: 5 } });

    const buffer = await excel_export.search_report('http://search/', options(), 'Bearer t');

    expect(axios.post).toHaveBeenCalledTimes(2);
    expect(axios.post).toHaveBeenCalledWith('http://search/search', expect.any(Object), { headers: { Authorization: 'Bearer t' } });
    expect(buffer).toBeTruthy();
    expect(buffer.length).toBeGreaterThan(0);
  });

  test('builds an excel buffer when there are no results', async () => {
    axios.post.mockResolvedValueOnce({ data: { results: [], total: 0 } });
    const buffer = await excel_export.search_report('http://search/', options(), 'Bearer t');
    expect(buffer).toBeTruthy();
  });

  test('rejects with a transformed error when the search API call fails', async () => {
    const err = new Error('search down');
    axios.post.mockRejectedValue(err);
    await expect(excel_export.search_report('http://search/', options(), 'x'))
      .rejects.toEqual({ message: 'transformed' });
    expect(funcs.transform_axios_error).toHaveBeenCalledWith(err);
  });

  test('warns but still returns a buffer when username parsing fails', async () => {
    axios.post.mockResolvedValueOnce({ data: { results: [sparseResult], total: 0 } });
    funcs.parse_username.mockImplementationOnce(() => { throw new Error('bad'); });
    const buffer = await excel_export.search_report('http://search/', options(), 'x');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('failed to get user_name'));
    expect(buffer).toBeTruthy();
  });

  test('renders the header without an options line when no options are set', () => {
    const workbook = excel_export._generateExcelWorkbook([], { format: 'EXCEL' });
    const headerValue = workbook.getWorksheet('Search Report').getCell('A1').value;
    expect(headerValue).not.toContain('Using Options');
  });

  test('returns null and warns when workbook generation throws', async () => {
    axios.post.mockResolvedValueOnce({ data: { results: [{ number: 1, tag_ids: [] }], total: 0 } });
    const buffer = await excel_export.search_report('http://search/', options(), 'x');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('failed to get excel workbook'));
    expect(buffer).toBeNull();
  });
});
