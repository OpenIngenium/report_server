'use strict';

const { getHttpErrorMessage, getUploadErrorMessage } = require('../../utils/errorMessages');

describe('getHttpErrorMessage', () => {
  test('returns a mapped message with the provided context', () => {
    expect(getHttpErrorMessage(404, 'upload')).toContain('Not found');
    expect(getHttpErrorMessage(404, 'upload')).toContain('upload');
  });

  test('defaults context to "operation"', () => {
    expect(getHttpErrorMessage(400)).toContain('operation');
  });

  test('returns a generic message for unmapped status codes', () => {
    expect(getHttpErrorMessage(418, 'brew')).toContain('HTTP 418');
  });
});

describe('getUploadErrorMessage', () => {
  test('413 response includes the buffer size and default upload type', () => {
    const err = { response: { status: 413 } };
    const msg = getUploadErrorMessage(err, '12.34');
    expect(msg).toContain('PDF upload failed');
    expect(msg).toContain('12.34 MB');
  });

  test('non-413 response includes the status code and custom upload type', () => {
    const err = { response: { status: 500 } };
    const msg = getUploadErrorMessage(err, '1.00', 'Diff report');
    expect(msg).toContain('Diff report upload failed (HTTP 500)');
  });

  test('ECONNREFUSED maps to a connection message', () => {
    const msg = getUploadErrorMessage({ code: 'ECONNREFUSED', message: '' }, '1');
    expect(msg).toContain('Unable to connect to the file server');
  });

  test('timeout codes map to a timeout message', () => {
    expect(getUploadErrorMessage({ code: 'ETIMEDOUT', message: '' }, '1')).toContain('timed out');
    expect(getUploadErrorMessage({ code: 'ESOCKETTIMEDOUT', message: '' }, '1')).toContain('timed out');
  });

  test('ENOTFOUND maps to a not-found message', () => {
    expect(getUploadErrorMessage({ code: 'ENOTFOUND', message: '' }, '1')).toContain('File server not found');
  });

  test('max body length errors map to a size message (by code)', () => {
    const msg = getUploadErrorMessage({ code: 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED', message: '' }, '99');
    expect(msg).toContain('99 MB');
  });

  test('max body length errors map to a size message (by message text)', () => {
    const msg = getUploadErrorMessage({ message: 'request exceeds maxBodyLength' }, '99');
    expect(msg).toContain('99 MB');
  });

  test('falls back to the raw error message', () => {
    const msg = getUploadErrorMessage({ message: 'weird failure' }, '1');
    expect(msg).toContain('weird failure');
  });
});
