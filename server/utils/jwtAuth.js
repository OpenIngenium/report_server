const jwt = require('jsonwebtoken');
const log = require('../logger');
const config = require('../config');

/**
 * Scope names from decoded token claims. Scopes may be `{ scope, venue_group_id }`
 * objects or plain strings; a missing `scopes` claim means no scopes.
 */
function scope_names(claims) {
  const scopes = Array.isArray(claims.scopes) ? claims.scopes : [];
  return scopes.map(scope => (scope && scope.scope) || scope);
}

/**
 * Express middleware enforcing the `bearerAuth` scopes declared in openapi.yaml.
 *
 * - Requests that are not an API operation (no `req.openapi.schema`) are passed on.
 * - An operation without its own `security` uses the top-level `security` of the spec.
 * - An operation with no `bearerAuth` entry anywhere is denied (401).
 * - Only an explicit `bearerAuth: []` makes an operation public (e.g. /health).
 */
function addJWTHandler(apiSpec) {
  return function jwtHandler(req, res, next) {
    const schema = req.openapi && req.openapi.schema;
    if (!schema) {
      return next();
    }

    const security = schema.security || apiSpec.security || [];
    const bearer = security.find(entry => entry.hasOwnProperty('bearerAuth'));
    if (!bearer) {
      log.warning(`Endpoint has no security definition. operationId: ${schema.operationId}`);
      return res.status(401).json({ 'message': 'Endpoint has no security definition' });
    }

    const required_scopes = bearer['bearerAuth'];
    if (required_scopes.length == 0) {
      log.info(`Endpoint does not require authorization. operationId: ${schema.operationId}`);
      return next();
    }

    const authorization_header = req.headers['authorization'] || '';
    const key = authorization_header.toLowerCase().startsWith('bearer ') ? authorization_header.substring(7) : '';
    if (!key) {
      return res.status(401).json({ 'message': 'JWT token was not provided' });
    }

    let decoded;
    try {
      decoded = jwt.verify(key, config.public_pem, { algorithms: ['RS256'] });
    } catch (e) {
      return res.status(401).json({
        'message': 'Invalid JWT token',
        'details': [e.toString()]
      });
    }

    const names = scope_names(decoded);
    const intersection_scopes = required_scopes.filter(scope => names.includes(scope));
    log.trace(`intersection_scopes: ${intersection_scopes}`);

    if (intersection_scopes.length > 0) {
      return next();
    }
    return res.status(403).json({ 'message': 'user does not have the permission' });
  };
}

module.exports = { addJWTHandler, scope_names };
