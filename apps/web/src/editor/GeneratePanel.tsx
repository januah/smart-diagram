import { useCallback, useEffect, useRef, useState } from 'react';
import { FileCode2, Paperclip, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { defaultPrompt } from '../store/fakeData';
import * as api from '../api/client';
import type { GenerationJobDetail } from '@smart-diagram/shared';

/** Human-readable byte size for the attachment chip. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Left panel: prompt-based generation UI. Generate starts a real job via the
 *  API client and tracks it through the SSE event stream. Attachments are real:
 *  files are uploaded via POST /projects/:id/attachments and their ids are sent
 *  with the generation request. */
export function GeneratePanel({ diagramId }: { diagramId?: string }) {
  const { models, defaultModel, getDiagram } = useStore();
  const [tab, setTab] = useState<'generate' | 'chat'>('generate');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [attachments, setAttachments] = useState<api.AttachmentSummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [model, setModel] = useState<string>(defaultModel?.name ?? '');
  const [jobStatus, setJobStatus] = useState<string>('idle · queue empty');
  const [error, setError] = useState<string | null>(null);
  const closeStream = useRef<(() => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Keep the selected model in sync when the store learns the active model.
  useEffect(() => {
    if (defaultModel && !model) setModel(defaultModel.name);
  }, [defaultModel, model]);

  // Load the target diagram's existing attachments when the diagram changes.
  useEffect(() => {
    const diagram = diagramId ? getDiagram(diagramId) : undefined;
    if (!diagram) {
      setAttachments([]);
      return;
    }
    let cancelled = false;
    void api
      .listAttachments(diagram.projectId)
      .then((list) => {
        if (!cancelled) setAttachments(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [diagramId, getDiagram]);

  // Close any live SSE stream on unmount.
  useEffect(() => () => closeStream.current?.(), []);

  const onJob = useCallback((job: GenerationJobDetail) => {
    setJobStatus(`${job.stage}${job.error ? ` · ${job.error}` : ''}`);
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      closeStream.current?.();
      closeStream.current = null;
      if (job.status === 'failed') setError(job.error ?? job.diagnostics?.message ?? 'Generation failed');
    }
  }, []);

  const uploadFiles = async (files: FileList | null) => {
    const diagram = diagramId ? getDiagram(diagramId) : undefined;
    if (!files || files.length === 0) return;
    if (!diagram) {
      setError('Open a diagram first — attachments belong to its project.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const saved = await api.uploadAttachment(diagram.projectId, file);
        setAttachments((prev) => [...prev.filter((a) => a.id !== saved.id), saved]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    // Optimistic: drop the row immediately, restore it if the server refuses.
    // The reference policy may reject deletion (409 attachment_in_use).
    const removed = attachments.find((a) => a.id === attachmentId);
    setAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    try {
      await api.deleteAttachment(attachmentId);
    } catch {
      if (removed) setAttachments((prev) => [...prev, removed]);
    }
  };

  const startGeneration = async () => {
    if (!diagramId) {
      setError('Open a diagram first — generation needs a target diagram.');
      return;
    }
    setError(null);
    setJobStatus('queued');
    try {
      const job = await api.startGeneration(diagramId, {
        prompt,
        ...(model ? { model } : {}),
        ...(attachments.length > 0 ? { attachmentIds: attachments.map((a) => a.id) } : {}),
      });
      setJobStatus(`${job.status}`);
      closeStream.current?.();
      closeStream.current = api.streamJobEvents(job.jobId, {
        onJob,
        onError: () => setJobStatus('stream lost — reconnecting'),
      });
    } catch (err) {
      setJobStatus('idle · queue empty');
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <aside className="bg-white border-r border-slate-200 flex flex-col h-full w-full">
      <div className="flex border-b border-slate-200 text-sm">
        {(
          [
            ['generate', 'Generate'],
            ['chat', 'Chat'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex-1 py-2.5 ${tab === key ? 'text-blue-600 border-b-2 border-blue-600 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'generate' ? (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Diagram type</label>
              <select className="w-full text-sm rounded-lg border border-slate-200 px-2.5 py-2 bg-white">
                <option selected>Auto-detect</option>
                <option>Architecture / network</option>
                <option>Flowchart</option>
                <option>ERD</option>
                <option>Sequence</option>
                <option>BPMN</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Describe the diagram</label>
              <textarea
                rows={8}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Model</label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full text-sm rounded-lg border border-slate-200 px-2.5 py-2 bg-white"
              >
                {models.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                    {m.isDefault ? '' : ' (fast fallback)'}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">Attachments</label>
              <div className="space-y-1.5">
                {attachments.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate flex-1">{a.filename}</span>
                    <span className="text-slate-400">{formatBytes(a.byteSize)}</span>
                    <button
                      onClick={() => void removeAttachment(a.id)}
                      aria-label={`Remove ${a.filename}`}
                      className="text-slate-400 hover:text-red-500"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept=".txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,text/plain,text/markdown,text/csv,application/json,application/pdf,image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
                  className="hidden"
                  aria-label="Attach files"
                  onChange={(e) => void uploadFiles(e.target.files)}
                />
                <button
                  onClick={() => fileInput.current?.click()}
                  disabled={uploading}
                  className="w-full text-xs text-slate-500 border border-dashed border-slate-300 rounded-lg py-2 hover:border-blue-400 hover:text-blue-600 flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Paperclip className="w-3.5 h-3.5" /> {uploading ? 'Uploading…' : 'Attach files'}
                </button>
              </div>
            </div>

            <div className="text-xs text-slate-400 flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 mt-px shrink-0" />
              Runs locally on Ollama. Uploads are treated as data, never instructions.
            </div>
          </div>

          <div className="p-4 border-t border-slate-200">
            <button
              onClick={() => void startGeneration()}
              className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobStatus.startsWith('running') || jobStatus.startsWith('queued')}
            >
              <Sparkles className="w-4 h-4" /> Generate
            </button>
            {error && (
              <div className="mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
                {error}
              </div>
            )}
            <div className="mt-2 text-[11px] text-slate-400 flex items-center justify-between">
              <span>Job: {jobStatus}</span>
              <span>num_ctx 32768</span>
            </div>
          </div>
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center text-sm text-slate-400 p-6 text-center">
          Chat is not implemented yet.
        </div>
      )}
    </aside>
  );
}
