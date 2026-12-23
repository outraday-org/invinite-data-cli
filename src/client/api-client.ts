import { getApiKey } from '../config/auth.js';
import { getBaseUrl, requestTimeoutMs } from '../config/config-manager.js';
import { ApiError, codeForStatus, NoAnswerError, parseRetryAfter } from '../shared/errors.js';
import { outputMuted, setWriteInFlight } from '../shared/json-mode.js';
import { createSpinner } from '../shared/spinner.js';

export type QueryValue = string | string[] | undefined;
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  /** A path under the base URL (`/v1/filings`); a query string on it is kept. */
  path: string;
  method?: HttpMethod;
  /** An array value is sent as a repeated parameter (`a=1&a=2`); `undefined` / `''` are dropped. */
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  /** Sent as JSON. */
  body?: unknown;
  silent?: boolean;
  /** `false` for a public operation: no API key is resolved or sent (default `true`). */
  auth?: boolean;
  /** `invd api`: a text answer that is no JSON is passed on (never an HTML page, which no API path answers). */
  anyText?: boolean;
}

export interface ApiResponse<T = unknown> {
  status: number;
  headers: Headers;
  /** The parsed JSON body; `undefined` on a 204 / empty body. */
  body: T;
}

/** The request URL: base URL + path (+ its own query) + `query`. */
export function buildUrl(path: string, query?: RequestOptions['query']): string {
  const base = getBaseUrl().replace(/\/+$/, '');
  const url = new URL(`${base}${path.startsWith('/') ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== '') url.searchParams.append(key, item);
    }
  }
  return url.toString();
}

const text = (body: unknown, key: string): string | undefined => {
  if (typeof body !== 'object' || body === null) return undefined;
  const value: unknown = Reflect.get(body, key);
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/**
 * A refused answer → `ApiError`: problem+json (`title`, `detail`, `code`); an answer without a `code` (a proxy page, an
 * empty 502, the login routes' `{error}`) is typed from its status, and no id is invented for it.
 */
async function apiErrorFrom(response: Response): Promise<ApiError> {
  const raw = await response.text().catch(() => '');
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw || null;
  }
  const upstream = text(body, 'code') === undefined;
  return new ApiError(
    response.status,
    text(body, 'title') ?? text(body, 'error') ?? (response.statusText || 'Unknown Error'),
    text(body, 'detail') ?? text(body, 'message') ?? `Request failed with status ${response.status}`,
    parseRetryAfter(response.headers?.get('Retry-After')),
    text(body, 'code') ?? (upstream ? codeForStatus(response.status) : undefined),
    body ?? undefined,
    upstream,
  );
}

export interface CreditUsage {
  /** Sum of reported `X-Credits-Charged` values (`--all` pages included); `null` when no response reported a debit. */
  charged: number | null;
  /** The last `X-Credits-Remaining` (included credits left in the period); `null` when no response carried it. */
  remaining: number | null;
  requests: number;
}

let creditUsage: CreditUsage | null = null;

function readCreditHeader(response: Response, name: string): number | null {
  const raw = response.headers.get(name);
  if (raw === null || !/^\d+$/u.test(raw)) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) ? amount : null;
}

function recordCredits(response: Response): void {
  const charged = readCreditHeader(response, 'X-Credits-Charged');
  const remaining = readCreditHeader(response, 'X-Credits-Remaining');
  if (charged === null && remaining === null) return;
  creditUsage = {
    charged: charged === null ? creditUsage?.charged ?? null : (creditUsage?.charged ?? 0) + charged,
    remaining: remaining ?? creditUsage?.remaining ?? null,
    requests: (creditUsage?.requests ?? 0) + 1,
  };
}

/** What this invocation's requests cost so far, then reset; `null` when no response carried a credit header. */
export function takeCreditUsage(): CreditUsage | null {
  const usage = creditUsage;
  creditUsage = null;
  return usage;
}

export function formatCreditUsage(usage: CreditUsage): string {
  return `credits: ${usage.charged ?? '—'} · remaining: ${usage.remaining ?? '—'}`;
}

/** POST routes that only read (their body is the question): a lost answer changes nothing. */
const READING_POSTS: ReadonlySet<string> = new Set(['/v1/screen', '/v1/alert-subjects:resolve']);

export const isRead = (method: HttpMethod, path: string): boolean =>
  method === 'GET' || (method === 'POST' && READING_POSTS.has(path.split('?')[0] ?? path));

/** The connection was never made: nothing can have been sent. */
const NOT_CONNECTED: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

const causeCode = (error: unknown): string => {
  const cause = error instanceof Error ? error.cause : undefined;
  return typeof cause === 'object' && cause !== null && 'code' in cause ? String(cause.code) : '';
};

/** A write whose result nobody told us: read back, never sent again by itself. */
const unknownOutcome = (what: string): NoAnswerError => new NoAnswerError(`${what}. The request may have been carried out.`, {
  code: 'outcome_unknown', action: 'discover', remedy: 'Read the resource back before you send the request again.',
});

/** A 2xx answer that is no JSON came from something in front of the API (a proxy, a sign-in page): no success. */
function notJson(method: HttpMethod, path: string, status: number): NoAnswerError {
  const what = `${method} ${path} was answered ${status} by something that is not the API (no JSON)`;
  return isRead(method, path) ? new NoAnswerError(what, {
    code: 'unavailable', action: 'stop', remedy: 'Check base_url (invd config get base_url) and any proxy in between.',
  }) : unknownOutcome(what);
}

/**
 * No answer arrived: a timeout or a broken connection. A read may be sent again by the caller (never by `invd`: the
 * lost answer may have been billed). A write that may have arrived is `outcome_unknown`.
 */
export function noAnswer(error: unknown, method: HttpMethod, path: string, timeoutMs: number): NoAnswerError | undefined {
  const timedOut = error instanceof Error && error.name === 'TimeoutError';
  if (!timedOut && !(error instanceof TypeError)) return undefined;
  const code = causeCode(error);
  const what = timedOut
    ? `No answer within ${timeoutMs / 1000} s (${method} ${path})`
    : `The API could not be reached (${code || (error instanceof Error ? error.message : 'network error')})`;
  if (!isRead(method, path) && !NOT_CONNECTED.has(code)) return unknownOutcome(what);
  return new NoAnswerError(what, {
    code: timedOut ? 'timeout' : 'network_error',
    action: 'wait',
    retryable: isRead(method, path),
    remedy: timedOut ? 'Ask for less (--limit), or raise timeout_seconds (invd config set timeout_seconds 120).' : 'Check the network and base_url, then run the command again.',
  });
}

/** One request, at most `timeout_seconds` long. A non-2xx answer throws `ApiError`; the body is parsed as JSON when there is one. */
export async function apiCall<T = unknown>(opts: RequestOptions): Promise<ApiResponse<T>> {
  // An interrupt is ending the process: nothing more is asked for, and billed, for nobody.
  if (outputMuted()) await new Promise(() => undefined);
  const method = opts.method ?? 'GET';
  const timeoutMs = requestTimeoutMs();
  const url = buildUrl(opts.path, opts.query);
  const spinner = opts.silent ? null : createSpinner(opts.method && opts.method !== 'GET' ? 'Sending request...' : 'Fetching data...');
  try {
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    if (opts.auth !== false) headers.Authorization = `Bearer ${await getApiKey()}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (!isRead(method, opts.path)) setWriteInFlight(`${method} ${opts.path}`);
    const response = await fetch(url, {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    recordCredits(response);
    if (!response.ok) {
      const refused = await apiErrorFrom(response);
      // A gateway gave up waiting, the API did not refuse: a write may have been carried out.
      if (refused.upstream && response.status >= 500 && !isRead(method, opts.path)) throw unknownOutcome(`A gateway answered ${response.status} (${method} ${opts.path})`);
      throw refused;
    }
    const raw = response.status === 204 ? '' : await response.text();
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      if (!opts.anyText || /\bhtml\b/i.test(response.headers.get('Content-Type') ?? '')) throw notJson(method, opts.path, response.status);
      body = raw;
    }
    spinner?.succeed('Done');
    return { status: response.status, headers: response.headers ?? new Headers(), body: body as T };
  } catch (error) {
    spinner?.fail('Failed');
    throw noAnswer(error, method, opts.path, timeoutMs) ?? error;
  } finally {
    setWriteInFlight(undefined);
  }
}

/** A GET's body. */
export async function apiGet<T = unknown>(opts: Omit<RequestOptions, 'method' | 'body'>): Promise<T> {
  return (await apiCall<T>({ ...opts, method: 'GET' })).body;
}
