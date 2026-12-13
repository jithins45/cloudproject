import crypto from 'crypto';
import {
  listIncidents,
  getIncidentById,
  getIncidentByTrackingId,
  createIncident,
  saveIncident,
  listTeams,
  getTeamById,
  updateTeam,
  listResources,
  getResourceById,
  updateResource,
  listNearbyServices,
} from '../services/dataStore.js';
import {
  canTransitionStatus,
  haversineDistanceKm,
  rankNearestTeams,
} from '../utils/geo.js';
import {
  assignTeamSchema,
  createIncidentSchema,
  updateStatusSchema,
} from '../utils/validators.js';
import { sendNotification } from '../services/notificationService.js';

function buildPublicIncidentResponse(incident, assignedTeam, assignedResource) {
  const { reporter, ...safeIncident } = incident;
  const reporterName = reporter?.name;
  const sanitizedTimeline = (incident.timeline || []).map((entry) => ({
    ...entry,
    actor:
      entry.status === 'reported' || (reporterName && entry.actor === reporterName)
        ? 'Citizen'
        : entry.actor,
  }));

  return {
    incident: {
      ...safeIncident,
      timeline: sanitizedTimeline,
    },
    assignedTeam: assignedTeam
      ? {
          id: assignedTeam.id,
          name: assignedTeam.name,
          callsign: assignedTeam.callsign,
          role: assignedTeam.role,
          status: assignedTeam.status,
          location: assignedTeam.location,
          leadName: assignedTeam.leadName,
        }
      : null,
    assignedResource: assignedResource
      ? {
          id: assignedResource.id,
          name: assignedResource.name,
          type: assignedResource.type,
          plateNumber: assignedResource.plateNumber,
          status: assignedResource.status,
          location: assignedResource.location,
        }
      : null,
  };
}

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export async function getPublicStats(req, res, next) {
  try {
    const incidents = await listIncidents();
    const activeIncidents = incidents.filter((i) => i.status !== 'resolved').length;
    return res.json({
      totalIncidents: incidents.length,
      activeIncidents,
      resolvedIncidents: incidents.length - activeIncidents,
      count: incidents.length,
    });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}

export async function getIncidents(req, res, next) {
  try {
    const { type, status, severity, search } = req.query;
    let items = await listIncidents();

    if (req.user?.role === 'team') {
      items = req.user.teamId
        ? items.filter((i) => i.assignedTeamId === req.user.teamId)
        : [];
    }

    if (type && type !== 'all') {
      items = items.filter((i) => i.type === type);
    }
    if (status && status !== 'all') {
      items = items.filter((i) => i.status === status);
    }
    if (severity && severity !== 'all') {
      items = items.filter((i) => i.severity === severity);
    }
    if (search) {
      const q = String(search).toLowerCase();
      items = items.filter(
        (i) =>
          i.trackingId.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q) ||
          i.location?.address?.toLowerCase().includes(q) ||
          i.reporter?.name?.toLowerCase().includes(q)
      );
    }

    return res.json({ incidents: items, count: items.length });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}

export async function getIncidentDetail(req, res, next) {
  try {
    const role = req.user?.role;
    const isAdminOrDispatcher = role === 'admin' || role === 'dispatcher';
    const isTeamUser = role === 'team';

    const incident = isAdminOrDispatcher || isTeamUser
      ? await getIncidentById(req.params.id)
      : await getIncidentByTrackingId(req.params.id);

    if (!incident) {
      return res.status(404).json({ error: 'Incident not found. Please verify your tracking ID.' });
    }

    const ownsIncident =
      isTeamUser && Boolean(req.user.teamId && incident.assignedTeamId === req.user.teamId);

    if (isTeamUser && !ownsIncident) {
      const queriedByTrackingId =
        incident.trackingId.toUpperCase() === String(req.params.id || '').trim().toUpperCase();
      if (!queriedByTrackingId) {
        return res.status(403).json({ error: 'You can only access internal incident details assigned to your team' });
      }
    }

    const [teams, resources] = await Promise.all([listTeams(), listResources()]);
    const assignedTeam = incident.assignedTeamId
      ? teams.find((t) => t.id === incident.assignedTeamId) || null
      : null;
    const assignedResource = incident.assignedResourceId
      ? resources.find((r) => r.id === incident.assignedResourceId) || null
      : null;

    if (!isAdminOrDispatcher && !ownsIncident) {
      return res.json(buildPublicIncidentResponse(incident, assignedTeam, assignedResource));
    }

    const nearestTeams = rankNearestTeams(incident, teams, resources);

    return res.json({
      incident,
      assignedTeam,
      assignedResource,
      nearestTeams,
    });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}

export async function reportIncident(req, res, next) {
  try {
    const parsed = createIncidentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation failed',
        details: parsed.error.flatten(),
      });
    }

    const data = parsed.data;
    const nowIso = new Date().toISOString();
    const year = new Date().getUTCFullYear();
    const id = `INC-${crypto.randomUUID()}`;
    // 16 random bytes (128 bits of CSPRNG entropy) prevents enumeration and makes collisions negligible
    const trackingToken = crypto.randomBytes(16).toString('hex').toUpperCase();
    const trackingId = `EMG-${year}-${trackingToken}`;

    const newIncident = {
      id,
      trackingId,
      type: data.type,
      severity: data.severity,
      status: 'reported',
      description: data.description,
      location: data.location,
      reporter: data.reporter,
      photoUrl: data.photoUrl || '',
      assignedTeamId: null,
      assignedResourceId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      timeline: [
        {
          status: 'reported',
          timestamp: nowIso,
          note: 'Emergency reported by citizen via ResQCloud portal',
          actor: data.reporter.name,
        },
      ],
    };

    const created = await createIncident(newIncident);

    // Find closest emergency services for immediate citizen awareness
    const services = await listNearbyServices();
    const nearestServices = services
      .map((srv) => ({
        ...srv,
        distanceKm: haversineDistanceKm(data.location, srv.location),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 4);

    await sendNotification({
      event: 'INCIDENT_CREATED',
      subject: `[${data.severity.toUpperCase()}] New ${data.type} incident (${trackingId})`,
      message: `${data.description} at ${data.location.address}.`,
      targetRole: 'dispatcher',
      metadata: { incidentId: created.id, trackingId },
    });

    return res.status(201).json({
      incident: created,
      trackingId,
      nearestServices,
    });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}

export async function getNearestTeamsForIncident(req, res, next) {
  try {
    const incident = await getIncidentById(req.params.id);
    if (!incident) {
      return res.status(404).json({ error: 'Incident not found' });
    }
    const [teams, resources] = await Promise.all([listTeams(), listResources()]);
    const ranked = rankNearestTeams(incident, teams, resources);
    return res.json({ nearestTeams: ranked });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}

export async function assignTeamToIncident(req, res, next) {
  try {
    const parsed = assignTeamSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid team assignment payload', details: parsed.error.flatten() });
    }

    const incident = await getIncidentById(req.params.id);
    if (!incident) {
      return res.status(404).json({ error: 'Incident not found' });
    }

    if (incident.status === 'resolved') {
      return res.status(400).json({ error: 'Cannot assign team to a resolved incident' });
    }

    const team = await getTeamById(parsed.data.teamId);
    if (!team) {
      return res.status(404).json({ error: 'Rescue team not found' });
    }
    if (team.status !== 'available' && team.id !== incident.assignedTeamId) {
      return res.status(409).json({ error: `Team ${team.callsign} is currently ${team.status}` });
    }

    if (!canTransitionStatus(incident.status, 'assigned')) {
      return res.status(400).json({
        error: `Invalid status transition from ${incident.status} to assigned`,
      });
    }

    // Release any previously assigned team/resource if re-assigning
    if (incident.assignedTeamId && incident.assignedTeamId !== team.id) {
      const prevTeam = await getTeamById(incident.assignedTeamId);
      if (prevTeam) {
        await updateTeam(prevTeam.id, { status: 'available', currentIncidentId: null });
        if (prevTeam.resourceId) {
          await updateResource(prevTeam.resourceId, { status: 'available' });
        }
      }
    }

    const nowIso = new Date().toISOString();
    const note =
      parsed.data.note || `Dispatched ${team.name} (${team.callsign}) to incident location`;

    const updatedIncident = {
      ...incident,
      status: 'assigned',
      assignedTeamId: team.id,
      assignedResourceId: team.resourceId || null,
      updatedAt: nowIso,
      timeline: [
        ...incident.timeline,
        {
          status: 'assigned',
          timestamp: nowIso,
          note,
          actor: req.user?.name || 'Dispatcher',
        },
      ],
    };

    await saveIncident(updatedIncident);
    const updatedTeam = await updateTeam(team.id, {
      status: 'dispatched',
      currentIncidentId: incident.id,
    });

    if (team.resourceId) {
      await updateResource(team.resourceId, { status: 'busy' });
    }

    await sendNotification({
      event: 'TEAM_ASSIGNED',
      subject: `Dispatch Order: ${team.callsign} → ${incident.trackingId}`,
      message: `${team.name} assigned to ${incident.type} (${incident.severity}) at ${incident.location.address}.`,
      targetRole: 'team',
      metadata: { incidentId: incident.id, trackingId: incident.trackingId, teamId: team.id },
    });

    return res.json({
      incident: updatedIncident,
      team: updatedTeam,
    });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}

export async function updateIncidentStatus(req, res, next) {
  try {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid status payload', details: parsed.error.flatten() });
    }

    const incident = await getIncidentById(req.params.id);
    if (!incident) {
      return res.status(404).json({ error: 'Incident not found' });
    }

    const nextStatus = parsed.data.status;
    if (!canTransitionStatus(incident.status, nextStatus)) {
      return res.status(400).json({
        error: `Invalid state transition: ${incident.status} → ${nextStatus}`,
      });
    }

    // If role is 'team', ensure they have a valid teamId and own this incident
    if (req.user?.role === 'team' && (!req.user.teamId || incident.assignedTeamId !== req.user.teamId)) {
      return res.status(403).json({ error: 'You can only update incidents assigned to your team' });
    }

    const nowIso = new Date().toISOString();
    const defaultNotes = {
      en_route: 'Rescue team is en route to the incident coordinates',
      arrived: 'Rescue team has arrived on scene and initiated response',
      resolved: 'Incident resolved and area declared safe',
    };

    const updatedIncident = {
      ...incident,
      status: nextStatus,
      updatedAt: nowIso,
      timeline: [
        ...incident.timeline,
        {
          status: nextStatus,
          timestamp: nowIso,
          note: parsed.data.note || defaultNotes[nextStatus] || `Status updated to ${nextStatus}`,
          actor: req.user?.name || 'Responder',
        },
      ],
    };

    await saveIncident(updatedIncident);

    // Sync team & resource status
    if (incident.assignedTeamId) {
      const teamStatusMap = {
        assigned: 'dispatched',
        en_route: 'en_route',
        arrived: 'on_scene',
        resolved: 'available',
      };
      const nextTeamStatus = teamStatusMap[nextStatus];
      await updateTeam(incident.assignedTeamId, {
        status: nextTeamStatus,
        currentIncidentId: nextStatus === 'resolved' ? null : incident.id,
      });

      if (incident.assignedResourceId) {
        const resource = await getResourceById(incident.assignedResourceId);
        if (resource) {
          await updateResource(resource.id, {
            status: nextStatus === 'resolved' ? 'available' : 'busy',
          });
        }
      }
    }

    await sendNotification({
      event: 'INCIDENT_STATUS_UPDATED',
      subject: `Status Update: ${incident.trackingId} is now ${nextStatus.toUpperCase()}`,
      message: `Incident ${incident.trackingId} transitioned to ${nextStatus}.`,
      targetRole: 'citizen',
      metadata: { incidentId: incident.id, trackingId: incident.trackingId, status: nextStatus },
    });

    return res.json({ incident: updatedIncident });
  } catch (err) {
    return typeof next === 'function' ? next(err) : Promise.reject(err);
  }
}
