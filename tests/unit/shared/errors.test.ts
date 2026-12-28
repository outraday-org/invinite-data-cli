import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, EXIT, parseRetryAfter, printError } from '../../../src/shared/errors.js';

describe('parseRetryAfter', () => {
  it('reads delay-seconds', () => {
    expect(parseRetryAfter('3')).toBe(3_000);
    expect(parseRetryAfter('0')).toBe(0);
  });

  it('reads an HTTP date relative to now, never negative', () => {
    const now = Date.parse('2026-10-21T12:00:00Z');
    expect(parseRetryAfter('Wed, 21 Oct 2026 12:00:05 GMT', now)).toBe(5_000);
    expect(parseRetryAfter('Wed, 21 Oct 2026 11:59:00 GMT', now)).toBe(0);
  });

  it('is undefined when absent or unreadable', () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter(undefined)).toBeUndefined();
    expect(parseRetryAfter('')).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});

describe('exit codes', () => {
  it('maps errors to the shared table: 1 / 2 / 3 not found / 4 / 5 / 6 / 7 partial', async () => {
    const { ApiError, AuthRequiredError, EXIT, IntegrityError, PartialDownloadError, PartialResultError, UsageError, exitCodeFor, exitCodeOfCommanderError } = await import('../../../src/shared/errors.js');
    expect(exitCodeFor(new UsageError('x'))).toBe(EXIT.usage);
    expect(exitCodeFor(new PartialResultError(new Error('x'), 3, 'c'))).toBe(EXIT.partial);
    expect(exitCodeFor(new PartialDownloadError(1, 2))).toBe(EXIT.partial);
    expect(exitCodeFor(new AuthRequiredError())).toBe(EXIT.auth);
    expect(exitCodeFor(new IntegrityError('x'))).toBe(EXIT.integrity);
    expect(exitCodeFor(new ApiError(402, 'Payment', 'x'))).toBe(EXIT.credits);
    expect(exitCodeFor(new ApiError(403, 'Forbidden', 'x', undefined, 'plan_required'))).toBe(EXIT.credits);
    expect(exitCodeFor(new ApiError(401, 'Unauthorized', 'x'))).toBe(EXIT.auth);
    expect(exitCodeFor(new ApiError(400, 'Bad', 'x', undefined, 'unknown_parameter'))).toBe(EXIT.usage);
    expect(exitCodeFor(new ApiError(500, 'Internal', 'x', undefined, 'internal'))).toBe(EXIT.failure);
    expect(exitCodeFor(new ApiError(404, 'Not found', 'x', undefined, 'not_found'))).toBe(3);
    expect(exitCodeFor(new ApiError(404, 'Not covered', 'x', undefined, 'not_covered'))).toBe(3);
    expect(exitCodeFor(new ApiError(404, 'Not Found', 'x'))).toBe(3);
    expect(exitCodeFor(new ApiError(403, 'Excluded', 'x', undefined, 'excluded'))).toBe(EXIT.failure);
    expect(EXIT).toEqual({ ok: 0, failure: 1, usage: 2, notFound: 3, auth: 4, integrity: 5, credits: 6, partial: 7 });
    expect(EXIT.partial).toBe(7);
    expect(exitCodeFor(new Error('x'))).toBe(EXIT.failure);
    expect(exitCodeOfCommanderError({ code: 'commander.unknownOption', exitCode: 1 })).toBe(2);
    expect(exitCodeOfCommanderError({ code: 'commander.helpDisplayed', exitCode: 0 })).toBe(0);
    expect(exitCodeOfCommanderError({ code: 'commander.version', exitCode: 0 })).toBe(0);
  });

  it('every problem code of the bundled API contract has its C1 exit code (a new API code fails here)', async () => {
    const { ApiError, EXIT, exitCodeFor } = await import('../../../src/shared/errors.js');
    const contract = JSON.parse(readFileSync(new URL('../../../api-contract.json', import.meta.url), 'utf8')) as {
      problem_codes: Array<{ code: string }>;
    };
    const expected: Record<string, number> = {
      invalid_parameter: EXIT.usage, unknown_parameter: EXIT.usage, cursor_mismatch: EXIT.usage, ambiguous_name: EXIT.usage,
      update_base_unusable: EXIT.usage,
      not_found: EXIT.notFound, not_covered: EXIT.notFound,
      unauthorized: EXIT.auth, forbidden: EXIT.auth,
      plan_required: EXIT.credits, insufficient_credits: EXIT.credits,
      excluded: EXIT.failure, rate_limited: EXIT.failure,
      restart_required: EXIT.failure, idempotency_in_flight: EXIT.failure, conflict: EXIT.failure,
      internal: EXIT.failure, unavailable: EXIT.failure,
      alert_user_limit_reached: EXIT.failure, alert_user_paused: EXIT.failure,
      free_ip_rate_limited: EXIT.failure, free_ip_credits_exhausted: EXIT.credits,
    };
    const codes = contract.problem_codes.map(entry => entry.code);
    expect([...codes].sort()).toEqual(Object.keys(expected).sort());
    // A 400 status: the code alone decides (no 401 / 402 / 404 status fallback in play).
    for (const code of codes) expect(exitCodeFor(new ApiError(400, 'T', 'x', undefined, code)), code).toBe(expected[code]);
  });

  it('a partial result names the resume cursor', async () => {
    const { PartialResultError } = await import('../../../src/shared/errors.js');
    expect(new PartialResultError(new Error('boom'), 50, 'c9').message).toBe('Stopped after 50 row(s): boom — resume with --cursor c9');
  });
});

describe('a plan refusal prints the API sentence before the invd hint', () => {
  it('a Free-trial 403 on live audio shows the server detail, then "invd me show"', () => {
    const detail = 'This endpoint is not part of the Free trial; it needs the Pro plan.';
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
      printError(new ApiError(403, 'Forbidden', detail, undefined, 'plan_required', { code: 'plan_required', detail }));
    } finally {
      spy.mockRestore();
    }
    expect(lines[0]).toContain(detail);
    expect(lines[1]).toContain('This operation needs the Pro plan: invd me show');
  });
});

describe('Free trial and network refusals (Data API 17.0)', () => {
  const linesOf = (error: ApiError): string[] => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
      printError(error);
    } finally {
      spy.mockRestore();
    }
    return lines;
  };
  const problem = (status: number, code: string, detail: string) =>
    new ApiError(status, 'T', detail, undefined, code, { code, detail });

  it('a plan refusal names the paid plan its detail names, else keeps "a higher plan"', () => {
    expect(linesOf(problem(403, 'plan_required', 'This endpoint is not part of the Free trial; it needs the Pro plan.'))[1])
      .toContain('This operation needs the Pro plan: invd me show');
    expect(linesOf(problem(403, 'plan_required', 'This endpoint is not part of the Free trial; it needs the Lite plan.'))[1])
      .toContain('This operation needs the Lite plan: invd me show');
    expect(linesOf(problem(403, 'plan_required', 'This endpoint requires standard plan. Your current plan is pay-as-you-go.'))[1])
      .toContain('This operation needs the Standard plan: invd me show');
    expect(linesOf(problem(403, 'plan_required', 'This insider_trade alert needs the STANDARD plan; your plan is LITE'))[1])
      .toContain('This operation needs the Standard plan: invd me show');
    expect(linesOf(problem(403, 'plan_required', 'The LITE plan evaluates scripts on 1h bars or longer; 5m was asked'))[1])
      .toContain('This operation needs a higher plan: invd me show');
    expect(linesOf(problem(403, 'plan_required', 'The FREE plan allows 0 active alerts and 0 exist.'))[1])
      .toContain('This operation needs a higher plan: invd me show');
  });

  it('the per-IP request bucket: the API sentence, the worded hint, exit 1', async () => {
    const { exitCodeFor } = await import('../../../src/shared/errors.js');
    const error = problem(429, 'free_ip_rate_limited', 'Free keys from this IP address are limited to 30 requests per minute in total. Retry after 42 seconds or upgrade.');
    const lines = linesOf(error);
    expect(lines[0]).toContain('limited to 30 requests per minute');
    expect(lines[1]).toContain('Free keys share a per-IP limit. Wait before retrying.');
    expect(exitCodeFor(error)).toBe(EXIT.failure);
  });

  it('gives the wait from the Retry-After header for an ordinary or shared search cap', () => {
    const error = new ApiError(429, 'Rate limited', 'Shared account cap reached.', 60000, 'rate_limited');
    expect(linesOf(error)[1]).toContain('Retry after 60 seconds.');
  });

  it('the terminal Free network budget: no reset or purchase in the hint, exit 6', async () => {
    const { exitCodeFor } = await import('../../../src/shared/errors.js');
    const error = problem(429, 'free_ip_credits_exhausted', 'The Free plan allows 500 credits per month per IP address across all Free accounts; this address has used them.');
    expect(linesOf(error)[1]).toContain('The CLI will not retry this automatically.');
    expect(linesOf(error)[1]).not.toMatch(/month|reset|buy|purchase/i);
    expect(exitCodeFor(error)).toBe(EXIT.credits);
  });

  it('preserves the candidate one-time trial exhaustion remedy without implying a reset or purchase', () => {
    const error = problem(402, 'insufficient_credits', 'Free trial credits are exhausted. Subscribe to a paid plan to continue.');
    expect(linesOf(error).join(' ')).toContain('Subscribe to a paid plan');
    expect(linesOf(error).join(' ')).not.toMatch(/period|month|reset|buy|purchase/i);
  });

  it('prefers the API remedy over the generic company hint on ETF not_covered refusals', () => {
    const remedy = 'Read this ETF via GET /v1/funds/TQQQ or its holdings via GET /v1/funds/TQQQ/holdings.';
    const etfRefusal = new ApiError(404, 'Not covered', 'TQQQ is one series of a multi-series trust: financials exist only for companies.', undefined, 'not_covered', {
      status: 404,
      code: 'not_covered',
      detail: 'TQQQ is one series of a multi-series trust: financials exist only for companies.',
      remedy,
    });
    expect(linesOf(etfRefusal)[1]).toBe(`  ${remedy}`);

    const bareRefusal = new ApiError(404, 'Not covered', 'Unknown symbol.', undefined, 'not_covered', {
      status: 404,
      code: 'not_covered',
      detail: 'Unknown symbol.',
    });
    expect(linesOf(bareRefusal)[1]).toBe('  Find the company: invd companies list --q <name>');
  });
});
