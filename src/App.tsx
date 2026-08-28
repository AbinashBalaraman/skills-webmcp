import React, { useState, useEffect, useCallback } from 'react';
import { Header } from './components/Header';
import { RepositoryExplorer } from './components/RepositoryExplorer';
import { ActiveToolsManager } from './components/ActiveToolsManager';
import { MCPClientConfigs } from './components/MCPClientConfigs';
import { LiveMCPInspector } from './components/LiveMCPInspector';
import { SyncAuditDashboard } from './components/SyncAuditDashboard';
import { AgentSkill, SkillRepository, MCPLogEntry } from './types';
import { Loader2 } from 'lucide-react';

export default function App() {
  const [activeTab, setActiveTab] = useState<'repos' | 'tools' | 'clients' | 'logs' | 'audit'>('repos');
  const [repositories, setRepositories] = useState<SkillRepository[]>([]);
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [logs, setLogs] = useState<MCPLogEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Pagination state for skills
  const [skillsPage, setSkillsPage] = useState(1);
  const [hasMoreSkills, setHasMoreSkills] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [totalSkillsCount, setTotalSkillsCount] = useState(0);
  const [searchFilter, setSearchFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [repoFilter, setRepoFilter] = useState('all');

  const serverUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : 'http://localhost:3000/api/mcp';

  // Load repositories and skills
  const fetchData = useCallback(async () => {
    try {
      const [reposRes, logsRes] = await Promise.all([
        fetch('/api/skills/repositories'),
        fetch('/api/mcp/logs')
      ]);

      if (reposRes.ok) {
        const reposData = await reposRes.json();
        setRepositories(reposData.repositories || []);
      }

      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setLogs(logsData.logs || []);
      }

      // Initial skills fetch (Page 1)
      const skillsRes = await fetch(`/api/skills?page=1&limit=24&search=${encodeURIComponent(searchFilter)}&category=${encodeURIComponent(categoryFilter)}&repoId=${encodeURIComponent(repoFilter)}`);
      if (skillsRes.ok) {
        const skillsData = await skillsRes.json();
        setSkills(skillsData.skills || []);
        setTotalSkillsCount(skillsData.total || 0);
        setHasMoreSkills(skillsData.hasMore || false);
        setSkillsPage(1);
      }
    } catch (err) {
      console.error('Error fetching MCP bridge data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [searchFilter, categoryFilter, repoFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Load More for infinite scroll
  const handleLoadMore = async () => {
    if (isLoadingMore || !hasMoreSkills) return;
    setIsLoadingMore(true);

    try {
      const nextPage = skillsPage + 1;
      const res = await fetch(`/api/skills?page=${nextPage}&limit=24&search=${encodeURIComponent(searchFilter)}&category=${encodeURIComponent(categoryFilter)}&repoId=${encodeURIComponent(repoFilter)}`);
      if (res.ok) {
        const data = await res.json();
        setSkills(prev => [...prev, ...(data.skills || [])]);
        setSkillsPage(nextPage);
        setHasMoreSkills(data.hasMore || false);
        setTotalSkillsCount(data.total || 0);
      }
    } catch (err) {
      console.error('Failed to load more skills:', err);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleFilterChange = (search: string, category: string, repoId: string) => {
    setSearchFilter(search);
    setCategoryFilter(category);
    setRepoFilter(repoId);
  };

  // Toggle Direct Tool Pin for a skill
  const handleTogglePin = async (skillId: string) => {
    try {
      const res = await fetch('/api/skills/toggle-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skillId })
      });
      const data = await res.json();
      if (data.success) {
        setSkills(prev => prev.map(s => s.id === skillId ? { ...s, isPinnedDirectTool: data.isPinned } : s));
      }
    } catch (e) {
      console.error('Failed to toggle pin for skill:', e);
    }
  };

  const handleClearLogs = async () => {
    try {
      await fetch('/api/mcp/clear-logs', { method: 'POST' });
      setLogs([]);
    } catch (e) {
      console.error('Failed to clear logs:', e);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-indigo-500 selection:text-white">
      {/* Top Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        serverUrl={serverUrl}
        totalSkills={totalSkillsCount || skills.length}
        totalRepos={repositories.length}
        logsCount={logs.length}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 space-y-3">
            <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
            <p className="text-xs text-slate-400 font-mono">Initializing Agent Skills MCP Server...</p>
          </div>
        ) : (
          <>
            {activeTab === 'repos' && (
              <RepositoryExplorer
                repositories={repositories}
                skills={skills}
                totalSkillsCount={totalSkillsCount}
                onTogglePin={handleTogglePin}
                onRefresh={fetchData}
                onLoadMore={handleLoadMore}
                hasMore={hasMoreSkills}
                isLoadingMore={isLoadingMore}
                onFilterChange={handleFilterChange}
              />
            )}

            {activeTab === 'tools' && (
              <ActiveToolsManager
                skills={skills}
              />
            )}

            {activeTab === 'audit' && (
              <SyncAuditDashboard />
            )}

            {activeTab === 'clients' && (
              <MCPClientConfigs
                serverUrl={serverUrl}
              />
            )}

            {activeTab === 'logs' && (
              <LiveMCPInspector
                logs={logs}
                onRefresh={fetchData}
                onClear={handleClearLogs}
              />
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-800/60 bg-slate-950/80 backdrop-blur text-slate-500 text-xs py-5">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" className="w-5 h-5 rounded-md opacity-90" aria-hidden="true" />
            <span>SkillsWebMcp • 4,900+ audited skills • MCP 2024-11-05 + WebMCP</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] flex-wrap justify-center">
            <a href="https://github.com/AbinashBalaraman/skills-webmcp" target="_blank" rel="noreferrer" className="hover:text-slate-300 transition-colors">GitHub</a>
            <span className="text-slate-700">•</span>
            <a href="/api/webmcp/intro" target="_blank" rel="noreferrer" className="hover:text-slate-300 transition-colors">WebMCP Intro</a>
            <span className="text-slate-700">•</span>
            <a href="/llms.txt" target="_blank" rel="noreferrer" className="hover:text-slate-300 transition-colors">llms.txt</a>
            <span className="text-slate-700">•</span>
            <span>Ollama</span>
            <span>LM Studio</span>
            <span>Claude Desktop</span>
            <span>Cursor</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
