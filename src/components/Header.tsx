import React from 'react';
import { Layers, Terminal, Sparkles, Cpu, Settings, Copy, Check, Radio, Github, ExternalLink, ShieldCheck, Globe } from 'lucide-react';

interface HeaderProps {
  activeTab: 'repos' | 'tools' | 'clients' | 'logs' | 'audit';
  setActiveTab: (tab: 'repos' | 'tools' | 'clients' | 'logs' | 'audit') => void;
  serverUrl: string;
  totalSkills: number;
  totalRepos: number;
  logsCount: number;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  serverUrl,
  totalSkills,
  totalRepos,
  logsCount
}) => {
  const [copiedMcp, setCopiedMcp] = React.useState(false);
  const [copiedWebMcp, setCopiedWebMcp] = React.useState(false);

  const baseUrl = serverUrl.replace(/\/api\/mcp\/?$/, '');
  const webMcpIntroUrl = `${baseUrl}/api/webmcp/intro`;

  const copyMcpEndpoint = () => {
    navigator.clipboard.writeText(serverUrl);
    setCopiedMcp(true);
    setTimeout(() => setCopiedMcp(false), 2000);
  };

  const copyWebMcpEndpoint = () => {
    navigator.clipboard.writeText(webMcpIntroUrl);
    setCopiedWebMcp(true);
    setTimeout(() => setCopiedWebMcp(false), 2000);
  };

  return (
    <header className="bg-slate-900/80 backdrop-blur-xl border-b border-slate-800/80 text-slate-100 sticky top-0 z-40 supports-[backdrop-filter]:bg-slate-900/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          
          {/* Brand & Stats */}
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-indigo-500 via-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 ring-1 ring-white/15 shrink-0">
              <img src="/favicon.svg" alt="" className="w-7 h-7 rounded-lg" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-semibold text-lg tracking-tight text-white flex items-center gap-2">
                  SkillsWebMcp
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    WebMCP + MCP
                  </span>
                </h1>
              </div>
              <p className="text-xs text-slate-400 hidden sm:block">
                Universal bridge executing 4,900+ developer agent skills across in-browser agents & AI IDEs
              </p>
            </div>
          </div>

          {/* Quick Endpoints Bar: MCP and WebMCP side-by-side */}
          <div className="flex items-center flex-wrap gap-2">
            {/* WebMCP AI Intro Endpoint */}
            <button
              id="copy-webmcp-intro-btn"
              onClick={copyWebMcpEndpoint}
              title="Copy WebMCP AI Agent Self-Discovery URL for browser agents & LLMs"
              className="bg-cyan-950/70 hover:bg-cyan-900/80 text-cyan-200 border border-cyan-700/50 rounded-lg px-3 py-1.5 text-xs font-mono flex items-center gap-2 transition-colors shadow-sm cursor-pointer"
            >
              <span className="text-cyan-400 font-semibold flex items-center gap-1">
                <Globe className="w-3 h-3 text-cyan-400" />
                WebMCP Intro:
              </span>
              <span className="truncate max-w-[130px] text-cyan-300">/api/webmcp/intro</span>
              {copiedWebMcp ? <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
            </button>

            {/* MCP JSON-RPC Endpoint */}
            <button
              id="copy-mcp-url-btn"
              onClick={copyMcpEndpoint}
              title="Copy MCP JSON-RPC URL for Claude Desktop & Cursor"
              className="bg-slate-800/80 hover:bg-slate-800 text-slate-200 border border-slate-700/60 rounded-lg px-3 py-1.5 text-xs font-mono flex items-center gap-2 transition-colors shadow-sm cursor-pointer"
            >
              <span className="text-indigo-400 font-semibold flex items-center gap-1">
                <Terminal className="w-3 h-3 text-indigo-400" />
                MCP Endpoint:
              </span>
              <span className="truncate max-w-[110px] text-indigo-300">/api/mcp</span>
              {copiedMcp ? <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 mt-3.5 pt-2 border-t border-slate-800/60 overflow-x-auto no-scrollbar">
          <button
            id="tab-repos-btn"
            onClick={() => setActiveTab('repos')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'repos'
                ? 'bg-slate-800 text-white border border-slate-700 shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <Github className="w-3.5 h-3.5 text-slate-300" />
            GitHub Repos & Skills
            <span className="px-1.5 py-0.2 rounded bg-slate-900 text-slate-300 text-[10px] border border-slate-700">
              {totalSkills}
            </span>
          </button>

          <button
            id="tab-tools-btn"
            onClick={() => setActiveTab('tools')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'tools'
                ? 'bg-slate-800 text-white border border-slate-700 shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            Active MCP Tools
          </button>

          <button
            id="tab-clients-btn"
            onClick={() => setActiveTab('clients')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'clients'
                ? 'bg-slate-800 text-white border border-slate-700 shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <Settings className="w-3.5 h-3.5 text-slate-300" />
            Client & WebMCP Setup
            <span className="px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-300 text-[10px] border border-cyan-800/50">
              Claude / Cursor / WebMCP
            </span>
          </button>

          <button
            id="tab-audit-btn"
            onClick={() => setActiveTab('audit')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'audit'
                ? 'bg-slate-800 text-white border border-slate-700 shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Repository Sync & Audit
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
          </button>

          <button
            id="tab-logs-btn"
            onClick={() => setActiveTab('logs')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'logs'
                ? 'bg-slate-800 text-white border border-slate-700 shadow-sm'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <Terminal className="w-3.5 h-3.5 text-emerald-400" />
            Live JSON-RPC Logs
            {logsCount > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-400 text-[10px] border border-emerald-800/50 font-mono">
                {logsCount}
              </span>
            )}
          </button>
        </div>

      </div>
    </header>
  );
};
