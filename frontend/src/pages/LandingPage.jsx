import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  MapPin,
  PhoneCall,
  Radio,
  Search,
  ShieldCheck,
  Siren,
} from 'lucide-react';
import Layout from '../components/Layout';
import { HELPLINES } from '../utils/constants';
import { apiRequest } from '../services/api';

export default function LandingPage() {
  const [liveCount, setLiveCount] = useState(16);

  useEffect(() => {
    apiRequest('/incidents/public-stats')
      .then((res) => {
        const count = res.totalIncidents ?? res.count;
        if (typeof count === 'number') setLiveCount(count);
      })
      .catch(() => {});
  }, []);

  const steps = [
    {
      num: '01',
      title: 'Report & Auto-GPS',
      desc: 'Select emergency type, auto-detect GPS coordinates or drop a pin, attach photo evidence, and submit in seconds.',
      icon: MapPin,
    },
    {
      num: '02',
      title: 'Cloud Triage & Match',
      desc: 'Backend calculates priority score and ranks the nearest available ambulance, fire tender, rescue boat, or police unit.',
      icon: Activity,
    },
    {
      num: '03',
      title: 'Instant Dispatch & SNS',
      desc: 'Command dispatchers assign the optimal rescue squad and trigger instant SMS/SNS notifications to field teams.',
      icon: Radio,
    },
    {
      num: '04',
      title: 'Live Routing & Tracking',
      desc: 'Teams navigate with turn-by-turn routes while citizens follow live status updates using their Tracking ID.',
      icon: ShieldCheck,
    },
  ];

  return (
    <Layout>
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-slate-950 text-white">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 30%, #dc2626 0%, transparent 45%), radial-gradient(circle at 80% 70%, #0284c7 0%, transparent 45%)',
          }}
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-24 grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-semibold tracking-wide uppercase">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              Cloud-Based Emergency Response · Bengaluru Grid Live
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.08]">
              Seconds Save Lives.{' '}
              <span className="text-red-500">Coordinate Rescue</span> in Real Time.
            </h1>

            <p className="text-base sm:text-lg text-slate-300 max-w-2xl leading-relaxed">
              Report road accidents, fires, floods, or medical emergencies with instant GPS lock.
              Authorities locate incidents on a live tactical map and dispatch the closest available rescue team.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link
                to="/report"
                className="inline-flex items-center justify-center gap-3 px-7 py-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-lg font-extrabold shadow-lg shadow-red-600/30 transition-all hover:scale-[1.02] focus:outline-none focus:ring-4 focus:ring-red-500/50 min-h-[56px]"
              >
                <Siren className="w-6 h-6" />
                Report Emergency Now
                <ArrowRight className="w-5 h-5" />
              </Link>

              <Link
                to="/nearby"
                className="inline-flex items-center justify-center gap-2 px-5 py-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-semibold transition-colors min-h-[56px]"
              >
                <MapPin className="w-5 h-5 text-sky-400" />
                Nearby Services
              </Link>

              <Link
                to="/track"
                className="inline-flex items-center justify-center gap-2 px-5 py-4 rounded-xl bg-transparent hover:bg-slate-800/80 border border-slate-700 text-slate-200 font-semibold transition-colors min-h-[56px]"
              >
                <Search className="w-5 h-5 text-emerald-400" />
                Track Report
              </Link>
            </div>
          </div>

          {/* Stats Card Panel */}
          <div className="lg:col-span-5 grid grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800">
              <Clock className="w-6 h-6 text-red-400 mb-3" />
              <p className="text-3xl font-extrabold">&lt; 6.8 min</p>
              <p className="text-xs text-slate-400 mt-1">Average First-Responder Dispatch Time</p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800">
              <AlertTriangle className="w-6 h-6 text-amber-400 mb-3" />
              <p className="text-3xl font-extrabold">{liveCount}+</p>
              <p className="text-xs text-slate-400 mt-1">Tracked Incidents in Command System</p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800">
              <Radio className="w-6 h-6 text-sky-400 mb-3" />
              <p className="text-3xl font-extrabold">10 Squads</p>
              <p className="text-xs text-slate-400 mt-1">Medical, Fire, Flood &amp; Traffic Units</p>
            </div>
            <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800">
              <ShieldCheck className="w-6 h-6 text-emerald-400 mb-3" />
              <p className="text-3xl font-extrabold">24 × 7</p>
              <p className="text-xs text-slate-400 mt-1">AWS Cloud Availability &amp; SNS Alerts</p>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">How ResQCloud Coordinates Response</h2>
          <p className="text-slate-600 mt-2">
            From citizen distress signal to on-scene rescue in four synchronized cloud steps.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.num}
                className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="flex items-center justify-between mb-4">
                  <div className="w-11 h-11 rounded-xl bg-red-50 text-red-600 flex items-center justify-center">
                    <Icon className="w-6 h-6" />
                  </div>
                  <span className="font-mono text-sm font-bold text-slate-400">{step.num}</span>
                </div>
                <h3 className="text-lg font-bold text-slate-900">{step.title}</h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">{step.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Emergency Helpline Numbers */}
      <section className="bg-slate-900 text-white py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <h2 className="text-2xl sm:text-3xl font-extrabold">Direct Emergency Helplines (India)</h2>
              <p className="text-slate-400 text-sm mt-1">
                Tap any card on mobile to dial immediately while submitting your digital GPS report.
              </p>
            </div>
            <Link to="/report" className="text-sm font-semibold text-red-400 hover:text-red-300 inline-flex items-center gap-1">
              Or file an online GPS report <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {HELPLINES.map((h) => (
              <a
                key={h.number}
                href={`tel:${h.number}`}
                className="group p-5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 transition-colors flex items-start gap-4"
              >
                <div className="p-3 rounded-xl bg-red-600 text-white shrink-0 group-hover:scale-105 transition-transform">
                  <PhoneCall className="w-5 h-5" />
                </div>
                <div>
                  <span className="font-mono text-2xl font-extrabold text-white block">{h.number}</span>
                  <span className="font-bold text-sm text-slate-200 block">{h.title}</span>
                  <span className="text-xs text-slate-400 block mt-0.5">{h.desc}</span>
                </div>
              </a>
            ))}
          </div>
        </div>
      </section>
    </Layout>
  );
}
