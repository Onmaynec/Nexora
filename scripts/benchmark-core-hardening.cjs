"use strict";
const { SqliteStore } = require("../server/store.cjs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

function measure(samples, action) {
  const values = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    action();
    values.push(performance.now() - start);
  }
  values.sort((a,b) => a-b);
  return { p50: +values[Math.ceil(samples * .5)-1].toFixed(3), p95: +values[Math.ceil(samples * .95)-1].toFixed(3), p99: +values[Math.ceil(samples * .99)-1].toFixed(3) };
}

(async () => {
  const count = Number(process.env.NEXORA_BENCH_MESSAGES || 100000);
  if (!Number.isSafeInteger(count) || count < 100 || count > 1000000) throw new Error("NEXORA_BENCH_MESSAGES must be between 100 and 1000000");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-bench-"));
  const store = new SqliteStore(path.join(directory, "nexora.sqlite"));
  try {
    await store.init();
    const insert = store.db.prepare("INSERT INTO messages(id,conversation_id,sender_id,type,text,created_at,data) VALUES(?,?,?,?,?,?,?)");
    const start = Date.parse("2026-01-01T00:00:00Z");
    store.db.exec("BEGIN IMMEDIATE");
    for (let i = 0; i < count; i++) {
      const row = { id: String(i).padStart(10,"0"), conversationId: "benchmark", senderId: "sender", type: "text", text: "benchmark message", createdAt: new Date(start + i * 1000).toISOString() };
      insert.run(row.id,row.conversationId,row.senderId,row.type,row.text,row.createdAt,JSON.stringify(row));
      store.state.messages.push(row);
    }
    store.db.exec("COMMIT");
    const scans = measure(20, () => { store.stats(); store.integrityCheck(); });
    const cached = measure(200, () => store.stats());
    const fullHistory = measure(40, () => store.read(state => state.messages.filter(m => m.conversationId === "benchmark").sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt)).slice(-50)));
    const sqlHistory = measure(200, () => store.readHistoryPage("benchmark",{viewerId:"sender",canReview:false,before:Infinity,limit:50}));
    console.log(JSON.stringify({ node:process.version, messages:count, statsBeforeMs:scans, statsAfterMs:cached, fullHistoryMs:fullHistory, sqlHistoryMs:sqlHistory, rssMiB:+(process.memoryUsage().rss/1024/1024).toFixed(1), caveat:"Synthetic local SQLite benchmark; not end-to-end throughput or soak." }, null, 2));
  } finally { await store.close(); await fs.rm(directory,{recursive:true,force:true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
