'use strict';

const Service = require('../../services/Service');

describe('Service', () => {
  describe('rejectResponse', () => {
    test('uses error.message and splits a string stack into details', () => {
      const err = new Error('boom');
      err.stack = 'line1\nline2';
      const res = Service.rejectResponse('failed', err);
      expect(res.code).toBe(500);
      expect(res.payload.message).toBe('failed');
      expect(res.payload.details).toEqual(['boom', 'line1', 'line2']);
    });

    test('honors a custom code', () => {
      const res = Service.rejectResponse('bad', new Error('x'), 400);
      expect(res.code).toBe(400);
    });

    test('keeps an array stack as-is', () => {
      const err = { message: 'm', stack: ['a', 'b'] };
      const res = Service.rejectResponse('failed', err);
      expect(res.payload.details).toEqual(['m', 'a', 'b']);
    });

    test('falls back to toString and no stack entries', () => {
      const err = { toString: () => 'stringified' };
      const res = Service.rejectResponse('failed', err);
      expect(res.payload.details).toEqual(['stringified']);
    });
  });

  describe('successResponse', () => {
    test('defaults to code 200', () => {
      const res = Service.successResponse({ ok: true });
      expect(res).toEqual({ payload: { ok: true }, code: 200 });
    });

    test('honors a custom code', () => {
      const res = Service.successResponse({ ok: true }, 202);
      expect(res.code).toBe(202);
    });
  });
});
