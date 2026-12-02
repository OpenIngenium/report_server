'use strict';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const yamljs = require('yamljs');
const log = require('../../logger');
const config = require('../../config');
const { makeResponse } = require('./mocks/testHelpers');
const { addJWTHandler, scope_names } = require('../../utils/jwtAuth');

function keyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { public_pem: publicKey.export({ type: 'spki', format: 'pem' }), privateKey };
}

const signing = keyPair();
const other = keyPair();

function bearer(claims, privateKey = signing.privateKey) {
  return 'Bearer ' + jwt.sign(claims, privateKey, { algorithm: 'RS256', expiresIn: 60 });
}

const API_SPEC = { security: [{ bearerAuth: ['basic'] }] };
const ADMIN_OP = { operationId: 'admin_op', security: [{ bearerAuth: ['admin'] }] };

function run(schema, authorization, apiSpec = API_SPEC) {
  const req = { openapi: schema === undefined ? undefined : { schema }, headers: {} };
  if (authorization !== undefined) req.headers.authorization = authorization;
  const res = makeResponse();
  const next = jest.fn();
  addJWTHandler(apiSpec)(req, res, next);
  return { res, next };
}

let saved_pem;
beforeAll(() => {
  saved_pem = config.public_pem;
  config.public_pem = signing.public_pem;
});
afterAll(() => {
  config.public_pem = saved_pem;
});

describe('scope_names', () => {
  test('reads scope objects and plain strings', () => {
    expect(scope_names({ scopes: [{ scope: 'admin', venue_group_id: '' }, 'basic'] })).toEqual(['admin', 'basic']);
  });

  test('returns no scopes when the claim is missing', () => {
    expect(scope_names({})).toEqual([]);
  });
});

describe('addJWTHandler', () => {
  test('passes on requests that are not an API operation', () => {
    const { res, next } = run(undefined);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  test('passes on requests without an operation schema', () => {
    const req = { openapi: {}, headers: {} };
    const next = jest.fn();
    addJWTHandler(API_SPEC)(req, makeResponse(), next);
    expect(next).toHaveBeenCalledWith();
  });

  test('lets an explicitly public operation through without a token', () => {
    const { res, next } = run({ operationId: 'health_get', security: [{ bearerAuth: [] }] });
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('health_get'));
  });

  test('uses the top-level security when the operation has none', () => {
    const op = { operationId: 'inherits' };
    expect(run(op, bearer({ scopes: [{ scope: 'basic' }] })).next).toHaveBeenCalledWith();
    expect(run(op, bearer({ scopes: [{ scope: 'admin' }] })).res.statusCode).toBe(403);
  });

  test('denies an operation with no security anywhere', () => {
    const { res, next } = run({ operationId: 'unsecured' }, bearer({ scopes: ['basic'] }), {});
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ message: 'Endpoint has no security definition' });
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('unsecured'));
  });

  test('denies an operation whose security list has no bearerAuth entry', () => {
    const { res, next } = run({ operationId: 'empty', security: [] }, bearer({ scopes: ['basic'] }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  test('returns 401 when no token is provided', () => {
    const { res, next } = run(ADMIN_OP);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ message: 'JWT token was not provided' });
  });

  test('returns 401 when the header is not a bearer token', () => {
    const { res } = run(ADMIN_OP, 'Basic dXNlcjpwYXNz');
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ message: 'JWT token was not provided' });
  });

  test('returns 401 for a token signed with another key', () => {
    const { res, next } = run(ADMIN_OP, bearer({ scopes: ['admin'] }, other.privateKey));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body.message).toBe('Invalid JWT token');
    expect(res.body.details[0]).toContain('invalid signature');
  });

  test('returns 403 when a basic-only token calls an admin operation', () => {
    const { res, next } = run(ADMIN_OP, bearer({ scopes: [{ scope: 'basic', venue_group_id: '' }] }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ message: 'user does not have the permission' });
  });

  test('returns 403 (not a crash) for a token without a scopes claim', () => {
    const { res, next } = run(ADMIN_OP, bearer({ username: 'eve' }));
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  test('allows a token holding the required scope as an object', () => {
    const { res, next } = run(ADMIN_OP, bearer({ scopes: [{ scope: 'admin', venue_group_id: '' }] }));
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
  });

  test('allows a token holding the required scope as a string', () => {
    expect(run(ADMIN_OP, bearer({ scopes: ['admin'] })).next).toHaveBeenCalledWith();
  });
});

describe('openapi.yaml security', () => {
  const spec = yamljs.load(config.OPENAPI_YAML);
  const operations = Object.values(spec.paths).flatMap(methods => Object.values(methods));

  test('only health_get is public', () => {
    const health = operations.find(op => op.operationId === 'health_get');
    expect(health.security).toEqual([{ bearerAuth: [] }]);
  });

  test('every other operation requires at least one scope', () => {
    operations
      .filter(op => op.operationId !== 'health_get')
      .forEach((op) => {
        const security = op.security || spec.security;
        const entry = security.find(s => s.bearerAuth);
        expect({ op: op.operationId, scopes: entry.bearerAuth.length > 0 }).toEqual({ op: op.operationId, scopes: true });
      });
  });
});
