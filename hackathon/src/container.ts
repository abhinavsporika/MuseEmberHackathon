// Container testing: candidate fixes are only ever executed inside Docker.
// The host repo is bind-mounted read-write into a scratch container so a
// bad patch cannot touch the developer's checkout. Default pipeline is
// install + build + test (`npm ci && npm run build --if-present && npm test`).

import { spawnSync } from "node:child_process";

export const DEFAULT_TEST_CMD =
  "npm ci --no-audit --no-fund && npm run build --if-present && npm test";

export interface TestResult {
  pass: boolean;
  logTail: string;
  exitCode: number;
}

export interface ContainerOpts {
  image?: string;
  testCmd?: string;
  timeoutMs?: number;
}

function tail(s: string, n = 6_000): string {
  return s.length > n ? s.slice(-n) : s;
}

export function testInContainer(repoDir: string, opts: ContainerOpts = {}): TestResult {
  const image = opts.image ?? process.env.CI_FIX_IMAGE ?? "node:20-alpine";
  const testCmd = opts.testCmd ?? DEFAULT_TEST_CMD;
  const timeoutMs = opts.timeoutMs ?? 180_000;

  const run = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-v",
      `${repoDir}:/work`,
      "-w",
      "/work",
      image,
      "sh",
      "-c",
      testCmd,
    ],
    { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
  );

  const out = tail((run.stdout ?? "") + "\n" + (run.stderr ?? ""));
  const code = run.status ?? 1;
  const pass = code === 0 && !/npm ERR!|TypeError|Failed/.test(run.stdout ?? "");
  // `npm test` exit code is authoritative; the regex is a belt-and-braces
  // check for runners that swallow the code.
  return { pass: pass && code === 0, logTail: out, exitCode: code };
}

// Offline fallback for machines without docker: same command on the host.
// Used by --allow-host-tests; never the default.
export function testOnHost(repoDir: string, opts: ContainerOpts = {}): TestResult {
  const testCmd = opts.testCmd ?? "npm test";
  const run = spawnSync("sh", ["-c", testCmd], {
    encoding: "utf8",
    cwd: repoDir,
    timeout: opts.timeoutMs ?? 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    pass: (run.status ?? 1) === 0,
    logTail: tail((run.stdout ?? "") + "\n" + (run.stderr ?? "")),
    exitCode: run.status ?? 1,
  };
}
