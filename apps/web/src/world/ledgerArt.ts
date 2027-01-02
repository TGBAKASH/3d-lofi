import { CanvasTexture, SRGBColorSpace, type Texture } from "three";
import { formatAmount } from "../../../../packages/policy/src/index.ts";
import { recordKind, type ledgerPosition } from "../lib/archiveView.ts";
import type { EvidenceRecord } from "../lib/ledger.ts";
import type { Side } from "./leaf";
import type { WorldReview } from "../lib/store";
import { phaseLabel } from "./reviewSignals.ts";
import { NETWORK_LABEL, NETWORK_SHORT } from "../lib/networkConfig.ts";

export type BookView = ReturnType<typeof ledgerPosition> & { verified?: WorldReview };
const width = 620, height = 766;
const ink = "#142e43", sepia = "#895527", accent = "#b57732";
const stamps = {
  ALLOWED: ["Within limits","#12665b"], BLOCKED: ["Blocked","#a3382c"],
  NEEDS_HUMAN_APPROVAL:["Approval","#844914"], INSUFFICIENT_INFORMATION:["Incomplete","#465361"],
  SIMULATION_FAILED: ["Failed","#a3382c"],
} as const;

/** A local policy verdict describes a proposal, never a wallet outcome.
 * For handoffs the page must distinguish a saved report from an open
 * question. An expected digest alone does not establish submission. */
export function recordStamp(record: Pick<EvidenceRecord,"kind"|"walletFailed"|"nodeRead"|"decision">) {
  if (record.kind === "handoff" || record.kind === "execution") {
    const node = record.nodeRead?.status;
    const lookup = NETWORK_SHORT.toUpperCase() + " LOOKUP";
    if (node === "failed") return ["Failed","#a3382c",lookup] as const;
    if (node === "success") return ["Success","#12665b",lookup] as const;
    if (record.kind === "execution") return ["Success","#12665b","WALLET RECORD"] as const;
    return record.walletFailed ? ["Failed","#a3382c","WALLET REPORT"] as const
      : ["Unknown","#844914","CHECK OUTCOME"] as const;
  }
  return [...stamps[record.decision.decision],"NO TRANSFER"] as const;
}

function mountain(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.save();
  g.translate(x,y);
  g.scale(r/100,r/100);
  g.strokeStyle = sepia;
  g.lineWidth = 3;
  for (const radius of [101,93]) { g.beginPath(); g.arc(0,0,radius,0,Math.PI*2); g.stroke(); }
  for (let i=0; i<24; i++) {
    g.rotate(Math.PI/12);
    g.fillRect(-1,-89,2,i%3===0?9:5);
  }
  g.fillStyle = ink;
  g.beginPath();
  g.moveTo(-75,39); g.lineTo(-19,-59); g.lineTo(-8,-40); g.lineTo(-52,39); g.fill();
  g.beginPath();
  g.moveTo(-38,39); g.lineTo(12,-51); g.lineTo(67,39); g.lineTo(42,39);
  g.lineTo(12,-9); g.lineTo(-15,39); g.closePath(); g.fill();
  g.fillStyle = sepia;
  g.beginPath(); g.moveTo(-4,39); g.lineTo(12,12); g.lineTo(29,39); g.fill();
  g.restore();
}

function paper(g: CanvasRenderingContext2D, side:Side) {
  const bg = g.createLinearGradient(side===1?0:width,0,side===1?width:0,0);
  bg.addColorStop(0,"#a37b51"); bg.addColorStop(.09,"#ead5af");
  bg.addColorStop(.47,"#fff7dc"); bg.addColorStop(1,"#f3dfb8");
  g.fillStyle=bg; g.fillRect(0,0,width,height);
  let seed=419;
  const rand = () => (seed=(seed*16807)%2147483647)/2147483647;
  g.fillStyle = "#ab886322";
  for (let i=0;i<16_000;i++) g.fillRect(rand()*width,rand()*height,rand()*4+1,rand()*2+1);
  g.strokeStyle = accent;
  g.lineWidth = 2;
  g.strokeRect(29,28,width-58,height-56);
  g.lineWidth = 1;
  g.strokeRect(34,33,width-68,height-66);
  for (const x of [32,width-32]) for (const y of [31,height-31]) {
    g.fillStyle = sepia;
    g.save(); g.translate(x,y); g.rotate(Math.PI*.25); g.fillRect(-8,-8,16,16); g.restore();
  }
}

/** Only short, non-identifying fields are printed. The precise commands and
 * addresses remain in the accessible record panel. */
export function pageTexture(view: BookView, side: Side): Texture {
  const el = document.createElement("canvas");
  el.width = width; el.height = height;
  const g = el.getContext("2d")!;
  paper(g,side);
  const x=width/2+side*5;
  g.textAlign="center"; g.textBaseline="middle";
  const text=(content:string,y:number,size:number,color=ink,face="Georgia")=>{
    g.fillStyle=color; g.font="bold "+size+"px "+face;
    g.fillText(content,x,y,width-110);
  };
  const line = (cy:number,len=390) => {
    g.fillStyle=accent;
    g.fillRect(x-len/2,cy,len,2);
    g.save(); g.translate(x,cy); g.rotate(.7854); g.fillRect(-8,-8,16,16); g.restore();
  };
  const {record,events,index,count,missing,filtered,unavailable} = view;
  const source = events ? NETWORK_LABEL.toUpperCase() : unavailable ? "THIS TAB" : filtered ? "FILTERED VIEW" : "THIS BROWSER";
  const number = record ? String(index+1).padStart(2,"0") + " / " + String(count).padStart(2,"0") : null;
  const v = view.verified;
  if (v && side===-1) {
    text("LOFI  /  CITADEL",95,34,sepia,"monospace");
    line(145);
    mountain(g,x,303,115);
    text("Transfer journal",508,57);
    text("RULEBOOK  V"+v.policyVersion,591,34,sepia,"monospace");
    line(648);
    text("REVISION  "+v.version,692,32,ink,"monospace");
  } else if (v) {
    text(NETWORK_LABEL.toUpperCase(),95,36,sepia,"monospace");
    line(145);
    text("REQUESTED",210,30,sepia,"monospace");
    text(v.amount??"Unknown",292,65);
    const inkColor=v.changed || v.phase==="FAILED" ? "#a3382c" :
      v.phase==="CONFIRMED" && !v.stale ? "#12665b" : "#844914";
    const stamp=v.stale?"Refresh needed":v.changed?"Effects differ":v.declined?"Declined":phaseLabel[v.phase];
    g.save();
    g.translate(x,438); g.rotate(-.07);
    g.strokeStyle=inkColor; g.lineWidth=6; g.strokeRect(-240,-59,480,118);
    g.lineWidth=2; g.strokeRect(-230,-49,460,98);
    g.fillStyle=inkColor; g.font="bold 55px Georgia"; g.fillText(stamp,0,0,430);
    g.restore();
    text(v.exposure??"Check journal",580,43);
    line(648);
    text(String(v.timeline?.length??0)+"  EVENTS",692,32,sepia,"monospace");
  } else if (side===-1) {
    text("LOFI  /  CITADEL",95,34,sepia,"monospace");
    line(145);
    mountain(g,x,306,121);
    text(record ? recordKind[record.kind] : events ? "Public events" : "Archive",515,62);
    text(source,591,34,sepia,"monospace");
    line(648);
    text(number ?? "•",692,34,ink,"monospace");
  } else if (record) {
    const date = new Date(record.createdAt);
    const [stamp,color,source] = recordStamp(record);
    const {amount,asset} = record.proposal.declared;
    const label = amount && asset ? formatAmount(amount,asset) + " " + asset : "No amount";
    text(record.proposal.agentId,95,40,sepia,"monospace");
    line(145);
    text(amount && asset ? "REQUESTED" : "REQUEST",210,30,sepia,"monospace");
    text(label,293,74);
    g.save();
    g.translate(x,438); g.rotate(-.07); g.translate(-x,-438);
    g.strokeStyle=color; g.lineWidth=6; g.strokeRect(x-206,379,412,116);
    g.lineWidth=2; g.strokeRect(x-196,388,392,98);
    text(stamp,438,58,color);
    g.restore();
    text(date.toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"}),583,42);
    line(648);
    text(source,692,29,sepia,"monospace");
  } else {
    text(events ? "EVENTS" : "RECORDS",95,35,sepia,"monospace");
    line(145);
    const lines = events ? ["Public feed","Return to","browser records"] :
      missing ? ["Unavailable","Return to","browser records"] :
      filtered ? ["No matches","Clear the","search filters"] :
      unavailable ? ["Unavailable","Check your","saved history"] :
      ["First record","Begin in the","Tribunal"];
    text(lines[0]!,302,68);
    text(lines[1]!,405,45,sepia);
    text(lines[2]!,485,58);
    line(648);
    text("•",692,34,ink,"monospace");
  }
  const texture = new CanvasTexture(el);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
