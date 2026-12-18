import chalk from 'chalk';
import { isJsonMode } from './json-mode.js';

/**
 * Exit codes, shared with the Web CLI `inv` (backend `tasks/cli-api-alignment` C1; `invd --help` and the README list
 * them): 0 ok, 1 refused / failed, 2 usage (or an answer needed under `--no-input`), 3 not found, 4 not signed in / not
 * allowed, 5 integrity, 6 plan / credits, 7 partial (an unsaved download, an `--all` cut by a failure). 130 / 143 =
 * interrupted (SIGINT / SIGTERM, `src/shared/signals.ts`).
 */
export const EXIT = { ok: 0, failure: 1, usage: 2, notFound: 3, auth: 4, integrity: 5, credits: 6, partial: 7 } as const;

/** A v2 error answer (RFC 9457 problem+json): `code` is stable, `detail` says what happened. */
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    /** The problem's `title` (or the status text). */
    public errorType: string,
    message: string,
    /** The answer's `Retry-After`, in milliseconds (absent when the header was missing or unreadable). */
    public retryAfterMs?: number,
    /** The problem's stable `code` (`invalid_parameter`, `not_covered`, `plan_required` …). */
    public code?: string,
    /** The parsed error body, kept whole (`request_id`, `param`, `errors[]`, `docs_url`) for `--json`. */
    public body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A command line `invd` refuses before any request (wrong value, missing argument, a needed `--yes`). Exit 2. */
export class UsageError extends Error {
  readonly exitCode = EXIT.usage;

  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** No API key anywhere (`INVD_API_KEY`, `.env`, keychain, config). Exit 4. */
export class AuthRequiredError extends Error {
  readonly exitCode = EXIT.auth;

  constructor(message = 'No API key configured. Run: invd auth login') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export const resumeSuffix = (cursor?: string, snapshot?: string): string =>
  cursor ? ` — resume with --cursor ${cursor}${snapshot ? ` --snapshot ${snapshot} (same filters)` : ''}` : '';

/**
 * Part of the answer was written, the rest failed: `--all` stopped on a page after earlier pages were printed
 * (`cursor` resumes it). Exit 7, so a script can resume exactly these (a walk the person stopped exits 130).
 */
export class PartialResultError extends Error {
  readonly exitCode = EXIT.partial;

  constructor(public cause: unknown, public written: number, public cursor?: string, public snapshot?: string) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Stopped after ${written} row(s): ${reason}${resumeSuffix(cursor, snapshot)}`);
    this.name = 'PartialResultError';
  }
}

/**
 * A download whose bytes stopped short of the length the server announced: nothing was saved (the `.part` file is
 * removed). Exit 7 (partial), so a script can retry exactly these.
 */
export class PartialDownloadError extends Error {
  readonly exitCode = EXIT.partial;

  constructor(public received: number, public expected?: number) {
    const of = expected === undefined ? 'of an unknown length' : `of ${expected}`;
    super(`Partial download: received ${received} bytes ${of}; nothing was saved (run the command again)`);
    this.name = 'PartialDownloadError';
  }
}

/**
 * A background job (`invd bulk export --wait`) that ended without a file: `failed` exits 1 (refused / failed), `expired`
 * exits 3 (not found — the API answers an expired export's download with 404 `not_found`), an unknown status exits 1.
 */
export class JobEndedError extends Error {
  readonly exitCode: number;

  constructor(message: string, public status: string) {
    super(message);
    this.name = 'JobEndedError';
    this.exitCode = status === 'expired' ? EXIT.notFound : EXIT.failure;
  }
}

/** Saved bytes that do not match the size / SHA-256 / media type the API stated: nothing was saved. Exit 5. */
export class IntegrityError extends Error {
  readonly exitCode = EXIT.integrity;

  constructor(message: string) {
    super(message);
    this.name = 'IntegrityError';
  }
}

/** Problem `code`s with their own exit code; any other API error exits 1. */
const CODE_EXIT: Readonly<Record<string, number>> = {
  invalid_parameter: EXIT.usage,
  unknown_parameter: EXIT.usage,
  cursor_mismatch: EXIT.usage,
  // A person name that fits several people (409, Data API 19.6): the caller must pick one of the listed ids.
  ambiguous_name: EXIT.usage,
  restart_required: EXIT.failure,
  not_found: EXIT.notFound,
  not_covered: EXIT.notFound,
  unauthorized: EXIT.auth,
  forbidden: EXIT.auth,
  plan_required: EXIT.credits,
  insufficient_credits: EXIT.credits,
  // 429 like `free_ip_rate_limited` (which stays 1: there is no rate-limit exit code), but credits, not a rate: the
  // legacy network refusal is not an ordinary throttle and is never automatically retried.
  free_ip_credits_exhausted: EXIT.credits,
};

/** The process exit code of an error (`ApiError` by its problem `code`, else its status). */
export function exitCodeFor(error: unknown): number {
  if (error instanceof ApiError) {
    const byCode = error.code ? CODE_EXIT[error.code] : undefined;
    if (byCode !== undefined) return byCode;
    if (error.statusCode === 401) return EXIT.auth;
    if (error.statusCode === 402) return EXIT.credits;
    if (error.statusCode === 404) return EXIT.notFound;
    return EXIT.failure;
  }
  if (error instanceof Error && 'exitCode' in error && typeof error.exitCode === 'number') return error.exitCode;
  return EXIT.failure;
}

/** Commander's own exits: help and version keep their code (0, or 1 for help shown on a bare group); anything else is usage (2). */
export function exitCodeOfCommanderError(error: { code: string; exitCode: number }): number {
  if (['commander.helpDisplayed', 'commander.version', 'commander.help', 'commander.executeSubCommandAsync'].includes(error.code)) {
    return error.exitCode;
  }
  return EXIT.usage;
}

/** `Retry-After` as delay-seconds or an HTTP date → milliseconds from `now`; `undefined` when unreadable. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

const property = (body: unknown, key: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;

const field = (body: unknown, key: string): string | undefined => {
  const value = property(body, key);
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/**
 * The paid plan a `plan_required` detail names, capitalised: "… is not part of the Free trial; it needs the Pro plan.",
 * "This endpoint requires standard plan. Your current plan is pay-as-you-go." and an alert type gate's "This price alert
 * needs the LITE plan; …". `undefined` when the detail names none (an alert quota or a script interval refusal).
 */
export function planNamedIn(detail: string): string | undefined {
  const name = /\bneeds the (\w+) plan\b/i.exec(detail)?.[1] ?? /\brequires (\w+) plan\b/i.exec(detail)?.[1];
  return name ? name.charAt(0).toUpperCase() + name.slice(1).toLowerCase() : undefined;
}

/**
 * The `invd` command that fixes an `ApiError`, for the cases `invd` knows better than the API's surface-neutral
 * `remedy` (which names HTTP paths, not commands); `undefined` otherwise.
 */
export function apiErrorHint(error: ApiError): string | undefined {
  if (error.code === 'unauthorized' || error.statusCode === 401) return 'Run: invd auth login';
  if (error.code === 'plan_required') {
    const plan = planNamedIn(error.message);
    return plan ? `This operation needs the ${plan} plan: invd me show` : 'This operation needs a higher plan: invd me show';
  }
  if (error.code === 'insufficient_credits') return 'View your credit balance and plan: invd me show';
  if (error.code === 'free_ip_credits_exhausted') return 'Free credits are exhausted. The CLI will not retry this automatically. View your plan: invd me show';
  if (error.code === 'rate_limited' || error.code === 'free_ip_rate_limited') {
    const wait = error.retryAfterMs === undefined ? 'Wait before retrying' : `Retry after ${Math.ceil(error.retryAfterMs / 1000)} seconds`;
    return error.code === 'free_ip_rate_limited' ? `Free keys share a per-IP limit. ${wait}.` : `${wait}.`;
  }
  if (error.code === 'restart_required') return 'Start the Positions list again without --cursor or --snapshot and replace any partial output.';
  if (error.code === 'not_covered') {
    const reason = field(property(error.body, 'meta'), 'reason');
    if (reason === 'no_structured_statements' || reason === 'registration_form_not_supported') {
      return 'Check the offering and its filing links: invd ipos get <ipo-id> --json';
    }
    return field(error.body, 'remedy') ?? 'Find the company: invd companies list --q <name>';
  }
  return undefined;
}

/** Most `errors[]` items printed before "… and N more". */
const MAX_ISSUES = 5;

/** `✗`, or the word `Error:` where a symbol may not render (`NO_COLOR`, `TERM=dumb`). */
const marker = (): string => (process.env.NO_COLOR || process.env.TERM === 'dumb' ? 'Error:' : '✗');

/** The `errors[]` items (`{param, code, detail}`) of a problem body that carry a detail. */
function issuesOf(body: unknown): Array<{ code?: string; detail: string }> {
  const items = property(body, 'errors');
  if (!Array.isArray(items)) return [];
  return items.flatMap((item: unknown) => {
    const detail = field(item, 'detail');
    return detail ? [{ code: field(item, 'code'), detail }] : [];
  });
}

/** Most `candidates` of an `ambiguous_name` answer printed (the API sends at most 10). */
const MAX_CANDIDATES = 10;

/** The `candidates` of a 409 `ambiguous_name` body as `id  name  (detail)` lines. */
function candidateLines(body: unknown): string[] {
  const items = property(body, 'candidates');
  if (!Array.isArray(items)) return [];
  return items.slice(0, MAX_CANDIDATES).flatMap((item: unknown) => {
    const id = field(item, 'id');
    if (!id) return [];
    const name = field(item, 'name');
    const detail = field(item, 'detail');
    return [`    ${id}${name ? `  ${name}` : ''}${detail ? chalk.dim(`  (${detail})`) : ''}`];
  });
}

/**
 * An API error in at most three parts (C2): what failed (`✗ <detail>` with the `code`; one line per `errors[]` item
 * when there are several), what to do (the `invd` hint, else the body's `remedy`), then the request id and the docs
 * URL. Never the HTTP status: the code says it.
 */
function apiErrorLines(error: ApiError): string[] {
  const issues = issuesOf(error.body);
  const failed = issues.length > 1
    ? issues.slice(0, MAX_ISSUES).map(issue => ({ detail: issue.detail, code: issue.code ?? error.code }))
    : [{ detail: error.message || error.errorType, code: error.code }];
  const lines = failed.map(({ detail, code }) => `${chalk.red(`${marker()} ${detail}`)}${code ? chalk.dim(`  (${code})`) : ''}`);
  if (issues.length > MAX_ISSUES) lines.push(chalk.red(`  … and ${issues.length - MAX_ISSUES} more`));
  const remedy = apiErrorHint(error) ?? field(error.body, 'remedy');
  if (remedy) lines.push(`  ${remedy}`);
  if (error.code === 'ambiguous_name') lines.push(...candidateLines(error.body));
  const reference = [field(error.body, 'request_id'), field(error.body, 'docs_url')].filter(Boolean).join('  ·  ');
  if (reference) lines.push(chalk.dim(`  ${reference}`));
  return lines;
}

/** Under `--json`: the problem body (code, param, errors[], remedy, request_id) as one JSON line, for scripts. */
function printJsonBody(error: ApiError): void {
  if (!isJsonMode() || error.body === undefined || error.body === null) return;
  console.error(JSON.stringify(typeof error.body === 'object' ? error.body : { status: error.statusCode, body: error.body }));
}

/**
 * Prints an error the way every command does: an `ApiError` in its three lines (+ the body as JSON under `--json`),
 * a `PartialResultError` as its cause followed by the resume line, anything else as one line.
 */
export function printError(error: unknown): void {
  if (error instanceof PartialResultError) {
    printError(error.cause);
    console.error(chalk.yellow(`Stopped after ${error.written} row(s)${resumeSuffix(error.cursor, error.snapshot)}`));
  } else if (error instanceof ApiError) {
    for (const line of apiErrorLines(error)) console.error(line);
    printJsonBody(error);
  } else if (error instanceof Error) {
    console.error(chalk.red(`${marker()} ${error.message}`));
  } else {
    console.error(chalk.red(`${marker()} An unexpected error occurred`));
  }
}

/** Wraps a command action: a thrown error is printed and becomes the process's exit code. */
export function withErrorHandling<A extends unknown[]>(fn: (...args: A) => Promise<void>) {
  return async (...args: A): Promise<void> => {
    try {
      await fn(...args);
    } catch (error) {
      printError(error);
      process.exit(exitCodeFor(error));
    }
  };
}
