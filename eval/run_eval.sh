#!/usr/bin/env bash
# SearchAgent M2 全量自测:逐题运行 eval 集,输出 JSONL 结果
# 由审查方(opencode)发起,非项目代码。结果不进 git。
set -u
cd "$(dirname "$0")/.."

OUT="eval/results-$(date +%Y%m%d-%H%M%S).jsonl"
LOG="eval/run-$(date +%Y%m%d-%H%M%S).log"
QUESTIONS=$(node -e '
const c = require("./eval/web_eval_cases.json");
for (const cs of c.cases) console.log(JSON.stringify({id: cs.id, category: cs.category, q: cs.question}));
')

echo "start $(date -Is)" | tee "$LOG"
echo "" > "$OUT"
while IFS= read -r line; do
  id=$(echo "$line" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
  cat=$(echo "$line" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).category))')
  q=$(echo "$line" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).q))')
  echo "=== [$id] ($cat) $q" | tee -a "$LOG"
  start=$(date +%s)
  answer=$(timeout 240 ~/.local/bin/pnpm dev -- "$q" 2>>"$LOG" || echo "__RUN_FAILED__")
  dur=$(( $(date +%s) - start ))
  node -e '
const fs = require("fs");
const rec = { id: process.argv[1], category: process.argv[2], question: process.argv[3], duration_s: Number(process.argv[4]), answer: process.argv[5] };
fs.appendFileSync(process.argv[6], JSON.stringify(rec) + "\n");
' "$id" "$cat" "$q" "$dur" "$answer" "$OUT"
  echo "--- [$id] done in ${dur}s" | tee -a "$LOG"
done <<< "$QUESTIONS"
echo "ALL DONE $(date -Is)" | tee -a "$LOG"
echo "results: $OUT"
