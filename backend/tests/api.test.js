import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../src/app.js';
import incidentRoutes from '../src/routes/incidentRoutes.js';
import resourceRoutes from '../src/routes/resourceRoutes.js';
import teamRoutes from '../src/routes/teamRoutes.js';
import serviceRoutes from '../src/routes/serviceRoutes.js';
import { login, getMe } from '../src/controllers/authController.js';
import {
  getIncidentDetail,
  getIncidents,
  getPublicStats,
  reportIncident,
  updateIncidentStatus,
} from '../src/controllers/incidentController.js';
import { getResources } from '../src/controllers/resourceController.js';
import { getNotifications } from '../src/controllers/serviceController.js';
import { getMyAssignment, getTeams, updateTeamLocation } from '../src/controllers/teamController.js';
import {
  authenticate,
  authorizeRoles,
  getJwtSecret,
  optionalAuthenticate,
  requireJwtConfigured,
  signToken,
} from '../src/middleware/auth.js';
import { getRecentNotifications } from '../src/services/notificationService.js';
import {
  calculatePriorityScore,
  canTransitionStatus,
  haversineDistanceKm,
  rankNearestTeams,
} from '../src/utils/geo.js';
import { resetMockStore } from '../src/services/dataStore.js';

describe('Core Geo & State Machine Algorithms', () => {
  it('computes accurate Haversine distance in Bengaluru', () => {
    const mgRoad = { lat: 12.9756, lng: 77.6066 };
    const silkBoard = { lat: 12.9172, lng: 77.6228 };
    const dist = haversineDistanceKm(mgRoad, silkBoard);
    assert.ok(dist > 6.0 && dist < 7.5, `Expected ~6.7 km, got ${dist}`);
  });

  it('calculates priority score capped at 100 and 0 for resolved', () => {
    const now = Date.now();
    const critFire = {
      type: 'fire',
      severity: 'critical',
      status: 'reported',
      createdAt: new Date(now - 30 * 60_000).toISOString(),
    };
    const score = calculatePriorityScore(critFire, now);
    assert.equal(score, 85); // 55 + 15 + 15

    const resolved = { ...critFire, status: 'resolved' };
    assert.equal(calculatePriorityScore(resolved, now), 0);
  });

  it('enforces valid status state machine transitions', () => {
    assert.equal(canTransitionStatus('reported', 'assigned'), true);
    assert.equal(canTransitionStatus('assigned', 'en_route'), true);
    assert.equal(canTransitionStatus('en_route', 'arrived'), true);
    assert.equal(canTransitionStatus('arrived', 'resolved'), true);
    assert.equal(canTransitionStatus('reported', 'arrived'), false);
    assert.equal(canTransitionStatus('resolved', 'assigned'), false);
  });

  it('ranks nearest available teams matching incident type', () => {
    const incident = { type: 'fire', location: { lat: 12.9752, lng: 77.6012 } };
    const teams = [
      { id: 'T-MED', role: 'medical', status: 'available', resourceId: 'R-MED', location: { lat: 12.975, lng: 77.601 } },
      { id: 'T-FIRE-FAR', role: 'fire', status: 'available', resourceId: 'R-F2', location: { lat: 12.9345, lng: 77.6264 } },
      { id: 'T-FIRE-NEAR', role: 'fire', status: 'available', resourceId: 'R-F1', location: { lat: 12.9866, lng: 77.5877 } },
    ];
    const resources = [
      { id: 'R-MED', status: 'available', location: { lat: 12.975, lng: 77.601 } },
      { id: 'R-F1', status: 'available', location: { lat: 12.9866, lng: 77.5877 } },
      { id: 'R-F2', status: 'available', location: { lat: 12.9345, lng: 77.6264 } },
    ];

    const ranked = rankNearestTeams(incident, teams, resources);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].id, 'T-FIRE-NEAR');
    assert.equal(ranked[1].id, 'T-FIRE-FAR');
  });
});

describe('REST API End-to-End Flow', () => {
  let server;
  let baseUrl;
  const origJwtSecret = process.env.JWT_SECRET;

  before(async () => {
    process.env.JWT_SECRET = 'test-suite-jwt-secret-at-least-32-chars';
    resetMockStore();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/api`;
  });

  after(async () => {
    if (origJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origJwtSecret;
    await new Promise((resolve) => server.close(resolve));
  });

  it('executes report -> login -> assign -> status updates -> citizen track -> resource CRUD', async () => {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    // 2. Citizen reports medical emergency
    const reportRes = await fetch(`${baseUrl}/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'medical',
        severity: 'critical',
        description: 'Automated test cardiac arrest near MG Road metro station.',
        location: { lat: 12.9755, lng: 77.6066, address: 'MG Road Metro, Bengaluru' },
        reporter: { name: 'Test Citizen', phone: '+91-99000-11111' },
      }),
    });
    assert.equal(reportRes.status, 201);
    const reportData = await reportRes.json();
    assert.ok(reportData.trackingId.startsWith('EMG-2026-'));
    const incidentId = reportData.incident.id;

    // 3. Dispatcher logs in
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dispatcher@resqcloud.in', password: 'Dispatch@123' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    assert.ok(token);

    // 4. Assign nearest available medical team (TEAM-MED-1)
    const assignRes = await fetch(`${baseUrl}/incidents/${incidentId}/assign`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ teamId: 'TEAM-MED-1' }),
    });
    assert.equal(assignRes.status, 200);
    const assignData = await assignRes.json();
    assert.equal(assignData.incident.status, 'assigned');

    // 5. Reject invalid jump assigned -> resolved? Wait: assigned -> resolved is allowed as cancel,
    //    let's verify invalid transition reported -> arrived on another incident or test en_route -> arrived -> resolved
    const enRouteRes = await fetch(`${baseUrl}/incidents/${incidentId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'en_route' }),
    });
    assert.equal(enRouteRes.status, 200);

    const arrivedRes = await fetch(`${baseUrl}/incidents/${incidentId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'arrived' }),
    });
    assert.equal(arrivedRes.status, 200);

    const resolvedRes = await fetch(`${baseUrl}/incidents/${incidentId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(resolvedRes.status, 200);

    // 6. Citizen tracks by trackingId
    const trackRes = await fetch(`${baseUrl}/incidents/${reportData.trackingId}`);
    assert.equal(trackRes.status, 200);
    const trackData = await trackRes.json();
    assert.equal(trackData.incident.status, 'resolved');
    assert.equal(trackData.incident.timeline.length, 5);

    // 7. Resource CRUD
    const createRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Test Rescue Boat 99',
        type: 'rescue_boat',
        plateNumber: 'KA-TEST-99',
        status: 'available',
        location: { lat: 12.95, lng: 77.61, stationName: 'Test Dock' },
        capacity: 6,
      }),
    });
    assert.equal(createRes.status, 201);
    const { resource } = await createRes.json();

    const delRes = await fetch(`${baseUrl}/resources/${resource.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);
  });
});

describe('CORS Security Configuration', () => {
  let server;
  let baseUrl;
  const origNodeEnv = process.env.NODE_ENV;
  const origCorsOrigin = process.env.CORS_ORIGIN;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/api`;
  });

  after(async () => {
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    if (origCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = origCorsOrigin;
    await new Promise((resolve) => server.close(resolve));
  });

  it('allows configured local frontend origin and localhost dev ports without credentials header', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.CORS_ORIGIN;

    const res5173 = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(res5173.status, 200);
    assert.equal(res5173.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(res5173.headers.get('access-control-allow-credentials'), null);

    const resPreview = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://localhost:4173' },
    });
    assert.equal(resPreview.status, 200);
    assert.equal(resPreview.headers.get('access-control-allow-origin'), 'http://localhost:4173');
  });

  it('allows requests without an Origin header (curl / server-to-server)', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://harishvj18.github.io';

    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  it('rejects unauthorized browser origins without returning HTTP 500', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.CORS_ORIGIN;

    const res = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  it('handles OPTIONS preflight for allowed and unauthorized origins properly', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://harishvj18.github.io';

    const allowedPreflight = await fetch(`${baseUrl}/incidents`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://harishvj18.github.io',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, Content-Type',
      },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(
      allowedPreflight.headers.get('access-control-allow-origin'),
      'https://harishvj18.github.io'
    );
    assert.ok(allowedPreflight.headers.get('access-control-allow-methods')?.includes('POST'));

    const blockedPreflight = await fetch(`${baseUrl}/incidents`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.notEqual(blockedPreflight.status, 500);
    assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);
  });

  it('enforces CORS_ORIGIN allowlist strictly in production, ignores empty/wildcard entries, and blocks localhost', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = ' https://harishvj18.github.io , , * ';

    const allowedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://harishvj18.github.io' },
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(
      allowedRes.headers.get('access-control-allow-origin'),
      'https://harishvj18.github.io'
    );

    const localhostInProd = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(localhostInProd.headers.get('access-control-allow-origin'), null);

    const wildcardAttempt = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://attacker.test' },
    });
    assert.equal(wildcardAttempt.headers.get('access-control-allow-origin'), null);

    delete process.env.CORS_ORIGIN;
    const unsetInProd = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(unsetInProd.headers.get('access-control-allow-origin'), null);
  });
});

describe('JWT Secret Configuration (Unit & Startup)', () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origJwtSecret = process.env.JWT_SECRET;
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  after(() => {
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    if (origJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origJwtSecret;
  });

  it('fails fast in production when JWT_SECRET is missing or shorter than 32 chars without leaking secret', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;

    assert.throws(() => getJwtSecret(), /JWT_SECRET environment variable is required/);
    assert.throws(() => requireJwtConfigured({}, {}, () => {}), /JWT_SECRET environment variable is required/);

    const startupMissing = spawnSync(process.execPath, ['src/server.js'], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: '' },
      encoding: 'utf8',
    });
    assert.notEqual(startupMissing.status, 0);
    assert.match(startupMissing.stderr, /JWT_SECRET environment variable is required/);

    const shortSecret = 'short-secret-under-32-chars';
    process.env.JWT_SECRET = shortSecret;
    assert.throws(
      () => getJwtSecret(),
      (err) => err.message.includes('at least 32 characters') && !err.message.includes(shortSecret)
    );

    const startupShort = spawnSync(process.execPath, ['src/server.js'], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: shortSecret },
      encoding: 'utf8',
    });
    assert.notEqual(startupShort.status, 0);
    assert.match(startupShort.stderr, /at least 32 characters/);
    assert.equal(startupShort.stderr.includes(shortSecret), false);
  });

  it('signs, logs in, and verifies JWT tokens in production with a valid >= 32 char secret', async () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'prod-strong-random-jwt-secret-32-plus-chars';

    const createRes = () => {
      const out = { statusCode: 200, body: null };
      out.status = (code) => {
        out.statusCode = code;
        return out;
      };
      out.json = (data) => {
        out.body = data;
        return out;
      };
      return out;
    };

    const loginRes = createRes();
    await login(
      { body: { email: 'dispatcher@resqcloud.in', password: 'Dispatch@123' } },
      loginRes
    );
    assert.equal(loginRes.statusCode, 200);
    assert.ok(loginRes.body.token);

    const req = { headers: { authorization: `Bearer ${loginRes.body.token}` } };
    let nextCalled = false;
    authenticate(req, createRes(), () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(req.user.email, 'dispatcher@resqcloud.in');
    assert.equal(req.user.role, 'dispatcher');

    const meRes = createRes();
    await getMe(req, meRes);
    assert.equal(meRes.body.user.email, 'dispatcher@resqcloud.in');
  });

  it('requires JWT_SECRET in local development and works when configured', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;

    assert.throws(() => getJwtSecret(), /JWT_SECRET environment variable is required/);

    process.env.JWT_SECRET = 'local-dev-private-secret';
    const loginRes = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.body = data;
        return this;
      },
    };
    await login({ body: { email: 'team@resqcloud.in', password: 'Team@123' } }, loginRes);
    assert.equal(loginRes.statusCode, 200);

    const token = signToken({
      id: 'USR-TEAM-1',
      email: 'team@resqcloud.in',
      name: 'Dr. Kavitha Rao',
      role: 'team',
      teamId: 'TEAM-MED-1',
    });
    const req = { headers: { authorization: `Bearer ${loginRes.body.token || token}` } };
    let nextCalled = false;
    authenticate(req, { status: () => ({ json: () => {} }) }, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(req.user.teamId, 'TEAM-MED-1');
  });
});

describe('JWT Secret Configuration (HTTP Integration)', () => {
  let server;
  let baseUrl;
  const origNodeEnv = process.env.NODE_ENV;
  const origJwtSecret = process.env.JWT_SECRET;
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  before(async () => {
    resetMockStore();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/api`;
  });

  after(async () => {
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    if (origJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origJwtSecret;
    await new Promise((resolve) => server.close(resolve));
  });

  it('fails fast in production when JWT_SECRET is missing or shorter than 32 chars without leaking secret', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;

    assert.throws(() => getJwtSecret(), /JWT_SECRET environment variable is required/);

    const missingLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dispatcher@resqcloud.in', password: 'Dispatch@123' }),
    });
    assert.equal(missingLoginRes.status, 500);

    const startupMissing = spawnSync(process.execPath, ['src/server.js'], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: '' },
      encoding: 'utf8',
    });
    assert.notEqual(startupMissing.status, 0);
    assert.match(startupMissing.stderr, /JWT_SECRET environment variable is required/);

    const shortSecret = 'short-secret-under-32-chars';
    process.env.JWT_SECRET = shortSecret;
    assert.throws(
      () => getJwtSecret(),
      (err) => err.message.includes('at least 32 characters') && !err.message.includes(shortSecret)
    );

    const shortLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dispatcher@resqcloud.in', password: 'Dispatch@123' }),
    });
    assert.equal(shortLoginRes.status, 500);
    const shortBody = await shortLoginRes.json();
    assert.equal(shortBody.error.includes(shortSecret), false);

    const startupShort = spawnSync(process.execPath, ['src/server.js'], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: shortSecret },
      encoding: 'utf8',
    });
    assert.notEqual(startupShort.status, 0);
    assert.match(startupShort.stderr, /at least 32 characters/);
    assert.equal(startupShort.stderr.includes(shortSecret), false);
  });

  it('works in production with a valid >= 32 character JWT_SECRET', async () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'prod-strong-random-jwt-secret-32-plus-chars';

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dispatcher@resqcloud.in', password: 'Dispatch@123' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    assert.ok(token);

    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.user.email, 'dispatcher@resqcloud.in');
  });

  it('requires JWT_SECRET in local development and works when configured', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;

    assert.throws(() => getJwtSecret(), /JWT_SECRET environment variable is required/);

    const meWithoutSecret = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: 'Bearer some.fake.token' },
    });
    assert.equal(meWithoutSecret.status, 500);

    process.env.JWT_SECRET = 'local-dev-private-secret';
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dispatcher@resqcloud.in', password: 'Dispatch@123' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
  });
});

describe('Batch A: Access Control, Team Ownership & Citizen PII Protection', () => {
  const origJwtSecret = process.env.JWT_SECRET;
  const origNodeEnv = process.env.NODE_ENV;

  function createMockRes() {
    const out = { statusCode: 200, body: null };
    out.status = (code) => {
      out.statusCode = code;
      return out;
    };
    out.json = (data) => {
      out.body = data;
      return out;
    };
    return out;
  }

  async function runChain(handlers, { headers = {}, params = {}, query = {}, body = {} } = {}) {
    const req = { headers, params, query, body };
    const res = createMockRes();
    let idx = 0;

    async function next(err) {
      if (err) throw err;
      const fn = handlers[idx++];
      if (!fn) return;
      let nextPromise = null;
      await fn(req, res, (e) => {
        nextPromise = next(e);
        return nextPromise;
      });
      if (nextPromise) {
        await nextPromise;
      }
    }

    await next();
    return { req, res };
  }

  function makeAuthHeader(user) {
    return { authorization: `Bearer ${signToken(user)}` };
  }

  before(() => {
    process.env.NODE_ENV = 'development';
    process.env.JWT_SECRET = 'batch-a-test-secret-at-least-32-chars';
    resetMockStore();
  });

  after(() => {
    if (origJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origJwtSecret;
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
  });

  it('wires auth and role middleware on routes and places /public-stats before /:id', () => {
    const incidentLayers = incidentRoutes.stack.filter((l) => l.route);
    const paths = incidentLayers.map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
    assert.ok(paths.indexOf('GET /public-stats') < paths.indexOf('GET /:id'));

    const getIncidentsLayer = incidentLayers.find(
      (l) => l.route.path === '/' && l.route.methods.get
    );
    assert.ok(getIncidentsLayer.route.stack.some((s) => s.name === 'authenticate'));

    const getDetailLayer = incidentLayers.find(
      (l) => l.route.path === '/:id' && l.route.methods.get
    );
    assert.ok(getDetailLayer.route.stack.some((s) => s.name === 'optionalAuthenticate'));

    const getResourcesLayer = resourceRoutes.stack.find(
      (l) => l.route?.path === '/' && l.route.methods.get
    );
    assert.ok(getResourcesLayer.route.stack.some((s) => s.name === 'authenticate'));

    const getTeamsLayer = teamRoutes.stack.find(
      (l) => l.route?.path === '/' && l.route.methods.get
    );
    assert.ok(getTeamsLayer.route.stack.some((s) => s.name === 'authenticate'));

    const getNotifLayer = serviceRoutes.stack.find(
      (l) => l.route?.path === '/notifications' && l.route.methods.get
    );
    assert.ok(getNotifLayer.route.stack.some((s) => s.name === 'authenticate'));
  });

  it('protects GET /api/incidents by role/team and exposes only aggregates on /public-stats', async () => {
    const unauth = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getIncidents]);
    assert.equal(unauth.res.statusCode, 401);

    const citizenHdr = makeAuthHeader({ id: 'U-CIT', email: 'c@test.in', name: 'Citizen', role: 'citizen' });
    const citizenRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getIncidents], {
      headers: citizenHdr,
    });
    assert.equal(citizenRes.res.statusCode, 403);

    const teamHdr = makeAuthHeader({
      id: 'USR-TEAM-2',
      email: 't2@resqcloud.in',
      name: 'Team 2',
      role: 'team',
      teamId: 'TEAM-MED-2',
    });
    const teamRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getIncidents], {
      headers: teamHdr,
    });
    assert.equal(teamRes.res.statusCode, 200);
    assert.ok(teamRes.res.body.incidents.length > 0);
    assert.ok(teamRes.res.body.incidents.every((i) => i.assignedTeamId === 'TEAM-MED-2'));

    const nullTeamHdr = makeAuthHeader({ id: 'U-NULL', email: 'n@test.in', name: 'Null Team', role: 'team', teamId: null });
    const nullTeamRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getIncidents], {
      headers: nullTeamHdr,
    });
    assert.equal(nullTeamRes.res.statusCode, 200);
    assert.equal(nullTeamRes.res.body.incidents.length, 0);

    const dispHdr = makeAuthHeader({ id: 'U-D', email: 'd@resqcloud.in', name: 'Disp', role: 'dispatcher' });
    const dispRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getIncidents], {
      headers: dispHdr,
    });
    assert.equal(dispRes.res.statusCode, 200);
    assert.ok(dispRes.res.body.incidents.length >= 16);

    const statsRes = await runChain([getPublicStats]);
    assert.equal(statsRes.res.statusCode, 200);
    assert.equal(typeof statsRes.res.body.totalIncidents, 'number');
    assert.equal(typeof statsRes.res.body.activeIncidents, 'number');
    assert.equal(statsRes.res.body.incidents, undefined);
  });

  it('sanitizes public incident tracking, blocks public internal ID lookup, and preserves staff access', async () => {
    resetMockStore();

    // Create a fresh incident with a real reporter name and phone
    const created = await runChain([reportIncident], {
      body: {
        type: 'medical',
        severity: 'high',
        description: 'PII sanitization verification incident near Indiranagar.',
        location: { lat: 12.9719, lng: 77.6412, address: '100 Feet Rd, Indiranagar' },
        reporter: { name: 'Secret Reporter Name', phone: '+91-99000-22222' },
      },
    });
    assert.equal(created.res.statusCode, 201);
    const { trackingId, incident: createdInc } = created.res.body;

    // 1. Public lookup by internal ID is blocked (404)
    const internalPublic = await runChain([optionalAuthenticate, getIncidentDetail], {
      params: { id: 'INC-1002' },
    });
    assert.equal(internalPublic.res.statusCode, 404);

    // 2. Citizen lookup by internal ID is blocked (404)
    const citizenHdr = makeAuthHeader({ id: 'U-CIT', email: 'c@test.in', name: 'Citizen', role: 'citizen' });
    const internalCitizen = await runChain([optionalAuthenticate, getIncidentDetail], {
      headers: citizenHdr,
      params: { id: 'INC-1002' },
    });
    assert.equal(internalCitizen.res.statusCode, 404);

    // 3. Public lookup by tracking ID succeeds and strips PII + nearestTeams + leadPhone
    const publicTrackAssigned = await runChain([optionalAuthenticate, getIncidentDetail], {
      params: { id: 'EMG-2026-1002' },
    });
    assert.equal(publicTrackAssigned.res.statusCode, 200);
    assert.equal(publicTrackAssigned.res.body.incident.reporter, undefined);
    assert.equal(publicTrackAssigned.res.body.nearestTeams, undefined);
    assert.equal(publicTrackAssigned.res.body.assignedTeam.leadPhone, undefined);
    assert.equal(publicTrackAssigned.res.body.assignedTeam.callsign, 'BRAVO-2');
    assert.equal(publicTrackAssigned.res.body.assignedResource.plateNumber, 'KA-01-G-1082');

    // 4. Reporter name in timeline actor is replaced with generic label 'Citizen'
    const publicTrackNew = await runChain([optionalAuthenticate, getIncidentDetail], {
      params: { id: trackingId },
    });
    assert.equal(publicTrackNew.res.statusCode, 200);
    assert.equal(publicTrackNew.res.body.incident.reporter, undefined);
    assert.equal(publicTrackNew.res.body.incident.timeline[0].actor, 'Citizen');

    // 5. Non-assigned team cannot query internal ID (403) and gets sanitized view by trackingId
    const otherTeamHdr = makeAuthHeader({
      id: 'USR-TEAM-1',
      email: 'team@resqcloud.in',
      name: 'ALPHA-1',
      role: 'team',
      teamId: 'TEAM-MED-1',
    });
    const otherTeamInternal = await runChain([optionalAuthenticate, getIncidentDetail], {
      headers: otherTeamHdr,
      params: { id: 'INC-1002' },
    });
    assert.equal(otherTeamInternal.res.statusCode, 403);

    const otherTeamTracking = await runChain([optionalAuthenticate, getIncidentDetail], {
      headers: otherTeamHdr,
      params: { id: 'EMG-2026-1002' },
    });
    assert.equal(otherTeamTracking.res.statusCode, 200);
    assert.equal(otherTeamTracking.res.body.incident.reporter, undefined);

    // 6. Dispatcher gets full response including reporter, nearestTeams, leadPhone
    const dispHdr = makeAuthHeader({ id: 'U-D', email: 'd@resqcloud.in', name: 'Disp', role: 'dispatcher' });
    const dispDetail = await runChain([optionalAuthenticate, getIncidentDetail], {
      headers: dispHdr,
      params: { id: createdInc.id },
    });
    assert.equal(dispDetail.res.statusCode, 200);
    assert.equal(dispDetail.res.body.incident.reporter.name, 'Secret Reporter Name');
    assert.ok(Array.isArray(dispDetail.res.body.nearestTeams));
  });

  it('enforces team ownership in updateIncidentStatus, getMyAssignment, updateTeamLocation, and GET /teams', async () => {
    resetMockStore();
    const alphaHdr = makeAuthHeader({
      id: 'USR-TEAM-1',
      email: 'team@resqcloud.in',
      name: 'ALPHA-1',
      role: 'team',
      teamId: 'TEAM-MED-1',
    });
    const nullTeamHdr = makeAuthHeader({
      id: 'USR-TEAM-NULL',
      email: 'nullteam@resqcloud.in',
      name: 'No Team',
      role: 'team',
      teamId: null,
    });
    const dispHdr = makeAuthHeader({ id: 'U-D', email: 'd@resqcloud.in', name: 'Disp', role: 'dispatcher' });

    // updateIncidentStatus: null teamId -> 403
    const nullStatusRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateIncidentStatus], {
      headers: nullTeamHdr,
      params: { id: 'INC-1002' },
      body: { status: 'arrived' },
    });
    assert.equal(nullStatusRes.res.statusCode, 403);

    // updateIncidentStatus: cross-team -> 403
    const crossStatusRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateIncidentStatus], {
      headers: alphaHdr,
      params: { id: 'INC-1002' }, // assigned to TEAM-MED-2
      body: { status: 'arrived' },
    });
    assert.equal(crossStatusRes.res.statusCode, 403);

    // updateIncidentStatus: own team -> 200
    const bravoHdr = makeAuthHeader({
      id: 'USR-TEAM-2',
      email: 'bravo@resqcloud.in',
      name: 'BRAVO-2',
      role: 'team',
      teamId: 'TEAM-MED-2',
    });
    const ownStatusRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateIncidentStatus], {
      headers: bravoHdr,
      params: { id: 'INC-1002' },
      body: { status: 'arrived' },
    });
    assert.equal(ownStatusRes.res.statusCode, 200);
    assert.equal(ownStatusRes.res.body.incident.status, 'arrived');

    // getMyAssignment: team user overriding ?teamId= -> 403
    const overrideRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getMyAssignment], {
      headers: alphaHdr,
      query: { teamId: 'TEAM-FIRE-1' },
    });
    assert.equal(overrideRes.res.statusCode, 403);

    // getMyAssignment: null teamId -> 403 (no fallback to teams[0])
    const nullAssignRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getMyAssignment], {
      headers: nullTeamHdr,
    });
    assert.equal(nullAssignRes.res.statusCode, 403);

    // getMyAssignment: own team -> 200 and scoped allTeams
    const ownAssignRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getMyAssignment], {
      headers: alphaHdr,
    });
    assert.equal(ownAssignRes.res.statusCode, 200);
    assert.equal(ownAssignRes.res.body.team.id, 'TEAM-MED-1');
    assert.equal(ownAssignRes.res.body.allTeams.length, 1);

    // getMyAssignment: dispatcher cross-team -> 200 with allTeams
    const dispAssignRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getMyAssignment], {
      headers: dispHdr,
      query: { teamId: 'TEAM-FIRE-1' },
    });
    assert.equal(dispAssignRes.res.statusCode, 200);
    assert.equal(dispAssignRes.res.body.team.id, 'TEAM-FIRE-1');
    assert.ok(dispAssignRes.res.body.allTeams.length > 1);

    // updateTeamLocation: cross-team -> 403
    const crossLocRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateTeamLocation], {
      headers: alphaHdr,
      params: { id: 'TEAM-FIRE-1' },
      body: { lat: 12.97, lng: 77.59 },
    });
    assert.equal(crossLocRes.res.statusCode, 403);

    // updateTeamLocation: invalid coordinates -> 400
    const badLatRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateTeamLocation], {
      headers: alphaHdr,
      params: { id: 'TEAM-MED-1' },
      body: { lat: 95, lng: 77.59 },
    });
    assert.equal(badLatRes.res.statusCode, 400);

    const badLngRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateTeamLocation], {
      headers: alphaHdr,
      params: { id: 'TEAM-MED-1' },
      body: { lat: 12.97, lng: -185 },
    });
    assert.equal(badLngRes.res.statusCode, 400);

    // updateTeamLocation: own team valid -> 200
    const ownLocRes = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateTeamLocation], {
      headers: alphaHdr,
      params: { id: 'TEAM-MED-1' },
      body: { lat: 12.961, lng: 77.651 },
    });
    assert.equal(ownLocRes.res.statusCode, 200);
    assert.equal(ownLocRes.res.body.team.location.lat, 12.961);

    // GET /api/teams: team -> 403, dispatcher -> 200
    const teamListDenied = await runChain([authenticate, authorizeRoles('admin', 'dispatcher'), getTeams], {
      headers: alphaHdr,
    });
    assert.equal(teamListDenied.res.statusCode, 403);

    const teamListDisp = await runChain([authenticate, authorizeRoles('admin', 'dispatcher'), getTeams], {
      headers: dispHdr,
    });
    assert.equal(teamListDisp.res.statusCode, 200);
    assert.ok(teamListDisp.res.body.teams.length >= 10);
  });

  it('protects GET /api/resources and /api/notifications and strips citizen phones from notifications', async () => {
    resetMockStore();
    const citizenHdr = makeAuthHeader({ id: 'U-CIT', email: 'c@test.in', name: 'Citizen', role: 'citizen' });
    const teamHdr = makeAuthHeader({ id: 'USR-TEAM-1', email: 'team@resqcloud.in', name: 'ALPHA-1', role: 'team', teamId: 'TEAM-MED-1' });
    const dispHdr = makeAuthHeader({ id: 'U-D', email: 'd@resqcloud.in', name: 'Disp', role: 'dispatcher' });

    // Resources RBAC
    const resUnauth = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getResources]);
    assert.equal(resUnauth.res.statusCode, 401);

    const resCitizen = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getResources], {
      headers: citizenHdr,
    });
    assert.equal(resCitizen.res.statusCode, 403);

    const resDisp = await runChain([authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getResources], {
      headers: dispHdr,
    });
    assert.equal(resDisp.res.statusCode, 200);

    // Notifications RBAC
    const ntfTeam = await runChain([authenticate, authorizeRoles('admin', 'dispatcher'), getNotifications], {
      headers: teamHdr,
    });
    assert.equal(ntfTeam.res.statusCode, 403);

    // Trigger notification and ensure citizen phone is absent
    await runChain([reportIncident], {
      body: {
        type: 'fire',
        severity: 'critical',
        description: 'Transformer fire outside HSR Tech Park.',
        location: { lat: 12.9121, lng: 77.6446, address: 'HSR Layout, Bengaluru' },
        reporter: { name: 'Asha Menon', phone: '+91-98111-54321' },
      },
    });

    const ntfDisp = await runChain([authenticate, authorizeRoles('admin', 'dispatcher'), getNotifications], {
      headers: dispHdr,
    });
    assert.equal(ntfDisp.res.statusCode, 200);
    const latest = ntfDisp.res.body.notifications[0];
    assert.ok(latest);
    assert.equal(latest.recipientPhone, undefined);
    assert.equal(latest.message.includes('+91-98111-54321'), false);
    assert.equal(getRecentNotifications(1)[0].recipientPhone, undefined);
  });
});
