'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('../../services/queue/report_queue', () => require('./mocks/mockQueue').create());
jest.mock('../../funcs', () => ({ parse_claims: jest.fn() }));

const log = require('../../logger');
const funcs = require('../../funcs');
const { report_queue } = require('../../services/queue/report_queue');
const ReportQueueService = require('../../services/ReportQueueService');

const ADMIN = { username: 'root', scopes: [{ scope: 'admin', venue_group_id: '' }, { scope: 'basic', venue_group_id: '' }] };

describe('_describe', () => {
  const describe_ = ReportQueueService._describe;

  test('returns empty string for missing data', () => {
    expect(describe_(null)).toBe('');
  });

  test('describes a PROCEDURE job', () => {
    expect(describe_({ report_type: 'PROCEDURE', procedure_id: 'p1', version: 3 }))
      .toBe('procedure p1 v3');
  });

  test('describes an EXECUTION job', () => {
    expect(describe_({ report_type: 'EXECUTION', execution_id: 'e1' }))
      .toBe('execution e1');
  });

  test('describes a DIFF job with versions', () => {
    expect(describe_({
      report_type: 'DIFF', base_type: 'PROCEDURE', base_id: 'b', base_version: 1,
      target_type: 'PROCEDURE', target_id: 't', target_version: 2
    })).toBe('PROCEDURE b v1 -> PROCEDURE t v2');
  });

  test('describes a DIFF job without versions', () => {
    expect(describe_({
      report_type: 'DIFF', base_type: 'EXECUTION', base_id: 'b', base_version: null,
      target_type: 'EXECUTION', target_id: 't', target_version: null
    })).toBe('EXECUTION b -> EXECUTION t');
  });

  test('returns empty string for an unknown report type', () => {
    expect(describe_({ report_type: 'OTHER' })).toBe('');
  });
});

describe('_summarize_job', () => {
  const summarize = ReportQueueService._summarize_job;

  test('includes started_at when processedOn is set', () => {
    const out = summarize({ id: '1', data: { report_type: 'EXECUTION', execution_id: 'e', user_name: 'u' }, timestamp: 5, processedOn: 10 }, 'active');
    expect(out).toMatchObject({ id: '1', state: 'active', report_type: 'EXECUTION', user: 'u', started_at: 10, submitted_at: 5 });
  });

  test('defaults started_at to null and data to empty object', () => {
    const out = summarize({ id: '2', timestamp: 5 }, 'waiting');
    expect(out.started_at).toBeNull();
    expect(out.report_type).toBeUndefined();
    expect(out.subject).toBe('');
  });
});

describe('list_jobs', () => {
  test('collects waiting and active jobs oldest-first', async () => {
    report_queue.getJobs.mockImplementation(async (states) => {
      if (states[0] === 'waiting') return [{ id: 'w', data: { report_type: 'EXECUTION', execution_id: 'e' }, timestamp: 1 }];
      return [{ id: 'a', data: { report_type: 'PROCEDURE', procedure_id: 'p', version: 1 }, timestamp: 2, processedOn: 3 }];
    });

    const res = await ReportQueueService.list_jobs();

    expect(res.code).toBe(200);
    expect(res.payload.jobs).toHaveLength(2);
    expect(res.payload.jobs[0]).toMatchObject({ id: 'w', state: 'waiting' });
    expect(res.payload.jobs[1]).toMatchObject({ id: 'a', state: 'active' });
  });

  test('returns a 500 rejection when the queue throws', async () => {
    report_queue.getJobs.mockRejectedValue(new Error('redis down'));
    const res = await ReportQueueService.list_jobs();
    expect(res.code).toBe(500);
    expect(res.payload.message).toBe('Failed to list queue jobs');
    expect(log.error).toHaveBeenCalled();
  });
});

describe('kill_job', () => {
  beforeEach(() => {
    funcs.parse_claims.mockReturnValue(ADMIN);
  });

  function waitingJob(data) {
    return {
      data,
      getState: jest.fn().mockResolvedValue('waiting'),
      moveToFailed: jest.fn(),
      remove: jest.fn().mockResolvedValue(undefined)
    };
  }

  test('checks the caller from the authorization header', async () => {
    report_queue.getJob.mockResolvedValue(waitingJob({ user_name: 'alice' }));
    await ReportQueueService.kill_job({ job_id: 'w', authorization_header: 'Bearer t' });
    expect(funcs.parse_claims).toHaveBeenCalledWith('Bearer t');
  });

  test("lets an admin kill another user's job", async () => {
    const job = waitingJob({ user_name: 'alice' });
    report_queue.getJob.mockResolvedValue(job);
    const res = await ReportQueueService.kill_job({ job_id: 'w' });
    expect(res.code).toBe(200);
    expect(job.remove).toHaveBeenCalled();
  });

  test('lets the owner kill their own job', async () => {
    funcs.parse_claims.mockReturnValue({ username: 'alice', scopes: [{ scope: 'basic' }] });
    const job = waitingJob({ user_name: 'alice' });
    report_queue.getJob.mockResolvedValue(job);
    const res = await ReportQueueService.kill_job({ job_id: 'w' });
    expect(res.code).toBe(200);
    expect(job.remove).toHaveBeenCalled();
  });

  test("returns 403 when a non-admin kills another user's job", async () => {
    funcs.parse_claims.mockReturnValue({ username: 'bob', scopes: [{ scope: 'basic' }] });
    const job = waitingJob({ user_name: 'alice' });
    report_queue.getJob.mockResolvedValue(job);
    const res = await ReportQueueService.kill_job({ job_id: 'w' });
    expect(res.code).toBe(403);
    expect(res.payload.message).toBe('Only admins or the user who requested the report can abort it');
    expect(job.remove).not.toHaveBeenCalled();
  });

  test('returns 403 to a non-admin when the job has no recorded user', async () => {
    funcs.parse_claims.mockReturnValue({ scopes: ['basic'] });
    const job = waitingJob({ user_name: '' });
    report_queue.getJob.mockResolvedValue(job);
    const res = await ReportQueueService.kill_job({ job_id: 'w' });
    expect(res.code).toBe(403);
    expect(job.remove).not.toHaveBeenCalled();
  });

  test('returns 404 when the job does not exist', async () => {
    report_queue.getJob.mockResolvedValue(null);
    const res = await ReportQueueService.kill_job({ job_id: 'x' });
    expect(res.code).toBe(404);
  });

  test('marks an active job failed then removes it', async () => {
    const job = {
      token: 'tok',
      getState: jest.fn().mockResolvedValue('active'),
      moveToFailed: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined)
    };
    report_queue.getJob.mockResolvedValue(job);

    const res = await ReportQueueService.kill_job({ job_id: 'a' });

    expect(job.moveToFailed).toHaveBeenCalledWith(expect.any(Error), 'tok', false);
    expect(job.remove).toHaveBeenCalled();
    expect(res.code).toBe(200);
    expect(res.payload.prior_state).toBe('active');
    expect(res.payload.message).toContain('Active job marked failed');
  });

  test('warns when moveToFailed fails and uses default token', async () => {
    const job = {
      getState: jest.fn().mockResolvedValue('active'),
      moveToFailed: jest.fn().mockRejectedValue(new Error('lock lost')),
      remove: jest.fn().mockResolvedValue(undefined)
    };
    report_queue.getJob.mockResolvedValue(job);

    const res = await ReportQueueService.kill_job({ job_id: 'a' });

    expect(job.moveToFailed).toHaveBeenCalledWith(expect.any(Error), '0', false);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('Failed to mark active job'));
    expect(res.code).toBe(200);
  });

  test('warns when remove fails but still reports success', async () => {
    const job = {
      token: 'tok',
      getState: jest.fn().mockResolvedValue('active'),
      moveToFailed: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockRejectedValue(new Error('gone'))
    };
    report_queue.getJob.mockResolvedValue(job);

    const res = await ReportQueueService.kill_job({ job_id: 'a' });

    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('Failed to remove job'));
    expect(res.code).toBe(200);
  });

  test('removes a non-active job without moving to failed', async () => {
    const job = {
      getState: jest.fn().mockResolvedValue('waiting'),
      moveToFailed: jest.fn(),
      remove: jest.fn().mockResolvedValue(undefined)
    };
    report_queue.getJob.mockResolvedValue(job);

    const res = await ReportQueueService.kill_job({ job_id: 'w' });

    expect(job.moveToFailed).not.toHaveBeenCalled();
    expect(res.payload.message).toBe('Job removed from queue.');
    expect(res.payload.prior_state).toBe('waiting');
  });

  test('returns a 500 rejection when getJob throws', async () => {
    report_queue.getJob.mockRejectedValue(new Error('boom'));
    const res = await ReportQueueService.kill_job({ job_id: 'z' });
    expect(res.code).toBe(500);
    expect(log.error).toHaveBeenCalled();
  });
});
