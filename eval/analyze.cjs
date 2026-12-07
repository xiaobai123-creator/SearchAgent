const fs = require("fs");
const file = process.argv[2];
const lines = fs.readFileSync(file, "utf8").trim().split(/\n/).filter(l => l.trim());
const recs = lines.map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean);
console.log("total records:", recs.length);
const byCat = {};
for (const r of recs) {
  byCat[r.category] = byCat[r.category] || { n: 0, fail: 0, dur: 0 };
  byCat[r.category].n++;
  const bad = r.answer === "__RUN_FAILED__" || !r.answer || r.answer.trim().length < 20;
  if (bad) byCat[r.category].fail++;
  byCat[r.category].dur += r.duration_s;
}
for (const [c, v] of Object.entries(byCat)) {
  console.log(c.padEnd(18), "n=" + v.n, "fail=" + v.fail, "avg=" + Math.round(v.dur / v.n) + "s");
}
const failed = recs.filter(r => r.answer === "__RUN_FAILED__" || !r.answer || r.answer.trim().length < 20);
console.log("\nFAILED IDS:", failed.map(r => r.id).join(", ") || "none");
const slow = [...recs].sort((a, b) => b.duration_s - a.duration_s).slice(0, 5);
console.log("\nSLOWEST 5:");
for (const r of slow) console.log(" ", r.id, r.duration_s + "s");
console.log("\nTOTAL DURATION:", recs.reduce((s, r) => s + r.duration_s, 0) + "s");
