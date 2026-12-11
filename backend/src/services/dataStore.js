import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  ScanCommand,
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
  // Try primary key first, then scan by trackingId
  const resp = await getDocClient().send(
    new GetCommand({ TableName: TABLES.incidents(), Key: { id } })
  );
  if (resp.Item) return enrichIncident(resp.Item);
  const scan = await getDocClient().send(
    new ScanCommand({
      TableName: TABLES.incidents(),
      FilterExpression: 'trackingId = :tid',
      ExpressionAttributeValues: { ':tid': id.toUpperCase() },
    })
  );
  const match = scan.Items?.[0];
  return match ? enrichIncident(match) : null;
}

export async function getIncidentByTrackingId(trackingId) {
  const normalized = String(trackingId || '').trim().toUpperCase();
  if (!normalized) return null;

  if (isMockMode()) {
    const found = memoryStore.incidents.find(
      (inc) => inc.trackingId.toUpperCase() === normalized
    );
    return found ? enrichIncident(found) : null;
  }

  const scan = await getDocClient().send(
    new ScanCommand({
      TableName: TABLES.incidents(),
      FilterExpression: 'trackingId = :tid',
      ExpressionAttributeValues: { ':tid': normalized },
    })
  );
  const match = scan.Items?.[0];
  return match ? enrichIncident(match) : null;
}

export async function createIncident(incident) {
  if (isMockMode()) {
    memoryStore.incidents.unshift(incident);
    return enrichIncident(incident);
  }
  await getDocClient().send(new PutCommand({ TableName: TABLES.incidents(), Item: incident }));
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
export async function findUserByEmail(email) {
  const normalized = email.toLowerCase();
  if (isMockMode()) {
    return memoryStore.users.find((u) => u.email.toLowerCase() === normalized) || null;
  }
  const scan = await getDocClient().send(
    new ScanCommand({
      TableName: TABLES.users(),
      FilterExpression: 'email = :email',
      ExpressionAttributeValues: { ':email': normalized },
    })
  );
  return scan.Items?.[0] || null;
}

export async function createUser(user) {
  if (isMockMode()) {
    memoryStore.users.push(user);
    return user;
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
