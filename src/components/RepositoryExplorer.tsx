import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Github, Plus, Search, Filter, Star, CheckCircle, AlertCircle, 
  ExternalLink, Pin, PinOff, FileText, Wrench, ShieldCheck, Code, Database, 
  Globe, Cloud, Bot, Layers, X, Loader2, Sparkles, Shield, ArrowDownCircle
} from 'lucide-react';
import { AgentSkill, SkillRepository } from '../types';

interface RepositoryExplorerProps {
  repositories: SkillRepository[];
  skills: AgentSkill[];
  totalSkillsCount?: number;
  onTogglePin: (skillId: string) => void;
  onRefresh: () => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onFilterChange?: (search: string, category: string, repoId: string) => void;
}

export const RepositoryExplorer: React.FC<RepositoryExplorerProps> = ({
  repositories,
  skills,
  totalSkillsCount,
  onTogglePin,
  onRefresh,
  onLoadMore,
  hasMore = false,
  isLoadingMore = false,
  onFilterChange
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedRepoId, setSelectedRepoId] = useState('all');
  const [selectedSkill, setSelectedSkill] = useState<AgentSkill | null>(null);

  // New Repo Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [newOwner, setNewOwner] = useState('');
  const [newRepo, setNewRepo] = useState('');
  const [newBranch, setNewBranch] = useState('main');
  const [githubToken, setGithubToken] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<{ text: string; success: boolean } | null>(null);

  const observerTarget = useRef<HTMLDivElement>(null);

  // Debounced filter triggers
  useEffect(() => {
    if (onFilterChange) {
      const handler = setTimeout(() => {
        onFilterChange(searchQuery, selectedCategory, selectedRepoId);
      }, 250);
      return () => clearTimeout(handler);
    }
  }, [searchQuery, selectedCategory, selectedRepoId, onFilterChange]);

  // Infinite Scroll Intersection Observer
  useEffect(() => {
    const target = observerTarget.current;
    if (!target || !onLoadMore || !hasMore || isLoadingMore) return;

    const observer = new IntersectionObserver(
      entries => {
        if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
          onLoadMore();
        }
      },
      { threshold: 0.1, rootMargin: '200px' }
    );

    observer.observe(target);
    return () => {
      observer.unobserve(target);
    };
  }, [onLoadMore, hasMore, isLoadingMore]);

  const categories = [
    'all',
    'AI, LLMs & Prompt Engineering',
    'Domain & Developer Superpowers',
    'Development & Version Control',
    'Security & Compliance',
    'Databases & Query Tuning',
    'Web Performance & Craft',
    'MCP & Agent Architecture',
    'Cloud & Infrastructure'
  ];

  const handleImportRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOwner || !newRepo) return;

    setIsImporting(true);
    setImportMessage(null);

    try {
      const res = await fetch('/api/skills/fetch-repo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: newOwner.trim(),
          repo: newRepo.trim(),
          branch: newBranch.trim() || 'main',
          githubToken: githubToken.trim() || undefined
        })
      });

      const data = await res.json();
      if (data.success) {
        setImportMessage({ text: data.message, success: true });
        onRefresh();
        setTimeout(() => {
          setShowAddModal(false);
          setNewOwner('');
          setNewRepo('');
          setImportMessage(null);
        }, 1800);
      } else {
        setImportMessage({ text: data.message || 'Import failed', success: false });
      }
    } catch (err: any) {
      setImportMessage({ text: err.message || 'Network error connecting to GitHub API', success: false });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Top Banner & Quick Add */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950/40 to-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-xl">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Verified Multi-Repo Index
            </span>
            <span className="text-xs text-slate-400">Paginated Infinite Scroll (thousands of skills)</span>
          </div>
          <h2 className="text-xl font-bold text-white tracking-tight">
            Open-Source Agent Skills & MCP Repositories
          </h2>
          <p className="text-sm text-slate-300">
            Discover and dynamically stream agent skills as MCP and WebMCP tools from VoltAgent, Anthropic, Microsoft, Vercel, and Google Labs.
          </p>
        </div>

        <button
          id="connect-repo-btn"
          onClick={() => setShowAddModal(true)}
          className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-all shadow-md shadow-indigo-600/30 hover:shadow-indigo-600/50 flex items-center gap-2 shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Connect GitHub Repo
        </button>
      </div>

      {/* Connected Repositories Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {repositories.map(repo => (
          <div
            key={repo.id}
            onClick={() => setSelectedRepoId(selectedRepoId === repo.id ? 'all' : repo.id)}
            className={`cursor-pointer rounded-xl p-4 transition-all border ${
              selectedRepoId === repo.id
                ? 'bg-indigo-950/40 border-indigo-500/60 ring-1 ring-indigo-500/40'
                : 'bg-slate-900/80 hover:bg-slate-900 border-slate-800'
            }`}
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 font-medium text-sm text-slate-200 truncate">
                <Github className="w-4 h-4 text-slate-400 shrink-0" />
                <span className="truncate">{repo.owner}/{repo.repo}</span>
              </div>
              <a
                href={repo.url}
                target="_blank"
                rel="noreferrer"
                onClick={e => e.stopPropagation()}
                className="text-slate-400 hover:text-slate-200"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <p className="text-xs text-slate-400 line-clamp-2 mb-3 min-h-[32px]">
              {repo.description}
            </p>

            <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-slate-800/80 font-mono">
              <span className="flex items-center gap-1">
                <Wrench className="w-3 h-3 text-indigo-400" />
                {repo.skillCount} skills
              </span>
              {repo.stars && (
                <span className="flex items-center gap-1 text-amber-400/90">
                  <Star className="w-3 h-3 fill-amber-400/80" />
                  {repo.stars.toLocaleString()}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {/* Search */}
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            id="skill-search-input"
            type="text"
            value={searchQuery}
            onChange={e => {
              setSearchQuery(e.target.value);
              // When user starts typing a specific search query, reset repo filter to search across all 1000+ skills
              if (e.target.value.trim().length > 0 && selectedRepoId !== 'all') {
                setSelectedRepoId('all');
              }
            }}
            placeholder="Search thousands of skills (e.g. 3d bee, three.js, docker, security, git diff, fastmcp)..."
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-14 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 text-xs"
            >
              Clear
            </button>
          )}
        </div>

        {/* Category Pill Filters */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 md:pb-0">
          <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                selectedCategory === cat
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat === 'all' ? 'All Categories' : cat.split(' ')[0]}
            </button>
          ))}
        </div>
      </div>

      {/* Skills Header & Counter */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-white text-sm flex items-center gap-2">
            Loaded Agent Skills
            <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              Showing {skills.length} {totalSkillsCount ? `of ${totalSkillsCount.toLocaleString()}` : ''} skills
            </span>
          </h3>
          {selectedRepoId !== 'all' && (
            <button
              onClick={() => setSelectedRepoId('all')}
              className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-md hover:bg-amber-500/20 transition-colors flex items-center gap-1 cursor-pointer"
            >
              Filtered by repo ✕
            </button>
          )}
        </div>
        <span className="text-xs text-slate-400">
          Smooth infinite scrolling active — scroll down to load more
        </span>
      </div>

      {/* Skills Card Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {skills.map(skill => (
          <div
            key={skill.id}
            className={`bg-slate-900 border rounded-xl p-5 flex flex-col justify-between transition-all hover:border-slate-700 ${
              skill.isPinnedDirectTool ? 'border-indigo-500/40 bg-indigo-950/20' : 'border-slate-800'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3 mb-2.5">
                <div className="space-y-1">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-indigo-400 px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20">
                    {skill.category}
                  </span>
                  <h3 className="font-semibold text-slate-100 text-base leading-snug">
                    {skill.name}
                  </h3>
                </div>

                {/* Direct Pin Button */}
                <button
                  onClick={() => onTogglePin(skill.id)}
                  title={skill.isPinnedDirectTool ? 'Unpin direct MCP tool' : 'Pin directly into active MCP tools'}
                  className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                    skill.isPinnedDirectTool
                      ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                      : 'bg-slate-800/80 text-slate-400 hover:text-slate-200 border-slate-700'
                  }`}
                >
                  {skill.isPinnedDirectTool ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
                </button>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed mb-3">
                {skill.description}
              </p>

              {/* Tools declared */}
              <div className="space-y-1.5 mb-4">
                <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
                  <Wrench className="w-3 h-3 text-slate-400" />
                  Available Tool Actions ({skill.tools.length}):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {skill.tools.map(tool => (
                    <span
                      key={tool.name}
                      className="px-2 py-0.5 rounded bg-slate-950 text-slate-300 border border-slate-800 font-mono text-[11px]"
                    >
                      {tool.name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Tags */}
              <div className="flex flex-wrap gap-1 mb-4">
                {skill.tags.slice(0, 4).map(tag => (
                  <span key={tag} className="text-[10px] text-slate-400 bg-slate-800/60 px-1.5 py-0.5 rounded">
                    #{tag}
                  </span>
                ))}
              </div>
            </div>

            {/* Bottom Actions */}
            <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-400 text-[11px] truncate max-w-[150px]">
                {skill.repoName}
              </span>
              <button
                onClick={() => setSelectedSkill(skill)}
                className="text-indigo-400 hover:text-indigo-300 font-medium flex items-center gap-1 text-xs cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Inspect SKILL.md
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Infinite Scroll Trigger / Indicator */}
      <div ref={observerTarget} className="py-6 flex flex-col items-center justify-center">
        {isLoadingMore ? (
          <div className="flex items-center gap-2 text-xs font-mono text-indigo-400 bg-slate-900 border border-slate-800 px-4 py-2 rounded-xl shadow-lg">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading more skills from catalog...
          </div>
        ) : hasMore ? (
          <button
            onClick={onLoadMore}
            className="flex items-center gap-2 text-xs font-mono text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-850 border border-slate-800 hover:border-slate-700 px-5 py-2.5 rounded-xl shadow-lg transition-all cursor-pointer"
          >
            <ArrowDownCircle className="w-4 h-4 text-indigo-400" />
            Load More Skills ({skills.length} of {totalSkillsCount})
          </button>
        ) : skills.length > 0 ? (
          <span className="text-xs text-slate-500 font-mono">
            ✓ All {skills.length} skills loaded and indexed
          </span>
        ) : null}
      </div>

      {skills.length === 0 && !isLoadingMore && (
        <div className="text-center py-16 bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <AlertCircle className="w-8 h-8 text-slate-500 mx-auto mb-2" />
          <h3 className="text-sm font-semibold text-slate-300">No skills match your filters</h3>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            Try adjusting your search query, selecting "All Categories", or importing a new GitHub repository above.
          </p>
        </div>
      )}

      {/* Connect Repo Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Github className="w-5 h-5 text-indigo-400" />
                <h3 className="font-bold text-white text-base">Connect GitHub Repository</h3>
              </div>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleImportRepo} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1">GitHub Owner / Org</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. VoltAgent, microsoft, anthropics"
                  value={newOwner}
                  onChange={e => setNewOwner(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Repository Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. awesome-agent-skills, skills"
                  value={newRepo}
                  onChange={e => setNewRepo(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Target Branch</label>
                <input
                  type="text"
                  placeholder="main"
                  value={newBranch}
                  onChange={e => setNewBranch(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  GitHub Personal Access Token (Optional)
                </label>
                <input
                  type="password"
                  placeholder="ghp_..."
                  value={githubToken}
                  onChange={e => setGithubToken(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                />
                <span className="text-[11px] text-slate-400 mt-1 block">
                  Needed only for private repositories or to avoid GitHub API public rate limits.
                </span>
              </div>

              {importMessage && (
                <div className={`p-3 rounded-lg border flex items-center gap-2 ${
                  importMessage.success 
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300' 
                    : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                }`}>
                  {importMessage.success ? <CheckCircle className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{importMessage.text}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isImporting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 shadow-md shadow-indigo-600/30 disabled:opacity-50"
                >
                  {isImporting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Scanning Repos...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Fetch & Parse Skills
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect SKILL.md Modal */}
      {selectedSkill && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl">
            {/* Header */}
            <div className="p-5 border-b border-slate-800 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                    {selectedSkill.category}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">v{selectedSkill.version}</span>
                </div>
                <h3 className="text-lg font-bold text-white mt-1">{selectedSkill.name}</h3>
                <p className="text-xs text-slate-400">Path: {selectedSkill.pathInRepo} ({selectedSkill.repoName})</p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    onTogglePin(selectedSkill.id);
                    setSelectedSkill({ ...selectedSkill, isPinnedDirectTool: !selectedSkill.isPinnedDirectTool });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
                    selectedSkill.isPinnedDirectTool
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
                  }`}
                >
                  <Pin className="w-3.5 h-3.5" />
                  {selectedSkill.isPinnedDirectTool ? 'Pinned into MCP' : 'Pin to Direct Tools'}
                </button>

                <button onClick={() => setSelectedSkill(null)} className="text-slate-400 hover:text-slate-200 p-1 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto space-y-5 text-slate-300 text-xs">
              
              {/* YAML Triggers */}
              {selectedSkill.frontmatter?.triggers && (
                <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
                    Agent Skill Semantic Triggers:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedSkill.frontmatter.triggers.map((trig: string) => (
                      <span key={trig} className="px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800/60 font-mono text-[11px]">
                        "{trig}"
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Tools Schema */}
              <div className="space-y-2">
                <h4 className="font-semibold text-slate-200 text-sm flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-indigo-400" />
                  Defined Tool Schemas ({selectedSkill.tools.length})
                </h4>
                {selectedSkill.tools.map(tool => (
                  <div key={tool.name} className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-indigo-300 font-semibold text-xs">
                        {tool.name}
                      </span>
                    </div>
                    <p className="text-slate-400 text-xs">{tool.description}</p>
                    <div className="bg-slate-900 p-2.5 rounded-lg border border-slate-800 font-mono text-[11px] overflow-x-auto text-emerald-400">
                      <pre>{JSON.stringify(tool.parameters, null, 2)}</pre>
                    </div>
                  </div>
                ))}
              </div>

              {/* Markdown Readme */}
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <h4 className="font-semibold text-slate-200 text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-400" />
                  Documentation Content
                </h4>
                <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 font-mono text-xs whitespace-pre-wrap text-slate-300 leading-relaxed max-h-60 overflow-y-auto">
                  {selectedSkill.readmeContent}
                </div>
              </div>

            </div>
          </div>
        </div>
      )}

    </div>
  );
};
