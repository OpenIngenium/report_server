module.exports = {
  testEnvironment: 'node',

  testMatch: [
    '**/tests/unit/**/*.test.js'
  ],

  // First-party source under test. The following are intentionally excluded
  // because they are exercised by integration tests, not unit tests:
  //   - index.js / expressServer.js : process bootstrap + Express wiring
  //   - services/queue/report_queue.js : Redis/bullmq infrastructure (connects on import)
  //   - services/pdf/** : Puppeteer render + upstream API/mustache rendering
  //   - services/htmldiff/** : our large, performance-tuned HTML diff algorithm
  //       (adapted/derived from htmldiff.js/v-node-htmldiff); warrants its own
  //       dedicated test suite rather than being folded into this migration.
  collectCoverageFrom: [
    '**/*.js',
    '!**/node_modules/**',
    '!**/tests/**',
    '!**/coverage/**',
    '!jest.config.js',
    '!index.js',
    '!expressServer.js',
    '!services/queue/report_queue.js',
    '!services/pdf/**',
    '!services/htmldiff/**',
    '!api/**',
    '!scripts/**',
    '!data/**'
  ],

  coverageReporters: [
    'text',
    'text-summary',
    'lcov',
    'html'
  ],

  coverageThreshold: {
    global: {
      branches: 100,
      functions: 100,
      statements: 100,
      lines: 100
    }
  },

  clearMocks: true,
  restoreMocks: true
};
