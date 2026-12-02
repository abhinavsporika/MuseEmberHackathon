// Per-file snippet slicer for multi-worker fan-out.
// Extracts file:line references from the CI log and returns +-40 lines
// around each referenced line, clamped to the file.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface FileSnippet {
  path: string;
  snippet: string;
  centerLine: number;
  startLine: number;
  endLine: number;
}

const SNIPPET_RADIUS = 40;
const SNIPPET_MAX_CHARS = 8_000;

export function referencedLines(log: string): { path: string; line: number }[] {
  const out: { path: string; line: number }[] = [];
  const seen = new Set<string>();
  // "src/profile.ts(5,18)" (tsc) and "src/index.ts:12:3"
  const re1 = /((?:src|lib|app|test|tests|__tests__)[^\s():]+?\.[cm]?[tj]sx?)\((\d+),/g;
  const re2 = /((?:src|lib|app|test|tests|__tests__)[^\s():]+?\.[cm]?[tj]sx?):(\d+):\d+/g;
  let m: RegExpExecArray | null;
  while ((m = re1.exec(log)) !== null) {
    const key = `${m[1]}:${m[2]}`;
    if (!seen.has(key)) { seen.add(key); out.push({ path: m[1], line: Number(m[2]) }); }
  }
  while ((m = re2.exec(log)) !== null) {
    const key = `${m[1]}:${m[2]}`;
    if (!seen.has(key)) { seen.add(key); out.push({ path: m[1], line: Number(m[2]) }); }
  }
  return out.slice(0, 8);
}

export function extractSnippets(repo: string, log: string): FileSnippet[] {
  return referencedLines(log)
    .map((ref) => {
      const abs = join(repo, ref.path);
      if (!existsSync(abs)) return null;
      const text = readFileSync(abs, "utf8");
      const lines = text.split("\n");
      const start = Math.max(0, ref.line - 1 - SNIPPET_RADIUS);
      const end = Math.min(lines.length, ref.line + SNIPPET_RADIUS);
      let snippet = lines.slice(start, end).join("\n");
      if (snippet.length > SNIPPET_MAX_CHARS) snippet = snippet.slice(0, SNIPPET_MAX_CHARS);
      return {
        path: ref.path,
        snippet,
        centerLine: ref.line,
        startLine: start + 1,
        endLine: end,
      } as FileSnippet;
    })
    .filter((s): s is FileSnippet => s !== null);
}
