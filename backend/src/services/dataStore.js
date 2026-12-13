import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  ScanCommand,
  QueryCommand,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  SEED_INCIDENTS,
  SEED_RESOURCES,
  SEED_SERVICES,
  SEED_TEAMS,
  createSeedUsers,
} from '../data/seedData.js';
import { calculatePriorityScore } from '../utils/geo.js';

export function isMockMode() {
  if (process.env.USE_MOCK_MODE === 'false') return false;
  return true;
}

const TABLES = {
  incidents: () => process.env.DYNAMODB_INCIDENTS_TABLE || 'EmergencyIncidents',
  resources: () => process.env.DYNAMODB_RESOURCES_TABLE || 'EmergencyResources',
  teams: () => process.env.DYNAMODB_TEAMS_TABLE || 'EmergencyTeams',
  users: () => process.env.DYNAMODB_USERS_TABLE || 'EmergencyUsers',
};

let docClient = null;
function getDocClient() {
  if (!docClient) {
    const client = new DynamoDBClient({ region: process.env.AWS_REGION || 'ap-south-1' });
    docClient = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }
  return docClient;
}

export function setDocClientForTests(customClient) {
  docClient = customClient;
}

// In-memory mock store seeded with realistic Bengaluru data
const memoryStore = {
  incidents: structuredClone(SEED_INCIDENTS),
  resources: structuredClone(SEED_RESOURCES),
  teams: structuredClone(SEED_TEAMS),
  users: createSeedUsers(),
  services: structuredClone(SEED_SERVICES),
};

function enrichIncident(incident) {
  return {
    ...incident,
    priorityScore: calculatePriorityScore(incident),
  };
}

// ---------------- INCIDENTS ----------------
export async function listIncidents() {
  if (isMockMode()) {
    return memoryStore.incidents
      .map(enrichIncident)
      .sort((a, b) => b.priorityScore - a.priorityScore);
  }
  const resp = await getDocClient().send(new ScanCommand({ TableName: TABLES.incidents() }));
  return (resp.Items || []).map(enrichIncident).sort((a, b) => b.priorityScore - a.priorityScore);
}

export async function getIncidentById(id) {
  if (isMockMode()) {
    const found = memoryStore.incidents.find(
      (inc) => inc.id === id || inc.trackingId.toUpperCase() === id.toUpperCase()
    );
    return found ? enrichIncident(found) : null;
  }
  // Try primary key first, then query TrackingIdIndex GSI
  const resp = await getDocClient().send(
    new GetCommand({ TableName: TABLES.incidents(), Key: { id } })
  );
  if (resp.Item) return enrichIncident(resp.Item);
  return getIncidentByTrackingId(id);
}

/**
 * Looks up an incident by trackingId.
 * In AWS mode, uses QueryCommand on the TrackingIdIndex GSI instead of a full-table Scan.
 * Note: DynamoDB GSIs are eventually consistent, so an immediate read milliseconds after
 * creation may briefly lag behind the primary table write.
 */
export async function getIncidentByTrackingId(trackingId) {
  const normalized = String(trackingId || '').trim().toUpperCase();
  if (!normalized) return null;

  if (isMockMode()) {
    const found = memoryStore.incidents.find(
      (inc) => inc.trackingId.toUpperCase() === normalized
    );
    return found ? enrichIncident(found) : null;
  }

  const resp = await getDocClient().send(
    new QueryCommand({
      TableName: TABLES.incidents(),
      IndexName: 'TrackingIdIndex',
      KeyConditionExpression: 'trackingId = :tid',
      ExpressionAttributeValues: { ':tid': normalized },
      Limit: 1,
    })
  );
  const match = resp.Items?.[0];
  return match ? enrichIncident(match) : null;
}

/**
 * Persists a new incident.
 * Note: ConditionExpression protects primary key `id` against overwrites in DynamoDB,
 * but does not enforce uniqueness on the separate `trackingId` GSI attribute; trackingId
 * uniqueness relies on 128-bit CSPRNG entropy.
 */
export async function createIncident(incident) {
  if (isMockMode()) {
    memoryStore.incidents.unshift(incident);
    return enrichIncident(incident);
  }
  await getDocClient().send(
    new PutCommand({
      TableName: TABLES.incidents(),
      Item: incident,
      ConditionExpression: 'attribute_not_exists(id)',
    })
  );
  return enrichIncident(incident);
}

export async function saveIncident(incident) {
  if (isMockMode()) {
    const idx = memoryStore.incidents.findIndex((i) => i.id === incident.id);
    if (idx >= 0) memoryStore.incidents[idx] = incident;
    return enrichIncident(incident);
  }
  await getDocClient().send(new PutCommand({ TableName: TABLES.incidents(), Item: incident }));
  return enrichIncident(incident);
}

// ---------------- RESOURCES ----------------
export async function listResources() {
  if (isMockMode()) return memoryStore.resources;
  const resp = await getDocClient().send(new ScanCommand({ TableName: TABLES.resources() }));
  return resp.Items || [];
}

export async function getResourceById(id) {
  if (isMockMode()) {
    return memoryStore.resources.find((r) => r.id === id) || null;
  }
  const resp = await getDocClient().send(
    new GetCommand({ TableName: TABLES.resources(), Key: { id } })
  );
  return resp.Item || null;
}

export async function createResource(resource) {
  if (isMockMode()) {
    memoryStore.resources.push(resource);
    return resource;
  }
  await getDocClient().send(new PutCommand({ TableName: TABLES.resources(), Item: resource }));
  return resource;
}

export async function updateResource(id, updates) {
  if (isMockMode()) {
    const idx = memoryStore.resources.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    memoryStore.resources[idx] = { ...memoryStore.resources[idx], ...updates };
    return memoryStore.resources[idx];
  }
  const existing = await getResourceById(id);
  if (!existing) return null;
  const updated = { ...existing, ...updates };
  await getDocClient().send(new PutCommand({ TableName: TABLES.resources(), Item: updated }));
  return updated;
}

export async function deleteResource(id) {
  if (isMockMode()) {
    const idx = memoryStore.resources.findIndex((r) => r.id === id);
    if (idx < 0) return false;
    memoryStore.resources.splice(idx, 1);
    return true;
  }
  await getDocClient().send(new DeleteCommand({ TableName: TABLES.resources(), Key: { id } }));
  return true;
}

// ---------------- TEAMS ----------------
export async function listTeams() {
  if (isMockMode()) return memoryStore.teams;
  const resp = await getDocClient().send(new ScanCommand({ TableName: TABLES.teams() }));
  return resp.Items || [];
}

export async function getTeamById(id) {
  if (isMockMode()) {
    return memoryStore.teams.find((t) => t.id === id) || null;
  }
  const resp = await getDocClient().send(
    new GetCommand({ TableName: TABLES.teams(), Key: { id } })
  );
  return resp.Item || null;
}

export async function updateTeam(id, updates) {
  if (isMockMode()) {
    const idx = memoryStore.teams.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    memoryStore.teams[idx] = { ...memoryStore.teams[idx], ...updates };
    return memoryStore.teams[idx];
  }
  const existing = await getTeamById(id);
  if (!existing) return null;
  const updated = { ...existing, ...updates };
  await getDocClient().send(new PutCommand({ TableName: TABLES.teams(), Item: updated }));
  return updated;
}

// ---------------- USERS ----------------
/**
 * Looks up a user by normalized email.
 * In AWS mode, uses QueryCommand on the EmailIndex GSI instead of a full-table Scan.
 * Limitation: DynamoDB GSIs are eventually consistent and do not enforce uniqueness
 * atomically across concurrent registrations; a conditional write on `id` does not
 * prevent duplicate `email` items. True atomic email uniqueness requires keying Users
 * by `email` or writing an email-reservation item inside a TransactWriteCommand.
 */
export async function findUserByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  if (isMockMode()) {
    return memoryStore.users.find((u) => u.email.toLowerCase() === normalized) || null;
  }
  const resp = await getDocClient().send(
    new QueryCommand({
      TableName: TABLES.users(),
      IndexName: 'EmailIndex',
      KeyConditionExpression: 'email = :email',
      ExpressionAttributeValues: { ':email': normalized },
      Limit: 1,
    })
  );
  return resp.Items?.[0] || null;
}

export async function createUser(user) {
  if (isMockMode()) {
    // Synchronous check prevents concurrent in-memory registration races for the same email;
    // note this applies to Mock Mode only and does not solve concurrent duplicates in DynamoDB.
    const normalizedEmail = String(user.email || '').trim().toLowerCase();
    const duplicate = memoryStore.users.some(
      (u) => String(u.email || '').trim().toLowerCase() === normalizedEmail
    );
    if (duplicate) {
      const err = new Error('Email already registered');
      err.status = 409;
      throw err;
    }
    const storedUser = { ...user, email: normalizedEmail };
    memoryStore.users.push(storedUser);
    return storedUser;
  }
  await getDocClient().send(new PutCommand({ TableName: TABLES.users(), Item: user }));
  return user;
}

// ---------------- SERVICES ----------------
export async function listNearbyServices() {
  return memoryStore.services;
}

export function resetMockStore() {
  memoryStore.incidents = structuredClone(SEED_INCIDENTS);
  memoryStore.resources = structuredClone(SEED_RESOURCES);
  memoryStore.teams = structuredClone(SEED_TEAMS);
  memoryStore.users = createSeedUsers();
  memoryStore.services = structuredClone(SEED_SERVICES);
}
