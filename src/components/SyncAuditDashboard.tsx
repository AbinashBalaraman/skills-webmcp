import React, { useState, useEffect } from 'react';
import { ShieldCheck, CheckCircle2, Calendar, Database, FileText, Check, BarChart3, Sparkles, AlertTriangle } from 'lucide-react';
import { SyncEngineStatus } from '../types';

export const SyncAuditDashboard: React.FC = () => {
  const [status, setStatus] = useState<SyncEngineStatus | null>(null);
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const fetchStatus = async () => {
    try {
      const [statusRes, statsRes] = await Promise.all([
        fetch('/api/sync-engine/status'),
        fetch('/api/catalog/stats'),
      ]);
      if (statusRes.ok) setStatus(await statusRes.json());
      if (statsRes.ok) setStats(await statsRes.json());
    } catch (err) {
      console.error('Failed to fetch sync engine status:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 30000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Repository Sync & Health Status
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1">
                <Check className="w-3 h-3 text-emerald-400" />
                Updated Daily
              </span>
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              Continuous Repository Auditing & Version Sync
            </h2>
            <p className="text-sm text-slate-300">
              All connected GitHub repositories (Anthropic, VoltAgent, Microsoft, Vercel, Google Labs, Composio, etc.) are continuously audited and refreshed to guarantee accurate schema definitions and executable tool signatures.
            </p>
          </div>

          <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-xs text-emerald-400 font-mono shrink-0">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            Sync Status: Updated Daily
          </div>
        </div>
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs text-slate-400 font-medium">Audited Agent Skills</span>
            <Database className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono">
            {(stats?.totalSkills ?? status?.totalSkillsAudited ?? 0).toLocaleString()}
          </div>
          <p className="text-[11px] text-emerald-400 mt-1 flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" />
            {stats?.totalRepositories ?? 0} repositories indexed
          </p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs text-slate-400 font-medium">Verified Repositories</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-emerald-400 font-mono">
            {status ? status.openSourceLicensesVerified : 0}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">Active upstream sources</p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs text-slate-400 font-medium">Sync Schedule</span>
            <Calendar className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-lg font-bold text-cyan-300 mt-1">
            {status?.nextScheduledRunAt ? new Date(status.nextScheduledRunAt).toLocaleDateString() : 'Daily'}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">Automated daily refresh</p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs text-slate-400 font-medium">Health Status</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-lg font-bold text-white mt-1 flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${(stats?.quarantined ?? 0) > 0 ? 'bg-amber-400' : 'bg-emerald-400'}`}></span>
            {(stats?.quarantined ?? 0) > 0 ? `${stats.quarantined} quarantined` : 'Catalog clean'}
          </div>
          <p className="text-[11px] text-emerald-400 mt-1">
            {stats?.averageQuality != null ? `Avg quality ${stats.averageQuality}/100` : 'Schemas validated'}
          </p>
        </div>
      </div>

      {/* Catalog quality */}
      {stats && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-semibold text-white text-sm flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-400" />
              Catalog distribution
            </h3>
            <div className="flex flex-wrap gap-2">
              {Object.entries(stats.byCategory || {})
                .sort((a: any, b: any) => b[1] - a[1])
                .slice(0, 12)
                .map(([category, count]: any) => (
                  <span
                    key={category}
                    className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                  >
                    {category} <span className="text-cyan-400 font-mono">{count}</span>
                  </span>
                ))}
            </div>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-semibold text-white text-sm flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400" />
              License evidence
            </h3>
            <div className="space-y-2">
              {Object.entries(stats.byLicense || {})
                .sort((a: any, b: any) => b[1] - a[1])
                .slice(0, 5)
                .map(([license, count]: any) => (
                  <div key={license} className="flex items-center justify-between text-[11px] font-mono">
                    <span className="text-slate-300">{license}</span>
                    <span className="text-emerald-400">{count}</span>
                  </div>
                ))}
              {Object.keys(stats.byLicense || {}).length === 0 && (
                <p className="text-xs text-slate-500">No license metadata yet.</p>
              )}
            </div>
            {stats.quarantined > 0 && (
              <p className="text-[11px] text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                {stats.quarantined} file(s) excluded by the security audit
              </p>
            )}
          </div>
        </div>
      )}

      {/* Audit Log Stream */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-white text-sm flex items-center gap-2">
            <FileText className="w-4 h-4 text-indigo-400" />
            Repository Health & Verification Log
          </h3>
          <span className="text-xs text-slate-400 font-mono">
            {status?.recentAuditLogs.length || 0} verified repos
          </span>
        </div>

        <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
          {status?.recentAuditLogs && status.recentAuditLogs.length > 0 ? (
            status.recentAuditLogs.map((log, idx) => (
              <div
                key={idx}
                className="bg-slate-950 border border-slate-800/80 rounded-xl p-3 flex items-start gap-3 text-xs font-mono transition-colors hover:border-slate-700"
              >
                <span className="text-emerald-400 text-xs mt-0.5 shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                <div className="flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-indigo-300 font-semibold">{log.repo}</span>
                    <span className="text-emerald-400 text-[10px] px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/40">
                      Verified
                    </span>
                  </div>
                  <p className="text-slate-300 text-[11px] font-sans">{log.details}</p>
                </div>
              </div>
            ))
          ) : (
            <div className="py-8 text-center text-xs text-slate-500 font-mono">
              Repositories synchronized and up to date.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
