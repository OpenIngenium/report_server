'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../funcs', () => ({ parse_username: jest.fn(() => 'bob') }));

const { makeResponse } = require('./mocks/testHelpers');
const log = require('../../logger');
const funcs = require('../../funcs');
const Controller = require('../../controllers/Controller');

describe('sendResponse', () => {
  test('sends an excel buffer with attachment headers', () => {
    const res = makeResponse();
    const buffer = Buffer.from('xlsx-bytes');
    Controller.sendResponse(res, { code: 200, payload: { _excel_buffer: buffer, fileName: 'r.xlsx' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Disposition']).toBe('attachment; filename=r.xlsx');
    expect(res.headers['Content-Length']).toBe(buffer.length);
    expect(res.send).toHaveBeenCalledWith(buffer);
  });

  test('sends JSON for a plain object payload', () => {
    const res = makeResponse();
    Controller.sendResponse(res, { code: 201, payload: { ok: true } });
    expect(res.statusCode).toBe(201);
    expect(res.json).toHaveBeenCalledWith({ ok: true });
  });

  test('defaults to status 200 and treats a bare object as the payload', () => {
    const res = makeResponse();
    Controller.sendResponse(res, { ok: 1 });
    expect(res.statusCode).toBe(200);
    expect(res.json).toHaveBeenCalledWith({ ok: 1 });
  });

  test('ends the response for a non-object payload', () => {
    const res = makeResponse();
    Controller.sendResponse(res, { code: 200, payload: 'plain text' });
    expect(res.end).toHaveBeenCalledWith('plain text');
  });
});

describe('sendError', () => {
  test('sends the error object as JSON when present', () => {
    const res = makeResponse();
    Controller.sendError(res, { code: 403, error: { message: 'denied' } });
    expect(res.statusCode).toBe(403);
    expect(res.json).toHaveBeenCalledWith({ message: 'denied' });
  });

  test('builds an error response from message/stack when error is not an object', () => {
    const res = makeResponse();
    Controller.sendError(res, { error: 'oops', stack: ['a'] });
    expect(res.statusCode).toBe(500);
    expect(res.json).toHaveBeenCalledWith({ message: 'oops', details: ['a'] });
  });

  test('falls back to message and empty details', () => {
    const res = makeResponse();
    Controller.sendError(res, { message: 'm' });
    expect(res.json).toHaveBeenCalledWith({ message: 'm', details: [] });
  });
});

describe('collectFiles', () => {
  test('does nothing when there is no requestBody', () => {
    const request = { openapi: { schema: {} }, headers: { 'content-type': 'application/json' } };
    expect(() => Controller.collectFiles(request)).not.toThrow();
  });

  test('maps multipart binary fields to files', () => {
    const fileObj = { fieldname: 'file', buffer: Buffer.from('x') };
    const request = {
      openapi: { schema: { requestBody: { content: { 'multipart/form-data': { schema: { properties: {
        file: { type: 'string', format: 'binary' },
        name: { type: 'string' }
      } } } } } } },
      headers: { 'content-type': 'multipart/form-data; boundary=abc' },
      body: {},
      files: [fileObj]
    };
    Controller.collectFiles(request);
    expect(request.body.file).toBe(fileObj);
    expect(request.body.name).toBeUndefined();
  });

  test('assigns the first file to the body for single-file content types', () => {
    const fileObj = { fieldname: 'f' };
    const request = {
      openapi: { schema: { requestBody: { content: { 'application/octet-stream': {} } } } },
      headers: { 'content-type': 'application/octet-stream' },
      body: {},
      files: [fileObj]
    };
    Controller.collectFiles(request);
    expect(request.body).toBe(fileObj);
  });
});

describe('collectRequestParams', () => {
  test('collects body, path, and query parameters', () => {
    const request = {
      openapi: {
        schema: {
          requestBody: { content: { 'application/json': {} } },
          parameters: [
            { in: 'path', name: 'id' },
            { in: 'query', name: 'q' },
            { in: 'header', name: 'x-ignored' }
          ]
        },
        pathParams: { id: '42' }
      },
      headers: { 'content-type': 'application/json' },
      body: { a: 1 },
      query: { q: 'search' }
    };
    const params = Controller.collectRequestParams(request);
    expect(params.body).toEqual({ a: 1 });
    expect(params.id).toBe('42');
    expect(params.q).toBe('search');
    expect(params['x-ignored']).toBeUndefined();
  });
});

describe('handleRequest', () => {
  function baseRequest(headers) {
    return {
      openapi: { schema: { parameters: [], operationId: 'op' } },
      headers
    };
  }

  test('runs the service operation and sends the response', async () => {
    const res = makeResponse();
    const serviceOp = jest.fn().mockResolvedValue({ code: 200, payload: { ok: true } });
    await Controller.handleRequest(baseRequest({ authorization: 'Bearer t' }), res, serviceOp);
    expect(serviceOp).toHaveBeenCalledWith(expect.objectContaining({ authorization_header: 'Bearer t' }));
    expect(res.json).toHaveBeenCalledWith({ ok: true });
    expect(log.debug).toHaveBeenCalledWith('op', expect.objectContaining({ user_name: 'bob', service: 'report_server' }));
  });

  test('supports the capitalized Authorization header and empty default', async () => {
    const res = makeResponse();
    const serviceOp = jest.fn().mockResolvedValue({ code: 200, payload: {} });
    await Controller.handleRequest(baseRequest({ Authorization: 'Bearer cap' }), res, serviceOp);
    expect(serviceOp).toHaveBeenCalledWith(expect.objectContaining({ authorization_header: 'Bearer cap' }));
  });

  test('sends an error when the service operation throws', async () => {
    const res = makeResponse();
    const serviceOp = jest.fn().mockRejectedValue({ code: 500, error: { message: 'fail' } });
    await Controller.handleRequest(baseRequest({}), res, serviceOp);
    expect(res.statusCode).toBe(500);
    expect(res.json).toHaveBeenCalledWith({ message: 'fail' });
  });

  test('uses an empty authorization header when none is provided', async () => {
    const res = makeResponse();
    const serviceOp = jest.fn().mockResolvedValue({ code: 200, payload: {} });
    await Controller.handleRequest(baseRequest({}), res, serviceOp);
    expect(serviceOp).toHaveBeenCalledWith(expect.objectContaining({ authorization_header: '' }));
    expect(funcs.parse_username).toHaveBeenCalled();
  });
});
