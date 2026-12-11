import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../src/app.js';
import { login, getMe } from '../src/controllers/authController.js';
import { authenticate, getJwtSecret, requireJwtConfigured, signToken } from '../src/middleware/auth.js';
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
