// ESLint ratchet: the number of ESLint problems per file may only go down.
//
// - Locally: if a file has fewer problems than its baseline, the baseline is lowered
//   and written back to qa/eslint-baseline.json (commit it with your change).
// - In CI (CI=true): a lower count that is not committed in the baseline fails too,
//   so every reduction travels in the PR that achieves it.
// - Anywhere: a file with more problems than its baseline (or a new file with any) fails.
//
// When the total reaches 0 the ratchet behaves as a hard gate.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Problems (errors + warnings, fatal included) per file, relative to root, only files with problems. */
export function countByFile(results, root) {
  const counts = {};
  for (const result of results) {
    const problems = result.errorCount + result.warningCount;
    if (problems > 0) {
      counts[path.relative(root, result.filePath).split(path.sep).join("/")] = problems;
    }
  }
  return sortKeys(counts);
}

export function compare(baseline, current, { ci }) {
  const files = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  const increased = [];
  const decreased = [];
  for (const file of [...files].sort()) {
    const from = baseline[file] ?? 0;
    const to = current[file] ?? 0;
    if (to > from) increased.push({ file, from, to });
    else if (to < from) decreased.push({ file, from, to });
  }
  const ok = increased.length === 0 && (!ci || decreased.length === 0);
  const newBaseline = !ci && increased.length === 0 ? sortKeys({ ...current }) : baseline;
  return { ok, increased, decreased, newBaseline };
}

export const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);

function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));
}

function runEslint(root) {
  const eslint = path.join(root, "node_modules", ".bin", "eslint");
  try {
    return execFileSync(eslint, [".", "-f", "json"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    // ESLint exits 1 when it finds problems; the JSON report is still on stdout.
    if (error.status === 1 && error.stdout) return error.stdout;
    throw error;
  }
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const baselinePath = path.join(root, "qa", "eslint-baseline.json");
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")).files : {};
  const current = countByFile(JSON.parse(runEslint(root)), root);
  const ci = process.env.CI === "true";
  const { ok, increased, decreased, newBaseline } = compare(baseline, current, { ci });

  for (const { file, from, to } of increased) console.error(`✗ ${file}: ${from} → ${to} ESLint problems (may not increase)`);
  if (ci) {
    for (const { file, from, to } of decreased)
      console.error(`✗ ${file}: ${from} → ${to}, but qa/eslint-baseline.json still says ${from}. Run \`pnpm qa:eslint\` locally and commit the baseline.`);
  } else if (ok && decreased.length > 0) {
    writeFileSync(baselinePath, JSON.stringify({ total: total(newBaseline), files: newBaseline }, null, 2) + "\n");
    for (const { file, from, to } of decreased) console.log(`↓ ${file}: ${from} → ${to} (baseline lowered; commit qa/eslint-baseline.json)`);
  }

  console.log(`ESLint ratchet: ${total(current)} problems (baseline ${total(baseline)})${ok ? "" : " — FAILED"}`);
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
