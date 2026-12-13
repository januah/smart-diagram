import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, FileCode2, Paperclip, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { defaultPrompt } from '../store/fakeData';
import * as api from '../api/client';
import { computeDocumentDiff, summarizeDiff, type DocumentDiff } from '@smart-diagram/shared';
import type { GenerationJobDetail, GenerationJobStage, DiagramDocument } from '@smart-diagram/shared';

/** Proposal preview state: the diff plus the snapshot needed to reject back. */
interface ProposalDiff {
  diff: DocumentDiff;
  /** The document as it was when the proposal arrived; reject restores it. */
  before: DiagramDocument;
}

/** Human-readable byte size for the attachment chip. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Ordered stage timeline for the progress panel. Terminal stages are excluded
 *  from the visible timeline; they render as the status line instead. */
const STAGE_ORDER: GenerationJobStage[] = [
  'queued',
  'probing_model',
  'prompting',
  'awaiting_response',
  'validating',
  'repairing',
];

const STAGE_LABELS: Record<GenerationJobStage, string> = {
  queued: 'Queued',
  probing_model: 'Probing model',
  prompting: 'Prompting',
  awaiting_response: 'Awaiting response',
  validating: 'Validating output',
  repairing: 'Repairing (1 attempt)',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Live job state for the progress panel: stage, elapsed time, terminal status. */
interface JobProgress {
  jobId: string;
  stage: GenerationJobStage;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  startedAt: number;
}

/** Elapsed time since a start timestamp, formatted as m:ss or h:mm:ss. */
function formatElapsed(startedAt: number): string {
  const secs = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

/** Left panel: prompt-based generation UI. Generate starts a real job via the
 *  API client and tracks it through the SSE event stream. Attachments are real:
 *  files are uploaded via POST /projects/:id/attachments and their ids are sent
 *  with the generation request.
 *
 *  FR-10 chat refine: the completed proposal is NOT applied automatically — it
 *  is held as a preview with a diff against the current document, and the user
 *  applies or rejects it explicitly (AC-04: reject restores the original). */
export function GeneratePanel({ diagramId, selectedIds = [] }: { diagramId?: string; selectedIds?: string[] }) {
  const { models, defaultModel, getDiagram, getDocument, refresh } = useStore();
  const [tab, setTab] = useState<'generate' | 'chat'>('generate');
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [diagramType, setDiagramType] = useState('Auto-detect');

  /** Map the display selection to the canonical diagram type string the API
   *  expects. "Auto-detect" is not a diagram type — the model infers from the
   *  prompt. The API defaults to "architecture" when the value is not one of
   *  the canonical DIAGRAM_TYPES, so we must translate here. */
  const DIAGRAM_TYPE_MAP: Record<string, string | null> = {
    'Architecture / network': 'architecture',
    Flowchart: 'flowchart',
    ERD: 'erd',
    Sequence: 'sequence',
    BPMN: 'bpmn',
  };

  function resolveDiagramType(): string | undefined {
    return DIAGRAM_TYPE_MAP[diagramType] ?? undefined;
  }
  const [attachments, setAttachments] = useState<api.AttachmentSummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [model, setModel] = useState<string>(defaultModel?.name ?? '');
  const [job, setJob] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  // FR-10: the pending refine proposal awaiting explicit apply/reject.
  const [proposal, setProposal] = useState<DiagramDocument | null>(null);
  const [proposalDiff, setProposalDiff] = useState<ProposalDiff | null>(null);
  const closeStream = useRef<(() => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const jobRunning = job !== null && (job.status === 'queued' || job.status === 'running');

  // Keep the selected model in sync when the store learns the active model.
  // The fixture list can briefly hold a model name that does not exist on the
  // user's Ollama; once the live model list arrives, follow the store's active
  // model so a refine never targets a phantom model. Sync only when the store's
  // default actually changes — never fight a manual dropdown choice.
  const lastDefaultModel = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (defaultModel && defaultModel.name !== lastDefaultModel.current) {
      lastDefaultModel.current = defaultModel.name;
      setModel(defaultModel.name);
    }
  }, [defaultModel]);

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

  // Tick the elapsed timer while a job is in flight; cleared on terminal state.
  useEffect(() => {
    if (!jobRunning) return;
    const timer = setInterval(() => setJob((prev) => (prev ? { ...prev } : prev)), 1000);
    return () => clearInterval(timer);
  }, [jobRunning]);

  const onJob = useCallback((jobDetail: GenerationJobDetail) => {
    setJob((prev) => ({
      jobId: jobDetail.jobId,
      stage: jobDetail.stage,
      status: jobDetail.status,
      ...(jobDetail.error ? { error: jobDetail.error } : {}),
      startedAt: prev?.jobId === jobDetail.jobId ? prev.startedAt : Date.now(),
    }));
    if (
      jobDetail.status === 'completed' ||
      jobDetail.status === 'failed' ||
      jobDetail.status === 'cancelled'
    ) {
      closeStream.current?.();
      closeStream.current = null;
      if (jobDetail.status === 'failed') {
        setError(jobDetail.error ?? jobDetail.diagnostics?.message ?? 'Generation failed');
      }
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
    // The server rejects an empty prompt with 400 invalid_request; catch it here
    // so the panel explains what is missing instead of surfacing a raw status.
    const trimmed = prompt.trim();
    if (!trimmed) {
      setError('Describe the diagram first — the prompt cannot be empty.');
      return;
    }
    setError(null);
    setJob({ jobId: '', stage: 'queued', status: 'queued', startedAt: Date.now() });
    try {
      const started = await api.startGeneration(diagramId, {
        prompt: trimmed,
        ...(model ? { model } : {}),
        ...(attachments.length > 0 ? { attachmentIds: attachments.map((a) => a.id) } : {}),
        ...(resolveDiagramType() ? { diagramType: resolveDiagramType()! } : {}),
      });
      setJob({ jobId: started.jobId, stage: started.status === 'queued' ? 'queued' : 'probing_model', status: started.status, startedAt: Date.now() });
      closeStream.current?.();
      closeStream.current = api.streamJobEvents(started.jobId, {
        onJob,
        onError: () => setJob((prev) => (prev ? { ...prev, error: 'stream lost — reconnecting' } : prev)),
      });
    } catch (err) {
      setJob(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const cancelGeneration = async () => {
    if (!job?.jobId) return;
    try {
      await api.cancelJob(job.jobId);
    } catch {
      // Cancel is idempotent (404/409 when the job already finished); the next
      // SSE event or a refresh will settle the UI.
    }
  };

  /** Chat/refine: send an instruction against the current document. The job
   *  produces a validated proposal, which is held as a PREVIEW (FR-10/AC-04):
   *  the user explicitly applies or rejects it. Selection scoping: when nodes
   *  are selected, their ids are sent as selectedIds so the model refines
   *  around them. */
  const startRefine = async () => {
    if (!diagramId) {
      setError('Open a diagram first — refinement needs a target diagram.');
      return;
    }
    const trimmed = instruction.trim();
    if (!trimmed) {
      setError('Enter an instruction first.');
      return;
    }
    setError(null);
    setProposal(null);
    setProposalDiff(null);
    setJob({ jobId: '', stage: 'queued', status: 'queued', startedAt: Date.now() });
    try {
      const started = await api.startRefine(diagramId, {
        instruction: trimmed,
        ...(model ? { model } : {}),
        ...(selectedIds.length > 0 ? { selectedIds } : {}),
      });
      setJob({ jobId: started.jobId, stage: started.status === 'queued' ? 'queued' : 'probing_model', status: started.status, startedAt: Date.now() });
      closeStream.current?.();
      closeStream.current = api.streamJobEvents(started.jobId, {
        onJob: (jobDetail) => {
          onJob(jobDetail);
          // A completed refine carries the proposed document. FR-10: hold it as
          // a preview — never auto-apply. The diff is computed against the
          // current stored document so the user sees exactly what changes.
          if (
            jobDetail.status === 'completed' &&
            jobDetail.document &&
            jobDetail.kind === 'refine'
          ) {
            const proposed = jobDetail.document as DiagramDocument;
            const current = diagramId ? getDocument(diagramId) : undefined;
            setProposal(proposed);
            setProposalDiff(
              current
                ? { diff: computeDocumentDiff(current, proposed), before: current }
                : null,
            );
          }
        },
        onError: () => setJob((prev) => (prev ? { ...prev, error: 'stream lost — reconnecting' } : prev)),
      });
      setInstruction('');
    } catch (err) {
      setJob(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** FR-10/AC-04: accept the previewed proposal as a new revision. */
  const applyProposalNow = async () => {
    if (!diagramId || !proposal) return;
    setError(null);
    try {
      await api.applyProposal(diagramId, { document: proposal });
      setProposal(null);
      setProposalDiff(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** FR-10/AC-04: reject the proposal — the stored document is untouched, so
   *  "restores the original" is the default; we just drop the preview. */
  const rejectProposal = () => {
    setProposal(null);
    setProposalDiff(null);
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
              <select
                value={diagramType}
                onChange={(e) => setDiagramType(e.target.value)}
                className="w-full text-sm rounded-lg border border-slate-200 px-2.5 py-2 bg-white"
              >
                <option value="Auto-detect">Auto-detect</option>
                <option value="Architecture / network">Architecture / network</option>
                <option value="Flowchart">Flowchart</option>
                <option value="ERD">ERD</option>
                <option value="Sequence">Sequence</option>
                <option value="BPMN">BPMN</option>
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
            {jobRunning && job && (
              <div className="mb-3" role="status" aria-live="polite">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-slate-600">
                    {STAGE_LABELS[job.stage] ?? job.stage}
                  </span>
                  <button
                    onClick={() => void cancelGeneration()}
                    className="text-[11px] text-red-600 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 rounded-full transition-all"
                    style={{ width: `${((STAGE_ORDER.indexOf(job.stage) + 1) / STAGE_ORDER.length) * 100}%` }}
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {formatElapsed(job.startedAt)} elapsed
                  {job.error ? ` · ${job.error}` : ''}
                </p>
              </div>
            )}
            <button
              onClick={() => void startGeneration()}
              className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning}
              title={prompt.trim() ? 'Start a generation job' : 'Enter a prompt first'}
            >
              <Sparkles className="w-4 h-4" /> Generate
            </button>
            {error && (
              <div className="mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
                {error}
              </div>
            )}
            <div className="mt-2 text-[11px] text-slate-400 flex items-center justify-between">
              <span>
                {job
                  ? `Job: ${STAGE_LABELS[job.stage] ?? job.stage}${job.error ? ` · ${job.error}` : ''}`
                  : 'idle · queue empty'}
              </span>
              <span>num_ctx 32768</span>
            </div>
          </div>
        </>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <p className="text-xs text-slate-500">
              Describe a change to this diagram (e.g. “rename the database node”, “add a load balancer
              between the client and the API”). Selected nodes scope the edit. The proposal is previewed
              with a semantic diff — apply or reject explicitly.
            </p>
            {selectedIds.length > 0 && (
              <p className="text-[11px] text-blue-600" data-testid="refine-scope">
                Scoping to {selectedIds.length} selected node{selectedIds.length === 1 ? '' : 's'}:{' '}
                {selectedIds.join(', ')}
              </p>
            )}
            <textarea
              rows={5}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Describe the change…"
              className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
              aria-label="Refinement instruction"
            />
            {proposal && proposalDiff && (
              <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 space-y-2" data-testid="proposal-preview">
                <p className="text-xs font-medium text-amber-800">
                  Proposal ready — {summarizeDiff(proposalDiff.diff)}
                </p>
                <ul className="text-[11px] text-amber-900 space-y-0.5 max-h-40 overflow-y-auto" data-testid="proposal-diff">
                  {proposalDiff.diff.nodes.added.map((e) => (
                    <li key={`na-${e.id}`}>+ node {e.after?.label ?? e.id}</li>
                  ))}
                  {proposalDiff.diff.nodes.removed.map((e) => (
                    <li key={`nr-${e.id}`}>− node {e.before?.label ?? e.id}</li>
                  ))}
                  {proposalDiff.diff.nodes.changed.map((e) => (
                    <li key={`nc-${e.id}`}>~ node {e.before?.label} → {e.after?.label}</li>
                  ))}
                  {proposalDiff.diff.edges.added.map((e) => (
                    <li key={`ea-${e.id}`}>+ edge {e.after?.source} → {e.after?.target}</li>
                  ))}
                  {proposalDiff.diff.edges.removed.map((e) => (
                    <li key={`er-${e.id}`}>− edge {e.before?.source} → {e.before?.target}</li>
                  ))}
                  {proposalDiff.diff.edges.changed.map((e) => (
                    <li key={`ec-${e.id}`}>~ edge {e.id}</li>
                  ))}
                  {proposalDiff.diff.groups.added.map((e) => (
                    <li key={`ga-${e.id}`}>+ group {e.after?.label ?? e.id}</li>
                  ))}
                  {proposalDiff.diff.groups.removed.map((e) => (
                    <li key={`gr-${e.id}`}>− group {e.before?.label ?? e.id}</li>
                  ))}
                  {proposalDiff.diff.groups.changed.map((e) => (
                    <li key={`gc-${e.id}`}>~ group {e.id}</li>
                  ))}
                  {proposalDiff.diff.pins.added.length + proposalDiff.diff.pins.removed.length + proposalDiff.diff.pins.changed.length > 0 && (
                    <li>
                      ~ {proposalDiff.diff.pins.added.length + proposalDiff.diff.pins.removed.length + proposalDiff.diff.pins.changed.length} layout pin(s)
                    </li>
                  )}
                  {proposalDiff.diff.scenesChanged && <li>~ scenes changed</li>}
                </ul>
                <div className="flex gap-2">
                  <button
                    onClick={() => void applyProposalNow()}
                    className="flex-1 text-xs px-2.5 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center justify-center gap-1"
                    data-testid="proposal-apply"
                  >
                    <Check className="w-3.5 h-3.5" /> Apply
                  </button>
                  <button
                    onClick={rejectProposal}
                    className="flex-1 text-xs px-2.5 py-1.5 rounded-md border border-amber-300 text-amber-800 hover:bg-amber-100 flex items-center justify-center gap-1"
                    data-testid="proposal-reject"
                  >
                    <X className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="p-4 border-t border-slate-200">
            {jobRunning && job && (
              <div className="mb-3" role="status" aria-live="polite">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-slate-600">
                    {STAGE_LABELS[job.stage] ?? job.stage}
                  </span>
                  <button
                    onClick={() => void cancelGeneration()}
                    className="text-[11px] text-red-600 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 rounded-full transition-all"
                    style={{ width: `${((STAGE_ORDER.indexOf(job.stage) + 1) / STAGE_ORDER.length) * 100}%` }}
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {formatElapsed(job.startedAt)} elapsed
                  {job.error ? ` · ${job.error}` : ''}
                </p>
              </div>
            )}
            <button
              onClick={() => void startRefine()}
              className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning || !instruction.trim()}
            >
              <Sparkles className="w-4 h-4" /> Send instruction
            </button>
            {error && (
              <div className="mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
                {error}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
