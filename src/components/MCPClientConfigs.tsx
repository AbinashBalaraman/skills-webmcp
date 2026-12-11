import React, { useState } from 'react';
import { 
  Copy, Check, Terminal, Settings, ExternalLink, Code2, 
  Globe, Cpu, Download, Sparkles, Shield, Layers, Play
} from 'lucide-react';

interface MCPClientConfigsProps {
  serverUrl: string;
}

export const MCPClientConfigs: React.FC<MCPClientConfigsProps> = ({ serverUrl }) => {
  const [selectedTab, setSelectedTab] = useState<'clients' | 'cli' | 'stdio'>('clients');
  const [selectedClient, setSelectedClient] = useState<'webmcp' | 'claude' | 'cursor' | 'webui' | 'continue' | 'cline' | 'copilot' | 'gemini_cli'>('webmcp');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const baseUrl = serverUrl.replace(/\/api\/mcp\/?$/, '');
  const httpEndpoint = `${baseUrl}/api/mcp`;
  const sseEndpoint = `${baseUrl}/api/mcp/sse`;
  const webMcpIntro = `${baseUrl}/api/webmcp/intro`;
  const webMcpScript = `${baseUrl}/api/webmcp/script`;

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const configs = {
    webmcp: {
      name: "WebMCP (In-Browser & LLMs)",
      fileLocation: `Discovery: ${webMcpIntro}\nHTML Embed: <script src="${webMcpScript}"></script>`,
      json: JSON.stringify({
        protocol: "WebMCP W3C WebML CG Draft",
        discoveryEndpoint: webMcpIntro,
        invokeEndpoint: `${baseUrl}/api/webmcp/invoke`,
        toolsEndpoint: `${baseUrl}/api/webmcp/tools`,
        browserDomApi: "document.modelContext (spec); navigator.modelContext is a deprecated alias",
        exampleInBrowserCall: "const tools = await document.modelContext.getTools(); const json = await document.modelContext.executeTool(tools.find(t => t.name === 'search_skills'), { keyword: 'docker' }); JSON.parse(json)",
        exampleHttpCall: `curl -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"search_skills","args":{"keyword":"security"}}'`
      }, null, 2),
      instructions: "For in-browser agents: embed <script src=\"/api/webmcp/script\"></script> in any HTML page to expose document.modelContext (registerTool / getTools / executeTool per the WebMCP spec). For external LLMs (ChatGPT Custom Actions, Claude, Gemini), pass the Discovery Endpoint URL to automatically load tool definitions."
    },
    claude: {
      name: "Claude Desktop",
      fileLocation: "macOS: ~/Library/Application Support/Claude/claude_desktop_config.json\nWindows: %APPDATA%\\Claude\\claude_desktop_config.json",
      json: JSON.stringify({
        mcpServers: {
          "agent-skills-github": {
            command: "npx",
            args: ["-y", "mcp-skills-bridge", "--endpoint", httpEndpoint]
          },
          "agent-skills-sse": {
            url: sseEndpoint,
            type: "sse"
          }
        }
      }, null, 2),
      instructions: "Paste this into your Claude Desktop configuration file and restart Claude. The hammer icon in Claude will immediately show the Progressive Disclosure meta-tools and direct agent skill actions."
    },
    cursor: {
      name: "Cursor & Windsurf IDE",
      fileLocation: ".cursor/mcp.json (in project root) or Cursor Settings > MCP",
      json: JSON.stringify({
        mcpServers: {
          "agent-skills-hub": {
            url: sseEndpoint,
            type: "sse"
          }
        }
      }, null, 2),
      instructions: "Add to your project's .cursor/mcp.json file. Cursor Composer will automatically query the skills registry when you ask for git diffs, security audits, or SQL tuning."
    },
    webui: {
      name: "Open WebUI (Local LLM)",
      fileLocation: "Admin Settings > Connections > Tool Servers (MCP)",
      json: JSON.stringify({
        name: "Agent Skills Hub",
        url: httpEndpoint,
        type: "mcp",
        auth_type: "none"
      }, null, 2),
      instructions: "In Open WebUI, navigate to Admin Panel > External Connections > Tool Servers, add a new MCP connection with this endpoint URL."
    },
    continue: {
      name: "Continue.dev (VS Code / JetBrains)",
      fileLocation: "~/.continue/config.json",
      json: JSON.stringify({
        mcpServers: [
          {
            name: "agent-skills-bridge",
            url: httpEndpoint
          }
        ]
      }, null, 2),
      instructions: "Open ~/.continue/config.json and add this entry under the 'mcpServers' array."
    },
    cline: {
      name: "Cline / Roo Code (VS Code Extension)",
      fileLocation: "~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json",
      json: JSON.stringify({
        mcpServers: {
          "agent-skills-bridge": {
            url: httpEndpoint,
            disabled: false,
            autoApprove: ["search_agent_skills", "get_skill_manual", "list_active_skills"]
          }
        }
      }, null, 2),
      instructions: "Click the MCP icon in Cline settings and paste this configuration block."
    },
    copilot: {
      name: "GitHub Copilot MCP",
      fileLocation: ".github/copilot-mcp.json or VS Code Settings",
      json: JSON.stringify({
        servers: {
          "github-agent-skills": {
            endpoint: httpEndpoint,
            protocol: "mcp-v1"
          }
        }
      }, null, 2),
      instructions: "Add to your repository's .github/copilot-mcp.json to provide GitHub Copilot Chat with live skill tool discovery."
    },
    gemini_cli: {
      name: "Gemini CLI / Codex Agent",
      fileLocation: "~/.config/gemini-cli/mcp.json",
      json: JSON.stringify({
        mcp_servers: [
          {
            id: "github-skills",
            url: httpEndpoint,
            mode: "progressive"
          }
        ]
      }, null, 2),
      instructions: "Paste into ~/.config/gemini-cli/mcp.json or pass via flag --mcp-server=" + httpEndpoint
    }
  };

  const stdioScript = `#!/usr/bin/env node
/**
 * Standalone MCP Stdio Bridge
 * Forwards stdin/stdout JSON-RPC 2.0 to the running Agent Skills MCP Server
 */
const http = require('http');
const readline = require('readline');

const TARGET_URL = '${httpEndpoint}';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false
});

rl.on('line', async (line) => {
  if (!line.trim()) return;
  try {
    const payload = JSON.parse(line);
    const postData = JSON.stringify(payload);
    
    const urlObj = new URL(TARGET_URL);
    const req = http.request({
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        process.stdout.write(body + '\\n');
      });
    });

    req.on('error', (e) => {
      const errResponse = {
        jsonrpc: '2.0',
        id: payload.id || null,
        error: { code: -32603, message: 'Bridge forwarding error: ' + e.message }
      };
      process.stdout.write(JSON.stringify(errResponse) + '\\n');
    });

    req.write(postData);
    req.end();
  } catch (err) {
    process.stderr.write('Invalid JSON line received: ' + err.message + '\\n');
  }
});

process.stderr.write('[MCP Skills Stdio Bridge] Connected and ready\\n');`;

  const handleDownloadBundle = () => {
    const blob = new Blob([currentConfig.json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mcp-config-${selectedClient}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadStdioScript = () => {
    const blob = new Blob([stdioScript], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mcp-stdio-bridge.cjs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const currentConfig = configs[selectedClient];

  return (
    <div className="space-y-6">
      
      {/* Top Header & Endpoints */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
              <Settings className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Universal MCP Server & CLI Bindings</h2>
              <p className="text-xs text-slate-400">
                Seamlessly connect Claude Desktop, Cursor, local LLM agents, and terminal CLI runners.
              </p>
            </div>
          </div>

          {/* Navigation Sub-Tabs */}
          <div className="bg-slate-950 p-1 rounded-xl border border-slate-800 flex items-center gap-1 text-xs">
            <button
              onClick={() => setSelectedTab('clients')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                selectedTab === 'clients' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Desktop & IDE Clients
            </button>
            <button
              onClick={() => setSelectedTab('cli')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                selectedTab === 'cli' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              CLI & NPX Bindings
            </button>
            <button
              onClick={() => setSelectedTab('stdio')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                selectedTab === 'stdio' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Stdio Bridge Script
            </button>
          </div>
        </div>

        {/* Live MCP Endpoints Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          {/* HTTP JSON-RPC Endpoint */}
          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] uppercase font-mono text-slate-400 block">HTTP JSON-RPC 2.0 Endpoint:</span>
              <span className="text-xs font-mono text-indigo-300 select-all">{httpEndpoint}</span>
            </div>
            <button
              onClick={() => copyToClipboard(httpEndpoint, 'http')}
              className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors"
            >
              {copiedKey === 'http' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>

          {/* SSE Endpoint */}
          <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] uppercase font-mono text-slate-400 block">Server-Sent Events (SSE) Stream:</span>
              <span className="text-xs font-mono text-violet-300 select-all">{sseEndpoint}</span>
            </div>
            <button
              onClick={() => copyToClipboard(sseEndpoint, 'sse')}
              className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors"
            >
              {copiedKey === 'sse' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Tab Content: Desktop & IDE Clients */}
      {selectedTab === 'clients' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
          
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3 overflow-x-auto no-scrollbar">
            {(Object.keys(configs) as Array<keyof typeof configs>).map(key => (
              <button
                key={key}
                onClick={() => setSelectedClient(key)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-2 ${
                  selectedClient === key
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800'
                }`}
              >
                {configs[key].name}
              </button>
            ))}
          </div>

          <div className="space-y-3 text-xs">
            
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <span className="font-semibold text-slate-300 text-sm block">
                  Target Configuration Location:
                </span>
                <pre className="text-slate-400 font-mono text-xs mt-1 bg-slate-950 p-2.5 rounded-lg border border-slate-800 whitespace-pre-wrap">
                  {currentConfig.fileLocation}
                </pre>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={handleDownloadBundle}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center gap-1.5 border border-slate-700 transition-all text-xs"
                >
                  <Download className="w-3.5 h-3.5 text-indigo-400" />
                  Download JSON
                </button>
                <button
                  onClick={() => copyToClipboard(currentConfig.json, 'config-json')}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition-all text-xs"
                >
                  {copiedKey === 'config-json' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  {copiedKey === 'config-json' ? 'Copied Config!' : 'Copy Config JSON'}
                </button>
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-emerald-400 overflow-x-auto">
              <pre>{currentConfig.json}</pre>
            </div>

            <div className="p-3.5 bg-slate-950/80 rounded-xl border border-slate-800 text-slate-300 leading-relaxed">
              <strong className="text-indigo-400 block mb-1">Instructions:</strong>
              {currentConfig.instructions}
            </div>

          </div>

        </div>
      )}

      {/* Tab Content: CLI & NPX Bindings */}
      {selectedTab === 'cli' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
          <div>
            <h3 className="text-base font-bold text-white">CLI Commands & Package Bindings</h3>
            <p className="text-xs text-slate-400">
              Run the agent skills MCP bridge directly from your terminal or container infrastructure.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4">
            
            {/* NPX One-Liner */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-indigo-400 flex items-center gap-2">
                  <Terminal className="w-4 h-4" />
                  NPX Stdio Bridge Command
                </span>
                <button
                  onClick={() => copyToClipboard(`npx mcp-skills-bridge --endpoint ${httpEndpoint}`, 'cli-npx')}
                  className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1"
                >
                  {copiedKey === 'cli-npx' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  Copy
                </button>
              </div>
              <pre className="text-slate-200 font-mono text-xs bg-slate-900 p-3 rounded-lg overflow-x-auto">
                npx mcp-skills-bridge --endpoint {httpEndpoint}
              </pre>
            </div>

            {/* Python FastMCP Pip */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-400 flex items-center gap-2">
                  <Terminal className="w-4 h-4" />
                  Python Pip / UV CLI Runner
                </span>
                <button
                  onClick={() => copyToClipboard(`pip install mcp-agentskills && mcp-skills-run --server ${httpEndpoint}`, 'cli-pip')}
                  className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1"
                >
                  {copiedKey === 'cli-pip' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  Copy
                </button>
              </div>
              <pre className="text-slate-200 font-mono text-xs bg-slate-900 p-3 rounded-lg overflow-x-auto">
                pip install mcp-agentskills && mcp-skills-run --server {httpEndpoint}
              </pre>
            </div>

            {/* Docker Container Runner */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-cyan-400 flex items-center gap-2">
                  <Layers className="w-4 h-4" />
                  Docker Containerized Bridge
                </span>
                <button
                  onClick={() => copyToClipboard(`docker run -it --rm -e MCP_ENDPOINT="${httpEndpoint}" ghcr.io/voltagent/mcp-skills-bridge:latest`, 'cli-docker')}
                  className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1"
                >
                  {copiedKey === 'cli-docker' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  Copy
                </button>
              </div>
              <pre className="text-slate-200 font-mono text-xs bg-slate-900 p-3 rounded-lg overflow-x-auto">
                docker run -it --rm -e MCP_ENDPOINT="{httpEndpoint}" ghcr.io/voltagent/mcp-skills-bridge:latest
              </pre>
            </div>

          </div>
        </div>
      )}

      {/* Tab Content: Stdio Bridge Script */}
      {selectedTab === 'stdio' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-white">Standalone Stdio Bridge Script</h3>
              <p className="text-xs text-slate-400">
                Self-contained Node.js script to pipe stdin/stdout directly to this server for local LLMs and tools like aider or claude-code.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleDownloadStdioScript}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center gap-1.5 border border-slate-700 transition-all text-xs"
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                Download .cjs
              </button>
              <button
                onClick={() => copyToClipboard(stdioScript, 'stdio-code')}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition-all text-xs"
              >
                {copiedKey === 'stdio-code' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                Copy Script
              </button>
            </div>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-slate-300 overflow-x-auto max-h-96">
            <pre>{stdioScript}</pre>
          </div>
        </div>
      )}

    </div>
  );
};

