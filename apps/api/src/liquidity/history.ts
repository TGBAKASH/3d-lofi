import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DAY } from "@citadel/liquidity/money";
import { stale } from "@citadel/liquidity/model";
import type { PublicSample } from "@citadel/liquidity/yield";

export type { PublicSample };
export function openHistory(path: string, now = Date.now) {
  if(path!==":memory:") mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path,{timeout:1000});
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS glacier_samples (
      subject TEXT NOT NULL, bucket INTEGER NOT NULL, observed INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
      PRIMARY KEY (subject, bucket)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS glacier_age ON glacier_samples(observed);
    CREATE INDEX IF NOT EXISTS glacier_subject_time ON glacier_samples(subject, observed);`);
  const store=db.prepare("INSERT OR IGNORE INTO glacier_samples(subject,bucket,observed,payload) VALUES(?,?,?,?)");
  const query=db.prepare("SELECT payload FROM glacier_samples WHERE subject=? AND observed>=? AND observed<=? ORDER BY observed DESC LIMIT ?");
  let cleanup=0, writes=0, reads=0, queryMs=0;
  return {
    append(samples: PublicSample[]) {
      if(!samples.length) return;
      const clock=now();
      db.exec("BEGIN IMMEDIATE");
      try {
        for(const sample of samples) {
          if(stale(sample.source,clock) || sample.source.quality==="scenario") continue;
          const at=sample.source.observedAt ?? sample.source.fetchedAt;
          const data=JSON.stringify(sample);
          if (data.length>65_536 || sample.key.length>250) throw Error("Observation exceeds limits");
          writes+=Number(store.run(sample.key,Math.floor(at/300_000),at,data).changes);
        }
        if (cleanup<=clock) {
          db.prepare("DELETE FROM glacier_samples WHERE observed < ?").run(clock-120*DAY);
          // Retain one observation per UTC hour after the first week.
          db.prepare("DELETE FROM glacier_samples WHERE observed < ? AND bucket%12<>0 AND EXISTS (SELECT 1 FROM glacier_samples s WHERE s.subject=glacier_samples.subject AND s.bucket BETWEEN glacier_samples.bucket-glacier_samples.bucket%12 AND glacier_samples.bucket-1)").run(clock-7*DAY);
          cleanup=clock+DAY;
        }
        db.exec("COMMIT");
      } catch(e) { if(db.isTransaction) db.exec("ROLLBACK"); throw e; }
    },
    read(key:string, days=90, limit=5000) {
      const start=performance.now();
      const clock=now();
      const result = query.all(key,clock-days*DAY,clock+15_000,Math.max(1,Math.min(5000,limit))).reverse()
        .map(row=>JSON.parse(String(row.payload)) as PublicSample);
      reads++; queryMs+=performance.now()-start;
      return result;
    },
    stats:()=>({reads,writes,queryMs:Math.round(queryMs*100)/100}),
    close:()=>db.close(),
  };
}
export type History = ReturnType<typeof openHistory>;
