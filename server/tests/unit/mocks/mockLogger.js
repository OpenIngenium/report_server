'use strict';

/**
 * Factory for a Winston-like logger mock exposing every custom level used by
 * the application (see logger.js custom_log_levels).
 *
 * Usage inside a test file:
 *   jest.mock('../../logger', () => require('./mocks/mockLogger').create());
 */
function create() {
  return {
    critical: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn()
  };
}

module.exports = { create };
