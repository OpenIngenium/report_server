// const { Middleware } = require('swagger-express-middleware');
const path = require('path');
const swaggerUI = require('swagger-ui-express');
const yamljs = require('yamljs');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const bodyParser = require('body-parser');
const winston = require('winston');
const { OpenApiValidator } = require('express-openapi-validator');
const openapiRouter = require('./utils/openapiRouter');
const { addJWTHandler } = require('./utils/jwtAuth');
const log = require('./logger');
const { getHttpErrorMessage } = require('./utils/errorMessages');

class ExpressServer {
  constructor(port, openApiYaml) {
    this.port = port;
    this.app = express();
    this.openApiPath = openApiYaml;
    this.schema = yamljs.load(openApiYaml);
    this.setupMiddleware();
  }

  setupMiddleware() {
    // this.setupAllowedMedia();
    this.app.use(cors());
    this.app.use(bodyParser.json());
    this.app.use(express.json());
    this.app.use(express.urlencoded({ extended: false }));
    this.app.use(cookieParser());
    this.app.use('/spec', express.static(path.join(__dirname, 'api')));
    // this.app.get('/spec', express.static(this.openApiPath));
    this.app.use('/api-docs', swaggerUI.serve, swaggerUI.setup(this.schema));
    // Node >=19 exposes IncomingMessage#headers as a lazy, non-enumerable getter
    // inherited from the prototype (previously it was an own enumerable property).
    // express-openapi-validator validates requests by shallow-copying req via
    // Object.assign, which only copies own enumerable properties, so `headers`
    // was silently dropped and every request failed schema validation with
    // "request should have required property 'headers'". Force `headers` to be
    // an own enumerable property before the validator runs.
    this.app.use((req, res, next) => {
      if (!Object.prototype.hasOwnProperty.call(req, 'headers')) {
        Object.defineProperty(req, 'headers', {
          value: req.headers,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      next();
    });
    new OpenApiValidator({
      apiSpecPath: this.openApiPath,
    }).install(this.app);
    this.app.use(addJWTHandler(this.schema));
    
    this.app.use(openapiRouter());
  }


  
  addErrorHandler() {
    this.app.use('*', (req, res) => {
      res.status(404);
      res.send(JSON.stringify({ error: `path ${req.baseUrl} doesn't exist` }));
    });
    /**
     * suppressed eslint rule: The next variable is required here, even though it's not used.
     *
     ** */
    // eslint-disable-next-line no-unused-vars
    this.app.use((error, req, res, next) => {
      const statusCode = error.status || 500;
      let errorResponse = error.error || error.errors || error.message || 'Unknown error';
      
      // Provide user-friendly messages for common HTTP errors
      const commonErrorCodes = [400, 401, 403, 404, 408, 409, 413, 415, 422, 429, 500, 502, 503, 504];
      if (commonErrorCodes.includes(statusCode)) {
        const friendlyMessage = getHttpErrorMessage(statusCode, 'request');
        errorResponse = `${friendlyMessage}${error.message ? ` Details: ${error.message}` : ''}`;
        log.error(`HTTP ${statusCode} error: ${error.message || errorResponse}`);
      }
      
      res.status(statusCode);
      res.type('json');
      res.json({ message: errorResponse });
    });
  }

  async launch() {
    return new Promise(
      async (resolve, reject) => {
        try {
          this.addErrorHandler();
          this.server = await this.app.listen(this.port, () => {
            console.log(`server running on port ${this.port}`);
            resolve(this.server);
          });
        } catch (error) {
          reject(error);
        }
      },
    );
  }

  async close() {
    if (this.server !== undefined) {
      await this.server.close();
      console.log(`Server on port ${this.port} shut down`);
    }
  }
}

module.exports = ExpressServer;
