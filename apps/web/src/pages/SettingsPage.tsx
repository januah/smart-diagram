import { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, HardDrive, Palette, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import * as api from '../api/client';

const SECTIONS = [
  ['ollama', 'Ollama'],
  ['generation', 'Generation'],
  ['appearance', 'Appearance'],
  ['storage', 'Storage & backup'],
  ['diagnostics', 'Diagnostics'],
] as const;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs font-medium text-slate-600 block mb-1">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-slate-600 mt-1">{hint}</p>}
    </div>
  );
}

/** Settings screen (PRD §4.1, §6.1): Ollama connection, generation budgets,
 *  appearance, storage/backup and diagnostics. The Ollama section reads/writes
 *  the live API (GET/PATCH /settings); storage & diagnostics buttons are still
 *  unwired (see TASKS.md). */
export function SettingsPage() {
  const { models, refresh, connection } = useStore();
  const [defaultModel, setDefaultModel] = useState(models.find((m) => m.isDefault)?.name ?? '');
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434');
  const [maxUploadMb, setMaxUploadMb] = useState(10);
  const [enforceProbeGate, setEnforceProbeGate] = useState(true);
  const [grid, setGrid] = useState(()=>localStorage.getItem('sd-grid')!=='off');
  const [budget,setBudget]=useState({numCtx:32768,numPredict:4096,temperature:0.15,keepAlive:'5m',timeoutSeconds:300});
  const [diagnostic,setDiagnostic]=useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [backupState, setBackupState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Pull the live settings once models load.
  useEffect(() => {
    let cancelled = false;
    void api
      .getSettings()
      .then((s) => {
        if (cancelled) return;
        setOllamaUrl(s.ollamaUrl);
        setBudget({numCtx:s.numCtx??32768,numPredict:s.numPredict??4096,temperature:s.temperature??0.15,keepAlive:s.keepAlive??'5m',timeoutSeconds:s.timeoutSeconds??300});
        setMaxUploadMb(s.maxUploadMb);
        setEnforceProbeGate(s.enforceProbeGate);
        if (s.activeModel) setDefaultModel(s.activeModel);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const saveSettings = async () => {
    setSaveState('saving');
    setSaveError(null);
    try {
      await api.patchSettings({
        ...budget,
        ollamaUrl,
        maxUploadMb,
        enforceProbeGate,
        ...(defaultModel ? { activeModel: defaultModel } : {}),
      });
      localStorage.setItem('sd-grid',grid?'on':'off');
      await refresh();
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      setSaveError(err instanceof Error ? err.message : String(err));
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testConnection(ollamaUrl);
      setTestResult({
        ok: true,
        text: res.count > 0 ? `Reachable (${res.count} model${res.count === 1 ? '' : 's'})` : 'Reachable (0 models)',
      });
    } catch {
      setTestResult({ ok: false, text: 'Unreachable' });
    } finally {
      setTesting(false);
    }
  };

  const ollamaUp = models.length > 0;

  /** Download the backup envelope (GET /backup). The browser handles the
   *  file download; the server sets the content-disposition filename. */
  const handleBackup = async () => {
    setBackupState('working');
    setBackupMessage(null);
    try {
      await api.downloadBackup();
      setBackupState('done');
      setBackupMessage('Backup downloaded.');
    } catch (err) {
      setBackupState('error');
      setBackupMessage(err instanceof Error ? err.message : String(err));
    }
  };

  /** Restore from a previously downloaded envelope. The server validates every
   *  revision document and skips rows that already exist, so a restore is
   *  idempotent and cannot corrupt history. */
  const handleRestoreFile = async (file: File) => {
    setBackupState('working');
    setBackupMessage(null);
    try {
      const text = await file.text();
      const envelope: unknown = JSON.parse(text);
      const report = await api.restoreBackup(envelope);
      const missing = report.missingBlobs?.length ?? 0;
      const blobNote = report.blobsRestored !== undefined ? `, ${report.blobsRestored} file(s) restored` : '';
      const missingNote = missing > 0 ? ` Warning: ${missing} attachment file(s) missing from backup.` : '';
      setBackupState('done');
      setBackupMessage(
        `Restored: ${report.projectsInserted} project(s), ${report.diagramsInserted} diagram(s), ` +
          `${report.revisionsInserted} revision(s), ${report.attachmentsInserted} attachment(s)${blobNote}. ` +
          `${report.skippedExisting.length} row(s) already existed and were skipped.${missingNote}`,
      );
    } catch (err) {
      setBackupState('error');
      setBackupMessage(err instanceof Error ? err.message : String(err));
    }
  };

  /** Clear all user data (DELETE /backup/data). Destructive and irreversible —
   *  the server also requires the exact confirmation phrase in the body. */
  const handleClear = async () => {
    const ok = window.confirm(
      'Delete ALL projects, diagrams, revisions and attachment metadata?\n\nThis cannot be undone. A backup downloaded moments ago is the only way back.',
    );
    if (!ok) return;
    setBackupState('working');
    setBackupMessage(null);
    try {
      const report = await api.clearAllData();
      setBackupState('done');
      setBackupMessage(
        `Cleared: ${report.projectsDeleted} project(s), ${report.diagramsDeleted} diagram(s), ` +
          `${report.revisionsDeleted} revision(s), ${report.attachmentsDeleted} attachment(s).`,
      );
      void refresh();
    } catch (err) {
      setBackupState('error');
      setBackupMessage(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <main className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-6 py-8 grid md:grid-cols-[180px_1fr] gap-8">
        <nav className="text-sm space-y-1 md:sticky md:top-24 self-start">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="block px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100">
              {label}
            </a>
          ))}
        </nav>

        <div className="space-y-8 min-w-0">
          <section id="ollama" className="bg-white rounded-xl border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-slate-600" />
              <h2 className="font-medium">Ollama connection</h2>
              <span
                className={`ml-auto text-xs flex items-center gap-1 ${ollamaUp ? 'text-emerald-600' : 'text-red-600'}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${ollamaUp ? 'bg-emerald-500' : 'bg-red-400'}`}
                />{' '}
                {connection}
              </span>
            </div>
            <div className="p-5 space-y-4 text-sm">
              <Field label="Server URL" hint="Loopback only by default. Remote URLs must be explicitly trusted; Ollama is never exposed publicly.">
                <div className="flex gap-2">
                  <input
                    aria-label="Server URL" value={ollamaUrl}
                    onChange={(e) => { setTestResult(null); setOllamaUrl(e.target.value); }}
                    className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                  />
                  <button
                    onClick={() => void testConnection()}
                    disabled={testing}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {testing ? 'Testing…' : 'Test'}
                  </button>
                  {testResult !== null && (
                    <span className={`text-xs self-center ${testResult.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                      {testResult.text}
                    </span>
                  )}
                </div>
              </Field>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-slate-600">Installed models</span>
                  <button
                    onClick={() => void refresh()}
                    className="text-xs text-blue-600 hover:underline flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> Refresh (GET /api/tags)
                  </button>
                </div>
                <table className="w-full text-xs">
                  <thead className="text-slate-600 text-left">
                    <tr>
                      <th className="py-1.5 font-medium">Model</th>
                      <th className="font-medium">Size</th>
                      <th className="font-medium">Structured output</th>
                      <th className="font-medium" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {models.map((m) => (
                      <tr key={m.name}>
                        <td className="py-2 font-mono">{m.name}</td>
                        <td>{m.size !== undefined ? `${(m.size / 1e9).toFixed(1)} GB` : '—'}</td>
                        <td className={m.structuredOutputOk ? 'text-emerald-600' : 'text-slate-600'}>
                          {m.structuredOutputOk ? 'probe: pass' : 'not probed'}
                        </td>
                        <td className="text-right">
                          <label className="inline-flex items-center gap-1.5 text-slate-500 cursor-pointer">
                            default
                            <input
                              type="radio" aria-label={"Default model "+m.name}
                              name="defaultModel"
                              checked={defaultModel === m.name}
                              onChange={() => setDefaultModel(m.name)}
                              className="accent-blue-600"
                            />
                          </label>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-slate-600 mt-1">
                  Only installed models are listed. No automatic downloads.
                </p>
              </div>
            </div>
          </section>

          <section id="generation" className="bg-white rounded-xl border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-slate-600" />
              <h2 className="font-medium">Generation</h2>
            </div>
            <div className="p-5 grid sm:grid-cols-2 gap-4 text-sm">
              <Field label="Context window (num_ctx)" hint="Shared with OS, GPU and KV cache on 64 GB unified memory.">
                <input type="number" aria-label="Context window" value={budget.numCtx} onChange={e=>setBudget({...budget,numCtx:Number(e.target.value)})} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </Field>
              <Field label="Max output tokens (num_predict)">
                <input type="number" aria-label="Max output tokens" value={budget.numPredict} onChange={e=>setBudget({...budget,numPredict:Number(e.target.value)})} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </Field>
              <Field label="Temperature">
                <input type="number" step="0.05" min="0" max="1" aria-label="Temperature" value={budget.temperature} onChange={e=>setBudget({...budget,temperature:Number(e.target.value)})} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </Field>
              <Field label="Keep alive">
                <select aria-label="Keep alive" value={budget.keepAlive} onChange={e=>setBudget({...budget,keepAlive:e.target.value})} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 bg-white">
                  <option>5m</option>
                  <option>15m</option>
                  <option value="0">unload after job</option>
                </select>
              </Field>
              <Field label="Job deadline (seconds)">
                <input type="number" aria-label="Job deadline" value={budget.timeoutSeconds} onChange={e=>setBudget({...budget,timeoutSeconds:Number(e.target.value)})} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </Field>
              <label className="flex items-end pb-1 gap-2 cursor-pointer">
                <input type="checkbox" disabled defaultChecked className="accent-blue-600" /> One inference job at a time (queue the rest)
              </label>
              <Field
                label="Enforce probe gate"
                hint="PRD §6.1: reject generation requests whose active model failed the structured-output capability probe. Explicitly selecting a model for a request always overrides the gate."
              >
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enforceProbeGate}
                    onChange={(e) => setEnforceProbeGate(e.target.checked)}
                    className="accent-blue-600"
                  />
                  Gate requests on the capability probe
                </label>
              </Field>
            </div>
          </section>

          <section id="appearance" className="bg-white rounded-xl border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
              <Palette className="w-4 h-4 text-slate-600" />
              <h2 className="font-medium">Appearance</h2>
            </div>
            <div className="p-5 grid sm:grid-cols-2 gap-4 text-sm">
              <Field label="Theme"><p>Light · Dark mode unavailable</p></Field>
              <label className="flex items-end pb-1 gap-2 cursor-pointer">
                <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} className="accent-blue-600" />
                Show canvas grid
              </label>
            </div>
          </section>

          <section id="storage" className="bg-white rounded-xl border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-slate-600" />
              <h2 className="font-medium">Storage &amp; backup</h2>
            </div>
            <div className="p-5 space-y-4 text-sm">
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label="Max attachment size (MB)">
                  <input
                    type="number"
                    aria-label="Max attachment size" value={maxUploadMb}
                    onChange={(e) => setMaxUploadMb(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                  />
                </Field>
                <Field label="Revision retention"><p>All revisions are kept. Automatic deletion is unavailable.</p></Field>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  onClick={() => void handleBackup()}
                  disabled={backupState === 'working'}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                >
                  Back up now
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={backupState === 'working'}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Upload className="w-4 h-4" /> Restore from backup…
                </button>
                <button
                  onClick={() => void handleClear()}
                  disabled={backupState === 'working'}
                  className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" /> Clear all data…
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = ''; // allow re-picking the same file
                    if (file) void handleRestoreFile(file);
                  }}
                />
              </div>
              {backupMessage && (
                <p
                  className={`text-xs ${backupState === 'error' ? 'text-red-600' : 'text-emerald-600'}`}
                  role={backupState === 'error' ? 'alert' : undefined}
                >
                  {backupMessage}
                </p>
              )}
              <p className="text-[11px] text-slate-600">
                Backup v2 exports the full dataset (projects, diagrams, revision history, attachment manifest,
                and embedded attachment file bytes with SHA-256 verification) as a portable JSON envelope.
                v1 manifest-only backups remain accepted on restore. At-rest encryption relies on OS disk encryption.
              </p>
            </div>
          </section>

          <section id="diagnostics" className="bg-white rounded-xl border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
              <Activity className="w-4 h-4 text-slate-600" />
              <h2 className="font-medium">Diagnostics</h2>
            </div>
            <div className="p-5 space-y-3 text-sm">
              <p>Check the saved model’s structured output capability.</p>
              <button className="border rounded-lg px-3 py-2" onClick={async()=>{
                setDiagnostic('Checking…');
                try {
                  const result=await api.checkCapabilities();
                  setDiagnostic(result.structuredOutputOk?'Structured output supported':result.message ?? 'No successful probe. Check the saved model.');
                } catch {setDiagnostic('Could not contact the model. Check your connection.');}
              }}>Check model capability</button>
              <p role="status">{diagnostic}</p>
            </div>
          </section>

          <div className="flex justify-end gap-3 items-center pb-4">
            {saveError && <span className="text-xs text-red-600">{saveError}</span>}
            {saveState === 'saved' && <span className="text-xs text-emerald-600">Saved</span>}
            <button
              onClick={() => void saveSettings()}
              disabled={saveState === 'saving'}
              className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {saveState === 'saving' ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
