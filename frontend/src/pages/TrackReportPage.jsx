import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock, RefreshCw, Search, Truck } from 'lucide-react';
import Layout from '../components/Layout';
import EmergencyMap from '../components/EmergencyMap';
import { apiRequest } from '../services/api';
import { INCIDENT_TYPE_META, SEVERITY_META, STATUS_STEPS } from '../utils/constants';

export default function TrackReportPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialId = searchParams.get('id') || '';
  const [trackingId, setTrackingId] = useState(initialId);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function lookupIncident(idToFetch, silent = false) {
    if (!idToFetch) return;
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/incidents/${encodeURIComponent(idToFetch.trim())}`);
      setData(res);
    } catch (err) {
      setData(null);
      setError(err.message || 'Tracking ID not found.');
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    if (initialId) {
      lookupIncident(initialId);
    }
  }, [initialId]);

  // Live 5s polling while viewing an active incident
  useEffect(() => {
    if (!data?.incident?.trackingId || data.incident.status === 'resolved') return;
    const timer = setInterval(() => {
      lookupIncident(data.incident.trackingId, true);
    }, 5000);
    return () => clearInterval(timer);
  }, [data?.incident?.trackingId, data?.incident?.status]);

  function handleSubmit(e) {
    e.preventDefault();
    if (!trackingId.trim()) return;
    setSearchParams({ id: trackingId.trim() });
    lookupIncident(trackingId.trim());
  }

  const incident = data?.incident;
  const activeStepIdx = incident
    ? STATUS_STEPS.findIndex((s) => s.key === incident.status)
    : -1;

  return (
    <Layout>
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <div className="mb-8">
          <h1 className="text-3xl font-extrabold text-slate-900">Track Emergency Report</h1>
          <p className="text-slate-600 text-sm mt-1">
            Enter your Tracking ID to follow real-time dispatch progress (auto-refreshes every 5 seconds).
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3 mb-4">
          <input
            type="text"
            value={trackingId}
            onChange={(e) => setTrackingId(e.target.value)}
            placeholder="Enter Tracking ID (e.g. EMG-2026-1002)"
            aria-label="Tracking ID"
            className="flex-1 px-4 py-3.5 rounded-xl border border-slate-300 bg-white font-mono text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold min-h-[48px]"
          >
            <Search className="w-4 h-4" />
            {loading ? 'Searching...' : 'Track Status'}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 mb-8">
          <span>Quick sample IDs:</span>
          {['EMG-2026-1001', 'EMG-2026-1002', 'EMG-2026-1003', 'EMG-2026-1009'].map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => {
                setTrackingId(sample);
                setSearchParams({ id: sample });
                lookupIncident(sample);
              }}
              className="px-2.5 py-1 rounded-md bg-slate-200 hover:bg-slate-300 font-mono font-semibold text-slate-800"
            >
              {sample}
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm font-medium flex items-center gap-2">
            <AlertCircle className="w-5 h-5" />
            {error}
          </div>
        )}

        {incident && (
          <div className="space-y-6">
            {/* Status Stepper */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                <div>
                  <span className="font-mono text-xs font-bold text-slate-500 uppercase">
                    {incident.trackingId}
                  </span>
                  <h2 className="text-xl font-extrabold text-slate-900 mt-0.5">
                    {INCIDENT_TYPE_META[incident.type]?.label} ·{' '}
                    <span className="capitalize">{incident.severity} Severity</span>
                  </h2>
                </div>
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full border border-emerald-200">
                  <RefreshCw className="w-3.5 h-3.5" />
                  Live Sync Active
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {STATUS_STEPS.map((step, idx) => {
                  const completed = idx <= activeStepIdx;
                  const current = idx === activeStepIdx;
                  return (
                    <div
                      key={step.key}
                      className={`p-3 rounded-xl border text-center transition-colors ${
                        current
                          ? step.key === 'resolved'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow'
                            : 'bg-red-600 text-white border-red-600 shadow'
                          : completed
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                          : 'bg-slate-50 text-slate-400 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-center mb-1">
                        {completed ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <Clock className="w-4 h-4" />
                        )}
                      </div>
                      <p className="text-xs font-bold uppercase tracking-wide">{step.label}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Details + Map */}
            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-6">
                <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
                  <h3 className="font-bold text-slate-900">Incident Summary</h3>
                  <p className="text-sm text-slate-700">{incident.description}</p>
                  <div className="text-xs text-slate-600 space-y-1 pt-2 border-t border-slate-100">
                    <p>
                      <strong className="text-slate-800">Location:</strong> {incident.location?.address}
                    </p>
                    {incident.location?.landmark && (
                      <p>
                        <strong className="text-slate-800">Landmark:</strong> {incident.location.landmark}
                      </p>
                    )}
                    <p>
                      <strong className="text-slate-800">Severity:</strong>{' '}
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${
                          SEVERITY_META[incident.severity]?.badgeLight
                        }`}
                      >
                        {incident.severity.toUpperCase()}
                      </span>
                    </p>
                  </div>
                  {incident.photoUrl && (
                    <img
                      src={incident.photoUrl}
                      alt="Incident evidence"
                      className="w-full max-h-48 object-cover rounded-xl border border-slate-200"
                    />
                  )}
                </div>

                {data.assignedTeam && (
                  <div className="bg-slate-900 text-white rounded-2xl p-6 space-y-2">
                    <div className="flex items-center gap-2 text-sky-400 text-xs font-bold uppercase">
                      <Truck className="w-4 h-4" /> Assigned Rescue Squad
                    </div>
                    <p className="text-lg font-extrabold">
                      {data.assignedTeam.name} ({data.assignedTeam.callsign})
                    </p>
                    <p className="text-xs text-slate-300">
                      Team Lead: {data.assignedTeam.leadName}
                      {data.assignedTeam.leadPhone ? ` · ${data.assignedTeam.leadPhone}` : ''}
                    </p>
                    {data.assignedResource && (
                      <p className="text-xs text-slate-400">
                        Unit: {data.assignedResource.name} ({data.assignedResource.plateNumber})
                      </p>
                    )}
                  </div>
                )}

                <div className="bg-white rounded-2xl border border-slate-200 p-6">
                  <h3 className="font-bold text-slate-900 mb-4">Activity Timeline</h3>
                  <ol className="space-y-4 border-l-2 border-slate-200 pl-4">
                    {(incident.timeline || []).map((entry, idx) => (
                      <li key={idx} className="relative">
                        <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-red-600 ring-4 ring-white" />
                        <p className="text-xs font-bold uppercase text-slate-800">
                          {entry.status.replace('_', ' ')} ·{' '}
                          <span className="font-normal text-slate-500">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                        </p>
                        <p className="text-sm text-slate-700 mt-0.5">{entry.note}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>

              <div className="lg:col-span-6">
                <EmergencyMap
                  height="420px"
                  pinLocation={incident.location}
                  route={
                    data.assignedTeam
                      ? {
                          from: data.assignedResource?.location || data.assignedTeam.location,
                          to: incident.location,
                          label: `${data.assignedTeam.callsign} → Incident`,
                        }
                      : null
                  }
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
