const path = require('path');

const config = {
  ROOT_DIR: __dirname,
  URL_PORT: 3003,
  URL_PATH: 'http://localhost',
  BASE_VERSION: 'v2',
};

config.OPENAPI_YAML = path.join(config.ROOT_DIR, 'api', 'openapi.yaml');
config.FULL_PATH = `${config.URL_PATH}:${config.URL_PORT}/${config.BASE_VERSION}`;
config.SEARCH_API_URL = process.env.SEARCH_API_URL || 'http://127.0.0.1:3025/api/v1/';
config.CORE_API_URL = process.env.CORE_API_URL || 'http://127.0.0.1:8080/api/v5/';

config.FILE_SERVER_API_HOST = process.env.FILE_SERVER_API_HOST || 'http://127.0.0.1:9000';
// config.FILE_SERVER_API_HOST = process.env.FILE_SERVER_API_HOST || 'https://s3-us-gov-west-1.amazonaws.com';

config.ING_SERVER = process.env.ING_SERVER || 'http://localhost';


config.public_pem = process.env.PUBLIC_PEM || '';

config.OUTPUT_DIR = process.env.OUTPUT_DIR || 'output';

// 10 min timeout when generating report
config.REPORT_TIMEOUT = process.env.REPORT_TIMEOUT ? parseInt(process.env.REPORT_TIMEOUT) : 600000;

// Timeout for loading the HTML page, for generating the PDF (page.pdf), and
// for the puppeteer CDP connection itself (protocolTimeout). Large/complex
// reports can take several minutes to render and print, so this is set
// generously; override via HTML_TIMEOUT env var (ms) if still too short.
config.HTML_TIMEOUT = process.env.HTML_TIMEOUT ? parseInt(process.env.HTML_TIMEOUT) : 1800000;

config.NUM_WORKERS = process.env.NUM_WORKERS ? parseInt(process.env.NUM_WORKERS) : 1;

// to send browser activity logs to stdout
config.BROWSER_DEBUG = (process.env.BROWSER_DEBUG && process.env.BROWSER_DEBUG.toLowerCase() === 'true') ? true : false;

config.MEDIA_BUCKET = process.env.MEDIA_BUCKET;

config.FILE_SERVER_ACCESS_KEY = process.env.FILE_SERVER_ACCESS_KEY;

config.FILE_SERVER_SECRET_KEY = process.env.FILE_SERVER_SECRET_KEY;

config.REDIS_HOST = process.env.REDIS_HOST || '127.0.0.1'

config.REDIS_PORT = process.env.REDIS_PORT || 6379

config.SMTP_HOST = process.env.SMTP_HOST || 'smtp.example.com'

config.SMTP_HOST_PORT = process.env.SMTP_HOST_PORT || 25

// Domain used for outbound report-notification email addressing (sender and
// recipient addresses), derived from SMTP_HOST by stripping a leading
// "smtp." if present. Override explicitly with EMAIL_DOMAIN if the SMTP
// relay's hostname doesn't match the desired email domain.
config.EMAIL_DOMAIN = process.env.EMAIL_DOMAIN || config.SMTP_HOST.replace(/^smtp\./i, '');

// Project-specific PDF marking & handling.
// PDF_CUSTOM_HEADER: optional HTML/CSS prepended as an extra top line ABOVE the
//   existing per-document header (procedure/execution/diff metadata is preserved).
// PDF_CUSTOM_FOOTER: optional HTML/CSS that REPLACES the default ITAR
//   export-control statement in the footer (page number remains below it).
// Both accept text/HTML/CSS. If no inline CSS is provided, default styling is
//   automatically applied (centered, 7px font, italic Arial).
config.PDF_CUSTOM_HEADER = process.env.PDF_CUSTOM_HEADER || '';
config.PDF_CUSTOM_FOOTER = process.env.PDF_CUSTOM_FOOTER || '';

// Retention window (in days) for generated report PDFs stored under the
// "reports/" prefix of MEDIA_BUCKET. Anything older is removed by the
// opportunistic cleanup that runs when a new report is requested.
config.PDF_RETENTION_DAYS = process.env.PDF_RETENTION_DAYS ? parseInt(process.env.PDF_RETENTION_DAYS) : 14;

// Disabled by default. Set to "true" to enable the generated-report PDF cleanup.
config.PDF_CLEANUP_ENABLED = (process.env.PDF_CLEANUP_ENABLED && process.env.PDF_CLEANUP_ENABLED.toLowerCase() === 'true') ? true : false;

// Notes shown at the top of procedure/AS RUN PDF exports, warning that a
// paper copy may be stale and pointing readers to the live version.
config.PDF_PROCEDURE_NOTE = process.env.PDF_PROCEDURE_NOTE ||
  'NOTE: Paper copy of this procedure may not be current and should not be relied on for official information. The current version is available in the Ingenium web application.';
config.PDF_EXECUTION_NOTE = process.env.PDF_EXECUTION_NOTE ||
  'NOTE: Paper copy of this AS RUN may not be current and should not be relied on for official information. The current version is available in the Ingenium web application.';

module.exports = config;
