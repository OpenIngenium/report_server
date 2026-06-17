const path = require('path');

const config = {
  ROOT_DIR: __dirname,
  URL_PORT: 3003,
  URL_PATH: 'http://localhost',
  BASE_VERSION: 'v2',
  CONTROLLER_DIRECTORY: path.join(__dirname, 'controllers'),
};

config.OPENAPI_YAML = path.join(config.ROOT_DIR, 'api', 'openapi.yaml');
config.FULL_PATH = `${config.URL_PATH}:${config.URL_PORT}/${config.BASE_VERSION}`;
config.SEARCH_API_URL = process.env.SEARCH_API_URL || 'http://127.0.0.1:3025/api/v1/';
//config.CORE_API_URL = process.env.CORE_API_URL || 'http://127.0.0.1:8080/api/v5/';
config.CORE_API_URL = 'https://ingenium-ci.jpl.nasa.gov/core_server/api/v5/';

config.FILE_SERVER_API_HOST = process.env.FILE_SERVER_API_HOST || 'https://ingenium-ci.jpl.nasa.gov/minio'; //'http://100.64.153.20:9000';
// config.FILE_SERVER_API_HOST = process.env.FILE_SERVER_API_HOST || 'https://s3-us-gov-west-1.amazonaws.com';

config.ING_SERVER = process.env.ING_SERVER || 'http://localhost';
// config.ING_SERVER = process.env.ING_SERVER || 'https://ingenium-ci.cld.jpl.nasa.gov';

config.public_pem = process.env.PUBLIC_PEM || '';

config.OUTPUT_DIR = process.env.OUTPUT_DIR || 'output';

// 10 min timeout when generating report
config.REPORT_TIMEOUT = process.env.REPORT_TIMEOUT ? parseInt(process.env.REPORT_TIMEOUT) : 600000;

// 5 min timeout for loading HTML page
config.HTML_TIMEOUT = process.env.HTML_TIMEOUT ? parseInt(process.env.HTML_TIMEOUT) : 3000000;

config.NUM_WORKERS = process.env.NUM_WORKERS ? parseInt(process.env.NUM_WORKERS) : 1;

// to send browser activity logs to stdout
config.BROWSER_DEBUG = (process.env.BROWSER_DEBUG && process.env.BROWSER_DEBUG.toLowerCase() === 'true') ? true : false;

config.MEDIA_BUCKET = 'ingenium-media-ci';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

config.FILE_SERVER_ACCESS_KEY = process.env.FILE_SERVER_ACCESS_KEY;

config.FILE_SERVER_SECRET_KEY = process.env.FILE_SERVER_SECRET_KEY;

config.REDIS_HOST = process.env.REDIS_HOST || '127.0.0.1'

config.REDIS_PORT = process.env.REDIS_PORT || 6379

config.SMTP_HOST = process.env.SMTP_HOST || 'smtp.jpl.nasa.gov'

config.SMTP_HOST_PORT = process.env.SMTP_HOST_PORT || 25

// Project-specific PDF marking & handling.
// PDF_CUSTOM_HEADER: optional HTML/CSS prepended as an extra top line ABOVE the
//   existing per-document header (procedure/execution/diff metadata is preserved).
// PDF_CUSTOM_FOOTER: optional HTML/CSS that REPLACES the default ITAR
//   export-control statement in the footer (page number remains below it).
// Both accept text/HTML/CSS. If no inline CSS is provided, default styling is
//   automatically applied (centered, 7px font, italic Arial).
config.PDF_CUSTOM_HEADER = process.env.PDF_CUSTOM_HEADER || '';
config.PDF_CUSTOM_FOOTER = process.env.PDF_CUSTOM_FOOTER || '';

module.exports = config;
