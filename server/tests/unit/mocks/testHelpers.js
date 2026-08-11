'use strict';

/**
 * Shared, framework-agnostic factories for building test doubles that are not
 * full module mocks (jobs, Express req/res, bullmq job handles, etc.).
 */

/** Build a fake bullmq Job with a controllable state / data. */
function makeJob(overrides = {}) {
  return Object.assign(
    {
      id: 'job-1',
      name: 'report',
      data: {},
      timestamp: 1000,
      processedOn: null,
      token: 't-1',
      getState: jest.fn().mockResolvedValue('active'),
      moveToFailed: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined)
    },
    overrides
  );
}

/** Build a minimal Express-like response recorder. */
function makeResponse() {
  const res = {
    statusCode: undefined,
    headers: {},
    body: undefined,
    ended: false,
    error: undefined
  };
  res.status = jest.fn(function (code) {
    res.statusCode = code;
    return res;
  });
  res.set = jest.fn(function (obj) {
    Object.assign(res.headers, obj);
    return res;
  });
  res.json = jest.fn(function (payload) {
    res.body = payload;
    return res;
  });
  res.send = jest.fn(function (payload) {
    res.body = payload;
    return res;
  });
  res.end = jest.fn(function (payload) {
    res.ended = true;
    if (payload !== undefined) res.body = payload;
    return res;
  });
  res.type = jest.fn(function () {
    return res;
  });
  return res;
}

/**
 * Run a callback with a temporarily patched process.env, restoring the original
 * environment afterward. Returns whatever the callback returns.
 */
function withEnv(overrides, fn) {
  const saved = {};
  const keys = Object.keys(overrides);
  keys.forEach((k) => {
    saved[k] = process.env[k];
    if (overrides[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = overrides[k];
    }
  });
  try {
    return fn();
  } finally {
    keys.forEach((k) => {
      if (saved[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = saved[k];
      }
    });
  }
}

module.exports = { makeJob, makeResponse, withEnv };
