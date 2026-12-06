import { useCallback, useEffect, useRef, useState } from 'react';
import { FileCode2, Paperclip, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { defaultPrompt } from '../store/fakeData';
import * as api from '../api/client';
import type { GenerationJobDetail } from '@smart-diagram/shared';

interface Attachment {
  name: string;
  size: string;
}

const initialAttachments: Attachment[] = [{ name: 'terraform-vpc.tf', size: '12 KB' }];

/** Left panel: prompt-based generation UI. Generate starts a real job via the
 *  API client and tracks it through the SSE event stream. */
export function GeneratePanel({ diagramId }: { diagramId?: string }) {
  const { models, defaultModel } = useStore();
  const [tab, setTab] = useState<'generate' | 'chat'>('generate');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [attachments, setAttachments] = useState<Attachment[]>(initialAttachments);
  const [model, setModel] = useState<string>(defaultModel?.name ?? '');
  const [jobStatus, setJobStatus] = useState<string>('idle · queue empty');
  const [error, setError] = useState<string | null>(null);
  const closeStream = useRef<(() => void) | null>(null);

  // Keep the selected model in sync when the store learns the active model.
  useEffect(() => {
    if (defaultModel && !model) setModel(defaultModel.name);
  }, [defaultModel, model]);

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
        ...(attachments.length > 0 ? { attachmentIds: [] } : {}),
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
                    key={a.name}
                    className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate flex-1">{a.name}</span>
                    <span className="text-slate-400">{a.size}</span>
                    <button
                      onClick={() => setAttachments((list) => list.filter((x) => x.name !== a.name))}
                      aria-label={`Remove ${a.name}`}
                      className="text-slate-400 hover:text-red-500"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <button className="w-full text-xs text-slate-500 border border-dashed border-slate-300 rounded-lg py-2 hover:border-blue-400 hover:text-blue-600 flex items-center justify-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" /> Attach files or paste code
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
