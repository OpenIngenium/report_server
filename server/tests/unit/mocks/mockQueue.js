'use strict';

/**
 * Factory for a bullmq Queue mock (report_queue). Every method returns a jest
 * mock so tests can assert on interactions and control resolved values.
 *
 * Usage:
 *   jest.mock('../../services/queue/report_queue', () =>
 *     require('./mocks/mockQueue').create());
 *
 * The real report_queue module connects to Redis on import, so it MUST be
 * mocked in any unit test that (transitively) requires it.
 */
function create() {
  const report_queue = {
    add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    getJob: jest.fn(),
    getJobs: jest.fn().mockResolvedValue([]),
    getJobCounts: jest.fn().mockResolvedValue({}),
    getActiveCount: jest.fn().mockResolvedValue(0),
    getWaitingCount: jest.fn().mockResolvedValue(0)
  };
  return { report_queue };
}

module.exports = { create };
