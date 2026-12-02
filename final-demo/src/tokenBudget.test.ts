import { test } from "node:test";
import assert from "node:assert/strict";
import { TokenBudget, CappedError, RUN_CAP_TOKENS, REQUEST_CAP_TOKENS } from "./tokenBudget.js";
import { guardPatch, checkUpgradePreserved, guardDiffLines } from "./guards.js";
import { DEFAULT_TEST_CMD } from "./container.js";
import { validateWorkerOutput } from "./workerSchema.js";
import { classify, triageToFailureClass } from "./triage.js";
import { referencedLines } from "./sliceSnippets.js";
import { integrate } from "./workers/integrate.js";

test("budget charges input+output and caps at 100k", () => {
  const b = new TokenBudget();
  b.charge(60_000, 10_000);
  assert.equal(b.tally().total, 70_000);
  assert.throws(() => b.charge(20_000, 15_000), CappedError);
});

test("single request over 200k input is capped", () => {
  const b = new TokenBudget();
  assert.throws(() => b.charge(REQUEST_CAP_TOKENS + 1, 0), (e: unknown) => e instanceof CappedError && (e as CappedError).reason === "request-cap-exceeded");
});

test("guard rejects downgrade / test edits / suppressions", () => {
  assert.equal(guardPatch([{ path: "src/index.ts", newContent: "export const x = 1;" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, true);
  assert.equal(guardPatch([{ path: "src/index.test.ts", newContent: "x" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
  assert.equal(guardPatch([{ path: ".github/workflows/ci.yml", newContent: "x" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
  assert.equal(guardPatch([{ path: "src/index.ts", newContent: "// @ts-ignore\nx" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
  assert.equal(guardPatch([{ path: "src/index.ts", newContent: "const y = z as any;" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
  assert.equal(guardPatch([{ path: "src/index.ts", newContent: "it.skip('x', () => {})" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
  assert.equal(guardPatch([{ path: "src/index.ts", newContent: "describe.only('x', () => {})" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
});

test("upgrade-preserved check requires new version installed", () => {
  const pkg = JSON.stringify({ dependencies: { "foo": "^2.0.0" } });
  assert.equal(checkUpgradePreserved(pkg, '"foo": {"version":"2.0.0"}', "foo", "2.0.0").ok, true);
  const old = JSON.stringify({ dependencies: { "foo": "^1.2.0" } });
  assert.equal(checkUpgradePreserved(old, '"foo": {"version":"1.2.0"}', "foo", "2.0.0").ok, false);
  assert.equal(guardDiffLines("--- a\n+++ b\n" + "+x\n".repeat(60), 10).ok, false);
  assert.equal(RUN_CAP_TOKENS, 100_000);
});

test("manifest edits allowed only for missing-dependency", () => {
  const patch = [{ path: "package.json", newContent: JSON.stringify({ dependencies: { foo: "^2.0.0" } }) }];
  assert.equal(guardPatch(patch, "foo", "2.0.0", { humanFixLines: 10, failureClass: "breaking-api" }).ok, false);
  assert.equal(guardPatch(patch, "foo", "2.0.0", { humanFixLines: 10, failureClass: "import-config" }).ok, false);
  assert.equal(guardPatch(patch, "foo", "2.0.0", { humanFixLines: 10, failureClass: "missing-dependency" }).ok, true);
  assert.equal(guardPatch([{ path: "package-lock.json", newContent: "{}" }], "foo", "2.0.0", { humanFixLines: 10, failureClass: "breaking-api" }).ok, false);
});

test("config tampering is blocked", () => {
  const oldTs = JSON.stringify({ compilerOptions: { strict: true } });
  const lowered = JSON.stringify({ compilerOptions: { strict: false } });
  assert.equal(guardPatch([{ path: "tsconfig.json", newContent: lowered }], "foo", "2.0.0", { humanFixLines: 10, oldContents: { "tsconfig.json": oldTs } }).ok, false);
  assert.equal(guardPatch([{ path: "eslint.config.js", newContent: "x" }], "foo", "2.0.0", { humanFixLines: 10 }).ok, false);
  const oldPkg = JSON.stringify({ scripts: { build: "tsc" } });
  const stub = JSON.stringify({ scripts: { build: "echo ok" } });
  assert.equal(guardPatch([{ path: "package.json", newContent: stub }], "foo", "2.0.0", { humanFixLines: 10, failureClass: "missing-dependency", oldContents: { "package.json": oldPkg } }).ok, false);
});

test("container default runs install + build + test", () => {
  assert.equal(DEFAULT_TEST_CMD.includes("npm ci"), true);
  assert.equal(DEFAULT_TEST_CMD.includes("npm run build"), true);
  assert.equal(DEFAULT_TEST_CMD.includes("npm test"), true);
});

test("usd cap applies only when rates configured", () => {
  const b = new TokenBudget({ rates: { inputPerM: 1.25, outputPerM: 4.25 }, usdCap: 0.1 });
  assert.throws(
    () => b.charge(50_000, 10_000), // $0.105 -> over $0.10
    (e: unknown) => e instanceof CappedError && (e as CappedError).reason === "usd-cap-exceeded",
  );
});

test("usd tracking without cap", () => {
  const b = new TokenBudget({ rates: { inputPerM: 1, outputPerM: 2 }, usdCap: 9.5 });
  b.charge(10_000, 5_000);
  assert.equal(Math.abs(b.tally().usd - 0.02) < 1e-9, true);
});

test("cached input bills at cached rate, counts toward token cap", () => {
  const b = new TokenBudget();
  b.charge(10_000, 5_000, 40_000); // $0.001 + $0.00016 + $0.0025 at Ember rates
  assert.equal(b.tally().total, 55_000);
  assert.equal(Math.abs(b.tally().usd - 0.00366) < 1e-9, true);
});

test("worker output schema validates change list", () => {
  assert.equal(validateWorkerOutput({ patches: [{ path: "src/a.ts", newContent: "x" }], summary: "s" }).summary, "s");
  assert.throws(() => validateWorkerOutput({ patches: [{ path: "", newContent: "x" }] }));
  assert.throws(() => validateWorkerOutput({ patches: [{ path: "src/a.ts" }] }));
  assert.throws(() => validateWorkerOutput({ summary: "no patches" }));
});

test("triage classifies spec failures and routes peer out", () => {
  assert.equal(classify("Cannot find module 'zod'", "").klass, "missing-dependency");
  assert.equal(classify("src/a.ts(5,1): error TS2345: not assignable", "").klass, "breaking-api");
  assert.equal(classify("src/a.ts(1,1): error TS2307: Cannot find module", "").klass, "missing-dependency");
  const peer = classify("npm ERR! peer dep x could not resolve", "");
  assert.equal(peer.klass, "peer-conflict");
  assert.equal(peer.routedOut, true);
  assert.equal(triageToFailureClass(classify("Cannot find module 'x'", "")), "missing-dependency");
});

test("snippet refs and integrator conflicts", () => {
  const refs = referencedLines("src/profile.ts(5,18): error\nsrc/a.ts:12:3 error");
  assert.equal(refs.length, 2);
  assert.equal(integrate([[{ path: "a.ts", newContent: "x" }], [{ path: "b.ts", newContent: "y" }]]).ok, true);
  const conflict = integrate([[{ path: "a.ts", newContent: "x" }], [{ path: "a.ts", newContent: "y" }]]);
  assert.equal(conflict.ok, false);
});

test("downgrade in manifest fails even when lock text mentions new version", () => {
  const downgraded = JSON.stringify({ dependencies: { zod: "^3.23.8" } });
  const diffWithNew = '"zod": {"version":"4.0.0"} ^4.0.0';
  assert.equal(checkUpgradePreserved(downgraded, diffWithNew, "zod", "4.0.0").ok, false);
  const good = JSON.stringify({ dependencies: { zod: "^4.0.0" } });
  assert.equal(checkUpgradePreserved(good, diffWithNew, "zod", "4.0.0").ok, true);
});

test("undeclared dep falls back to lockfile new-version evidence (Patro case)", () => {
  const patroPkg = JSON.stringify({ dependencies: { react: "^18.3.1" } });
  assert.equal(checkUpgradePreserved(patroPkg, '"zod": {"version":"4.0.0"}', "zod", "4.0.0").ok, true);
  assert.equal(checkUpgradePreserved(patroPkg, '"zod": {"version":"3.23.8"}', "zod", "4.0.0").ok, false);
});
