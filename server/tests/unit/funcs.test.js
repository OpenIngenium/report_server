'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('nodemailer', () => {
  const sendMail = jest.fn();
  return { createTransport: jest.fn(() => ({ sendMail })), __sendMail: sendMail };
});

const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const log = require('../../logger');
const funcs = require('../../funcs');

describe('parse_username', () => {
  test('returns empty string when no header is provided', () => {
    expect(funcs.parse_username('')).toBe('');
    expect(jwt.verify).not.toHaveBeenCalled();
  });

  test('verifies the token from a well-formed header', () => {
    jwt.verify.mockReturnValue({ username: 'bob' });
    expect(funcs.parse_username('Bearer abc.def')).toBe('bob');
    expect(jwt.verify).toHaveBeenCalledWith('abc.def', expect.anything(), { algorithms: ['RS256'] });
  });

  test('warns when the header is not in the expected format', () => {
    jwt.verify.mockReturnValue({ username: 'bob' });
    funcs.parse_username('tokenwithoutspace');
    expect(log.warning).toHaveBeenCalledWith('authorization header is not in the correct format.');
    expect(jwt.verify).toHaveBeenCalledWith('', expect.anything(), expect.anything());
  });
});

describe('parse_claims', () => {
  test('returns an empty object when no header is provided', () => {
    expect(funcs.parse_claims('')).toEqual({});
    expect(jwt.verify).not.toHaveBeenCalled();
  });

  test('returns the verified token claims', () => {
    const claims = { username: 'bob', scopes: [{ scope: 'basic' }] };
    jwt.verify.mockReturnValue(claims);
    expect(funcs.parse_claims('Bearer abc.def')).toBe(claims);
    expect(jwt.verify).toHaveBeenCalledWith('abc.def', expect.anything(), { algorithms: ['RS256'] });
  });
});

describe('send_email', () => {
  test('logs info on successful send', async () => {
    nodemailer.__sendMail.mockResolvedValue({ messageId: '1' });
    await funcs.send_email('alice', 'Subject', '<b>body</b>');
    expect(nodemailer.__sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'alice@example.com',
      subject: 'Subject',
      html: '<b>body</b>'
    }));
    expect(log.info).toHaveBeenCalledWith({ messageId: '1' });
  });

  test('logs error when sending fails', async () => {
    const boom = new Error('smtp down');
    nodemailer.__sendMail.mockRejectedValue(boom);
    await funcs.send_email('alice', 'Subject', 'body');
    expect(log.error).toHaveBeenCalledWith(boom);
  });
});

describe('was_aborted', () => {
  test('returns false for a null job', async () => {
    expect(await funcs.was_aborted(null)).toBe(false);
  });

  test('returns false when getState is not a function', async () => {
    expect(await funcs.was_aborted({})).toBe(false);
  });

  test('returns true for a failed job', async () => {
    const job = { getState: jest.fn().mockResolvedValue('failed') };
    expect(await funcs.was_aborted(job)).toBe(true);
  });

  test('returns true for an unknown job', async () => {
    const job = { getState: jest.fn().mockResolvedValue('unknown') };
    expect(await funcs.was_aborted(job)).toBe(true);
  });

  test('returns false for an active job', async () => {
    const job = { getState: jest.fn().mockResolvedValue('active') };
    expect(await funcs.was_aborted(job)).toBe(false);
  });

  test('returns true when getState throws', async () => {
    const job = { getState: jest.fn().mockRejectedValue(new Error('gone')) };
    expect(await funcs.was_aborted(job)).toBe(true);
  });
});

describe('transform_axios_error', () => {
  test('string response data becomes the message and status is captured', () => {
    const out = funcs.transform_axios_error({
      response: { status: 404, data: 'not found' }, message: 'm', stack: 'stk'
    });
    expect(out.http_code_at_source).toBe(404);
    expect(out.message).toBe('not found');
    expect(out.details).toEqual(['stk']);
  });

  test('object response data copies every recognized field', () => {
    const out = funcs.transform_axios_error({
      response: {
        status: 500,
        data: {
          message: 'dm',
          details: ['d1'],
          error_type: 'T',
          error_source: 'S',
          http_code_at_source: 502
        }
      },
      message: 'm',
      stack: 'stk'
    });
    expect(out.message).toBe('dm');
    expect(out.details).toEqual(['d1']);
    expect(out.error_type).toBe('T');
    expect(out.error_source).toBe('S');
    expect(out.http_code_at_source).toBe(502);
  });

  test('object data without recognized fields falls back to message and stack', () => {
    const out = funcs.transform_axios_error({
      response: { status: 400, data: { details: 'not-an-array' } },
      message: 'fallback',
      stack: 'stk'
    });
    expect(out.message).toBe('fallback');
    expect(out.http_code_at_source).toBe(400);
    expect(out.details).toEqual(['stk']);
  });

  test('response without status and without stack', () => {
    const out = funcs.transform_axios_error({
      response: { data: 'oops' }, message: 'm'
    });
    expect(out.message).toBe('oops');
    expect(out.http_code_at_source).toBe(0);
    expect(out.details).toEqual([]);
  });

  test('response with a status but no data falls back to the error message', () => {
    const out = funcs.transform_axios_error({
      response: { status: 500 }, message: 'm', stack: 'stk'
    });
    expect(out.http_code_at_source).toBe(500);
    expect(out.message).toBe('m');
    expect(out.details).toEqual(['stk']);
  });

  test('no response uses the error message and stack', () => {
    const out = funcs.transform_axios_error({ message: 'net', stack: 'ns' });
    expect(out.message).toBe('net');
    expect(out.http_code_at_source).toBe(0);
    expect(out.details).toEqual(['ns']);
  });
});
