'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services/search_report/excel_export', () => ({ search_report: jest.fn() }));

const log = require('../../logger');
const excel_export = require('../../services/search_report/excel_export');
const SearchService = require('../../services/SearchService');

function makeRequest() {
  return {
    body: { format: 'EXCEL', queryBuilderParams: { q: 1 }, index: 'all' },
    authorization_header: 'Bearer t'
  };
}

describe('SearchService.get_search_report', () => {
  test('resolves an excel buffer response on success', async () => {
    const buffer = Buffer.from('xlsx');
    excel_export.search_report.mockResolvedValue(buffer);

    const res = await SearchService.get_search_report(makeRequest());

    expect(res.code).toBe(200);
    expect(res.payload._excel_buffer).toBe(buffer);
    expect(res.payload.fileName).toBe('search_report.xlsx');
    expect(excel_export.search_report).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ format: 'EXCEL', index: 'all', queryBuilderParams: { q: 1 } }),
      'Bearer t'
    );
  });

  test('resolves a 400 rejection and logs on failure', async () => {
    const err = new Error('search down');
    excel_export.search_report.mockRejectedValue(err);

    const res = await SearchService.get_search_report(makeRequest());

    expect(res.code).toBe(400);
    expect(res.payload.message).toBe('Failed to generate Excel for search report');
    expect(log.error).toHaveBeenCalledWith('get_search error', err);
  });
});
