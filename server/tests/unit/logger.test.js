'use strict';

const MESSAGE = Symbol.for('message');

function format(meta) {
  const log = require('../../logger');
  const entry = { level: 'info', message: 'hello' };
  if (arguments.length > 0) entry.meta = meta;
  const out = log.json_formatter(entry);
  return JSON.parse(out[MESSAGE]);
}

describe('logger json_formatter', () => {
  test('uppercases the level and copies the message', () => {
    const data = format();
    expect(data.level).toBe('INFO');
    expect(data.message).toBe('hello');
    expect(data.timestamp).toBeDefined();
    expect(data.details).toBeUndefined();
  });

  test('string meta becomes a single-element details array', () => {
    expect(format('boom').details).toEqual(['boom']);
  });

  test('String object meta is treated as a string', () => {
    // eslint-disable-next-line no-new-wrappers
    expect(format(new String('wrapped')).details).toEqual(['wrapped']);
  });

  test('array meta is inspected element-by-element', () => {
    const data = format([1, 'two']);
    expect(data.details).toEqual(['1', "'two'"]);
  });

  test('empty object meta is inspected as a whole', () => {
    expect(format({}).details).toBe('{}');
  });

  test('populated object meta is merged into the record', () => {
    const data = format({ user_name: 'alice', service: 'report_server' });
    expect(data.user_name).toBe('alice');
    expect(data.service).toBe('report_server');
    expect(data.details).toBeUndefined();
  });
});

describe('logger level configuration', () => {
  afterEach(() => {
    jest.resetModules();
    delete process.env.LOG_LEVEL;
  });

  test('defaults to debug when LOG_LEVEL is unset', () => {
    jest.resetModules();
    delete process.env.LOG_LEVEL;
    const log = require('../../logger');
    expect(log.level).toBe('debug');
  });

  test('honors LOG_LEVEL when set', () => {
    jest.resetModules();
    process.env.LOG_LEVEL = 'ERROR';
    const log = require('../../logger');
    expect(log.level).toBe('error');
  });
});
