'use strict';

process.env.MEDIA_BUCKET = 'media-bucket';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services/fileserver/file_server_client', () => ({
  REPORTS_PREFIX: 'reports',
  list_objects: jest.fn(),
  delete_object: jest.fn()
}));

const log = require('../../logger');
const file_server = require('../../services/fileserver/file_server_client');
const config = require('../../config');
const cleanup = require('../../services/cleanup/cleanup_pdfs');

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days) {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

function page(objects, extra = {}) {
  return Object.assign({ objects, is_truncated: false, next_token: null }, extra);
}

beforeEach(() => {
  jest.clearAllMocks();
  cleanup._reset_throttle();
  config.PDF_CLEANUP_ENABLED = true;
  config.PDF_RETENTION_DAYS = 14;
  file_server.delete_object.mockResolvedValue(undefined);
});

describe('cleanup_old_pdfs', () => {
  test('deletes only reports older than the retention window', async () => {
    file_server.list_objects.mockResolvedValue(page([
      { key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/old.pdf', last_modified: daysAgo(30) },
      { key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555556/fresh.pdf', last_modified: daysAgo(2) }
    ]));

    const summary = await cleanup.cleanup_old_pdfs();

    expect(file_server.list_objects).toHaveBeenCalledWith('media-bucket', 'reports/', undefined);
    expect(file_server.delete_object).toHaveBeenCalledTimes(1);
    expect(file_server.delete_object).toHaveBeenCalledWith(
      'media-bucket', 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/old.pdf'
    );
    expect(summary).toMatchObject({ ran: true, scanned: 2, deleted: 1, errors: 0 });
  });

  test('honors a custom retention window', async () => {
    config.PDF_RETENTION_DAYS = 1;
    file_server.list_objects.mockResolvedValue(page([
      { key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/a.pdf', last_modified: daysAgo(2) }
    ]));

    const summary = await cleanup.cleanup_old_pdfs();
    expect(summary.deleted).toBe(1);
  });

  test('never deletes keys outside the generated-report naming scheme', async () => {
    file_server.list_objects.mockResolvedValue(page([
      { key: 'reports/attachments/some-attachment.png', last_modified: daysAgo(90) },
      { key: 'reports/2020-01-01/not-a-uuid/a.pdf', last_modified: daysAgo(90) },
      { key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/nested/a.pdf', last_modified: daysAgo(90) }
    ]));

    const summary = await cleanup.cleanup_old_pdfs();

    expect(file_server.delete_object).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ scanned: 3, deleted: 0, skipped: 3 });
  });

  test('falls back to the date folder when LastModified is missing or invalid', async () => {
    file_server.list_objects.mockResolvedValue(page([
      { key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/a.pdf', last_modified: null },
      { key: 'reports/2020-01-02/11111111-2222-3333-4444-555555555556/b.pdf', last_modified: 'not-a-date' }
    ]));

    const summary = await cleanup.cleanup_old_pdfs();
    expect(summary.deleted).toBe(2);
  });

  test('pages through a truncated listing', async () => {
    file_server.list_objects
      .mockResolvedValueOnce(page(
        [{ key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/a.pdf', last_modified: daysAgo(30) }],
        { is_truncated: true, next_token: 'tok' }
      ))
      .mockResolvedValueOnce(page(
        [{ key: 'reports/2020-01-02/11111111-2222-3333-4444-555555555556/b.pdf', last_modified: daysAgo(30) }]
      ));

    const summary = await cleanup.cleanup_old_pdfs();

    expect(file_server.list_objects).toHaveBeenNthCalledWith(2, 'media-bucket', 'reports/', 'tok');
    expect(summary).toMatchObject({ scanned: 2, deleted: 2 });
  });

  test('continues after an individual delete failure', async () => {
    file_server.delete_object
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce(undefined);
    file_server.list_objects.mockResolvedValue(page([
      { key: 'reports/2020-01-01/11111111-2222-3333-4444-555555555555/a.pdf', last_modified: daysAgo(30) },
      { key: 'reports/2020-01-02/11111111-2222-3333-4444-555555555556/b.pdf', last_modified: daysAgo(30) }
    ]));

    const summary = await cleanup.cleanup_old_pdfs();
    expect(summary).toMatchObject({ deleted: 1, errors: 1 });
  });

  test('does not throw when the listing fails', async () => {
    file_server.list_objects.mockRejectedValue(new Error('list boom'));
    const summary = await cleanup.cleanup_old_pdfs();
    expect(summary).toMatchObject({ ran: true, errors: 1 });
    expect(log.error).toHaveBeenCalled();
  });

  test('is a no-op when cleanup is disabled', async () => {
    config.PDF_CLEANUP_ENABLED = false;
    const summary = await cleanup.cleanup_old_pdfs();
    expect(summary).toEqual({ ran: false, reason: 'disabled' });
    expect(file_server.list_objects).not.toHaveBeenCalled();
  });

  test('skips a key whose age cannot be determined from LastModified or the date folder', async () => {
    file_server.list_objects.mockResolvedValue(page([
      { key: 'reports/2020-13-45/11111111-2222-3333-4444-555555555555/a.pdf', last_modified: 'not-a-date' }
    ]));

    const summary = await cleanup.cleanup_old_pdfs();
    expect(file_server.delete_object).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ scanned: 1, deleted: 0, skipped: 1 });
    expect(log.warning).toHaveBeenCalled();
  });

});

describe('get_object_time_ms', () => {
  test('returns null when there is no LastModified and no date folder to fall back on', () => {
    expect(cleanup._get_object_time_ms({ key: 'reportsnodateseparator' })).toBeNull();
  });
});

describe('24 hour throttle', () => {
  test('skips a second run inside the 24 hour window', async () => {
    file_server.list_objects.mockResolvedValue(page([]));

    await cleanup.cleanup_old_pdfs();
    const second = await cleanup.cleanup_old_pdfs();

    expect(second).toEqual({ ran: false, reason: 'throttled' });
    expect(file_server.list_objects).toHaveBeenCalledTimes(1);
  });

  test('runs again once the 24 hour window has elapsed', async () => {
    file_server.list_objects.mockResolvedValue(page([]));
    const real_now = Date.now;
    const start = real_now();

    await cleanup.cleanup_old_pdfs();
    Date.now = () => start + cleanup._MIN_INTERVAL_MS + 1000;
    try {
      const second = await cleanup.cleanup_old_pdfs();
      expect(second.ran).toBe(true);
    } finally {
      Date.now = real_now;
    }
    expect(file_server.list_objects).toHaveBeenCalledTimes(2);
  });

  test('skips while a run is already in flight', async () => {
    let release;
    file_server.list_objects.mockImplementation(() => new Promise((resolve) => {
      release = () => resolve(page([]));
    }));

    const first = cleanup.cleanup_old_pdfs();
    const second = await cleanup.cleanup_old_pdfs();
    expect(second).toEqual({ ran: false, reason: 'in_progress' });

    release();
    await first;
  });
});

describe('trigger_cleanup', () => {
  test('returns immediately without awaiting the scan', async () => {
    file_server.list_objects.mockResolvedValue(page([]));
    expect(cleanup.trigger_cleanup()).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
    expect(file_server.list_objects).toHaveBeenCalled();
  });

  test('logs when the underlying cleanup run rejects', async () => {
    Object.defineProperty(config, 'PDF_CLEANUP_ENABLED', {
      configurable: true,
      get() { throw new Error('config boom'); }
    });

    expect(cleanup.trigger_cleanup()).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('PDF cleanup trigger error'));

    Object.defineProperty(config, 'PDF_CLEANUP_ENABLED', {
      configurable: true,
      writable: true,
      value: true
    });
  });
});
