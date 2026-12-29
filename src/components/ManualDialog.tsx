import React, { useEffect, useRef, useState } from 'react';
import type { AgentSkill, SkillCard } from '../types';

interface Props {
  card: SkillCard;
  onClose: () => void;
  onTogglePin: (id: string) => void;
}

export function ManualDialog({ card, onClose, onTogglePin }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<AgentSkill | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setResult(null);
    setError('');
    (async () => {
      try {
        const response = await fetch('/api/skills/manual/' + encodeURIComponent(card.id), { signal: abort.signal });
        if (!response.ok) throw new Error(response.status === 404 ? 'This manual is no longer in the catalog.' : 'Could not load this manual.');
        const { skill } = await response.json();
        if (skill?.id !== card.id || typeof skill.readmeContent !== 'string') throw new Error('Unexpected manual response.');
        if (!abort.signal.aborted) setResult(skill);
      } catch (err) {
        if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load this manual.');
      }
    })();
    return () => abort.abort();
  }, [card.id, attempt]);

  return (
    <dialog ref={dialog} aria-labelledby="manual-title" onCancel={onClose}
      className="m-auto w-[min(48rem,95vw)] max-h-[85vh] overflow-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-200 shadow-2xl backdrop:bg-black/70">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-indigo-300">{card.category}</p>
          <h3 id="manual-title" className="text-lg font-bold">{card.name}</h3>
          <p className="break-all text-xs text-slate-400">{card.repoName} · {card.pathInRepo}</p>
        </div>
        <button autoFocus onClick={onClose} className="rounded border px-3 py-1 text-sm">Close</button>
      </header>
      {error ? (
        <div role="alert" className="mt-4"><p>{error}</p><button className="mt-2 underline" onClick={() => retry(n => n + 1)}>Retry</button></div>
      ) : !result ? <p role="status" className="mt-4">Loading manual…</p> : (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-amber-200">Third-party documentation. This preview is text only; nothing runs here.</p>
          <button onClick={() => onTogglePin(card.id)} className="rounded border px-3 py-1 text-sm">
            {card.isPinnedDirectTool ? 'Unpin direct tool' : 'Pin to Direct Tools'}
          </button>
          {Array.isArray(result.frontmatter?.triggers) && <p className="text-xs">Triggers: {result.frontmatter.triggers.filter(t => typeof t === 'string').join(', ')}</p>}
          {result.tools.length > 0 && <details><summary>Tool schemas ({result.tools.length})</summary>
            {result.tools.map(tool => <div key={tool.name} className="my-2"><b>{tool.name}</b><p>{tool.description}</p>
              <pre className="overflow-x-auto text-xs">{JSON.stringify(tool.parameters, null, 2)}</pre></div>)}
          </details>}
          <h4 className="font-semibold">Documentation content</h4>
          <pre className="whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-4 text-xs">{result.readmeContent}</pre>
        </div>
      )}
    </dialog>
  );
}
