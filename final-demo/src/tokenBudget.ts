// Per-run token budget. Hard cap: 100k total (input incl. cached + output)
// across all workers and attempts. No single request may exceed 200k input
// tokens (above that the whole request bills at 3x, so we refuse it).
// On exceed: abort the run — no further attempts, no PR — log as `capped`.
// Secondary USD stop ($9.50, Ember rates: $0.10 input, $0.004 cached,
// $0.50 output per M) sits behind the 100k token cap, never replaces it.
// USD is computed from verified Ember rates; uncached vs cached input
// are billed separately.

export const RUN_CAP_TOKENS = 100_000;
export const REQUEST_CAP_TOKENS = 200_000;
export const USD_CAP_USD = 9.5;

export type CappedReason =
  | "run-cap-exceeded"
  | "request-cap-exceeded"
  | "usd-cap-exceeded"
  | "input-unknown";

export const EMBER_RATES = { inputPerM: 0.1, outputPerM: 0.5, cachedPerM: 0.004 } as const;

export interface UsdRates {
  inputPerM: number;
  outputPerM: number;
  cachedPerM?: number;
}

export class CappedError extends Error {
  readonly tally: TokenTally;
  readonly reason: CappedReason;
  constructor(reason: CappedReason, tally: TokenTally) {
    super(`token budget exceeded (${reason}): ${tally.total}/${RUN_CAP_TOKENS}`);
    this.name = "CappedError";
    this.reason = reason;
    this.tally = tally;
  }
}

export interface TokenTally {
  total: number;
  input: number;
  output: number;
  requests: number;
  attemptsUsed: number;
  usd: number;
}

export class TokenBudget {
  private input = 0;
  private output = 0;
  private requests = 0;
  private attemptsUsed = 0;
  private usd = 0;
  private readonly rates?: UsdRates;
  private readonly usdCap?: number;

  constructor(opts?: { rates?: UsdRates; usdCap?: number }) {
    this.rates = opts?.rates ?? { ...EMBER_RATES };
    this.usdCap = opts?.usdCap ?? USD_CAP_USD;
  }

  tally(): TokenTally {
    return {
      total: this.input + this.output,
      input: this.input,
      output: this.output,
      requests: this.requests,
      attemptsUsed: this.attemptsUsed,
      usd: this.usd,
    };
  }

  remaining(): number {
    return RUN_CAP_TOKENS - this.tally().total;
  }

  markAttempt(): void {
    this.attemptsUsed += 1;
  }

  // Charge one request. Checks the per-request cap first (input incl.
  // cached tokens), then the run cap on input+output (incl. cached).
  // `inputTokens` is uncached input; `cachedTokens` is cached input.
  charge(inputTokens: number, outputTokens: number, cachedTokens = 0): TokenTally {
    if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens) || !Number.isFinite(cachedTokens) || inputTokens < 0 || outputTokens < 0 || cachedTokens < 0) {
      throw new CappedError("input-unknown", this.tally());
    }
    const totalInput = inputTokens + cachedTokens;
    if (totalInput > REQUEST_CAP_TOKENS) {
      throw new CappedError("request-cap-exceeded", this.tally());
    }
    this.input += totalInput;
    this.output += outputTokens;
    this.requests += 1;
    if (this.rates) {
      this.usd += (inputTokens * this.rates.inputPerM + cachedTokens * (this.rates.cachedPerM ?? this.rates.inputPerM) + outputTokens * this.rates.outputPerM) / 1_000_000;
    }
    if (this.tally().total > RUN_CAP_TOKENS) {
      throw new CappedError("run-cap-exceeded", this.tally());
    }
    if (this.rates && this.usdCap !== undefined && this.usd > this.usdCap) {
      throw new CappedError("usd-cap-exceeded", this.tally());
    }
    return this.tally();
  }

  // Pre-flight check so callers can abort *before* spending tokens.
  assertCanAfford(estimatedInput: number): void {
    if (estimatedInput > REQUEST_CAP_TOKENS) {
      throw new CappedError("request-cap-exceeded", this.tally());
    }
    if (this.tally().total + estimatedInput > RUN_CAP_TOKENS) {
      throw new CappedError("run-cap-exceeded", this.tally());
    }
  }

  logCapped(reason: CappedReason): string {
    const t = this.tally();
    return `capped: ${reason} tally=${t.total}/${RUN_CAP_TOKENS} input=${t.input} output=${t.output} usd=${t.usd.toFixed(4)} requests=${t.requests} attempts=${t.attemptsUsed}`;
  }
}

// Rough token estimate for pre-flight: ~4 chars per token.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
