import type { CommanderError } from 'commander';
import { flushOutput, machineMode, partialState, writeFinal } from './json-mode.js';
import { errStyle } from './style.js';
import { uniqueSuggestion } from './suggest.js';

/**
 * Exit codes, shared with the Web CLI `inv` (`invd --help` and the README list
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
    /** The answer was no problem document (a proxy or gateway page): typed from the status, nothing of the page is kept. */
    public upstream = false,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** One refused argument of a local problem, in the shape of the API's `errors[]` items. */
export interface LocalIssue {
  /** The parameter's name in the API (`period`), else the word as typed (`--limti`). */
  param: string;
  /** How the command line spells it (`--period`). */
  flag?: string;
  code?: string;
  detail: string;
  reason: 'unknown_key' | 'required' | 'type' | 'enum' | 'format' | 'range' | 'conflict' | 'limit';
  expected?: Record<string, unknown>;
  remedy: string;
  /** The one accepted value a typo is a single edit away from; offered, never applied. */
  suggestion?: string;
}

/** What a script reads of a local problem; the API's names, without the status and ids only a server has. */
export interface LocalProblem {
  code?: string;
  action?: 'edit' | 'discover' | 'wait' | 'authenticate' | 'ask' | 'stop';
  retryable?: boolean;
  remedy?: string;
  errors?: LocalIssue[];
}

/** An error of `invd` itself that says how to go on (`problem`) and how the process ends (`exitCode`). */
export class LocalError extends Error {
  constructor(message: string, readonly exitCode: number, readonly problem: LocalProblem) {
    super(message);
    this.name = 'LocalError';
  }
}

/** A command line `invd` refuses before any request (wrong value, missing argument, a needed confirmation). Exit 2. */
export class UsageError extends LocalError {
  constructor(message: string, problem: LocalProblem = {}) {
    super(message, EXIT.usage, { code: 'invalid_parameter', action: 'edit', ...problem });
    this.name = 'UsageError';
  }
}

/** One refused argument: its remedy is the error's. */
export const issueError = (issue: LocalIssue, action: LocalProblem['action'] = 'edit'): UsageError =>
  new UsageError(issue.detail, { code: issue.code, action, remedy: issue.remedy, errors: [issue] });

/** The request was sent or could not be sent, and no answer arrived. */
export class NoAnswerError extends LocalError {
  constructor(message: string, problem: LocalProblem) {
    super(message, EXIT.failure, problem);
    this.name = 'NoAnswerError';
  }
}

/** No API key anywhere (`INVD_API_KEY`, `.env`, keychain, config). Exit 4. */
export class AuthRequiredError extends LocalError {
  constructor(message = 'No API key configured. Run: invd auth login') {
    super(message, EXIT.auth, { code: 'unauthorized', action: 'authenticate', remedy: 'Run: invd auth login' });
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
export class PartialDownloadError extends LocalError {
  constructor(public received: number, public expected?: number) {
    const of = expected === undefined ? 'of an unknown length' : `of ${expected}`;
    super(`Partial download: received ${received} bytes ${of}; nothing was saved (run the command again)`, EXIT.partial, {
      code: 'partial_download', action: 'wait', remedy: 'Run the command again.',
    });
    this.name = 'PartialDownloadError';
  }
}

/**
 * A background job (`invd bulk export --wait`) that ended without a file: `failed` exits 1 (refused / failed), `expired`
 * exits 3 (not found — the API answers an expired export's download with 404 `not_found`), an unknown status exits 1.
 */
export class JobEndedError extends LocalError {
  constructor(message: string, public status: string) {
    super(message, status === 'expired' ? EXIT.notFound : EXIT.failure, {
      code: status === 'expired' ? 'job_expired' : 'job_failed', action: 'stop',
    });
    this.name = 'JobEndedError';
  }
}

/** Saved bytes that do not match the size / SHA-256 / media type the API stated: nothing was saved. Exit 5. */
export class IntegrityError extends LocalError {
  constructor(message: string) {
    super(message, EXIT.integrity, { code: 'integrity_failed', action: 'stop' });
    this.name = 'IntegrityError';
  }
}

/** Problem `code`s with their own exit code; any other API error exits 1. */
const CODE_EXIT: Readonly<Record<string, number>> = {
  invalid_parameter: EXIT.usage,
  unknown_parameter: EXIT.usage,
  cursor_mismatch: EXIT.usage,
  update_base_unusable: EXIT.usage,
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

/** Commander's own exits: asked-for help and version are 0; anything else, a group without its subcommand included, is usage (2). */
export function exitCodeOfCommanderError(error: { code: string; exitCode: number }): number {
  return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
}

/** Commander's "Allowed choices are a, b, c." as a list. */
const allowedChoices = (message: string): string[] =>
  (/Allowed choices are (.+?)\.?\s*$/s.exec(message)?.[1] ?? '').split(',').map(item => item.trim()).filter(Boolean);

/** The long spelling in a flag definition (`-p, --period <value>` → `--period`). */
const longFlag = (definition: string): string => /--[\w-]+/.exec(definition)?.[0] ?? definition;

/** Commander's message without its `error: ` prefix and its suggestion line. */
const commanderDetail = (message: string): string =>
  message.replace(/^error: /, '').replace(/\n?\(Did you mean [^)]*\)\??/s, '').trim();

/**
 * A command line commander refused → the usage error of the same shape as `invd`'s own. The texts are those of the
 * pinned commander 12 (`tests/unit/shared/commander-errors.test.ts` drives every case through the real parser).
 */
export function usageErrorOf(error: Pick<CommanderError, 'code' | 'message'>): UsageError {
  const detail = commanderDetail(error.message);
  const quoted = /'([^']+)'/.exec(detail)?.[1] ?? '';
  const similar = /\(Did you mean (?!one of)([^)?]+)\?\)/.exec(error.message)?.[1]?.trim();
  switch (error.code) {
    case 'commander.unknownOption':
    case 'commander.unknownCommand':
      return issueError({
        param: quoted, code: 'unknown_parameter', detail, reason: 'unknown_key',
        remedy: similar ? `Use ${similar}.` : 'Run the command with --help for what it accepts.',
        ...(similar ? { suggestion: similar } : {}),
      });
    case 'commander.missingArgument':
    case 'commander.missingMandatoryOptionValue':
    case 'commander.optionMissingArgument': {
      const flag = quoted.startsWith('-') ? longFlag(quoted) : undefined;
      return issueError({
        param: flag ?? quoted, ...(flag ? { flag } : {}), detail, reason: 'required',
        remedy: flag ? `Pass ${flag} with a value.` : `Pass <${quoted}>.`,
      });
    }
    case 'commander.invalidArgument': {
      const flag = longFlag(quoted);
      const value = /argument '([^']*)' is invalid/.exec(detail)?.[1] ?? '';
      const choices = allowedChoices(detail);
      const suggestion = uniqueSuggestion(value, choices);
      return issueError({
        param: flag, flag, detail, reason: choices.length > 0 ? 'enum' : 'format',
        ...(choices.length > 0 ? { expected: { enum: choices } } : {}),
        remedy: suggestion ? `Use ${flag} ${suggestion}.` : choices.length > 0 ? `Pass one of ${choices.join(', ')}.` : `Correct the value of ${flag}.`,
        ...(suggestion ? { suggestion } : {}),
      });
    }
    case 'commander.excessArguments':
      return issueError({ param: quoted, detail, reason: 'limit', remedy: 'Remove the extra argument, or quote a value that holds spaces.' });
    case 'commander.help':
      return issueError({ param: 'command', detail: 'This command needs a subcommand', reason: 'required', remedy: 'Pick one of the commands listed by --help.' });
    default:
      return new UsageError(detail || 'The command line is not valid', { remedy: 'Run the command with --help for what it accepts.' });
  }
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
  if (error.code === 'insufficient_credits' || error.statusCode === 402) {
    const required = property(error.body, 'credits_required');
    const exportId = field(error.body, 'export_id');
    const details = [
      ...(typeof required === 'number' ? [`needs ${required} credit${required === 1 ? '' : 's'}`] : []),
      ...(exportId ? [`export ${exportId}`] : []),
    ];
    return details.length > 0
      ? `Insufficient credits (${details.join(' · ')}). View your credit balance and plan: invd me show`
      : 'View your credit balance and plan: invd me show';
  }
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

/** Most `errors[]` items printed before "… and N more" (the API sends at most eight and counts the rest). */
const MAX_ISSUES = 8;

/** `✗`, or the word `Error:` where a symbol may not render (`NO_COLOR`, `TERM=dumb`). */
const marker = (): string => (process.env.NO_COLOR || process.env.TERM === 'dumb' ? 'Error:' : '✗');

/** The `errors[]` items of a problem body that carry a detail. */
function issuesOf(body: unknown): Array<{ code?: string; detail: string; param?: string; reason?: string; suggestion?: string }> {
  const items = property(body, 'errors');
  if (!Array.isArray(items)) return [];
  return items.flatMap((item: unknown) => {
    const detail = field(item, 'detail');
    return detail
      ? [{ code: field(item, 'code'), detail, param: field(item, 'param'), reason: field(item, 'reason'), suggestion: field(item, 'suggestion') }]
      : [];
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
    return [`    ${id}${name ? `  ${name}` : ''}${detail ? errStyle.dim(`  (${detail})`) : ''}`];
  });
}

/** How the running command spells the API's parameters (`fiscal_year` → `--fiscal-year`): a correction reads as it is typed. */
let callerFlags: ReadonlyMap<string, string> = new Map();

export function setCallerFlags(flags: ReadonlyMap<string, string>): void {
  callerFlags = flags;
}

/** The API's one-edit corrections in the caller's own flags (`Try: --period quarterly`). Offered, never applied. */
function corrections(issues: ReturnType<typeof issuesOf>): string[] {
  return issues.flatMap(({ param, reason, suggestion }) => {
    if (!suggestion) return [];
    const flag = callerFlags.get(reason === 'unknown_key' ? suggestion : param ?? '');
    if (!flag) return [];
    return [reason === 'unknown_key' ? flag : `${flag} ${suggestion}`];
  });
}

/**
 * An API error in three parts (C2): what failed (`✗ <detail>` with the `code`; one line per `errors[]` item
 * when there are several), what to do (the `invd` hint, else the body's `remedy`), then the request id and the docs
 * URL. Never the HTTP status: the code says it.
 */
function apiErrorLines(error: ApiError): string[] {
  const issues = issuesOf(error.body);
  const failed = issues.length > 1
    ? issues.slice(0, MAX_ISSUES).map(issue => ({ detail: issue.detail, code: issue.code ?? error.code }))
    : [{ detail: error.message || error.errorType, code: error.code }];
  const lines = failed.map(({ detail, code }) => `${errStyle.red(`${marker()} ${detail}`)}${code ? errStyle.dim(`  (${code})`) : ''}`);
  const omitted = property(error.body, 'omitted_count');
  const more = Math.max(0, issues.length - MAX_ISSUES) + (typeof omitted === 'number' ? omitted : 0);
  if (more > 0) lines.push(errStyle.red(`  … and ${more} more`));
  const remedy = apiErrorHint(error) ?? field(error.body, 'remedy');
  if (remedy) lines.push(`  ${remedy}`);
  const tries = corrections(issues);
  if (tries.length > 0) lines.push(`  Try: ${tries.join(' ')}`);
  if (error.code === 'ambiguous_name') lines.push(...candidateLines(error.body));
  const reference = [field(error.body, 'request_id'), field(error.body, 'docs_url')].filter(Boolean).join('  ·  ');
  if (reference) lines.push(errStyle.dim(`  ${reference}`));
  return lines;
}

/** The code of an answer that is no problem document, by status like the SDKs (`502` page → `unavailable`). */
export function codeForStatus(status: number): string {
  const known: Record<number, string> = {
    400: 'invalid_parameter', 401: 'unauthorized', 402: 'insufficient_credits', 403: 'forbidden', 404: 'not_found',
    429: 'rate_limited', 502: 'unavailable', 503: 'unavailable', 504: 'unavailable',
  };
  return known[status] ?? (status >= 500 ? 'internal' : 'invalid_parameter');
}

const actionForStatus = (status: number): string => {
  const known: Record<number, string> = { 400: 'edit', 401: 'authenticate', 404: 'discover', 429: 'wait', 502: 'wait', 503: 'wait', 504: 'wait' };
  return known[status] ?? 'stop';
};

const titleOf = (code: string): string => {
  const words = code.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A file the command names cannot be read or written (`ENOENT`, `EACCES` …). */
const isFileError = (error: Error): boolean => 'syscall' in error && 'path' in error && 'code' in error;

/**
 * The `error` object of the machine channel. An API refusal: every member of its problem body as sent, unknown ones
 * included. A local failure: the same member names without `status`, `request_id` and `docs_url`, which only a server
 * has. Both add `origin` and the process's `exit_code`.
 */
export function problemOf(error: unknown): Record<string, unknown> {
  const exit_code = exitCodeFor(error);
  if (error instanceof PartialResultError) return { ...problemOf(error.cause), exit_code };
  if (error instanceof ApiError) {
    const wait = error.retryAfterMs === undefined ? {} : { retry_after_ms: error.retryAfterMs };
    if (!error.upstream && typeof error.body === 'object' && error.body !== null) {
      return { ...wait, ...error.body, origin: 'api', exit_code };
    }
    const code = error.code ?? codeForStatus(error.statusCode);
    return {
      title: titleOf(code), status: error.statusCode, detail: error.message, code,
      action: actionForStatus(error.statusCode), retryable: false, ...wait, upstream: true, origin: 'api', exit_code,
    };
  }
  const problem: LocalProblem = error instanceof LocalError ? error.problem
    : error instanceof Error && isFileError(error) ? { code: 'file_error', action: 'edit' }
      : { code: 'internal', action: 'stop' };
  const { code = 'invalid_parameter', errors, ...rest } = problem;
  return {
    title: titleOf(code),
    detail: error instanceof Error ? error.message : 'An unexpected error occurred',
    code,
    ...(errors?.[0] ? { param: errors[0].param, errors: errors.map(issue => ({ code, ...issue })) } : {}),
    retryable: false,
    ...rest,
    origin: 'cli',
    exit_code,
  };
}

const answers = new WeakMap<object, Record<string, unknown>>();

/** Keeps the API's answer with the error that followed it: under `--json` the ONE object holds both. */
export function withAnswer<E extends Error>(error: E, answer: unknown): E {
  if (typeof answer === 'object' && answer !== null && !Array.isArray(answer)) answers.set(error, answer as Record<string, unknown>);
  return error;
}

/** Writes the failure to the machine channel: the one `--json` object, or the terminal `--jsonl` record. */
export function writeFailure(error: unknown, problem = problemOf(error)): void {
  const mode = machineMode();
  if (mode === undefined) return;
  const state = partialState();
  const answer = typeof error === 'object' && error !== null ? answers.get(error) : undefined;
  if (mode === 'jsonl') {
    const held = state ?? { written: 0, members: { rows: 0 } };
    writeFinal({ type: held.written > 0 ? 'partial' : 'error', ...held.members, ok: false, error: problem });
    return;
  }
  writeFinal({ ...state?.members, ...answer, ok: false, error: problem });
}

/**
 * Prints an error the way every command does, on stderr: an `ApiError` in its three parts, a `PartialResultError` as
 * its cause followed by the resume line, anything else as what failed and, when known, what to do.
 */
export function printError(error: unknown): void {
  if (error instanceof PartialResultError) {
    printError(error.cause);
    console.error(errStyle.yellow(`Stopped after ${error.written} row(s)${resumeSuffix(error.cursor, error.snapshot)}`));
  } else if (error instanceof ApiError) {
    for (const line of apiErrorLines(error)) console.error(line);
  } else if (error instanceof Error) {
    console.error(errStyle.red(`${marker()} ${error.message}`));
    const remedy = error instanceof LocalError ? error.problem.remedy : undefined;
    if (remedy && !error.message.includes(remedy)) console.error(`  ${remedy}`);
  } else {
    console.error(errStyle.red(`${marker()} An unexpected error occurred`));
  }
}

/** Reports `error` on stderr and on the machine channel, lets a slow pipe take everything, then ends the process. */
export async function failWith(error: unknown): Promise<void> {
  printError(error);
  writeFailure(error);
  await flushOutput();
  process.exit(exitCodeFor(error));
}

/** Wraps a command action: a thrown error is reported and becomes the process's exit code. */
export function withErrorHandling<A extends unknown[]>(fn: (...args: A) => Promise<void>) {
  return async (...args: A): Promise<void> => {
    try {
      await fn(...args);
    } catch (error) {
      await failWith(error);
    }
  };
}
