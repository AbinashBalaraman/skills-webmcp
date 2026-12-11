import React, { useState, useEffect } from 'react';
import { Globe, Code2, Sparkles, Check, Copy, ExternalLink, Play, Terminal, Layers, Bot, ArrowRight, BookOpen, Cpu, ShieldCheck, Zap } from 'lucide-react';
import { WebMCPTool } from '../types';

export const WebMCPPlayground: React.FC = () => {
  const [tools, setTools] = useState<WebMCPTool[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTestTool, setActiveTestTool] = useState<WebMCPTool | null>(null);
  const [testArgs, setTestArgs] = useState<string>('{"keyword": "docker", "category": "all"}');
  const [invocationResult, setInvocationResult] = useState<any>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [introSpec, setIntroSpec] = useState<any>(null);
  const [showSpecPreview, setShowSpecPreview] = useState(false);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const introEndpointUrl = `${originUrl}/api/webmcp/intro`;
  const webmcpJsonUrl = `${originUrl}/webmcp.json`;
  const toolsEndpointUrl = `${originUrl}/api/webmcp/tools`;
  const scriptEndpointUrl = `${originUrl}/api/webmcp/script`;

  useEffect(() => {
    const fetchWebMCPData = async () => {
      try {
        const [toolsRes, introRes] = await Promise.all([
          fetch('/api/webmcp/tools'),
          fetch('/api/webmcp/intro')
        ]);
        if (toolsRes.ok) {
          const data = await toolsRes.json();
          setTools(data.tools || []);
          if (data.tools?.length > 0) {
            setActiveTestTool(data.tools[0]);
          }
        }
        if (introRes.ok) {
          const specData = await introRes.json();
          setIntroSpec(specData);
        }
      } catch (err) {
        console.error('Failed to load WebMCP data:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchWebMCPData();
  }, []);

  const handleTestInvocation = async () => {
    if (!activeTestTool) return;
    setIsExecuting(true);
    setInvocationResult(null);

    try {
      let parsedArgs = {};
      try {
        parsedArgs = JSON.parse(testArgs);
      } catch {
        parsedArgs = { query: testArgs };
      }

      const res = await fetch('/api/webmcp/invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: activeTestTool.name,
          args: parsedArgs
        })
      });

      const data = await res.json();
      setInvocationResult(data);
    } catch (err: any) {
      setInvocationResult({ error: err.message });
    } finally {
      setIsExecuting(false);
    }
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedUrl(label);
    setTimeout(() => setCopiedUrl(null), 2500);
  };

  return (
    <div className="space-y-6">
      {/* Overview Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 text-xs font-semibold flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-cyan-400" />
                WebMCP • W3C Web Machine Learning CG Draft
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-xs font-mono">
                Browser Agent Native
              </span>
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              WebMCP: In-Browser Tool Calling & Agent Discovery
            </h2>
            <p className="text-sm text-slate-300 max-w-3xl leading-relaxed">
              WebMCP bridges the SKILL.md catalog and browser UI actions directly to AI agents. In-browser models (such as Chrome Gemini Nano or web extensions) discover and execute tools natively via <code className="text-cyan-300 font-mono text-xs">document.modelContext</code> without synthetic clicks or DOM scraping.
            </p>
          </div>

          <div className="flex flex-col gap-2 shrink-0">
            <button
              onClick={() => copyToClipboard(introEndpointUrl, 'intro')}
              className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-all shadow-md shadow-cyan-600/30 flex items-center gap-2"
            >
              {copiedUrl === 'intro' ? <Check className="w-4 h-4 text-white" /> : <Bot className="w-4 h-4" />}
              {copiedUrl === 'intro' ? 'Copied Agent Intro URL!' : 'Copy AI Agent Intro Endpoint'}
            </button>
            <button
              onClick={() => copyToClipboard(introSpec?.copyPasteSystemPromptForLLMs || `Use SkillsWebMcp endpoint at ${originUrl}/api/webmcp/intro`, 'prompt')}
              className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs px-3.5 py-1.5 rounded-xl transition-colors flex items-center justify-center gap-1.5"
            >
              {copiedUrl === 'prompt' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUrl === 'prompt' ? 'Copied System Prompt!' : 'Copy LLM System Prompt'}
            </button>
          </div>
        </div>

        {/* Endpoints & Discovery Quick Bar */}
        <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800 text-xs font-mono text-slate-300">
            <span className="text-cyan-400 font-semibold">Intro Spec:</span>
            <span className="text-slate-400 truncate max-w-[200px]">/api/webmcp/intro</span>
            <button
              onClick={() => copyToClipboard(introEndpointUrl, 'intro-btn')}
              className="text-slate-400 hover:text-white ml-1"
              title="Copy intro URL"
            >
              {copiedUrl === 'intro-btn' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800 text-xs font-mono text-slate-300">
            <span className="text-indigo-400 font-semibold">Manifest:</span>
            <span className="text-slate-400">/webmcp.json</span>
            <button
              onClick={() => copyToClipboard(webmcpJsonUrl, 'json-btn')}
              className="text-slate-400 hover:text-white ml-1"
              title="Copy webmcp.json URL"
            >
              {copiedUrl === 'json-btn' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800 text-xs font-mono text-slate-300">
            <span className="text-emerald-400 font-semibold">Embed Script:</span>
            <span className="text-slate-400">&lt;script src="/api/webmcp/script"&gt;</span>
            <button
              onClick={() => copyToClipboard(`<script src="${scriptEndpointUrl}"></script>`, 'script-btn')}
              className="text-slate-400 hover:text-white ml-1"
              title="Copy embed script tag"
            >
              {copiedUrl === 'script-btn' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          <button
            onClick={() => setShowSpecPreview(!showSpecPreview)}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-mono flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-950/40 border border-cyan-800/40 ml-auto"
          >
            <BookOpen className="w-3.5 h-3.5" />
            {showSpecPreview ? 'Hide Spec Preview' : 'Preview Agent Intro JSON'}
          </button>
        </div>

        {/* Live Spec Preview Accordion */}
        {showSpecPreview && (
          <div className="mt-4 bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono text-slate-400">
              <span>What AI Agents & LLMs receive from <code className="text-cyan-300">GET /api/webmcp/intro</code>:</span>
              <a
                href="/api/webmcp/intro"
                target="_blank"
                rel="noreferrer"
                className="text-cyan-400 hover:underline flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" />
                Open Raw JSON
              </a>
            </div>
            <pre className="text-[11px] font-mono text-cyan-200/90 bg-slate-900/90 p-3 rounded-lg overflow-x-auto max-h-64 border border-slate-800">
              {introSpec ? JSON.stringify(introSpec, null, 2) : 'Loading spec...'}
            </pre>
          </div>
        )}
      </div>

      {/* How an Agent Uses WebMCP Architecture Guide */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
        <h3 className="font-semibold text-white text-base flex items-center gap-2">
          <Bot className="w-5 h-5 text-cyan-400" />
          How an AI Agent Uses WebMCP & SkillsWebMcp
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-slate-950 border border-slate-800/90 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-cyan-400 font-mono">1. In-Browser Agents</span>
              <Globe className="w-4 h-4 text-cyan-400" />
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Browser extensions and web-based LLMs query <code className="text-cyan-300 font-mono">document.modelContext</code> to discover UI tools and invoke actions directly in page context.
            </p>
            <div className="bg-slate-900 p-2 rounded-lg text-[10px] font-mono text-slate-400 border border-slate-800">
              <code>const tools = await document.modelContext.getTools();<br />const json = await document.modelContext.executeTool(tools.find(t =&gt; t.name === 'search_skills'), &#123; keyword: 'docker' &#125;);<br />JSON.parse(json)</code>
            </div>
          </div>

          <div className="bg-slate-950 border border-slate-800/90 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-400 font-mono">2. HTTP & REST Agents</span>
              <Zap className="w-4 h-4 text-indigo-400" />
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              LangChain, AutoGPT, Python scripts, and ChatGPT Custom Actions pass prompt parameters to execute skills without needing local MCP client sockets.
            </p>
            <div className="bg-slate-900 p-2 rounded-lg text-[10px] font-mono text-slate-400 border border-slate-800">
              <code>POST /api/webmcp/invoke<br />&#123; "name": "webmcp_execute_skill_tool", "args": &#123; ... &#125; &#125;</code>
            </div>
          </div>

          <div className="bg-slate-950 border border-slate-800/90 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-emerald-400 font-mono">3. Progressive Discovery</span>
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Instead of flooding the agent's context window with thousands of tool schemas, the agent searches relevant skills on demand, keeping token consumption minimal.
            </p>
            <div className="bg-slate-900 p-2 rounded-lg text-[10px] font-mono text-slate-400 border border-slate-800">
              <code>GET /api/webmcp/intro<br />→ Dynamic Tool Discovery Schema</code>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Tool Invoker & Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Available WebMCP Tools */}
        <div className="lg:col-span-1 space-y-3">
          <h3 className="font-semibold text-white text-sm flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            Declared WebMCP Tools ({tools.length})
          </h3>

          <div className="space-y-2.5">
            {tools.map(tool => (
              <div
                key={tool.name}
                onClick={() => {
                  setActiveTestTool(tool);
                  if (tool.name.includes('search')) {
                    setTestArgs('{"keyword": "docker", "category": "all"}');
                  } else if (tool.name.includes('form')) {
                    setTestArgs('{"owner": "VoltAgent", "repo": "awesome-agent-skills", "branch": "main"}');
                  } else if (tool.name.includes('orchestrator')) {
                    setTestArgs('{"prompt": "Audit git security and recommend PR actions", "provider": "gemini"}');
                  } else {
                    setTestArgs('{"format": "json"}');
                  }
                  setInvocationResult(null);
                }}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  activeTestTool?.name === tool.name
                    ? 'bg-cyan-950/30 border-cyan-500/60 ring-1 ring-cyan-500/40'
                    : 'bg-slate-900 border-slate-800 hover:bg-slate-800/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="font-mono text-xs text-cyan-300 font-semibold truncate">
                    {tool.name}
                  </span>
                  <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                    {tool.actionType}
                  </span>
                </div>
                <p className="text-xs text-slate-400 line-clamp-2">
                  {tool.description}
                </p>
                {tool.targetSelector && (
                  <div className="mt-2 text-[11px] font-mono text-slate-500">
                    DOM Target: <span className="text-slate-300">{tool.targetSelector}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Live Execution Panel */}
        <div className="lg:col-span-2 space-y-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="font-semibold text-white text-sm">
                WebMCP In-Browser Test Execution
              </h3>
              <p className="text-xs text-slate-400">
                Simulate how an AI browser agent triggers WebMCP tools via <code className="text-cyan-300 font-mono">document.modelContext.executeTool()</code>
              </p>
            </div>

            <button
              onClick={handleTestInvocation}
              disabled={isExecuting || !activeTestTool}
              className="bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-all shadow-md shadow-cyan-600/30 flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
            >
              <Play className={`w-3.5 h-3.5 ${isExecuting ? 'animate-spin' : ''}`} />
              {isExecuting ? 'Invoking...' : 'Test Tool Call'}
            </button>
          </div>

          {activeTestTool && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-mono text-slate-400 mb-1">
                  Tool Arguments (JSON Schema Compliant):
                </label>
                <textarea
                  value={testArgs}
                  onChange={e => setTestArgs(e.target.value)}
                  rows={3}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-cyan-200 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-xs font-mono text-slate-400 mb-1 flex items-center justify-between">
                  <span>Execution Output / Browser Context Response:</span>
                  {invocationResult && (
                    <span className="text-emerald-400 text-[11px] font-sans">
                      Execution completed successfully
                    </span>
                  )}
                </label>
                <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-xs font-mono text-slate-300 overflow-x-auto max-h-72">
                  {invocationResult ? JSON.stringify(invocationResult, null, 2) : '// Click "Test Tool Call" to trigger WebMCP action...'}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
