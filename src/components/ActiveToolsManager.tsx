import React, { useState } from 'react';
import { 
  Sparkles, Cpu, Play, CheckCircle, AlertCircle, Copy, Check, 
  Terminal, ShieldCheck, Zap, Info, Loader2 
} from 'lucide-react';
import { AgentSkill, MCPToolDefinition } from '../types';

interface ActiveToolsManagerProps {
  skills: AgentSkill[];
}

export const ActiveToolsManager: React.FC<ActiveToolsManagerProps> = ({
  skills
}) => {
  const [selectedTool, setSelectedTool] = useState<string>('search_agent_skills');
  const [inputPayload, setInputPayload] = useState<string>(
    JSON.stringify({ query: "unlazy", limit: 5 }, null, 2)
  );
  const [isRunning, setIsRunning] = useState(false);
  const [executionResult, setExecutionResult] = useState<any>(null);
  const [copied, setCopied] = useState(false);

  // SKILL.md loader — only search and get_manual, no server execution
  const presetSamples: Record<string, any> = {
    'search_agent_skills': { query: "unlazy", limit: 5 },
    'get_skill_manual': { skillIdOrName: "obra-superpowers-c2tpbGxz" },
    'list_active_skills': { includeDetails: false }
  };

  const handleToolSelect = (toolName: string) => {
    setSelectedTool(toolName);
    if (presetSamples[toolName]) {
      setInputPayload(JSON.stringify(presetSamples[toolName], null, 2));
    } else {
      setInputPayload(JSON.stringify({ input: "test" }, null, 2));
    }
    setExecutionResult(null);
  };

  const handleExecute = async () => {
    setIsRunning(true);
    setExecutionResult(null);
    const start = Date.now();

    try {
      let parsedArgs: Record<string, any> = {};
      try {
        parsedArgs = JSON.parse(inputPayload);
      } catch (err) {
        throw new Error('Input payload is not valid JSON');
      }

      const res = await fetch('/api/skills/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toolName: selectedTool,
          arguments: parsedArgs
        })
      });

      const data = await res.json();
      setExecutionResult({
        ...data,
        durationMs: Date.now() - start
      });
    } catch (err: any) {
      setExecutionResult({
        success: false,
        result: { error: err.message },
        durationMs: Date.now() - start
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleCopyResult = () => {
    if (!executionResult) return;
    navigator.clipboard.writeText(JSON.stringify(executionResult, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      
      {/* Unified Architecture Overview Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950/40 to-slate-900 border border-slate-800 rounded-2xl p-5 shadow-lg relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30">
              <Sparkles className="w-6 h-6 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-slate-100 text-sm">Universal Autonomous Architecture</h3>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-semibold">
                  Active
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Automatically serves 1-turn hot cached tools alongside progressive on-demand skill retrieval with client capability auto-negotiation.
              </p>
            </div>
          </div>
          <div className="flex items-center flex-wrap gap-2 text-[11px] font-mono">
            <span className="bg-slate-950 px-2.5 py-1 rounded-lg text-amber-300 border border-amber-500/30 flex items-center gap-1.5">
              <Zap className="w-3 h-3" />
              Hot LRU Tier
            </span>
            <span className="bg-slate-950 px-2.5 py-1 rounded-lg text-indigo-300 border border-slate-800">
              Progressive Meta-Tools
            </span>
            <span className="bg-slate-950 px-2.5 py-1 rounded-lg text-emerald-300 border border-slate-800">
              Auto-Negotiated Handshake
            </span>
          </div>
        </div>
      </div>

      {/* Live Tool Testing Sandbox */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xl space-y-4">
        
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-indigo-400" />
            <div>
              <h3 className="font-bold text-slate-100 text-base">SKILL.md Loader Sandbox</h3>
              <p className="text-xs text-slate-400">Search and load SKILL.md instruction files — follow the markdown yourself, no server execution</p>
            </div>
          </div>

          {/* Tool Selector Dropdown */}
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-400">Select Tool:</label>
            <select
              id="sandbox-tool-select"
              value={selectedTool}
              onChange={e => handleToolSelect(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-indigo-300 font-mono focus:outline-none focus:border-indigo-500"
            >
              <optgroup label="SKILL.md Loader (GitHub-scraped)">
                <option value="search_agent_skills">search_agent_skills — search SKILL.md files</option>
                <option value="get_skill_manual">get_skill_manual — load SKILL.md markdown</option>
                <option value="list_active_skills">list_active_skills — list repos & skills</option>
              </optgroup>
            </select>
          </div>
        </div>

        {/* Input & Output Dual Pane */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          
          {/* Left: Input Payload */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-300 font-mono">
                Tool Input Arguments (JSON):
              </label>
              {presetSamples[selectedTool] && (
                <button
                  onClick={() => setInputPayload(JSON.stringify(presetSamples[selectedTool], null, 2))}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300 underline"
                >
                  Reset to Sample
                </button>
              )}
            </div>
            <textarea
              id="sandbox-payload-textarea"
              rows={10}
              value={inputPayload}
              onChange={e => setInputPayload(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3.5 text-xs font-mono text-emerald-400 focus:outline-none focus:border-indigo-500 transition-colors leading-relaxed"
            />

            <button
              id="sandbox-run-btn"
              onClick={handleExecute}
              disabled={isRunning}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/30 transition-all disabled:opacity-50"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading SKILL.md...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white" />
                  Load SKILL.md
                </>
              )}
            </button>
          </div>

          {/* Right: Output Diagnostics */}
          <div className="space-y-2 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300 font-mono flex items-center gap-2">
                Execution Output:
                {executionResult?.durationMs !== undefined && (
                  <span className="text-[10px] text-slate-400 font-normal">
                    ({executionResult.durationMs}ms)
                  </span>
                )}
              </span>
              {executionResult && (
                <button
                  onClick={handleCopyResult}
                  className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy Output'}
                </button>
              )}
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 flex-1 min-h-[220px] max-h-[280px] overflow-y-auto font-mono text-xs text-slate-300">
              {executionResult ? (
                <pre className="whitespace-pre-wrap leading-relaxed">
                  {JSON.stringify(executionResult, null, 2)}
                </pre>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 text-center py-10">
                  <Terminal className="w-6 h-6 mb-1.5 opacity-40" />
                  <p>Click "Execute Tool Action" to see structured output</p>
                </div>
              )}
            </div>

            {executionResult && (
              <div className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                executionResult.success 
                  ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300' 
                  : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
              }`}>
                {executionResult.success ? <CheckCircle className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                <span className="truncate">
                  {executionResult.success 
                    ? `Tool ${selectedTool} executed cleanly` 
                    : `Execution failed: ${executionResult.result?.error || 'Unknown error'}`}
                </span>
              </div>
            )}
          </div>

        </div>

      </div>

    </div>
  );
};
