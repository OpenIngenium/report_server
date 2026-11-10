'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services', () => ({ GoodService: {}, BadService: {} }));
jest.mock('../../controllers', () => {
  const good_op = jest.fn().mockResolvedValue(undefined);
  const bad_op = jest.fn().mockRejectedValue(new Error('kaboom'));
  return {
    __good_op: good_op,
    __bad_op: bad_op,
    GoodController: jest.fn(() => ({ good_op })),
    BadController: jest.fn(() => ({ bad_op }))
  };
});

const log = require('../../logger');
const controllers = require('../../controllers');
const openApiRouter = require('../../utils/openapiRouter');

function makeCtx() {
  const response = { status: jest.fn(), error: undefined };
  const next = jest.fn();
  return { response, next };
}

describe('openApiRouter middleware', () => {
  let consoleSpy;
  beforeEach(() => { consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { consoleSpy.mockRestore(); });

  test('passes through when openapi is undefined', async () => {
    const { response, next } = makeCtx();
    await openApiRouter()({}, response, next);
    expect(next).toHaveBeenCalledWith();
  });

  test('passes through when schema is undefined', async () => {
    const { response, next } = makeCtx();
    await openApiRouter()({ openapi: {} }, response, next);
    expect(next).toHaveBeenCalledWith();
  });

  test('dispatches to the resolved controller operation', async () => {
    const { response, next } = makeCtx();
    const request = { openapi: { schema: {
      'x-openapi-router-controller': 'GoodController',
      'x-openapi-router-service': 'GoodService',
      operationId: 'good_op'
    } } };
    await openApiRouter()(request, response, next);
    expect(controllers.GoodController).toHaveBeenCalledWith({});
    expect(controllers.__good_op).toHaveBeenCalledWith(request, response, next);
  });

  test('handles a request routed to an undefined controller', async () => {
    const { response, next } = makeCtx();
    const request = { openapi: { schema: {
      'x-openapi-router-controller': 'MissingController',
      'x-openapi-router-service': 'GoodService',
      operationId: 'op'
    } } };
    await openApiRouter()(request, response, next);
    expect(log.error).toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(400);
    expect(next).toHaveBeenCalledWith(expect.stringContaining('MissingController'));
  });

  test('handles an operation that throws', async () => {
    const { response, next } = makeCtx();
    const request = { openapi: { schema: {
      'x-openapi-router-controller': 'BadController',
      'x-openapi-router-service': 'BadService',
      operationId: 'bad_op'
    } } };
    await openApiRouter()(request, response, next);
    expect(consoleSpy).toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(500);
    expect(next).toHaveBeenCalled();
  });
});
