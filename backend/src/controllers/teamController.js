import {
  listTeams,
  getTeamById,
  updateTeam,
  listIncidents,
  listResources,
} from '../services/dataStore.js';
import { updateTeamLocationSchema } from '../utils/validators.js';

export async function getTeams(req, res) {
  const [teams, resources] = await Promise.all([listTeams(), listResources()]);
  const resourceMap = new Map(resources.map((r) => [r.id, r]));
  const scopedTeams =
    req.user?.role === 'team'
      ? teams.filter((t) => req.user.teamId && t.id === req.user.teamId)
      : teams;
  const enriched = scopedTeams.map((t) => ({
    ...t,
    resource: resourceMap.get(t.resourceId) || null,
  }));
  return res.json({ teams: enriched });
}

export async function getMyAssignment(req, res) {
  const isAdminOrDispatcher = ['admin', 'dispatcher'].includes(req.user?.role);
  const teams = await listTeams();
  let team = null;

  if (isAdminOrDispatcher) {
    const requestedTeamId = req.query.teamId || req.user?.teamId;
    team = requestedTeamId
      ? teams.find((t) => t.id === requestedTeamId)
      : teams.find((t) => t.currentIncidentId) || teams[0];
  } else {
    if (!req.user?.teamId) {
      return res.status(403).json({ error: 'Forbidden: no team assigned to your account' });
    }
    if (req.query.teamId && req.query.teamId !== req.user.teamId) {
      return res.status(403).json({ error: 'Forbidden: you can only view your own team assignment' });
    }
    team = teams.find((t) => t.id === req.user.teamId) || null;
  }

  if (!team) {
    return res.status(404).json({ error: 'Team profile not found' });
  }

  const [incidents, resources] = await Promise.all([listIncidents(), listResources()]);
  const activeIncident = team.currentIncidentId
    ? incidents.find((i) => i.id === team.currentIncidentId) || null
    : incidents.find((i) => i.assignedTeamId === team.id && i.status !== 'resolved') || null;
  const resource = team.resourceId ? resources.find((r) => r.id === team.resourceId) || null : null;

  const visibleTeams = isAdminOrDispatcher ? teams : [team];

  return res.json({
    team,
    resource,
    incident: activeIncident,
    allTeams: visibleTeams.map((t) => ({
      id: t.id,
      name: t.name,
      callsign: t.callsign,
      role: t.role,
      status: t.status,
    })),
  });
}

export async function updateTeamLocation(req, res) {
  if (req.user?.role === 'team' && (!req.user.teamId || req.user.teamId !== req.params.id)) {
    return res.status(403).json({ error: 'Forbidden: you can only update your own team location' });
  }

  const parsed = updateTeamLocationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required',
      details: parsed.error.flatten(),
    });
  }

  const team = await getTeamById(req.params.id);
  if (!team) {
    return res.status(404).json({ error: 'Team not found' });
  }
  const updated = await updateTeam(team.id, {
    location: { ...team.location, lat: parsed.data.lat, lng: parsed.data.lng },
  });
  return res.json({ team: updated });
}
