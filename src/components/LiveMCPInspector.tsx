import React, { useState, useEffect } from 'react';
import { 
  Terminal, RefreshCw, Trash2, CheckCircle, AlertCircle, Copy, 
  Check, Filter, Clock, ArrowDownRight, ArrowUpRight, Code, Eye 
} from 'lucide-react';
import { MCPLogEntry } from '../types';

interface LiveMCPInspectorProps {
  logs: MCPLogEntry[];
  onRefresh: () => void;
  onClear: () => void;
}

export const LiveMCPInspector: React.FC<LiveMCPInspectorProps> = ({
  logs,
  onRefresh,
  onClear
}) => {
  const [filterMethod, setFilterMethod] = useState('all');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedLog, setSelectedLog] = useState<MCPLogEntry | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      onRefresh();
    }, 2500);
    return () => clearInterval(interval);
  }, [autoRefresh, onRefresh]);

  const filteredLogs = logs.filter(log => {
    if (filterMethod === 'all') return true;
    return log.method.toLowerCase().includes(filterMethod.toLowerCase());
  });

  const handleCopyPayload = (payload: any) => {
    navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      
      {/* Top Controls Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            <Terminal className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              JSON-RPC 2.0 Protocol Stream
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
            </h2>
            <p className="text-xs text-slate-400">
              Method, event type and duration only. The inspector does not retain request bodies, manuals or client addresses.
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          {/* Method Filter */}
          <select
            value={filterMethod}
            onChange={e => setFilterMethod(e.target.value)}
            className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Methods</option>
            <option value="tools/call">tools/call</option>
            <option value="tools/list">tools/list</option>
            <option value="initialize">initialize</option>
            <option value="resources">resources/*</option>
            <option value="prompts">prompts/*</option>
          </select>

          {/* Auto Refresh Switch */}
          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors ${
              autoRefresh
                ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/60'
                : 'bg-slate-950 text-slate-400 border-slate-800'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-spin' : ''}`} />
            {autoRefresh ? 'Streaming (2.5s)' : 'Paused'}
          </button>

          {/* Refresh Manual */}
          <button
            onClick={onRefresh}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors"
            title="Refresh logs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {/* Clear Logs */}
          <button
            onClick={onClear}
            className="p-2 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 text-rose-400 border border-rose-800/40 transition-colors"
            title="Clear logs"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

      </div>

      {/* Logs Table / Feed */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
              <tr>
                <th className="p-3.5">Time</th>
                <th className="p-3.5">Type</th>
                <th className="p-3.5">Method</th>
                <th className="p-3.5">Event Summary</th>
                <th className="p-3.5">Duration</th>
                <th className="p-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-slate-300">
              {filteredLogs.map(log => {
                const isCall = log.method === 'tools/call';
                const isError = log.type === 'error';
                const isRequest = log.type === 'request';

                return (
                  <tr key={log.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="p-3.5 text-slate-400 whitespace-nowrap">
                      {log.timestamp}
                    </td>
                    <td className="p-3.5 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase flex items-center gap-1 w-fit ${
                        isError
                          ? 'bg-rose-950 text-rose-400 border border-rose-800'
                          : isRequest
                          ? 'bg-indigo-950 text-indigo-400 border border-indigo-800'
                          : 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                      }`}>
                        {isRequest ? <ArrowDownRight className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                        {log.type}
                      </span>
                    </td>
                    <td className="p-3.5 font-bold text-slate-200 whitespace-nowrap">
                      {log.method}
                    </td>
                    <td className="p-3.5 truncate max-w-xs text-slate-400">
                      {JSON.stringify(log.payload)}
                    </td>
                    <td className="p-3.5 whitespace-nowrap text-slate-400">
                      {log.durationMs !== undefined ? `${log.durationMs}ms` : '—'}
                    </td>
                    <td className="p-3.5 text-right whitespace-nowrap">
                      <button
                        onClick={() => setSelectedLog(log)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium transition-colors"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-slate-500 font-sans">
                    No JSON-RPC transactions recorded yet. Send requests via the Local LLM Console or MCP Sandbox to view event metadata.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Log Detail Drawer / Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Terminal className="w-5 h-5 text-indigo-400" />
                <h3 className="font-bold text-white text-base">
                  Protocol event: <span className="font-mono text-indigo-300">{selectedLog.method}</span>
                </h3>
              </div>
              <button onClick={() => setSelectedLog(null)} className="text-slate-400 hover:text-slate-200">
                ✕
              </button>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
              <span>Timestamp: {selectedLog.timestamp}</span>
              {selectedLog.durationMs !== undefined && <span>Execution Latency: {selectedLog.durationMs}ms</span>}
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-400 max-h-96 overflow-y-auto">
              <pre className="whitespace-pre-wrap">{JSON.stringify(selectedLog.payload, null, 2)}</pre>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <button
                onClick={() => handleCopyPayload(selectedLog.payload)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied event!' : 'Copy event metadata'}
              </button>

              <button
                onClick={() => setSelectedLog(null)}
                className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
