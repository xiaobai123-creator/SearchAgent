const fs = require("fs");
const [file, ...ids] = process.argv.slice(2);
const recs = fs.readFileSync(file, "utf8").trim().split(/\n/).filter(l => l.trim()).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean);
for (const id of ids) {
  const r = recs.find(x => x.id === id);
  if (!r) { console.log("=== NOT FOUND:", id); continue; }
  console.log("=".repeat(20), r.id, `[${r.category}] ${r.duration_s}s`);
  const a = r.answer || "";
  console.log(a.slice(0, 1400));
  console.log("...(len=" + a.length + ")");
  console.log();
}
