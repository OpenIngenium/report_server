'use strict';

// The report services transitively import the Redis-backed queue and the
// Puppeteer-backed PDF exporter; both are mocked so importing the barrel file
// performs no real I/O.
jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services/queue/report_queue', () => require('./mocks/mockQueue').create());
jest.mock('../../services/pdf/proc_export', () => ({
  procedure_html: jest.fn(), execution_html: jest.fn(),
  procedure_pdf: jest.fn(), execution_pdf: jest.fn(), to_pdf: jest.fn()
}));

const services = require('../../services');
const HealthService = require('../../services/HealthService');
const PDFService = require('../../services/PDFService');
const ExecutionService = require('../../services/ExecutionService');
const DifferenceReportService = require('../../services/DifferenceReportService');
const SearchService = require('../../services/SearchService');
const ReportQueueService = require('../../services/ReportQueueService');

describe('services index', () => {
  test('exports every service', () => {
    expect(services.HealthService).toBe(HealthService);
    expect(services.PDFService).toBe(PDFService);
    expect(services.ExecutionService).toBe(ExecutionService);
    expect(services.DifferenceReportService).toBe(DifferenceReportService);
    expect(services.SearchService).toBe(SearchService);
    expect(services.ReportQueueService).toBe(ReportQueueService);
  });
});
