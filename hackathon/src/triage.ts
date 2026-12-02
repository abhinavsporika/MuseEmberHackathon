// Deterministic triage classifier. Maps CI failure text to spec classes:
// breaking API change, missing dependency, import/config change.
// Peer conflicts and lockfile resolution are routed OUT (no fix attempted).
// No LLM involved — pure regex over the log/diff.

import type { FailureClass } from "./guards.js";

export type TriageClass =
  | "breaking-api"
  | "missing-dependency"
  | "import-config"
  | "peer-conflict"
  | "lockfile"
  | "unknown";

export interface Triage {
  klass: TriageClass;
  routedOut: boolean;
  reason: string;
}

const MISSING_RE = /cannot find module|MODULE_NOT_FOUND|Module not found|Cannot resolve module/i;
const PEER_RE = /peer dep|peerDep|conflicting peer|ERESOLVE|could not resolve/i;
const LOCK_RE = /lockfile.*(out of sync|corrupt|invalid)|npm ERR!.*(lockfile|integrity)/i;
const IMPORT_RE = /cannot find ['"].*['"]|ERR_MODULE_NOT_FOUND|ts(2307|2305|2732)\b|import.*(from|require).*failed/i;
const API_RE = /is not a function|is not assignable|does not exist|TypeError:|TS(2339|2345|2551|2769)\b|removed|deprecated/i;

export function classify(log: string, diff: string): Triage {
  const text = log + "\n" + diff;
  if (PEER_RE.test(text) && !MISSING_RE.test(text)) {
    return { klass: "peer-conflict", routedOut: true, reason: "peer conflict routed out" };
  }
  if (LOCK_RE.test(text)) {
    return { klass: "lockfile", routedOut: true, reason: "lockfile resolution routed out" };
  }
  if (MISSING_RE.test(text)) {
    return { klass: "missing-dependency", routedOut: false, reason: "missing dependency" };
  }
  if (IMPORT_RE.test(text)) {
    return { klass: "import-config", routedOut: false, reason: "import/config change" };
  }
  if (API_RE.test(text)) {
    return { klass: "breaking-api", routedOut: false, reason: "breaking API change" };
  }
  return { klass: "unknown", routedOut: false, reason: "unknown (treated as breaking-api)" };
}

export function triageToFailureClass(t: Triage): FailureClass {
  switch (t.klass) {
    case "missing-dependency":
      return "missing-dependency";
    case "import-config":
      return "import-config";
    default:
      return "breaking-api";
  }
}
