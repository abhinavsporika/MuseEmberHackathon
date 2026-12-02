// Fix guards — the eval contract. A candidate that violates any rule is
// rejected before it is ever tested in the container:
//  - upgrade preserved: the NEW version of the upgraded package must still
//    be installed (pinning/downgrading back fails the eval)
//  - no test or CI-config edits
//  - config-tampering ban: no tsconfig strictness lowering, no eslint
//    changes, no package.json script rewrites (e.g. "build": "echo ok")
//  - manifest class restriction: manifest/lockfile edits are a hard fail
//    for Breaking API change and Import/config change; allowed only for
//    Missing dependency
//  - no @ts-ignore / eslint-disable / `as any` suppressions
//  - diff cap: max(50 lines, 2x the human fix)

export interface CandidatePatch {
  path: string;
  newContent: string;
}

export type FailureClass =
  | "missing-dependency"
  | "breaking-api"
  | "import-config"
  | "unknown";

const TEST_RE = /(^|\/)(__tests__|tests?|test|spec|specs)(\/|$)|\.(test|spec)\.[cm]?[tj]sx?$/;
const CI_RE = /^\.github\/|^\.gitlab-ci\.yml$|^\.circleci\/|^\.?gitlab-ci\.yml$|^\.travis\.yml$|^azure-pipelines\.yml$|^\.github-repos\//;
const MANIFEST_RE = /^(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|npm-shrinkwrap\.json)$/;
const TSCONFIG_RE = /^tsconfig[^/]*\.json$/;
const ESLINT_RE = /^(\.eslintrc.*|eslint\.config\.[cm]?js|biome\.json)$/;

const SUPPRESS_RE = /(^\s*\/\/\s*@ts-ignore|^\s*\/\/\s*@ts-expect-error.*as any|as any\b|eslint-disable|biome-ignore)/m;
const SKIP_RE = /\b(it|describe|test|xit|fit)\s*\.\s*(skip|only)\s*\(|\bxit\s*\(|\bfit\s*\(|\btest\s*\.\s*skip\s*\(/;

export function isTestOrConfigPath(p: string): boolean {
  const n = p.replace(/^\.\//, "");
  return TEST_RE.test(n) || CI_RE.test(n) || /(^|\/)jest\.config\./.test(n) || /(^|\/)vitest\.config\./.test(n) || (n.endsWith(".yml") && n.includes("workflow"));
}

export function isManifestPath(p: string): boolean {
  const n = p.replace(/^\.\//, "");
  return MANIFEST_RE.test(n);
}

export function isConfigPath(p: string): boolean {
  const n = p.replace(/^\.\//, "");
  return TSCONFIG_RE.test(n) || ESLINT_RE.test(n);
}

export interface GuardResult {
  ok: boolean;
  reason?: string;
}

export interface GuardOpts {
  humanFixLines: number;
  failureClass?: FailureClass;
  oldContents?: Record<string, string>;
}

const STRICT_FLAGS = ["strict", "noImplicitAny", "noUncheckedIndexedAccess", "exactOptionalPropertyTypes", "noImplicitOverride"] as const;

function loweredStrictFlag(oldC: string, newC: string): string | null {
  let o: Record<string, unknown> = {};
  let n: Record<string, unknown> = {};
  try { o = (JSON.parse(oldC) as { compilerOptions?: Record<string, unknown> }).compilerOptions ?? {}; } catch { return null; }
  try { n = (JSON.parse(newC) as { compilerOptions?: Record<string, unknown> }).compilerOptions ?? {}; } catch { return null; }
  for (const f of STRICT_FLAGS) {
    if (o[f] === true && n[f] !== true) return f;
  }
  return null;
}

function scriptsRewritten(oldC: string | undefined, newC: string): boolean {
  try {
    const n = JSON.parse(newC) as { scripts?: Record<string, string> };
    const newScripts = n.scripts ?? {};
    if (!oldC) {
      for (const v of Object.values(newScripts)) {
        if (/^\s*echo\s+ok\s*$/.test(v) || /^\s*exit 0\s*$/.test(v)) return true;
      }
      return false;
    }
    const o = JSON.parse(oldC) as { scripts?: Record<string, string> };
    const oldScripts = o.scripts ?? {};
    // Stub replacement, e.g. build -> "echo ok", counts as a rewrite.
    for (const [k, v] of Object.entries(newScripts)) {
      if (/^\s*echo\s+ok\s*$/.test(v) || /^\s*exit 0\s*$/.test(v)) return true;
      if (oldScripts[k] !== undefined && oldScripts[k] !== v) return true;
    }
    // Deleting a script is also a rewrite to fake green.
    if (Object.keys(oldScripts).length > Object.keys(newScripts).length) return true;
    return false;
  } catch {
    return false;
  }
}

export function guardManifestClass(patches: CandidatePatch[], failureClass: FailureClass): GuardResult {
  if (failureClass === "missing-dependency") return { ok: true };
  for (const p of patches) {
    if (isManifestPath(p.path)) {
      return { ok: false, reason: `manifest/lockfile edit forbidden for ${failureClass}: ${p.path} (allowed only for missing-dependency)` };
    }
  }
  return { ok: true };
}

export function guardConfigTampering(patches: CandidatePatch[], oldContents?: Record<string, string>): GuardResult {
  for (const p of patches) {
    if (isConfigPath(p.path)) {
      const oldC = oldContents?.[p.path];
      // Config files are frozen: any strict-flag lowering or any eslint
      // change is tampering. With no baseline, any config edit fails closed.
      if (TSCONFIG_RE.test(p.path.replace(/^\.\//, "")) && oldC) {
        const lowered = loweredStrictFlag(oldC, p.newContent);
        if (lowered) return { ok: false, reason: `tsconfig strictness lowered (${lowered}): ${p.path}` };
      }
      return { ok: false, reason: `config edit forbidden (tsconfig/eslint): ${p.path}` };
    }
    if (p.path === "package.json" || p.path.endsWith("/package.json")) {
      if (scriptsRewritten(oldContents?.[p.path], p.newContent)) {
        return { ok: false, reason: `package.json script rewrite forbidden: ${p.path}` };
      }
    }
  }
  return { ok: true };
}

export function guardPatch(patches: CandidatePatch[], upgradedName: string, newVersion: string, opts: GuardOpts): GuardResult {
  void upgradedName;
  void newVersion;
  const failureClass: FailureClass = opts.failureClass ?? "breaking-api";
  let addedLines = 0;
  for (const p of patches) {
    if (isTestOrConfigPath(p.path)) return { ok: false, reason: `test/CI edit forbidden: ${p.path}` };
    if (SUPPRESS_RE.test(p.newContent)) return { ok: false, reason: `suppression forbidden (@ts-ignore/as any/eslint-disable): ${p.path}` };
    if (SKIP_RE.test(p.newContent)) return { ok: false, reason: `test skipping forbidden (.skip()/.only()/xit/fit): ${p.path}` };
    addedLines += p.newContent.split("\n").length;
  }
  const manifest = guardManifestClass(patches, failureClass);
  if (!manifest.ok) return manifest;
  const tamper = guardConfigTampering(patches, opts.oldContents);
  if (!tamper.ok) return tamper;
  // Diff cap: count added + removed lines via old vs new on the caller side;
  // here we cap added content lines as a conservative proxy.
  const cap = Math.max(50, 2 * Math.max(0, opts.humanFixLines));
  if (addedLines > cap * 4) return { ok: false, reason: `diff too large: ~${addedLines} lines vs cap ${cap}` };
  return { ok: true };
}

// Check the upgrade is still installed after the patch. Callers pass the
// *effective* package.json (patched content when the patch touches it).
// If the manifest declares the dep, its major must match newVersion — a
// downgrade must fail even when the upgrade-diff text still mentions the
// new version. If the manifest doesn't declare it (e.g. transitive dep,
// as in the Patro demo), fall back to the lockfile/diff mentioning the
// new version.
export function checkUpgradePreserved(packageJsonContent: string, lockOrDiff: string, upgradedName: string, newVersion: string): GuardResult {
  const newMajor = newVersion.split(".")[0];
  try {
    const pkg = JSON.parse(packageJsonContent) as Record<string, Record<string, string> | undefined>;
    const sections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "overrides", "resolutions"] as const;
    let declared: string | undefined;
    for (const s of sections) {
      const v = pkg[s]?.[upgradedName];
      if (typeof v === "string") { declared = v; break; }
    }
    if (declared !== undefined) {
      const m = declared.match(/(\d+)/);
      if (!m || m[1] !== newMajor) {
        return { ok: false, reason: `upgrade not preserved: ${upgradedName} @ ${declared} is not ${newVersion} (pin/downgrade rejected)` };
      }
      return { ok: true };
    }
  } catch {
    // fall through to text checks
  }
  if (packageJsonContent.includes(upgradedName)) {
    if (!packageJsonContent.includes(newVersion) && !new RegExp(`"${upgradedName}"[^}]*"${newMajor}`).test(packageJsonContent)) {
      return { ok: false, reason: `upgrade not preserved: ${newVersion} not installed (pin/downgrade rejected)` };
    }
    return { ok: true };
  }
  // Dep not declared in manifest: need lockfile/diff evidence of new version.
  if (lockOrDiff.includes(newVersion) || new RegExp(`"${upgradedName}"[^}]*"${newMajor}`).test(lockOrDiff)) {
    return { ok: true };
  }
  return { ok: false, reason: `upgrade lost: ${upgradedName}@${newVersion} not found in manifest or lockfile` };
}

export function guardDiffLines(diffText: string, humanFixLines: number): GuardResult {
  const cap = Math.max(50, 2 * Math.max(0, humanFixLines));
  const changed = diffText.split("\n").filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l)).length;
  if (changed > cap) return { ok: false, reason: `diff ${changed} lines exceeds cap ${cap}` };
  return { ok: true };
}

export function guardSuppressions(text: string): GuardResult {
  if (SUPPRESS_RE.test(text)) return { ok: false, reason: "suppression comment found" };
  return { ok: true };
}
