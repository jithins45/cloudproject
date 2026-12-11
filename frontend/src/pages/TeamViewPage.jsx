import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  Navigation,
  PhoneCall,
  Radio,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Layout from '../components/Layout';
import EmergencyMap from '../components/EmergencyMap';
import { apiRequest } from '../services/api';
import { INCIDENT_TYPE_META, SEVERITY_META, STATUS_BADGE } from '../utils/constants';

export default function TeamViewPage() {
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [assignment, setAssignment] = useState(null);
  const [note, setNote] = useState('');
  const [updating, setUpdating] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function fetchAssignment(teamIdParam) {
    try {
      const q = teamIdParam ? `?teamId=${encodeURIComponent(teamIdParam)}` : '';
      const res = await apiRequest(`/teams/my-assignment${q}`);
      setAssignment(res);
      if (!teamIdParam && res.team?.id) {
        setSelectedTeamId(res.team.id);
      }
    } catch (err) {
      console.error(err);
    }
  }

  useEffect(() => {
    fetchAssignment(selectedTeamId);
    const timer = setInterval(() => fetchAssignment(selectedTeamId), 5000);
    return () => clearInterval(timer);
  }, [selectedTeamId]);

  async function handleUpdateStatus(nextStatus) {
    if (!assignment?.incident) return;
    setUpdating(true);
    setFeedback('');
    try {
      await apiRequest(`/incidents/${assignment.incident.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, note: note.trim() || undefined }),
      });
      setNote('');
      setFeedback(`Status updated to ${nextStatus.replace('_', ' ').toUpperCase()}.`);
      await fetchAssignment(selectedTeamId);
    } catch (err) {
      setFeedback(err.message || 'Could not update status');
    } finally {
      setUpdating(false);
    }
  }

  const team = assignment?.team;
  const incident = assignment?.incident;
  const resource = assignment?.resource;

  return (
    <Layout dark>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-400">
              <Radio className="w-3.5 h-3.5" /> Field Responder Terminal
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white mt-0.5">
              {team ? `${team.name} (${team.callsign})` : 'Field Team Console'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {assignment?.allTeams?.length > 1 && (
              <select
                value={selectedTeamId}
                onChange={(e) => setSelectedTeamId(e.target.value)}
                aria-label="Select rescue team"
                className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-white"
              >
                {assignment.allTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.callsign} — {t.name} ({t.status.replace('_', ' ')})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => fetchAssignment(selectedTeamId)}
              className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
              aria-label="Refresh assignment"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {feedback && (
          <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-sm font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" /> {feedback}
          </div>
        )}

        {!incident ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
            <ShieldCheck className="w-12 h-12 text-emerald-400 mx-auto" />
            <h2 className="text-xl font-bold text-white">Squad Standing By — Available</h2>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              No active incident is currently assigned to {team?.callsign || 'this unit'}. New dispatch orders from Control Dashboard will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex items-start justify-between gap-2 pb-4 border-b border-slate-800">
                <div>
                  <span className="font-mono text-xs font-bold text-amber-400">{incident.trackingId}</span>
                  <h2 className="text-xl font-extrabold text-white mt-0.5">
                    {INCIDENT_TYPE_META[incident.type]?.label}
                  </h2>
                </div>
                <span className={`px-2.5 py-1 rounded-lg border text-xs font-bold uppercase ${STATUS_BADGE[incident.status]}`}>
                  {incident.status.replace('_', ' ')}
                </span>
              </div>

              <div className="space-y-3 text-sm">
                <span className={`inline-block px-2.5 py-0.5 rounded border text-xs font-bold uppercase ${SEVERITY_META[incident.severity]?.badgeDark}`}>
                  {incident.severity} priority
                </span>
                <p className="text-slate-200 leading-relaxed">{incident.description}</p>
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs">
                  <p className="flex items-start gap-2 text-slate-300">
                    <MapPin className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{incident.location?.address}</span>
                  </p>
                  {incident.location?.landmark && (
                    <p className="text-slate-400 pl-6">Landmark: {incident.location.landmark}</p>
                  )}
                </div>

                <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                  <div>
                    <span className="text-slate-400 block">Citizen Contact</span>
                    <strong className="text-white text-sm">{incident.reporter?.name}</strong>
                  </div>
                  <a
                    href={`tel:${incident.reporter?.phone}`}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    {incident.reporter?.phone}
                  </a>
                </div>
              </div>

              {/* Field Status Actions */}
              <div className="pt-4 border-t border-slate-800 space-y-3">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional field note (e.g. ETA 4 mins, patient stabilized)..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />

                <div className="grid grid-cols-1 gap-2.5">
                  {incident.status === 'assigned' && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleUpdateStatus('en_route')}
                      className="w-full py-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 min-h-[48px]"
                    >
                      <Navigation className="w-4 h-4" />
                      Mark En Route
                    </button>
                  )}
                  {incident.status === 'en_route' && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleUpdateStatus('arrived')}
                      className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-sm min-h-[48px]"
                    >
                      Mark Arrived on Scene
                    </button>
                  )}
                  {['assigned', 'en_route', 'arrived'].includes(incident.status) && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => handleUpdateStatus('resolved')}
                      className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm min-h-[48px]"
                    >
                      Mark Incident Resolved
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-3">
              <EmergencyMap
                dark
                height="480px"
                pinLocation={incident.location}
                route={
                  team
                    ? {
                        from: resource?.location || team.location,
                        to: incident.location,
                        label: `Dispatch Route: ${team.callsign} → ${incident.trackingId}`,
                      }
                    : null
                }
              />
              {team && (
                <div className="flex justify-end">
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&origin=${(resource?.location || team.location).lat},${(resource?.location || team.location).lng}&destination=${incident.location.lat},${incident.location.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-400 hover:underline"
                  >
                    Open Turn-by-Turn in Google Maps ↗
                  </a>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
