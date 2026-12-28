import { apiCall, type ApiResponse, type RequestOptions } from './api-client.js';
import { pick } from '../formatters/flatten.js';
import { ApiError, LocalError, EXIT, UsageError } from '../shared/errors.js';
import { flushOutput } from '../shared/json-mode.js';
import { createSpinner } from '../shared/spinner.js';

/**
 * How `--all` waits out a refused page instead of dropping the pages it already holds: a 429 (the API's admission
 * limit) or 503 is retried up to `retries` times, each after the answer's `Retry-After`, else `baseDelayMs * 2^n`,
 * only if the delay fits `maxDelayMs`. A longer Retry-After ends the walk rather than retrying early.
 */
export const PAGE_RETRY = { retries: 5, baseDelayMs: 1_000, maxDelayMs: 30_000 } as const;

/**
 * Whether a refused request is worth asking again: a 429 or 503 — never a `free_ip_credits_exhausted` 429, whose
 * legacy `Retry-After` is not a transient request throttle. A one-time trial's `insufficient_credits` is a 402, so it
 * is outside the retry policy as well, and a problem that says `retryable: false` is believed. The one rule of `--all`,
 * `alert-events tail` and `--wait`, which only read.
 */
export const isRetryable = (error: unknown): error is ApiError =>
  error instanceof ApiError && (error.statusCode === 429 || error.statusCode === 503) && error.code !== 'free_ip_credits_exhausted'
  && !(isRecord(error.body) && error.body.retryable === false);

/** The pages `--all` / `--paginate` reads at most unless `--max-pages` says otherwise: every page is billed. */
export const DEFAULT_MAX_PAGES = 1_000;

/** `--max-pages <n>`: a whole number from 1. */
export function parseMaxPages(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_MAX_PAGES;
  if (!/^[1-9]\d*$/.test(raw)) throw new UsageError(`--max-pages expects a whole number of at least 1 (got ${raw})`);
  return Number(raw);
}

/** The walk reached its page limit with more pages left: what was read is a partial result. */
export class PageLimitError extends LocalError {
  constructor(maxPages: number) {
    super(`Reached the limit of ${maxPages} page${maxPages === 1 ? '' : 's'}; more rows exist`, EXIT.partial, {
      code: 'result_too_large', action: 'edit', remedy: 'Continue with the cursor, raise --max-pages, or narrow the filters.',
    });
    this.name = 'PageLimitError';
  }
}

/** Delay before retry, or `undefined` if the server requested a wait beyond the CLI's retry budget. */
export function pageRetryDelayMs(error: ApiError, retry: number): number | undefined {
  if (error.retryAfterMs !== undefined) return error.retryAfterMs <= PAGE_RETRY.maxDelayMs ? error.retryAfterMs : undefined;
  return Math.min(PAGE_RETRY.maxDelayMs, PAGE_RETRY.baseDelayMs * 2 ** retry);
}

const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `rel="next"` target of a `Link` header, if any. */
export function linkNext(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;(.*)$/.exec(part.trim());
    if (match?.[1] && /\brel\s*=\s*"?next"?/i.test(match[2] ?? '')) return match[1];
  }
  return undefined;
}

/** A v2 list page's `next_cursor` (only while `has_more` is not false). */
export function nextCursorOf(body: unknown): string | undefined {
  if (!isRecord(body) || body.has_more === false) return undefined;
  return typeof body.next_cursor === 'string' && body.next_cursor !== '' ? body.next_cursor : undefined;
}

/** The rows of a v2 list page (`data[]`). */
export const rowsOf = (body: unknown): unknown[] => (isRecord(body) && Array.isArray(body.data) ? body.data : []);

interface PositionsPin {
  snapshot: string;
  expiresAt: string;
}

export function positionsPin(body: unknown): PositionsPin | undefined {
  const snapshot = pick(body, 'meta.snapshot');
  const expiresAt = pick(body, 'meta.snapshot_expires_at');
  if (typeof snapshot !== 'string' || !snapshot || typeof expiresAt !== 'string' || !expiresAt) return undefined;
  return { snapshot, expiresAt };
}

/** The request of the page after `page`: `next_cursor` on the same request, else the `Link rel="next"` URL. */
export function nextRequest(request: RequestOptions, page: ApiResponse): RequestOptions | undefined {
  const cursor = nextCursorOf(page.body);
  if (cursor) return { ...request, query: { ...request.query, cursor } };
  const link = linkNext(page.headers.get('Link'));
  if (!link || (isRecord(page.body) && page.body.has_more === false)) return undefined;
  const url = new URL(link, 'http://placeholder');
  const query: Record<string, string[]> = {};
  url.searchParams.forEach((value, key) => { (query[key] ??= []).push(value); });
  return { ...request, path: url.pathname, query };
}

async function fetchPage(request: RequestOptions, onWait: (seconds: number, retry: number) => void): Promise<ApiResponse> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await apiCall({ ...request, silent: true });
    } catch (error) {
      if (!isRetryable(error) || retry >= PAGE_RETRY.retries) throw error;
      const delay = pageRetryDelayMs(error, retry);
      if (delay === undefined) throw error;
      onWait(Math.ceil(delay / 1000), retry + 1);
      await sleep(delay);
    }
  }
}

/**
 * Every page from `first` on, following `next_cursor` (or `Link rel="next"`) until `has_more` is false. A failure
 * after the first page is thrown as is; the caller knows what it already wrote (`PartialResultError`).
 */
export async function* walkPages(
  request: RequestOptions,
  first: ApiResponse,
  options: { pin?: PositionsPin; maxPages?: number; beforeNextPage?: (info: { page: number; pagesFetched: number }) => Promise<void> | void } = {},
): AsyncGenerator<ApiResponse> {
  const { pin, maxPages = DEFAULT_MAX_PAGES, beforeNextPage } = options;
  // A cursor asked for twice would bill the same page for ever.
  const keyOf = ({ path, query }: RequestOptions) => JSON.stringify([
    path,
    // `['c2']` and `'c2'` are the same request.
    Object.entries(query ?? {}).map(([name, value]) => [name, [value ?? []].flat().filter(item => item !== '')] as const)
      .filter(([, values]) => values.length > 0).sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);
  const asked = new Set<string>([keyOf(request)]);
  const following = (current: RequestOptions, page: ApiResponse): RequestOptions | undefined => {
    if (!pin) {
      const found = nextRequest(current, page);
      if (!found && isRecord(page.body) && page.body.has_more === true) throw new Error('The API says more rows exist but names no cursor for them');
      return found;
    }
    const cursor = nextCursorOf(page.body);
    if (cursor) return { ...current, query: { ...current.query, cursor, snapshot: pin.snapshot } };
    if (isRecord(page.body) && page.body.has_more === false) return undefined;
    throw new Error('The Positions page is missing its pinned continuation cursor.');
  };
  yield first;
  // A slow reader: no page is asked for, and billed, before it took the previous one.
  await flushOutput();
  let next = following(request, first);
  let page = 1;
  while (next) {
    if (page >= maxPages) throw new PageLimitError(maxPages);
    const key = keyOf(next);
    if (asked.has(key)) throw new Error('The API answered the same cursor twice; stopped so that no page is billed again');
    asked.add(key);
    await beforeNextPage?.({ page: page + 1, pagesFetched: page });
    page += 1;
    const spinner = createSpinner(`Fetching page ${page}...`);
    try {
      const current = await fetchPage(next, (seconds, retry) => {
        spinner.text = `Page ${page} refused (rate limit) — retry ${retry}/${PAGE_RETRY.retries} in ${seconds}s...`;
      });
      // The API verifies the original pin and cursor together. A rotated signing key can reissue
      // the opaque token, but the original pin's absolute expiry is preserved.
      if (pin && positionsPin(current.body)?.expiresAt !== pin.expiresAt) {
        throw new Error('The Positions continuation changed or omitted the snapshot expiry.');
      }
      spinner.succeed(`Page ${page} fetched`);
      yield current;
      await flushOutput();
      next = following(next, current);
    } catch (error) {
      spinner.fail(`Page ${page} failed`);
      throw error;
    }
  }
}
