import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, Box, ChevronLeft, ChevronRight,
  Crosshair, List, LoaderCircle, Minus, Orbit, Plus, RotateCcw, RotateCw,
} from "lucide-react";
import type { PtbEffects, PtbNode, PtbReport } from "../../../../packages/policy/src/ptbTypes.ts";
import {
  defaultItem, describeNode, graphFilter, graphSource, graphSummary, makeGraphMap, pointTitle, shortId,
  type GraphFilter, type GraphMap, type GraphPoint, type GraphSource,
} from "./TransactionMap.ts";
import type { GraphScene, SceneInput } from "./TransactionScene.ts";
import "./transaction-graph.css";

interface GraphProps {
  report: PtbReport;
  effects?: PtbEffects | null;
  motion: boolean;
}
const filters: [GraphFilter, string][] = [
  ["all", "All"], ["path", "Payment path"], ["objects", "Inputs"], ["effects", "Effects"], ["flagged", "Flagged"],
];

function NodeDetails({ item, source, open }: {
  item: PtbNode; source: GraphSource; open: (id: string) => void;
}) {
  const { fields, findings, related } = useMemo(() => describeNode(source, item), [source, item]);
  const [count, setCount] = useState(8);
  return <div className="txg-info">
    <div className="txg-summary" aria-live="polite" aria-atomic="true">
      <div className="txg-name">
        <strong>{item.label}</strong>
        <code>{item.id}</code>
        {item.flagged && <b><AlertTriangle size={13}/> Flagged</b>}
      </div>
      <p>{item.kind === "sender" || item.kind === "recipient" ? item.detail : graphSummary(source, item)}</p>
      {findings.map(({ message, code }) => <p key={code} className="txg-problem">{message}</p>)}
    </div>
    <div className="txg-relations">
      <span>{related.length ? "Connected records" : "No linked records"}</span>
      <div>
        {related.slice(0, count).map(({ id, incoming, title, label }, i) => <button type="button"
          key={i} onClick={() => open(id)}
          aria-label={(incoming ? "From " : "To ") + title + " · " + label + " · " + id}>
          {incoming ? <ArrowDownLeft size={14}/> : <ArrowUpRight size={14}/>}
          {title} <em>{label}</em>
        </button>)}
        {related.length > count &&
          <button type="button" onClick={() => setCount(c => c + 16)}>More links ({related.length - count})</button>}
      </div>
    </div>
    <details>
      <summary>Technical details</summary>
      <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
  </div>;
}

function GraphList({ members, selected, pick }: {
  members: PtbNode[]; selected: PtbNode; pick: (id: string) => void;
}) {
  const index = members.indexOf(selected), first = Math.floor(index / 32) * 32;
  const rows = members.slice(first, first + 32);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = list.current, active = box?.querySelector<HTMLButtonElement>("[aria-pressed=true]");
    if (!box || !active) return;
    const row = active.getBoundingClientRect(), pane = box.getBoundingClientRect();
    // Scroll this nested list only. Selecting a record must never move the
    // operator's viewport away from a control or a wallet prompt.
    if (row.top < pane.top || row.height > pane.height) box.scrollTop += row.top - pane.top - 5;
    else if (row.bottom > pane.bottom) box.scrollTop += row.bottom - pane.bottom + 5;
  }, [selected.id]);
  return <div className="txg-list">
    {members.length > 32 && <div className="txg-pagination">
      <button type="button" disabled={!first} onClick={() => pick(members[first - 32]!.id)}>Previous page</button>
      <span>{first + 1}–{first + rows.length} of {members.length}</span>
      <button type="button" disabled={first + 32 >= members.length} onClick={() => pick(members[first + 32]!.id)}>Next page</button>
    </div>}
    <div ref={list} role="group" aria-label="Transaction records">
      {rows.map(n => <button key={n.id} type="button" data-flagged={n.flagged} aria-pressed={selected.id === n.id}
        onClick={() => pick(n.id)}>
        <span>{n.flagged && <AlertTriangle size={15} aria-label="Flagged"/>}{n.label}</span>
        <code>{n.id}</code>
        <span>{n.detail}</span>
      </button>)}
    </div>
  </div>;
}

function Spatial({ diagram, source, selected, pick, motion, fail }: {
  diagram: GraphMap; source: GraphSource; selected: GraphPoint; pick: (id: string) => void; motion: boolean; fail: () => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const scene = useRef<GraphScene | null>(null);
  const latest = useRef<SceneInput>({ diagram, selected: selected.id, hover, motion });
  const pickPoint = useCallback((id: string) => {
    const point = latest.current.diagram.points.find(p => p.id === id);
    if (point) pick(defaultItem(point.entries)!.id);
  }, [pick]);
  useEffect(() => { setHover(null); }, [diagram.filter]);
  useEffect(() => {
    latest.current = { diagram, selected: selected.id, hover, motion };
    try { scene.current?.update(latest.current); } catch { fail(); }
  }, [diagram, selected.id, hover, motion, fail]);
  useEffect(() => {
    const surface = canvas.current!, overlay = labels.current!;
    if (typeof IntersectionObserver === "undefined" || typeof ResizeObserver === "undefined") {
      fail();
      return;
    }
    let closed = false;
    // Wait until this section nears the viewport before loading Three or
    // creating a WebGL context. The inspection below is available immediately.
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      import("./TransactionScene.ts").then(({ openTransactionScene }) => {
        if (closed) return;
        scene.current = openTransactionScene(surface, overlay, latest.current, pickPoint, setHover, fail);
        setReady(true);
      }).catch(() => { if (!closed) fail(); });
    }, { rootMargin: "220px" });
    observer.observe(surface);
    return () => {
      closed = true;
      observer.disconnect();
      scene.current?.close();
      scene.current = null;
    };
  }, [pickPoint, fail]);
  const preview = diagram.points.find(p => p.id === hover);
  const turn = (sign: number) => scene.current?.turn(sign * Math.PI / 8);
  return <>
    <div className="txg-viewport" data-ready={ready}>
      <canvas ref={canvas} aria-label="Spatial transaction map. Drag horizontally to orbit, or use the camera buttons."/>
      {!ready && <span className="txg-loading" role="status"><LoaderCircle size={16}/> Opening the map</span>}
      <div ref={labels} className="txg-tags" role="group" aria-label="Map markers">
        {diagram.points.map(p => <button key={p.id} type="button" data-point={p.id} data-flagged={p.flagged}
          data-hover={hover === p.id} aria-pressed={p.id === selected.id}
          aria-label={"Inspect " + p.title + " · " + p.id}
          onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)}
          onFocus={() => setHover(p.id)} onBlur={() => setHover(null)}
          onClick={() => pickPoint(p.id)}>
          {p.flagged && <AlertTriangle size={12}/>}{p.title}
        </button>)}
      </div>
      {preview && <div className="txg-peek" aria-hidden="true">
        <strong>{preview.title}</strong>
        <span>{preview.entries.length === 1 ? graphSummary(source, preview.entries[0]!) :
          "Select to browse " + preview.entries.length + " records"}</span>
      </div>}
    </div>
    <div className="txg-camera">
      <span><Orbit size={15}/>{diagram.points.length === diagram.members.length ?
        "Drag to orbit · Select a marker" : diagram.members.length + " records in " + diagram.points.length + " groups"}</span>
      <div role="group" aria-label="Transaction map camera">
        <button type="button" aria-label="Rotate map left" title="Rotate left" onClick={() => turn(-1)}><RotateCcw/></button>
        <button type="button" aria-label="Rotate map right" title="Rotate right" onClick={() => turn(1)}><RotateCw/></button>
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => scene.current?.zoom(-.2)}><Minus/></button>
        <button type="button" aria-label="Zoom in on selection" title="Zoom in" onClick={() => scene.current?.zoom(.2)}><Plus/></button>
        <button type="button" aria-label="Reset map camera" title="Reset camera" onClick={() => scene.current?.reset()}><Crosshair/></button>
      </div>
    </div>
  </>;
}

function Inspector({ source, motion, different }: { source: GraphSource; motion: boolean; different: boolean }) {
  const { graph, report, effects } = source;
  const [filter, setFilter] = useState<GraphFilter>("all");
  const [request, pick] = useState<string | null>(null);
  const [mode, setMode] = useState<"3d" | "list" | "failed">("3d");
  const fail = useCallback(() => setMode("failed"), []);
  // A new observation can replace or reorder object rows for the same
  // transaction. A previously hidden risk should receive first attention.
  useEffect(() => {
    setFilter("all");
    pick(null);
  }, [report.ok, effects?.phase, effects?.status, effects?.ok]);
  const counts = useMemo(() => filters.map(([id, title]) => ({
    id, title, count: graph.nodes.filter(n => graphFilter(n, id)).length,
  })), [graph]);
  const active = counts.find(c => c.id === filter)?.count ? filter : "all";
  const diagram = useMemo(() => makeGraphMap(source, active), [source, active]);
  if (!graph.nodes.length) return <div role="status" className="txg-empty">
    {report.issues[0]?.message ?? "No decoded transaction is available."}
  </div>;
  const selected = diagram.members.find(n => n.id === request) ?? defaultItem(diagram.members)!;
  const point = diagram.points.find(p => p.entries.includes(selected))!;
  const idx = diagram.members.indexOf(selected);
  function switchFilter(id: GraphFilter) {
    setFilter(id);
    pick(null);
  }
  function open(id: string) {
    if (!diagram.members.some(n => n.id === id)) setFilter("all");
    pick(id);
  }
  function move(by: number) {
    const { members } = diagram;
    pick(members[(idx + by + members.length) % members.length]!.id);
  }
  const stage = effects ? (effects.phase === "simulation" ? "Simulation" :
    effects.checkpoint ? "Checkpoint " + effects.checkpoint : "Receipt lookup") +
    (effects.status === "failed" ? " · Failed" : !effects.verified ? " · Unverified" :
      effects.ok ? " · Matched" : " · Review required") : "Transaction bytes";
  return <section className="txg" aria-label="Transaction map" data-motion={motion}>
    <div className="txg-header">
      <div>
        <h3>Transaction map</h3>
        <small>{stage} · {report.commands.length} {report.commands.length === 1 ? "command" : "commands"}
          {report.digest && <> · <code>{shortId(report.digest)}</code></>}</small>
      </div>
      <div className="txg-modes" role="group" aria-label="Map display">
        <button type="button" aria-pressed={mode === "3d"} onClick={() => setMode("3d")}>
          <Box size={15}/>{mode === "failed" ? "Retry 3D" : "3D"}</button>
        <button type="button" aria-pressed={mode !== "3d"} onClick={() => setMode("list")}><List size={16}/>List</button>
      </div>
    </div>
    {mode === "failed" && <p className="txg-note" role="status">3D unavailable. All records and links are available in the list.</p>}
    {different && <p className="txg-note" role="alert">Effects could not be matched to this digest. Only transaction bytes are shown.</p>}
    {(!report.ok || effects && !effects.ok) && <p className="txg-note">
      <AlertTriangle size={15}/><span>{report.issues[0]?.message ?? effects?.issues[0]?.message ?? "This payment needs further checks."}
      {effects && !effects.ok && (effects.objects.length > 0 || effects.balances.length > 0) &&
        " All observed changes are flagged for review."}</span></p>}
    <div className="txg-filters" role="group" aria-label="Filter transaction records">
      {counts.filter(c => c.count).map(c => <button key={c.id} type="button" data-filter={c.id}
        aria-pressed={active === c.id} onClick={() => switchFilter(c.id)}>{c.title} <span>{c.count}</span></button>)}
    </div>
    {mode === "3d" ?
      <Spatial diagram={diagram} source={source} selected={point} pick={pick} motion={motion} fail={fail}/> :
      <GraphList members={diagram.members} selected={selected} pick={pick}/>}
    <div className="txg-selection">
      <span>{idx + 1} / {diagram.members.length}</span>
      <button type="button" disabled={diagram.members.length < 2} aria-label="Previous transaction record"
        onClick={() => move(-1)}><ChevronLeft size={17}/></button>
      <select aria-label="Inspect transaction record" value={selected.id} onChange={e => pick(e.target.value)}>
        {diagram.members.map(n => <option key={n.id} value={n.id}>
          {n.flagged ? "⚠ " : ""}{pointTitle(source, n)} · {n.id}
        </option>)}
      </select>
      <button type="button" disabled={diagram.members.length < 2} aria-label="Next transaction record"
        onClick={() => move(1)}><ChevronRight size={17}/></button>
    </div>
    {point.entries.length > 1 && mode === "3d" && <div className="txg-group">
      <label>{point.title}
        <select aria-label="Browse grouped records" value={selected.id} onChange={e => pick(e.target.value)}>
          {point.entries.map(n => <option key={n.id} value={n.id}>{n.id} · {n.label}</option>)}
        </select>
      </label>
    </div>}
    <NodeDetails item={selected} source={source} open={open} key={selected.id}/>
  </section>;
}

/** An observation can add evidence only to its own independently decoded PTB.
 * There are no authorization, simulation, provider or signing callbacks here. */
export function TransactionGraph({ report, effects, motion }: GraphProps) {
  const source = useMemo(() => graphSource(report, effects), [report, effects]);
  return <Inspector key={report.digest ?? "missing"} source={source} motion={motion} different={!!effects && !source.effects}/>;
}
