'use strict';

const ENV_KEYS = [
  'SEARCH_API_URL', 'CORE_API_URL', 'FILE_SERVER_API_HOST', 'ING_SERVER',
  'PUBLIC_PEM', 'OUTPUT_DIR', 'REPORT_TIMEOUT', 'HTML_TIMEOUT', 'NUM_WORKERS',
  'BROWSER_DEBUG', 'MEDIA_BUCKET', 'FILE_SERVER_ACCESS_KEY', 'FILE_SERVER_SECRET_KEY',
  'REDIS_HOST', 'REDIS_PORT', 'SMTP_HOST', 'SMTP_HOST_PORT', 'EMAIL_DOMAIN',
  'PDF_CUSTOM_HEADER', 'PDF_CUSTOM_FOOTER', 'PDF_RETENTION_DAYS', 'PDF_CLEANUP_ENABLED'
];

let saved;

beforeEach(() => {
  saved = {};
  ENV_KEYS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; });
  jest.resetModules();
});

afterEach(() => {
  ENV_KEYS.forEach((k) => {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  });
});

describe('config defaults', () => {
  test('uses documented defaults when environment is unset', () => {
    const config = require('../../config');
    expect(config.URL_PORT).toBe(3003);
    expect(config.SEARCH_API_URL).toBe('http://127.0.0.1:3025/api/v1/');
    expect(config.CORE_API_URL).toBe('http://127.0.0.1:8080/api/v5/');
    expect(config.FILE_SERVER_API_HOST).toBe('http://127.0.0.1:9000');
    expect(config.ING_SERVER).toBe('http://localhost');
    expect(config.public_pem).toBe('');
    expect(config.OUTPUT_DIR).toBe('output');
    expect(config.REPORT_TIMEOUT).toBe(600000);
    expect(config.HTML_TIMEOUT).toBe(1800000);
    expect(config.NUM_WORKERS).toBe(1);
    expect(config.BROWSER_DEBUG).toBe(false);
    expect(config.MEDIA_BUCKET).toBeUndefined();
    expect(config.REDIS_HOST).toBe('127.0.0.1');
    expect(config.REDIS_PORT).toBe(6379);
    expect(config.SMTP_HOST).toBe('smtp.example.com');
    expect(config.SMTP_HOST_PORT).toBe(25);
    expect(config.EMAIL_DOMAIN).toBe('example.com');
    expect(config.PDF_CUSTOM_HEADER).toBe('');
    expect(config.PDF_CUSTOM_FOOTER).toBe('');
    expect(config.PDF_RETENTION_DAYS).toBe(14);
    expect(config.PDF_CLEANUP_ENABLED).toBe(false);
    expect(config.FULL_PATH).toBe('http://localhost:3003/v2');
  });
});

describe('config overrides', () => {
  test('reads values from the environment when set', () => {
    Object.assign(process.env, {
      SEARCH_API_URL: 'http://search/',
      CORE_API_URL: 'http://core/',
      FILE_SERVER_API_HOST: 'http://files',
      ING_SERVER: 'https://ing',
      PUBLIC_PEM: 'PEM',
      OUTPUT_DIR: 'out2',
      REPORT_TIMEOUT: '1000',
      HTML_TIMEOUT: '2000',
      NUM_WORKERS: '4',
      BROWSER_DEBUG: 'TRUE',
      MEDIA_BUCKET: 'bucket',
      FILE_SERVER_ACCESS_KEY: 'ak',
      FILE_SERVER_SECRET_KEY: 'sk',
      REDIS_HOST: 'redis-host',
      REDIS_PORT: '6380',
      SMTP_HOST: 'smtp2',
      SMTP_HOST_PORT: '2525',
      EMAIL_DOMAIN: 'mail.example.org',
      PDF_CUSTOM_HEADER: 'HED',
      PDF_CUSTOM_FOOTER: 'FOOT',
      PDF_RETENTION_DAYS: '30',
      PDF_CLEANUP_ENABLED: 'TRUE'
    });
    const config = require('../../config');
    expect(config.SEARCH_API_URL).toBe('http://search/');
    expect(config.CORE_API_URL).toBe('http://core/');
    expect(config.FILE_SERVER_API_HOST).toBe('http://files');
    expect(config.ING_SERVER).toBe('https://ing');
    expect(config.public_pem).toBe('PEM');
    expect(config.OUTPUT_DIR).toBe('out2');
    expect(config.REPORT_TIMEOUT).toBe(1000);
    expect(config.HTML_TIMEOUT).toBe(2000);
    expect(config.NUM_WORKERS).toBe(4);
    expect(config.BROWSER_DEBUG).toBe(true);
    expect(config.MEDIA_BUCKET).toBe('bucket');
    expect(config.FILE_SERVER_ACCESS_KEY).toBe('ak');
    expect(config.FILE_SERVER_SECRET_KEY).toBe('sk');
    expect(config.REDIS_HOST).toBe('redis-host');
    expect(config.REDIS_PORT).toBe('6380');
    expect(config.SMTP_HOST).toBe('smtp2');
    expect(config.SMTP_HOST_PORT).toBe('2525');
    expect(config.EMAIL_DOMAIN).toBe('mail.example.org');
    expect(config.PDF_CUSTOM_HEADER).toBe('HED');
    expect(config.PDF_CUSTOM_FOOTER).toBe('FOOT');
    expect(config.PDF_RETENTION_DAYS).toBe(30);
    expect(config.PDF_CLEANUP_ENABLED).toBe(true);
  });

  test('PDF_CLEANUP_ENABLED stays false for any non-true value', () => {
    process.env.PDF_CLEANUP_ENABLED = 'yes';
    const config = require('../../config');
    expect(config.PDF_CLEANUP_ENABLED).toBe(false);
  });

  test('BROWSER_DEBUG is false when set to a non-true value', () => {
    process.env.BROWSER_DEBUG = 'false';
    const config = require('../../config');
    expect(config.BROWSER_DEBUG).toBe(false);
  });

  test('EMAIL_DOMAIN derives from SMTP_HOST by stripping a leading "smtp." when not set explicitly', () => {
    process.env.SMTP_HOST = 'smtp.mail.example.org';
    const config = require('../../config');
    expect(config.EMAIL_DOMAIN).toBe('mail.example.org');
  });

  test('EMAIL_DOMAIN falls back to the full SMTP_HOST when it has no "smtp." prefix', () => {
    process.env.SMTP_HOST = 'relay.example.org';
    const config = require('../../config');
    expect(config.EMAIL_DOMAIN).toBe('relay.example.org');
  });
});
