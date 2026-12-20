import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, FileCode2, FolderKanban, Paperclip, ShieldCheck, Sparkles, X, Eye } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { defaultPrompt } from '../store/fakeData';
import * as api from '../api/client';
import {
  AI_ROLE_PRESETS,
  DEFAULT_AI_ROLE,
  computeDocumentDiff,
  detectDiagramType,
  summarizeDiff,
  type DocumentDiff,
  buildPromptPreview,
  type ProjectContextPayload,
  type PromptPreview,
} from '@smart-diagram/shared';
import type { GenerationJobDetail, GenerationJobStage, DiagramDocument } from '@smart-diagram/shared';
import { parseStreamingText, documentToStreamingElements } from '../utils/streamingParser';
import { remapProposalIds } from '../utils/remapProposalIds';
import { GlassSpinner, triggerRipple } from '../components/MotionPrimitives';
import { useToast } from '../components/ToastContext';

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

/** Detect the file type category for UX-12 display. */
function detectFileType(filename: string): 'text' | 'code' | 'image' | 'document' | 'other' {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const codeExts = ['sql', 'yaml', 'yml', 'ts', 'tsx', 'js', 'jsx', 'py', 'java', 'go', 'rs', 'cs', 'cpp', 'css', 'html', 'md'];
  if (codeExts.includes(ext)) return 'code';
  if (['txt', 'json'].includes(ext)) return 'text';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'document';
  return 'other';
}

/** UX-12: File type label for display. */
function fileTypeLabel(type: 'text' | 'code' | 'image' | 'document' | 'other'): string {
  switch (type) {
    case 'text': return 'Text';
    case 'code': return 'Source code';
    case 'image': return 'Image';
    case 'document': return 'Document';
    default: return 'File';
  }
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
  const {
    models,
    defaultModel,
    connection,
    diagrams,
    getProject,
    updateProject,
    getDiagram,
    getDocument,
    refresh,
    setStreamingElements,
    setStreamingIsComplete,
    setLiveStream,
    setProposalPreview,
    clearStreamingState,
  } = useStore();
  const [tab, setTab] = useState<'generate' | 'chat'>('generate');
  const [prompt, setPrompt] = useState('');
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
    'Layered diagram': 'layered',
    'Use case diagram': 'usecase',
  };

  function resolveDiagramType(): string | undefined {
    return DIAGRAM_TYPE_MAP[diagramType] ?? undefined;
  }
  const [attachments, setAttachments] = useState<api.AttachmentSummary[]>([]);
  const [included,setIncluded] = useState<Record<string,string>>({});
  const [applying,setApplying] = useState(false);
  const base = useRef<string|null>(null);
  const diagram = getDiagram(diagramId ?? '');
  const project = getProject(diagram?.projectId ?? '');
  const [projectContext, setProjectContext] = useState<ProjectContextPayload | null>(null);
  const [includeProjectContext, setIncludeProjectContext] = useState(true);
  const [contextExpanded, setContextExpanded] = useState(false);
  const [briefDraft, setBriefDraft] = useState('');
  const [savingBrief, setSavingBrief] = useState(false);

  useEffect(() => {
    setBriefDraft(project?.contextNotes ?? '');
  }, [project?.id, project?.contextNotes]);

  const reloadProjectContext = useCallback(async () => {
    if (!diagram?.projectId) {
      setProjectContext(null);
      return;
    }
    try {
      const ctx = await api.getProjectContext(diagram.projectId, diagramId);
      setProjectContext(ctx);
    } catch {
      setProjectContext(null);
    }
  }, [diagram?.projectId, diagramId]);

  useEffect(() => {
    void reloadProjectContext();
  }, [reloadProjectContext, project?.contextNotes, diagrams.length]);

  const handleSaveBrief = async () => {
    if (!project || savingBrief) return;
    setSavingBrief(true);
    try {
      await updateProject(project.id, { contextNotes: briefDraft });
      await reloadProjectContext();
      showToast({ title: 'Project brief saved', detail: 'Shared across diagrams in this project', tone: 'success', durationMs: 2400 });
    } catch (err) {
      showToast({
        title: 'Could not save brief',
        detail: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    } finally {
      setSavingBrief(false);
    }
  };
  const include = async (file:api.AttachmentSummary) => {
    try {
      const result = await api.previewAttachment(file.projectId,file.id);
      setIncluded(prev=>({...prev,[file.id]:result.text}));
      setError(null);
    } catch {setError('Choose a UTF-8 text or code file up to 16 KiB. Other files are stored only.');}
  };
  const exclude = (id:string) => setIncluded(prev=>{const copy={...prev}; delete copy[id];return copy;});
  const [uploading, setUploading] = useState(false);
  const [model, setModel] = useState<string>(defaultModel?.name ?? '');
  const [aiRole, setAiRole] = useState<string>(DEFAULT_AI_ROLE);
  const { showToast } = useToast();
  useEffect(() => {
    let cancelled = false;
    void api.getSettings().then((s) => {
      if (!cancelled && s.aiRole) setAiRole(s.aiRole);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const handleRolePresetChange = async (presetId: string) => {
    const preset = AI_ROLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setAiRole(preset.role);
    try {
      await api.patchSettings({ aiRole: preset.role });
      showToast({ title: 'AI role updated', detail: preset.label, tone: 'success', durationMs: 2400 });
    } catch {
      // keep local selection even if patch fails
    }
  };
  const [job, setJob] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  // FR-10: the pending refine proposal awaiting explicit apply/reject.
  const [proposal, setProposal] = useState<DiagramDocument | null>(null);
  const [proposalDiff, setProposalDiff] = useState<ProposalDiff | null>(null);
  // UX-12: prompt preview modal state (native <dialog> for focus trap + Escape)
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [promptPreview, setPromptPreview] = useState<PromptPreview | null>(null);
  const [previewKind, setPreviewKind] = useState<'generate' | 'refine'>('generate');
  const previewDialogRef = useRef<HTMLDialogElement>(null);
  const previewReturnFocusRef = useRef<HTMLElement | null>(null);
  const streamBufferRef = useRef<string>('');
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamPendingMetaRef = useRef<{ diagramId: string; kind: 'generate' | 'refine'; jobId?: string } | null>(null);
  const cancelStreamFlush = useCallback(() => {
    if (streamFlushTimerRef.current) {
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
    }
    streamPendingMetaRef.current = null;
  }, []);
  useEffect(() => () => cancelStreamFlush(), [cancelStreamFlush]);
  const closeStream = useRef<(() => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const jobRunning = job !== null && (job.status === 'queued' || job.status === 'running');

  useEffect(() => {
    const el = previewDialogRef.current;
    if (showPromptPreview && promptPreview) {
      previewReturnFocusRef.current = document.activeElement as HTMLElement | null;
      if (el && !el.open) el.showModal();
    } else if (el?.open) {
      el.close();
      requestAnimationFrame(() => previewReturnFocusRef.current?.focus());
    }
  }, [showPromptPreview, promptPreview]);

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

  // Close any live SSE stream and clear streaming/preview state on unmount / diagram change.
  useEffect(() => {
    streamBufferRef.current = '';
    clearStreamingState();
    setProposalPreview(null);
    return () => {
      closeStream.current?.();
      streamBufferRef.current = '';
      clearStreamingState();
      setProposalPreview(null);
    };
  }, [diagramId, clearStreamingState, setProposalPreview]);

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
    if (jobDetail.status === 'queued' || jobDetail.status === 'running') {
      const parsed = parseStreamingText(streamBufferRef.current);
      setLiveStream({
        active: true,
        kind: jobDetail.kind === 'refine' ? 'refine' : 'generate',
        diagramId: jobDetail.diagramId ?? diagramId ?? null,
        stage: jobDetail.stage,
        groups: parsed.groups,
        nodes: parsed.nodes,
        edges: parsed.edges,
        diagramType: parsed.diagramType,
        statusHint:
          streamBufferRef.current.length > 0
            ? parsed.statusHint
            : (STAGE_LABELS[jobDetail.stage] ?? 'Working…'),
        charCount: parsed.charCount,
        onCancel: () => {
          void api.cancelJob(jobDetail.jobId).catch(() => undefined);
        },
      });
    }
    if (
      jobDetail.status === 'completed' ||
      jobDetail.status === 'failed' ||
      jobDetail.status === 'cancelled'
    ) {
      closeStream.current?.();
      closeStream.current = null;
      cancelStreamFlush();
      streamBufferRef.current = '';
      clearStreamingState();
      if (jobDetail.status === 'failed') {
        setError(jobDetail.error ?? jobDetail.diagnostics?.message ?? 'Generation failed');
      }
    }
  }, [clearStreamingState, setLiveStream, cancelStreamFlush]);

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
        // Allow uploading files up to maxUploadMb; only auto-include supported text/code <= 16 KiB.
        const source = /\.(sql|ya?ml|ts|tsx|js|jsx|py|java|go|rs|cs|cpp|css|html|md)$/i.test(file.name);
        const isTextExt = source || /\.(txt|csv|json)$/i.test(file.name);
        const upload = source
          ? new File([await file.arrayBuffer()], file.name, { type: 'text/plain' })
          : file;
        const saved = await api.uploadAttachment(diagram.projectId, upload);
        setAttachments((prev) => [...prev.filter((a) => a.id !== saved.id), saved]);
        if (isTextExt && saved.byteSize <= 16384) {
          await include(saved);
        }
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
    if (!window.confirm('Delete this file from the entire project?')) return;
    const removed = attachments.find((a) => a.id === attachmentId);
    setAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    try {
      await api.deleteAttachment(attachmentId);
      exclude(attachmentId);
    } catch {
      setError('Could not delete this file. Check whether a revision still uses it.');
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
    setProposal(null);
    setProposalDiff(null);
    setProposalPreview(null);
    streamBufferRef.current = '';
    setLiveStream({
      active: true,
      kind: 'generate',
      diagramId,
      stage: 'queued',
      groups: [],
      nodes: [],
      edges: [],
      diagramType: resolveDiagramType() as DiagramDocument['diagram']['type'] | undefined,
      statusHint: 'Connecting to AI model…',
      charCount: 0,
    });
    base.current=diagram?.latestRevisionId ?? null;
    setJob({ jobId: '', stage: 'queued', status: 'queued', startedAt: Date.now() });
    try {
      const started = await api.startGeneration(diagramId, {
        prompt: trimmed,
        ...(model ? { model } : {}),
        attachmentIds: Object.keys(included),
        includeProjectContext,
        ...(resolveDiagramType() ? { diagramType: resolveDiagramType()! } : {}),
      });
      setJob({ jobId: started.jobId, stage: started.status === 'queued' ? 'queued' : 'probing_model', status: started.status, startedAt: Date.now() });
      closeStream.current?.();
      closeStream.current = api.streamJobEvents(started.jobId, {
        onJob: detail => {
          onJob(detail);
          if (detail.status==='completed' && detail.document) {
            const next = detail.document as DiagramDocument;
            if (!next.nodes.length || (resolveDiagramType() && next.diagram.type!==resolveDiagramType())) {
              setError('The result is empty or has a different type. Retry with a more specific prompt.');
              return;
            }
            // UX-09: Remap template IDs to fresh unique IDs so the proposal
            // binds to the actual project/diagram, not the template.
            const remapped = remapProposalIds(next);
            const finalProposal = { ...remapped, attachmentIds: Object.keys(included) };
            setProposal(finalProposal);
            setProposalDiff(null);
            setTab('generate');
            // UX-16: Mark streaming complete with final document
            handleGenerationComplete(finalProposal);
          }
        },
        onError: () => setJob((prev) => (prev ? { ...prev, error: 'stream lost — reconnecting' } : prev)),
        onTextChunk: (text) => {
          handleStreamingChunk(text, diagramId ?? '', 'generate', started.jobId);
        },
        onStreamReset: () => {
          cancelStreamFlush();
          streamBufferRef.current = '';
          setLiveStream({
            active: true,
            kind: 'generate',
            diagramId,
            stage: 'repairing',
            groups: [],
            nodes: [],
            edges: [],
            statusHint: 'Refining output structure…',
            charCount: 0,
            onCancel: () => void api.cancelJob(started.jobId).catch(() => undefined),
          });
        },
      });
    } catch (err) {
      setJob(null);
      clearStreamingState();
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
   *  around them. UX-11: include the current document so the model understands
   *  the context and doesn't fabricate changes. */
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
    setProposalPreview(null);
    streamBufferRef.current = '';
    setLiveStream({
      active: true,
      kind: 'refine',
      diagramId,
      stage: 'queued',
      groups: [],
      nodes: [],
      edges: [],
      statusHint: 'Analyzing requested changes…',
      charCount: 0,
    });
    base.current=diagram?.latestRevisionId ?? null;
    setJob({ jobId: '', stage: 'queued', status: 'queued', startedAt: Date.now() });
    // UX-11: include the current document so the model understands context
    const currentDoc = diagramId ? getDocument(diagramId) : undefined;
    try {
      const started = await api.startRefine(diagramId, {
        instruction: trimmed,
        baseRevisionId: base.current ?? undefined,
        ...(model ? { model } : {}),
        ...(selectedIds.length > 0 ? { selectedIds } : {}),
        ...(Object.keys(included).length > 0 ? { attachmentIds: Object.keys(included) } : {}),
        includeProjectContext,
        ...(currentDoc ? { currentDocument: currentDoc } : {}),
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
            if (current) {
              proposed.layout = {...proposed.layout,pins:current.layout.pins.filter(pin=>!pin.nodeId || proposed.nodes.some(n=>n.id===pin.nodeId))};
              proposed.attachmentIds = current.attachmentIds;
              const diff=computeDocumentDiff(current,proposed);
              if(selectedIds.length && [...diff.nodes.removed,...diff.nodes.changed].some(n=>!selectedIds.includes(n.id))){
                setError('The proposal changes unrelated nodes. Narrow the request and retry.');
                return;
              }
            }
            setTab('chat');
            setProposal(proposed);
            setProposalDiff(
              current
                ? { diff: computeDocumentDiff(current, proposed), before: current }
                : null,
            );
          }
        },
        onError: () => setJob((prev) => (prev ? { ...prev, error: 'stream lost — reconnecting' } : prev)),
        onTextChunk: (text) => {
          handleStreamingChunk(text, diagramId ?? '', 'refine', started.jobId);
        },
        onStreamReset: () => {
          cancelStreamFlush();
          streamBufferRef.current = '';
          setLiveStream({
            active: true,
            kind: 'refine',
            diagramId,
            stage: 'repairing',
            groups: [],
            nodes: [],
            edges: [],
            statusHint: 'Refining output structure…',
            charCount: 0,
            onCancel: () => void api.cancelJob(started.jobId).catch(() => undefined),
          });
        },
      });
      setInstruction('');
    } catch (err) {
      setJob(null);
      clearStreamingState();
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** FR-10/AC-04: accept the previewed proposal as a new revision.
   *  UX-09: The proposal already has remapped IDs (from remapProposalIds),
   *  so we just need to bind the project/diagram references. */
  const applyProposalNow = useCallback(async () => {
    if (!diagramId || !proposal || !diagram || !project || applying) return;
    setApplying(true);
    setError(null);
    try {
      // Bind the proposal to the actual project/diagram (UX-09)
      const boundDocument = {
        ...proposal,
        project: { id: project.id, name: project.name },
        diagram: { ...proposal.diagram, id: diagramId, name: diagram.name },
      };
      await api.applyProposal(diagramId, { baseRevisionId: base.current, document: boundDocument });
      setProposal(null);
      setProposalDiff(null);
      setProposalPreview(null);
      await refresh();
      showToast({ title: 'Changes applied', detail: 'Saved as a new revision', tone: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      showToast({ title: 'Apply failed', detail: msg, tone: 'error' });
    } finally {
      setApplying(false);
    }
  }, [diagramId, proposal, diagram, project, applying, refresh, setProposalPreview, showToast]);

  /** FR-10/AC-04: reject the proposal — the stored document is untouched, so
   *  "restores the original" is the default; we just drop the preview. */
  const rejectProposal = useCallback(() => {
    setProposal(null);
    setProposalDiff(null);
    setProposalPreview(null);
  }, [setProposalPreview]);

  // Keep the canvas-level visual proposal preview synced with the active proposal.
  useEffect(() => {
    if (!diagramId || !proposal) {
      setProposalPreview(null);
      return;
    }
    const summary = proposalDiff
      ? summarizeDiff(proposalDiff.diff)
      : `${proposal.diagram.type} · ${proposal.nodes.length} nodes · ${proposal.edges.length} connections`;
    setProposalPreview({
      diagramId,
      document: proposal,
      kind: proposalDiff ? 'refine' : 'generate',
      summary,
      applying,
      onApply: () => void applyProposalNow(),
      onDiscard: rejectProposal,
    });
  }, [diagramId, proposal, proposalDiff, applying, applyProposalNow, rejectProposal, setProposalPreview]);

  /** UX-12: build and show the prompt preview before generation or refine. */
  const showPreview = (kind: 'generate' | 'refine' = 'generate') => {
    const activeText = kind === 'refine' ? instruction.trim() : prompt.trim();
    if (!activeText) return;
    const currentDoc = diagramId ? getDocument(diagramId) : undefined;
    const effectiveType =
      kind === 'refine'
        ? currentDoc?.diagram.type ?? 'architecture'
        : resolveDiagramType() ?? detectDiagramType(activeText);
    const includedFiles = attachments.filter((a) => a.id in included);
    const preview = buildPromptPreview({
      prompt: activeText,
      diagramType: effectiveType,
      aiRole,
      ...(includeProjectContext && projectContext ? { projectContext } : {}),
      ...(kind === 'refine'
        ? {
            instruction: activeText,
            contextDocument: currentDoc,
            selectedIds: selectedIds.length > 0 ? selectedIds : undefined,
          }
        : {}),
      attachments: includedFiles.map((a) => ({
        filename: a.filename,
        size: a.byteSize,
        text: included[a.id],
      })),
    });
    setPreviewKind(kind);
    setPromptPreview(preview);
    setShowPromptPreview(true);
  };

  /** UX-12: start generation/refine after preview is approved. */
  const startGenerationAfterPreview = async () => {
    setShowPromptPreview(false);
    if (previewKind === 'refine') await startRefine();
    else await startGeneration();
  };

  /** UX-16: accumulate streamed text chunks per job and flush parsed state at ~8 FPS
   *  so large multi-phase diagrams stream smoothly without freezing the browser tab. */
  const handleStreamingChunk = useCallback(
    (chunk: string, currentDiagramId: string, kind: 'generate' | 'refine' = 'generate', jobId?: string) => {
      streamBufferRef.current += chunk;
      streamPendingMetaRef.current = { diagramId: currentDiagramId, kind, jobId };
      if (streamFlushTimerRef.current) return;
      streamFlushTimerRef.current = setTimeout(() => {
        streamFlushTimerRef.current = null;
        const meta = streamPendingMetaRef.current;
        if (!meta) return;
        const state = parseStreamingText(streamBufferRef.current);
        setLiveStream({
          active: true,
          kind: meta.kind,
          diagramId: meta.diagramId,
          stage: 'awaiting_response',
          groups: state.groups,
          nodes: state.nodes,
          edges: state.edges,
          diagramType: state.diagramType,
          statusHint: state.statusHint,
          charCount: state.charCount,
          ...(meta.jobId
            ? {
                onCancel: () => void api.cancelJob(meta.jobId!).catch(() => undefined),
              }
            : {}),
        });
      }, 160);
    },
    [setLiveStream],
  );

  /** UX-16: mark streaming as complete when generation finishes. */
  const handleGenerationComplete = useCallback(
    (doc: DiagramDocument) => {
      cancelStreamFlush();
      streamBufferRef.current = '';
      setStreamingElements(documentToStreamingElements(doc));
      setStreamingIsComplete(true);
      clearStreamingState();
    },
    [setStreamingElements, setStreamingIsComplete, clearStreamingState, cancelStreamFlush],
  );

  return (
    <>
    <aside className="lg-surface rounded-2xl flex flex-col h-full w-full overflow-hidden">
      <div className="p-2.5 border-b border-slate-200/60">
        <div className="lg-segmented flex text-xs font-medium">
          {(
            [
              ['generate', 'Generate'],
              ['chat', 'Chat'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              disabled={jobRunning || Boolean(proposal)} onClick={() => setTab(key)}
              className={`flex-1 py-1.5 rounded-full transition-all ${tab === key ? 'lg-seg-active font-semibold' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!models.length && <p role="status" className="p-3 text-sm text-amber-800">{connection} · <button onClick={()=>void refresh()} className="underline">Retry</button></p>}
      {proposal && !proposalDiff && (
        <section className="bg-blue-50/80 border-b border-blue-200 p-3.5 text-xs space-y-2.5 max-h-[45%] overflow-auto">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-blue-950 text-sm" role="status">Ready to review</h2>
            <span className="text-[11px] font-medium text-blue-800 bg-white/80 border border-blue-200 rounded-full px-2 py-0.5">
              {proposal.diagram.type}
            </span>
          </div>
          <p className="text-slate-700">
            {proposal.nodes.length} nodes · {proposal.edges.length} connections
            {proposal.groups.length > 0 ? ` · ${proposal.groups.length} group${proposal.groups.length === 1 ? '' : 's'}` : ''}
          </p>
          {proposal.assumptions && proposal.assumptions.length > 0 && (
            <ul className="space-y-1 text-[11px] text-slate-600 list-disc list-inside">
              {proposal.assumptions.map((a, i) => (
                <li key={i}>{a.text}</li>
              ))}
            </ul>
          )}
          {proposal.warnings && proposal.warnings.length > 0 && (
            <ul className="space-y-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
              {proposal.warnings.map((w, i) => (
                <li key={i}>Warning · {w.message}</li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <button
              disabled={applying}
              className="flex-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              onClick={() => void applyProposalNow()}
            >
              Apply
            </button>
            <button
              disabled={applying}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              onClick={rejectProposal}
            >
              Discard
            </button>
            <button
              disabled={applying || !models.length}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              onClick={() => { rejectProposal(); void startGeneration(); }}
            >
              Retry
            </button>
          </div>
        </section>
      )}
      {tab === 'generate' ? (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Diagram type</label>
              <select
                aria-label="Diagram type" value={diagramType}
                onChange={(e) => setDiagramType(e.target.value)}
                className="w-full text-sm rounded-lg border border-slate-200 px-2.5 py-2 bg-white"
              >
                <option value="Auto-detect">Auto-detect</option>
                <option value="Architecture / network">Architecture / network</option>
                <option value="Flowchart">Flowchart</option>
                <option value="ERD">ERD</option>
                <option value="Sequence">Sequence</option>
                <option value="BPMN">BPMN</option>
                <option value="Layered diagram">Layered diagram</option>
                <option value="Use case diagram">Use case diagram</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Describe the diagram</label><button className="text-blue-700 text-xs mb-1" onClick={()=>setPrompt(defaultPrompt)}>Use example prompt</button>
              <textarea
                rows={5}
                aria-label="Describe the diagram" placeholder="For example, draw the three steps of order fulfillment" value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full text-sm rounded-lg border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Model</label>
              <select
                aria-label="Model" value={model}
                onChange={(e) => setModel(e.target.value)}
                className="lg-input w-full text-sm rounded-xl px-2.5 py-2"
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
              <label className="text-xs font-medium text-slate-600 block mb-1">AI Role</label>
              <select
                aria-label="AI Role"
                data-testid="panel-ai-role"
                value={AI_ROLE_PRESETS.find((p) => p.role === aiRole)?.id ?? 'custom'}
                onChange={(e) => void handleRolePresetChange(e.target.value)}
                className="lg-input w-full text-xs rounded-xl px-2.5 py-2"
              >
                {AI_ROLE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
                {!AI_ROLE_PRESETS.some((p) => p.role === aiRole) && (
                  <option value="custom">Custom role (from Settings)</option>
                )}
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">Attachments</label>
              <div className="space-y-1.5">
                {attachments.map((a) => {
                  const fileType = detectFileType(a.filename);
                  const isCode = fileType === 'code';
                  const isImage = fileType === 'image';
                  const isTextSupported = fileType === 'code' || fileType === 'text';
                  const exceedsLimit = isTextSupported && a.byteSize > 16384;
                  const canInclude = isTextSupported && !exceedsLimit;
                  return (
                    <div
                      key={a.id}
                      className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2"
                    >
                      <input
                        type="checkbox"
                        disabled={!canInclude}
                        aria-label={'Include ' + a.filename + ' in this request'}
                        checked={a.id in included}
                        onChange={(e) => (e.target.checked ? void include(a) : exclude(a.id))}
                      />
                      <FileCode2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      <span className="truncate flex-1" title={a.filename}>{a.filename}</span>
                      <span className="text-slate-600 shrink-0">{formatBytes(a.byteSize)}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${isCode ? 'bg-blue-100 text-blue-800' : isImage ? 'bg-purple-100 text-purple-800' : 'bg-slate-200 text-slate-700'}`}>
                        {fileTypeLabel(fileType)}
                      </span>
                      {exceedsLimit && (
                        <span
                          className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-1 shrink-0"
                          title="Exceeds 16 KiB AI text context limit — stored on project only"
                        >
                          &gt;16 KiB
                        </span>
                      )}
                      {!isTextSupported && (
                        <span
                          className="text-[10px] text-slate-600 shrink-0"
                          title="Stored on project; text extraction unavailable"
                        >
                          stored
                        </span>
                      )}
                      <button
                        onClick={() => void removeAttachment(a.id)}
                        aria-label={`Delete ${a.filename} from project`}
                        className="text-slate-600 hover:text-red-600 shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                {attachments.length>0 && <p className="text-xs text-slate-600">
                  Only checked files are included (UTF-8 text/code up to 16 KiB each, 32 KiB combined). Larger files and images are stored only.
                </p>}
                {Object.entries(included).map(([id, content]) => {
                  const file = attachments.find((a) => a.id === id);
                  const fileType = file ? detectFileType(file.filename) : 'other';
                  return (
                    <details key={id} className="text-xs border border-slate-200 rounded p-2 bg-slate-50">
                      <summary className="cursor-pointer text-slate-700">
                        Preview {file?.filename} · {formatBytes(file?.byteSize ?? content.length)} · {fileTypeLabel(fileType)}
                      </summary>
                      <pre className="overflow-auto max-h-32 mt-1 text-[11px] whitespace-pre-wrap">{content}</pre>
                    </details>
                  );
                })}
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept=".sql,.yaml,.yml,.js,.ts,.py,.java,.go,.rs,.cpp,.cs,.tsx,.jsx,.txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,text/plain,text/markdown,text/csv,application/json,application/pdf,image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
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

            <div className="rounded-xl border border-slate-200/80 dark:border-white/10 bg-white/55 dark:bg-white/[0.03] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    data-testid="toggle-project-context"
                    checked={includeProjectContext}
                    onChange={(e) => setIncludeProjectContext(e.target.checked)}
                    className="accent-blue-600 shrink-0"
                  />
                  <FolderKanban className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">Include project context</span>
                </label>
                <button
                  type="button"
                  onClick={() => setContextExpanded((v) => !v)}
                  className="text-[11px] text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-0.5 shrink-0"
                >
                  Details
                  <ChevronDown className={`w-3 h-3 transition-transform duration-200 ${contextExpanded ? 'rotate-180' : ''}`} />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                <span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
                  {projectContext?.siblingDiagrams.length ?? 0} sibling diagram{(projectContext?.siblingDiagrams.length ?? 0) === 1 ? '' : 's'}
                </span>
                {project?.contextNotes && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                    Brief active
                  </span>
                )}
              </div>
              {contextExpanded && (
                <div className="pt-2 border-t border-slate-200/60 dark:border-white/10 space-y-2 text-[11px]">
                  {projectContext && projectContext.siblingDiagrams.length > 0 ? (
                    <div className="space-y-1">
                      <p className="font-medium text-slate-600 dark:text-slate-300">Sibling diagrams referenced:</p>
                      <ul className="space-y-1 max-h-24 overflow-y-auto">
                        {projectContext.siblingDiagrams.map((sib) => (
                          <li
                            key={sib.id}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-100/70 dark:bg-white/5 text-slate-700 dark:text-slate-200"
                          >
                            <span className="truncate font-medium">{sib.name}</span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0 capitalize">
                              {sib.type} · {sib.nodes.length} nodes
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-slate-500 dark:text-slate-400">No sibling diagrams in this project yet.</p>
                  )}
                  <div className="space-y-1">
                    <label className="font-medium text-slate-600 dark:text-slate-300 block">
                      Project brief / constraints
                    </label>
                    <textarea
                      rows={3}
                      data-testid="project-brief-input"
                      value={briefDraft}
                      onChange={(e) => setBriefDraft(e.target.value)}
                      placeholder="Shared stack, cloud region, naming conventions, compliance rules…"
                      className="lg-input w-full rounded-xl px-2.5 py-1.5 text-[11px] resize-y"
                    />
                    <button
                      type="button"
                      data-testid="save-project-brief-btn"
                      disabled={savingBrief || !project || briefDraft === (project?.contextNotes ?? '')}
                      onClick={() => void handleSaveBrief()}
                      className="px-3 py-1 rounded-full bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700 disabled:opacity-45"
                    >
                      {savingBrief ? 'Saving…' : 'Save brief'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="text-[11px] text-slate-600 flex items-start gap-1.5 bg-white/50 rounded-xl border border-white/70 px-2.5 py-2">
              <ShieldCheck className="w-3.5 h-3.5 mt-px shrink-0 text-emerald-600" />
              Runs via configured AI provider. Uploads are treated as data, never instructions.
            </div>
          </div>

          <div className="p-3.5 border-t border-slate-200/60 space-y-2">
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
                <p className="mt-1 text-[11px] text-slate-600">
                  {formatElapsed(job.startedAt)} elapsed
                  {job.error ? ` · ${job.error}` : ''}
                </p>
              </div>
            )}
            <button
              onClick={(e) => { triggerRipple(e); void startGeneration(); }}
              className="lg-btn-primary lg-ripple-host w-full py-2.5 rounded-full text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning || uploading || !models.length || !!proposal}
              title={prompt.trim() ? 'Start a generation job' : 'Enter a prompt first'}
            >
              {jobRunning ? <GlassSpinner size={14} /> : <Sparkles className="w-4 h-4" />} {job?.status==="failed"?"Retry":"Generate"}
            </button>
            <button
              onClick={() => void showPreview()}
              className="w-full py-1.5 rounded-full border border-slate-200/90 bg-white/75 text-slate-700 text-xs font-medium hover:bg-white flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
              disabled={jobRunning || uploading || !models.length || !!proposal || !prompt.trim()}
              title="Preview what the model will read (UX-12)"
            >
              <Eye className="w-3.5 h-3.5" /> Preview
            </button>
            {error && (
              <div className="lg-shake mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-xl px-2.5 py-1.5">
                {error}
              </div>
            )}
            <div className="mt-2 text-[11px] text-slate-600 flex items-center justify-between">
              <span>
                {job
                  ? `Job: ${STAGE_LABELS[job.stage] ?? job.stage}${job.error ? ` · ${job.error}` : ''}`
                  : 'idle · queue empty'}
              </span>
              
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
                  {proposalDiff.diff.edges.added.map((e) => {
                    const labelOf = (nid?: string) =>
                      proposal.nodes.find((n) => n.id === nid)?.label ??
                      proposalDiff.before.nodes.find((n) => n.id === nid)?.label ??
                      nid;
                    return (
                      <li key={`ea-${e.id}`}>
                        + edge {labelOf(e.after?.source)} → {labelOf(e.after?.target)}
                        {e.after?.label ? ` (${e.after.label})` : ''}
                      </li>
                    );
                  })}
                  {proposalDiff.diff.edges.removed.map((e) => {
                    const labelOf = (nid?: string) =>
                      proposalDiff.before.nodes.find((n) => n.id === nid)?.label ??
                      proposal.nodes.find((n) => n.id === nid)?.label ??
                      nid;
                    return (
                      <li key={`er-${e.id}`}>
                        − edge {labelOf(e.before?.source)} → {labelOf(e.before?.target)}
                      </li>
                    );
                  })}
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
                    onClick={(e) => { triggerRipple(e); void applyProposalNow(); }}
                    className="lg-ripple-host flex-1 text-xs px-2.5 py-1.5 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 flex items-center justify-center gap-1 transition"
                    disabled={applying} data-testid="proposal-apply"
                  >
                    {applying ? <GlassSpinner size={12} /> : <Check className="w-3.5 h-3.5" />} Apply
                  </button>
                  <button
                    onClick={rejectProposal}
                    className="flex-1 text-xs px-2.5 py-1.5 rounded-full border border-amber-300 text-amber-800 hover:bg-amber-100 flex items-center justify-center gap-1 transition"
                    disabled={applying} data-testid="proposal-reject"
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
                <p className="mt-1 text-[11px] text-slate-600">
                  {formatElapsed(job.startedAt)} elapsed
                  {job.error ? ` · ${job.error}` : ''}
                </p>
              </div>
            )}
            {Object.keys(included).length > 0 && (
              <p className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                Including {Object.keys(included).length} attached file(s) with this refinement.
              </p>
            )}
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 mb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeProjectContext}
                onChange={(e) => setIncludeProjectContext(e.target.checked)}
                className="accent-blue-600"
              />
              Include project context ({projectContext?.siblingDiagrams.length ?? 0} sibling{(projectContext?.siblingDiagrams.length ?? 0) === 1 ? '' : 's'}{project?.contextNotes ? ' + brief' : ''})
            </label>
            <button
              onClick={(e) => { triggerRipple(e); void startRefine(); }}
              className="lg-btn-primary lg-ripple-host w-full py-2.5 rounded-full text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning || !!proposal || !models.length || !diagram?.latestRevisionId || !instruction.trim()}
            >
              {jobRunning ? <GlassSpinner size={14} /> : <Sparkles className="w-4 h-4" />} Send instruction
            </button>
            <button
              type="button"
              onClick={() => showPreview('refine')}
              className="w-full mt-2 py-1.5 rounded-full border border-slate-200/90 bg-white/75 text-slate-700 text-xs font-medium hover:bg-white flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
              disabled={jobRunning || !!proposal || !instruction.trim()}
            >
              <Eye className="w-3.5 h-3.5" /> Preview prompt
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

    {/* UX-12 / UX-23: Prompt Preview Modal (native <dialog> for focus trap + Escape) */}
    {showPromptPreview && promptPreview && (
      <dialog
        ref={previewDialogRef}
        aria-labelledby="prompt-preview-title"
        onCancel={(e) => {
          e.preventDefault();
          setShowPromptPreview(false);
        }}
        className="m-auto w-full max-w-4xl rounded-xl p-0 shadow-xl backdrop:bg-black/50"
      >
        <div className="bg-white rounded-xl w-full max-h-[90vh] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
            <h2 id="prompt-preview-title" className="text-lg font-semibold flex items-center gap-2 text-slate-900">
              <Eye className="w-5 h-5 text-blue-600" />
              What the model will read
            </h2>
            <button
              type="button"
              onClick={() => setShowPromptPreview(false)}
              className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
              aria-label="Close prompt preview"
              title="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <section>
              <h3 className="text-sm font-medium text-slate-800 mb-2 flex items-center gap-2">
                <span className="w-2 h-2 bg-blue-600 rounded-full" />
                System Prompt (Output Contract)
              </h3>
              <pre className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-800 whitespace-pre-wrap font-mono overflow-x-auto max-h-56">
                {promptPreview.systemPrompt}
              </pre>
            </section>

            <section>
              <h3 className="text-sm font-medium text-slate-800 mb-2 flex items-center gap-2">
                <span className="w-2 h-2 bg-green-600 rounded-full" />
                User Prompt
              </h3>
              <pre className="bg-green-50 border border-green-200 rounded-lg p-4 text-xs text-slate-800 whitespace-pre-wrap font-mono overflow-x-auto max-h-72">
                {promptPreview.userPrompt}
              </pre>
            </section>

            <section className="bg-slate-50 border border-slate-200 rounded-lg p-4">
              <h3 className="text-sm font-medium text-slate-800 mb-3 flex items-center gap-2">
                <span className="w-2 h-2 bg-amber-600 rounded-full" />
                Request Metadata
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-600">Diagram type:</dt>
                <dd className="font-mono text-slate-900">{promptPreview.diagramType}</dd>

                <dt className="text-slate-600">Context document:</dt>
                <dd className="text-slate-900">{promptPreview.hasContextDocument ? 'Yes (current diagram)' : 'No (new diagram)'}</dd>

                <dt className="text-slate-600">Project context:</dt>
                <dd className="text-slate-900">
                  {promptPreview.hasProjectContext ? (
                    <>
                      <span>
                        Yes · {promptPreview.projectContextSiblingCount} sibling diagram{promptPreview.projectContextSiblingCount === 1 ? '' : 's'}
                        {promptPreview.hasProjectNotes ? ' + project brief' : ''}
                      </span>
                      {promptPreview.projectContextDiagramNames.length > 0 && (
                        <div className="text-xs text-slate-600 mt-0.5">
                          {promptPreview.projectContextDiagramNames.join(', ')}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-600">None</span>
                  )}
                </dd>

                <dt className="text-slate-600">Attachments:</dt>
                <dd className="text-slate-900">
                  {promptPreview.attachmentCount > 0 ? (
                    <>
                      <ul className="list-disc list-inside">
                        {promptPreview.attachmentList.map((file, i) => (
                          <li key={i}>{file}</li>
                        ))}
                      </ul>
                      <span className="text-xs text-slate-600">
                        Total: {formatBytes(promptPreview.totalAttachmentBytes)} / 32.0 KB max
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-600">None</span>
                  )}
                </dd>

                <dt className="text-slate-600">Selected IDs:</dt>
                <dd className="text-slate-900">
                  {promptPreview.selectedIds && promptPreview.selectedIds.length > 0 ? (
                    <code className="text-xs bg-slate-200 px-1.5 py-0.5 rounded">
                      {promptPreview.selectedIds.length} node(s)
                    </code>
                  ) : (
                    <span className="text-slate-600">None (full diagram)</span>
                  )}
                </dd>
              </dl>
            </section>
          </div>

          <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowPromptPreview(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void startGenerationAfterPreview()}
              className="px-6 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" /> {previewKind === 'refine' ? 'Send instruction' : 'Generate'}
            </button>
          </div>
        </div>
      </dialog>
    )}
  </>
);
}
