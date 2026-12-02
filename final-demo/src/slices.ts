// Slicers: keep the model context small enough to survive the 100k run cap.
// Only the failing tail of the log and the version-relevant parts of the
// lockfile diff are ever sent to the model.

const MAX_LOG_CHARS = 8_000;
const MAX_DIFF_CHARS = 8_000;
const MAX_CONTEXT_CHARS = 24_000;

export interface SlicedInputs {
  logTail: string;
  diffSummary: string;
  modelContext: string;
}

// Last N chars of the CI log; error lines are kept verbatim.
export function sliceErrorLog(raw: string): string {
  const text = raw.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  // Find the first failure marker and keep everything after it; otherwise tail.
  const failIdx = lines.map((l, i) => (/error|Error|FAIL|✗|npm ERR/i.test(l) ? i : -1)).filter((i) => i >= 0);
  const start = failIdx.length ? Math.max(0, failIdx[0] - 5) : Math.max(0, lines.length - 120);
  let tail = lines.slice(start).join("\n");
  if (tail.length > MAX_LOG_CHARS) tail = tail.slice(-MAX_LOG_CHARS);
  const head = lines.length > 400 ? `…(${lines.length} lines total, showing failing tail)…\n` : "";
  return head + tail;
}

export interface UpgradedDep {
  name: string;
  oldVersion: string;
  newVersion: string;
}

// Extract name/old->new from package-lock.json or pnpm/yarn diff text.
// Falls back to any `name@old -> name@new` style lines.
export function parseLockfileDiff(diff: string): UpgradedDep[] {
  const out: UpgradedDep[] = [];
  // package-lock: key line "node_modules/foo": { then +/- "version": "x".
  const minus: Record<string, string> = {};
  const plus: Record<string, string> = {};
  let current = "";
  for (const line of diff.split("\n")) {
    const key = line.match(/"([^"]+)":\s*\{/);
    if (key) current = key[1].replace(/^node_modules\//, "");
    const ver = line.match(/"version"\s*:\s*"([^"]+)"/);
    if (ver && current) {
      if (line.startsWith("-") && !line.startsWith("---")) minus[current] = ver[1];
      else if (line.startsWith("+") && !line.startsWith("+++")) plus[current] = ver[1];
    }
    // package.json dep range: "foo": "^1.2.0" -> "^2.0.0"
    const dep = line.match(/^\s*([+-])\s*"([^"]+)"\s*:\s*"([^"]+)"/);
    if (dep && dep[2] !== "version" && dep[2] !== "name") {
      if (dep[1] === "-") minus[dep[2]] = dep[3].replace(/^[\^~>=< ]+/, "");
      else plus[dep[2]] = dep[3].replace(/^[\^~>=< ]+/, "");
    }
  }
  for (const name of Object.keys(plus)) {
    if (minus[name] && minus[name] !== plus[name]) {
      out.push({ name, oldVersion: minus[name], newVersion: plus[name] });
    }
  }
  // pnpm / yarn style:  foo@1.2.3 -> foo@2.0.0  or  +foo@2.0.0
  const ArrowRe = /([@\w/-]+)@([\d][^\s]*)[^\n]*->\s*\1@([\d][^\s]*)/g;
  let am: RegExpExecArray | null;
  while ((am = ArrowRe.exec(diff)) !== null) {
    const mm: RegExpExecArray = am;
    if (!out.some((d) => d.name === mm[1])) out.push({ name: mm[1], oldVersion: mm[2], newVersion: mm[3] });
  }
  return out.slice(0, 20);
}

export function sliceLockfileDiff(diff: string, upgraded: UpgradedDep[]): string {
  const keep = new Set(upgraded.map((d) => d.name));
  const lines = diff.split("\n");
  const kept: string[] = [];
  let capture = false;
  for (const line of lines) {
    const hit = [...keep].some((n) => line.includes(n));
    if (hit) {
      capture = true;
      kept.push(line);
    } else if (capture && /^[-+@#]/.test(line) && line.length < 240) {
      kept.push(line);
    }
    if (kept.length > 300) break;
  }
  let body = kept.length >= 3 ? kept.join("\n") : diff.slice(0, MAX_DIFF_CHARS);
  if (body.length > MAX_DIFF_CHARS) body = body.slice(0, MAX_DIFF_CHARS);
  const header = upgraded.length
    ? `Upgraded: ${upgraded.map((d) => `${d.name} ${d.oldVersion} -> ${d.newVersion}`).join("; ")}\n`
    : "";
  return header + body;
}

export function composeModelContext(logTail: string, diffSummary: string, repoFiles: { path: string; content: string }[]): string {
  let ctx = `CI LOG (tail)\n${logTail}\n\nLOCKFILE DIFF\n${diffSummary}\n\nREPO FILES\n`;
  for (const f of repoFiles) {
    const clipped = f.content.length > 6_000 ? f.content.slice(0, 6_000) + "\n…[truncated]" : f.content;
    ctx += `\n--- ${f.path} ---\n${clipped}\n`;
    if (ctx.length > MAX_CONTEXT_CHARS) {
      ctx += "\n…[context budget reached, remaining files omitted]";
      break;
    }
  }
  return ctx;
}

export function sliceInputs(rawLog: string, rawDiff: string, repoFiles: { path: string; content: string }[]): SlicedInputs {
  const logTail = sliceErrorLog(rawLog);
  const upgraded = parseLockfileDiff(rawDiff);
  const diffSummary = sliceLockfileDiff(rawDiff, upgraded);
  const modelContext = composeModelContext(logTail, diffSummary, repoFiles);
  return { logTail, diffSummary, modelContext };
}
