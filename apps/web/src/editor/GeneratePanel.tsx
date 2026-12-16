import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, FileCode2, Paperclip, ShieldCheck, Sparkles, X, Eye } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { defaultPrompt } from '../store/fakeData';
import * as api from '../api/client';
import { computeDocumentDiff, summarizeDiff, type DocumentDiff, buildPromptPreview, type PromptPreview } from '@smart-diagram/shared';
import type { GenerationJobDetail, GenerationJobStage, DiagramDocument } from '@smart-diagram/shared';
import { randomUUID } from 'crypto';
import { parseStreamingText, documentToStreamingElements } from '../utils/streamingParser';

/** Remap a model-generated document's node/edge IDs to fresh unique IDs so the
 *  proposal binds to the real project/diagram and doesn't carry template ids. */
function remapProposalIds(doc: DiagramDocument): DiagramDocument {
  const nodeMap = new Map<string, string>();
  const edgeMap = new Map<string, string>();
  const nodes = doc.nodes.map(n => {
    const id = randomUUID();
    nodeMap.set(n.id, id);
    return { ...n, id };
  });
  const edges = doc.edges.map(e => {
    const id = randomUUID();
    edgeMap.set(e.id, id);
    return { ...e, id, source: nodeMap.get(e.source) ?? e.source, target: nodeMap.get(e.target) ?? e.target };
  });
  const groups = doc.groups?.map(g => {
    const id = randomUUID();
    nodeMap.set(g.id, id);
    return { ...g, id };
  }) ?? [];
  const pins = doc.layout.pins.map(p => ({
    ...p,
    nodeId: nodeMap.get(p.nodeId ?? '') ?? p.nodeId ?? '',
  }));
  return {
    ...doc,
    nodes,
    edges,
    groups,
    layout: { ...doc.layout, pins },
  };
}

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
  const { models, defaultModel, connection, getProject, getDiagram, getDocument, refresh, setStreamingElements, setStreamingCursorPosition, setStreamingIsComplete, setStreamingDiagramId, clearStreamingState } = useStore();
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
  const [job, setJob] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  // FR-10: the pending refine proposal awaiting explicit apply/reject.
  const [proposal, setProposal] = useState<DiagramDocument | null>(null);
  const [proposalDiff, setProposalDiff] = useState<ProposalDiff | null>(null);
  // UX-12: prompt preview modal state
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [promptPreview, setPromptPreview] = useState<PromptPreview | null>(null);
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
        // Source code is imported as inert UTF-8 text. Keep the server MIME allowlist intact.
        const source = /\.(sql|ya?ml|ts|tsx|js|jsx|py|java|go|rs|cs|cpp|css|html|md)$/i.test(file.name);
        if(source && file.size > 16384) throw new Error('Select a code excerpt up to 16 KiB.');
        const upload = source ? new File([new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())],file.name,{type:'text/plain'}) : file;
        const saved = await api.uploadAttachment(diagram.projectId, upload);
        await include(saved);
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
    base.current=diagram?.latestRevisionId ?? null;
    setJob({ jobId: '', stage: 'queued', status: 'queued', startedAt: Date.now() });
    try {
      const started = await api.startGeneration(diagramId, {
        prompt: trimmed,
        ...(model ? { model } : {}),
        attachmentIds: Object.keys(included),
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
            const proposal = remapProposalIds(next);
            setProposal({...proposal,attachmentIds:Object.keys(included)});
            setTab('generate');
            // UX-16: Mark streaming complete with final document
            handleGenerationComplete(proposal);
          }
        },
        onError: () => setJob((prev) => (prev ? { ...prev, error: 'stream lost — reconnecting' } : prev)),
        onTextChunk: (text) => {
          // UX-16: Stream text chunks to parser for live preview
          handleStreamingChunk(text, diagramId ?? '');
        },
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
      });
      setInstruction('');
    } catch (err) {
      setJob(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** FR-10/AC-04: accept the previewed proposal as a new revision.
   *  UX-09: The proposal already has remapped IDs (from remapProposalIds),
   *  so we just need to bind the project/diagram references. */
  const applyProposalNow = async () => {
    if (!diagramId || !proposal || !diagram || !project || applying) return;
    if (!proposalDiff && base.current && !window.confirm('Replace this diagram with the reviewed result? The current revision will be retained.')) return;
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

  /** UX-12: build and show the prompt preview before generation. */
  const showPreview = () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    const diagramType = resolveDiagramType() ?? 'architecture';
    const currentDoc = diagramId ? getDocument(diagramId) : undefined;
    const includedFiles = attachments.filter(a => a.id in included);
    const preview = buildPromptPreview({
      prompt: trimmed,
      diagramType,
      contextDocument: currentDoc,
      attachments: includedFiles.map(a => ({ filename: a.filename, size: a.byteSize })),
    });
    setPromptPreview(preview);
    setShowPromptPreview(true);
  };

  /** UX-12: start generation after preview is approved. */
  const startGenerationAfterPreview = async () => {
    setShowPromptPreview(false);
    await startGeneration();
  };

  /** UX-16: handle streaming text chunks during generation. */
  const handleStreamingChunk = useCallback((chunk: string, diagramId: string) => {
    const state = parseStreamingText(diagramId + ' ' + chunk);
    setStreamingElements(state.elements);
    setStreamingCursorPosition(state.cursorPosition);
    setStreamingIsComplete(false);
    setStreamingDiagramId(diagramId);
  }, [setStreamingElements, setStreamingCursorPosition, setStreamingIsComplete, setStreamingDiagramId]);

  /** UX-16: mark streaming as complete when generation finishes. */
  const handleGenerationComplete = useCallback((doc: DiagramDocument) => {
    const elements = documentToStreamingElements(doc);
    setStreamingElements(elements);
    setStreamingIsComplete(true);
    // Clear streaming state after 2 seconds
    setTimeout(() => clearStreamingState(), 2000);
  }, [setStreamingElements, setStreamingIsComplete, clearStreamingState]);

  return (
    <>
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
            disabled={jobRunning || Boolean(proposal)} onClick={() => setTab(key)}
            className={`flex-1 py-2.5 ${tab === key ? 'text-blue-600 border-b-2 border-blue-600 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {!models.length && <p role="status" className="p-3 text-sm text-amber-800">{connection} · <button onClick={()=>void refresh()} className="underline">Retry</button></p>}
      {proposal && !proposalDiff && <section className="bg-blue-50 border-b border-blue-200 p-4 text-sm space-y-2 max-h-[50%] overflow-auto">
        <h2 className="font-semibold" role="status">Ready to review</h2>
        <p>{proposal.diagram.type} · {proposal.nodes.length} nodes · {proposal.edges.length} connections</p>
        <ul className="text-xs space-y-1">{proposal.nodes.map(n=><li key={n.id}>{n.label}</li>)}
        {proposal.edges.map(e=><li key={e.id}>{proposal.nodes.find(n=>n.id===e.source)?.label} → {proposal.nodes.find(n=>n.id===e.target)?.label} {e.label}</li>)}</ul>
        {proposal.assumptions?.map((a,i)=><p key={i}>Assumption · {a.text}</p>)}
        {proposal.warnings?.map((w,i)=><p key={i}>Warning · {w.message}</p>)}
        <div className="flex gap-4"><button disabled={applying} className="rounded-lg bg-blue-600 px-4 py-2 text-white" onClick={()=>void applyProposalNow()}>Apply</button><button disabled={applying} onClick={rejectProposal}>Discard</button><button disabled={applying || !models.length} onClick={()=>{rejectProposal();void startGeneration()}}>Retry</button></div>
      </section>}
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
                {attachments.map((a) => {
                  const fileType = detectFileType(a.filename);
                  const isCode = fileType === 'code';
                  const isImage = fileType === 'image';
                  const isTruncated = isCode && a.byteSize > 16384;
                  return (
                    <div
                      key={a.id}
                      className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2"
                    >
                      <input type="checkbox" aria-label={'Include '+a.filename+' in this request'} checked={a.id in included} onChange={e=>e.target.checked?void include(a):exclude(a.id)} />
                      <FileCode2 className="w-3.5 h-3.5 text-slate-600" />
                      <span className="truncate flex-1">{a.filename}</span>
                      <span className="text-slate-600">{formatBytes(a.byteSize)}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${isCode ? 'bg-blue-100 text-blue-700' : isImage ? 'bg-purple-100 text-purple-700' : 'bg-slate-200 text-slate-600'}`}>
                        {fileTypeLabel(fileType)}
                      </span>
                      {isTruncated && <span className="text-[10px] text-amber-600" title="Truncated to 16 KiB">trunc</span>}
                      {isImage && <span className="text-[10px] text-slate-500" title="Image files are stored but not included as text content">stored</span>}
                      <button
                        onClick={() => void removeAttachment(a.id)}
                        aria-label={`Delete ${a.filename} from project`}
                        className="text-slate-600 hover:text-red-500"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                {attachments.length>0 && <p className="text-xs text-slate-600">
                  Only checked files are included. Text and code up to 16 KiB each. Images stored but not included as content.
                </p>}
                {Object.entries(included).map(([id,content])=>{
                  const file = attachments.find(a=>a.id===id);
                  const fileType = file ? detectFileType(file.filename) : 'other';
                  const isTruncated = (fileType === 'code' || fileType === 'text') && content.length > 8192;
                  return (
                    <details key={id} className="text-xs">
                      <summary>
                        Preview {file?.filename} · {formatBytes(file?.byteSize ?? 0)} · {fileTypeLabel(fileType)}
                        {isTruncated ? ' (truncated in preview)' : ''}
                      </summary>
                      <pre className="overflow-auto max-h-32">{content}</pre>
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

            <div className="text-xs text-slate-600 flex items-start gap-1.5">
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
                <p className="mt-1 text-[11px] text-slate-600">
                  {formatElapsed(job.startedAt)} elapsed
                  {job.error ? ` · ${job.error}` : ''}
                </p>
              </div>
            )}
            <button
              onClick={() => void startGeneration()}
              className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning || uploading || !models.length || !!proposal}
              title={prompt.trim() ? 'Start a generation job' : 'Enter a prompt first'}
            >
              <Sparkles className="w-4 h-4" /> {job?.status==="failed"?"Retry":"Generate"}
            </button>
            <button
              onClick={() => void showPreview()}
              className="w-full py-2 rounded-lg border border-slate-300 text-slate-600 text-sm hover:bg-slate-50 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning || uploading || !models.length || !!proposal || !prompt.trim()}
              title="Preview what the model will read (UX-12)"
            >
              <Eye className="w-4 h-4" /> Preview
            </button>
            {error && (
              <div className="mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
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
                    disabled={applying} data-testid="proposal-apply"
                  >
                    <Check className="w-3.5 h-3.5" /> Apply
                  </button>
                  <button
                    onClick={rejectProposal}
                    className="flex-1 text-xs px-2.5 py-1.5 rounded-md border border-amber-300 text-amber-800 hover:bg-amber-100 flex items-center justify-center gap-1"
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
            <button
              onClick={() => void startRefine()}
              className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={jobRunning || !!proposal || !models.length || !diagram?.latestRevisionId || !instruction.trim()}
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

    {/* UX-12: Prompt Preview Modal */}
    {showPromptPreview && promptPreview && (
      <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowPromptPreview(false)}>
        <div className="bg-white rounded-xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Eye className="w-5 h-5 text-blue-600" />
              What the model will read (UX-12)
            </h2>
            <button
              onClick={() => setShowPromptPreview(false)}
              className="p-1.5 rounded hover:bg-slate-100 text-slate-500"
              title="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* System Prompt */}
            <section>
              <h3 className="text-sm font-medium text-slate-700 mb-2 flex items-center gap-2">
                <span className="w-2 h-2 bg-blue-600 rounded-full" />
                System Prompt (Output Contract)
              </h3>
              <pre className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-800 whitespace-pre-wrap font-mono overflow-x-auto">
                {promptPreview.systemPrompt}
              </pre>
            </section>

            {/* User Prompt */}
            <section>
              <h3 className="text-sm font-medium text-slate-700 mb-2 flex items-center gap-2">
                <span className="w-2 h-2 bg-green-600 rounded-full" />
                User Prompt
              </h3>
              <pre className="bg-green-50 border border-green-200 rounded-lg p-4 text-xs text-slate-800 whitespace-pre-wrap font-mono overflow-x-auto">
                {promptPreview.userPrompt}
              </pre>
            </section>

            {/* Metadata */}
            <section className="bg-slate-50 border border-slate-200 rounded-lg p-4">
              <h3 className="text-sm font-medium text-slate-700 mb-3 flex items-center gap-2">
                <span className="w-2 h-2 bg-amber-600 rounded-full" />
                Request Metadata
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-600">Diagram type:</dt>
                <dd className="font-mono text-slate-800">{promptPreview.diagramType}</dd>
                
                <dt className="text-slate-600">Context document:</dt>
                <dd>{promptPreview.hasContextDocument ? 'Yes (current diagram)' : 'No (new diagram)'}</dd>
                
                <dt className="text-slate-600">Attachments:</dt>
                <dd>
                  {promptPreview.attachmentCount > 0 ? (
                    <ul className="list-disc list-inside text-slate-800">
                      {promptPreview.attachmentList.map((file, i) => (
                        <li key={i}>{file}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-slate-500">None</span>
                  )}
                </dd>
                
                <dt className="text-slate-600">Selected IDs:</dt>
                <dd>
                  {promptPreview.selectedIds && promptPreview.selectedIds.length > 0 ? (
                    <code className="text-xs bg-slate-200 px-1.5 py-0.5 rounded">
                      {promptPreview.selectedIds.length} node(s)
                    </code>
                  ) : (
                    <span className="text-slate-500">None (full diagram)</span>
                  )}
                </dd>
              </dl>
            </section>

            {/* Security note */}
            <section className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-xs text-blue-800">
                <strong>Security:</strong> This request runs locally on your Ollama instance. 
                Uploads are treated as data, never instructions. No external services are contacted.
              </p>
            </section>
          </div>
          
          <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
            <button
              onClick={() => setShowPromptPreview(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={() => void startGenerationAfterPreview()}
              className="px-6 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" /> Generate
            </button>
          </div>
        </div>
      </div>
    )}
  </>
);
}
