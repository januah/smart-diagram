import { useRef, useState } from 'react';
import { FolderPlus, GitMerge, PlusCircle, SlidersHorizontal } from 'lucide-react';
import type { DiagramDocument } from '@smart-diagram/shared';

type Tool = 'Node' | 'Group' | 'Connection';

interface Props {
  document: DiagramDocument;
  selected: string | null;
  save: (next: DiagramDocument) => Promise<boolean>;
  variant?: 'default' | 'rail';
}

/** The same forms serve mouse and keyboard users, including reconnect and resize. */
export function GraphTools({ document: doc, selected, save, variant = 'default' }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const [session,setSession] = useState(0);
  const [tool, setTool] = useState<Tool>('Node');
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const node = doc.nodes.find(n => n.id === id);
  const pin = doc.layout.pins.find(p => p.nodeId === id);
  const edge = doc.edges.find(e => e.id === id);
  const group = doc.groups.find(g => g.id === id);
  const open = (kind: Tool, key = '') => {
    setError('');
    setSession(i=>i+1);
    setTool(kind);
    setId(key);
    modal.current?.showModal();
  };
  const commit = async (next: DiagramDocument) => {
    setBusy(true);
    try {
      if (await save(next)) modal.current?.close();
      else setError('Could not save. Check your connection or reload the latest version.');
    } finally { setBusy(false); }
  };
  const submit = (data: FormData) => {
    const value = (field:string) => String(data.get(field) ?? '').trim();
    const label = value('label');
    const key = id || crypto.randomUUID();
    const next = structuredClone(doc);
    if (tool === 'Node') {
      const item = { ...node, id:key, label, kind:node?.kind ?? 'service' as const,
        shape:value('shape'), color:value('color'), notes:value('notes'), groupId:value('group') || undefined };
      if (node) next.nodes = next.nodes.map(n => n.id === key ? item : n);
      else next.nodes.push(item);
      next.layout.pins = next.layout.pins.filter(p => p.nodeId !== key);
      next.layout.pins.push({...pin, nodeId:key, width:Number(value('width')), height:Number(value('height'))});
    } else if (tool === 'Group') {
      const item = {...group,id:key,label,kind:group?.kind ?? 'custom' as const};
      if (group) next.groups = next.groups.map(g => g.id === key ? item : g);
      else next.groups.push(item);
      for (const n of next.nodes) {
        if (data.has('member-'+n.id)) n.groupId=key;
        else if(n.groupId===key) delete n.groupId;
      }
    } else {
      const item = {...edge, id:key, label, source:value('source'), target:value('target'),
        directed:data.has('directed'), style:value('style') as 'solid'|'dashed'|'dotted'};
      if(edge) next.edges=next.edges.map(e => e.id===key ? item : e);
      else next.edges.push(item);
    }
    void commit(next);
  };
  const names = new Map(doc.nodes.map(n=>[n.id,n.label]));
  const options = doc.nodes.map(n=><option key={n.id} value={n.id}>{n.label}</option>);
  return <>
    {variant === 'rail' ? (
      <>
        <button
          type="button"
          onClick={() => open('Node')}
          title="Add node (form)"
          aria-label="+ Add node"
          className="w-8 h-8 rounded-xl lg-btn-ghost flex items-center justify-center text-slate-600"
        >
          <PlusCircle className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => open('Node', selected ?? doc.nodes[0]?.id)}
          disabled={!doc.nodes.length}
          title="Edit node (form)"
          aria-label="Edit node"
          className="w-8 h-8 rounded-xl lg-btn-ghost flex items-center justify-center text-slate-600 disabled:opacity-35"
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => open('Connection')}
          disabled={doc.nodes.length < 2}
          title="Connections (form)"
          aria-label="Connections"
          className="w-8 h-8 rounded-xl lg-btn-ghost flex items-center justify-center text-slate-600 disabled:opacity-35"
        >
          <GitMerge className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => open('Group')}
          disabled={!doc.nodes.length}
          title="Groups (form)"
          aria-label="Groups"
          className="w-8 h-8 rounded-xl lg-btn-ghost flex items-center justify-center text-slate-600 disabled:opacity-35"
        >
          <FolderPlus className="w-4 h-4" />
        </button>
      </>
    ) : (
      <>
        <button onClick={()=>open('Node')}>+ Add node</button>
        <button onClick={()=>open('Node',selected ?? doc.nodes[0]?.id)} disabled={!doc.nodes.length}>Edit node</button>
        <button onClick={()=>open('Connection')} disabled={doc.nodes.length<2}>Connections</button>
        <button onClick={()=>open('Group')} disabled={!doc.nodes.length}>Groups</button>
      </>
    )}
    <dialog ref={modal} aria-label="Diagram tools" className="graph-tools lg-surface m-auto p-6 rounded-2xl w-[27rem] max-h-[85vh] backdrop:bg-slate-900/25 backdrop:backdrop-blur-sm" onCancel={e=>{if(busy)e.preventDefault();}}>
      <form className="space-y-4 text-sm text-slate-700" onSubmit={e=>{e.preventDefault();submit(new FormData(e.currentTarget));}}>
        <h2 className="text-lg font-semibold">{tool}</h2>
        <label>Choose {tool.toLowerCase()}
          <select value={id} onChange={e=>setId(e.target.value)}>
            <option value="">New {tool.toLowerCase()}</option>
            {tool==='Node' ? options : tool==='Group' ? doc.groups.map(g=><option key={g.id} value={g.id}>{g.label}</option>) :
              doc.edges.map(e=><option key={e.id} value={e.id}>{names.get(e.source)} → {names.get(e.target)} {e.label}</option>)}
          </select>
        </label>
        <div key={session+tool+id} className="space-y-3">
          <label>{tool} label<input name="label" required={tool!=='Connection'} pattern=".*\S.*" defaultValue={node?.label ?? group?.label ?? edge?.label ?? ''}/></label>
          {tool==='Node' && <>
            <label>Group<select name="group" defaultValue={node?.groupId ?? ''}><option value="">No group</option>{doc.groups.map(g=><option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
            <div className="grid grid-cols-2 gap-3">
              <label>Width<input type="number" required name="width" min="80" max="1200" defaultValue={Math.round(pin?.width ?? 160)}/></label>
              <label>Height<input type="number" required name="height" min="40" max="900" defaultValue={Math.round(pin?.height ?? 64)}/></label>
              <label>Shape<select name="shape" defaultValue={node?.shape ?? 'rounded'}><option>rounded</option><option>rectangle</option><option>pill</option></select></label>
              <label>Color<input type="color" name="color" defaultValue={node?.color ?? '#ffffff'}/></label>
            </div>
            <label>Notes<textarea name="notes" defaultValue={node?.notes}/></label>
          </>}
          {tool==='Group' && <fieldset><legend>Members</legend>{doc.nodes.map(n=><label key={n.id}><input type="checkbox" name={'member-'+n.id} defaultChecked={group ? n.groupId===id : n.id===selected}/> {n.label}</label>)}</fieldset>}
          {tool==='Connection' && <>
            <label>From<select name="source" defaultValue={edge?.source ?? selected ?? doc.nodes[0]?.id}>{options}</select></label>
            <label>To<select name="target" defaultValue={edge?.target ?? doc.nodes.find(n=>n.id!==(selected ?? doc.nodes[0]?.id))?.id}>{options}</select></label>
            <label>Line style<select name="style" defaultValue={edge?.style ?? 'solid'}><option>solid</option><option>dashed</option><option>dotted</option></select></label>
            <label><input type="checkbox" name="directed" defaultChecked={edge?.directed ?? true}/> Directed</label>
            {edge && <button type="button" disabled={busy} className="text-red-700" onClick={()=>void commit({...doc,edges:doc.edges.filter(e=>e.id!==id),layout:{...doc.layout,pins:doc.layout.pins.filter(p=>p.edgeId!==id)}})}>Delete connection</button>}
          </>}
        </div>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex justify-end gap-4">
          <button type="button" disabled={busy} onClick={()=>modal.current?.close()}>Cancel</button>
          <button disabled={busy} className="bg-blue-600 text-white px-4 py-2 rounded-lg">{busy?'Saving…':id?'Save changes':'Create '+tool.toLowerCase()}</button>
        </div>
      </form>
    </dialog>
  </>;
}
