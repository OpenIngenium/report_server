'use strict';

jest.mock('../../controllers/Controller', () => ({ handleRequest: jest.fn().mockResolvedValue(undefined) }));

const Controller = require('../../controllers/Controller');
const config = require('../../config');

const HealthController = require('../../controllers/HealthController');
const PDFController = require('../../controllers/PDFController');
const ExecutionController = require('../../controllers/ExecutionController');
const DifferenceReportController = require('../../controllers/DifferenceReportController');
const SearchController = require('../../controllers/SearchController');
const ReportQueueController = require('../../controllers/ReportQueueController');
const controllers = require('../../controllers');

function makeReq() {
  return { setTimeout: jest.fn() };
}

describe('thin controllers delegate to Controller.handleRequest', () => {
  test('HealthController.health_get', async () => {
    const service = { health_get: jest.fn() };
    const req = makeReq();
    const res = {};
    await new HealthController(service).health_get(req, res);
    expect(Controller.handleRequest).toHaveBeenCalledWith(req, res, service.health_get);
    expect(req.setTimeout).not.toHaveBeenCalled();
  });

  test('PDFController sets the report timeout and delegates both operations', async () => {
    const service = { pdf_execution_get: jest.fn(), pdf_procedure_get: jest.fn() };
    const controller = new PDFController(service);

    const req1 = makeReq();
    await controller.pdf_execution_get(req1, {});
    expect(req1.setTimeout).toHaveBeenCalledWith(config.REPORT_TIMEOUT);
    expect(Controller.handleRequest).toHaveBeenCalledWith(req1, {}, service.pdf_execution_get);

    const req2 = makeReq();
    await controller.pdf_procedure_get(req2, {});
    expect(Controller.handleRequest).toHaveBeenCalledWith(req2, {}, service.pdf_procedure_get);
  });

  test('ExecutionController.get_executions', async () => {
    const service = { get_executions: jest.fn() };
    const req = makeReq();
    await new ExecutionController(service).get_executions(req, {});
    expect(req.setTimeout).toHaveBeenCalledWith(config.REPORT_TIMEOUT);
    expect(Controller.handleRequest).toHaveBeenCalledWith(req, {}, service.get_executions);
  });

  test('DifferenceReportController.get_difference_report', async () => {
    const service = { get_difference_report: jest.fn() };
    const req = makeReq();
    await new DifferenceReportController(service).get_difference_report(req, {});
    expect(req.setTimeout).toHaveBeenCalledWith(config.REPORT_TIMEOUT);
    expect(Controller.handleRequest).toHaveBeenCalledWith(req, {}, service.get_difference_report);
  });

  test('SearchController.get_search_report', async () => {
    const service = { get_search_report: jest.fn() };
    const req = makeReq();
    await new SearchController(service).get_search_report(req, {});
    expect(req.setTimeout).toHaveBeenCalledWith(config.REPORT_TIMEOUT);
    expect(Controller.handleRequest).toHaveBeenCalledWith(req, {}, service.get_search_report);
  });

  test('ReportQueueController.list_jobs and kill_job', async () => {
    const service = { list_jobs: jest.fn(), kill_job: jest.fn() };
    const controller = new ReportQueueController(service);
    await controller.list_jobs({}, {});
    expect(Controller.handleRequest).toHaveBeenCalledWith({}, {}, service.list_jobs);
    await controller.kill_job({}, {});
    expect(Controller.handleRequest).toHaveBeenCalledWith({}, {}, service.kill_job);
  });
});

describe('controllers index', () => {
  test('exports every controller', () => {
    expect(controllers.HealthController).toBe(HealthController);
    expect(controllers.PDFController).toBe(PDFController);
    expect(controllers.ExecutionController).toBe(ExecutionController);
    expect(controllers.DifferenceReportController).toBe(DifferenceReportController);
    expect(controllers.SearchController).toBe(SearchController);
    expect(controllers.ReportQueueController).toBe(ReportQueueController);
  });
});
