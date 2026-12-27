import { readFile } from 'node:fs/promises';
import { errStyle } from '../shared/style.js';
import { Command, Option } from 'commander';
import { apiCall, buildUrl, isRead, type HttpMethod, type RequestOptions } from '../client/api-client.js';
import { getBaseUrl } from '../config/config-manager.js';
import { parseMaxPages, rowsOf, walkPages } from '../client/pagination.js';
import { checkJq, runJq } from '../output/jq.js';
import { WalkState } from '../output/walk-state.js';
import { emit } from '../output/render.js';
import { inPersonEffect, isApprovalDecision, operationAt } from '../shared/consent.js';
import { issueError, PartialResultError, resumeSuffix, setCallerFlags, UsageError, withErrorHandling } from '../shared/errors.js';
import { holdPartial, machineMode, writeFinal, type MachineMode } from '../shared/json-mode.js';
import { confirmInPerson, readStdin } from '../shared/prompt.js';
import { resumeOnInterrupt } from '../shared/signals.js';
import { setJsonMode } from '../shared/spinner.js';
import { accessLabel, type Manifest } from '../spec-manifest.js';

const METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** Digits a number would change: a CIK's leading zeros, an id beyond the exact integers, more than 15 decimal digits. */
const losesDigits = (raw: string): boolean =>
  /^-?0\d/.test(raw) || (/^-?\d+$/.test(raw) ? !Number.isSafeInteger(Number(raw)) : raw.replace(/\D/g, '').replace(/^0+|0+$/g, '').length > 15);

/**
 * `-F key=value`: `true` / `false` / `null` and numbers typed, `@file` read from a file, anything else a string. In a
 * query everything is text, so it is sent as typed; in a JSON body a number that would lose digits stays a string.
 */
async function typedValue(raw: string, inBody: boolean): Promise<unknown> {
  if (raw.startsWith('@')) return (await readFile(raw.slice(1), 'utf8')).replace(/\n$/, '');
  if (!inBody) return raw;
  if (raw === 'true' || raw === 'false') return raw === 'true';
  if (raw === 'null') return null;
  return /^-?\d+(\.\d+)?$/.test(raw) && !losesDigits(raw) ? Number(raw) : raw;
}

/** A scheme (`https:`) or a protocol-relative `//host`: an absolute URL, not a path. */
const ABSOLUTE_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * The path (+ query) `invd api` sends to the configured API. An absolute URL is accepted only on the API's own
 * origin (its path is used); any other host is refused — the request carries the API key.
 */
export function apiPathOf(rawPath: string, baseUrl = getBaseUrl()): string {
  if (!ABSOLUTE_URL.test(rawPath)) return rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const base = new URL(baseUrl);
  let target: URL;
  try {
    target = new URL(rawPath, base);
  } catch {
    throw new UsageError(`${rawPath} is not a URL or an API path`);
  }
  if (target.origin !== base.origin) {
    throw new UsageError(`invd api only calls ${base.origin} (the request carries your API key); refusing ${target.origin}. Pass a path such as /v1/companies/AAPL`);
  }
  const prefix = base.pathname.replace(/\/+$/, '');
  const path = prefix && target.pathname.startsWith(`${prefix}/`) ? target.pathname.slice(prefix.length) : target.pathname;
  return `${path}${target.search}`;
}

function splitPair(pair: string, separator: string, flag: string): [string, string] {
  const index = pair.indexOf(separator);
  if (index <= 0) throw new UsageError(`${flag} expects key${separator}value (got ${pair})`);
  return [pair.slice(0, index).trim(), pair.slice(index + 1).trim()];
}

interface ApiOpts {
  field?: string[];
  rawField?: string[];
  header?: string[];
  input?: string;
  paginate?: boolean;
  maxPages?: string;
  json?: boolean;
  jsonl?: boolean;
  jq?: string;
  dryRun?: boolean;
  yes?: boolean;
  showCost?: boolean;
}

/** `--input <file>` under a name of its own: commander would keep it and `--no-input` in one value, the later one winning. */
class BodyFileOption extends Option {
  override attributeName(): string {
    return 'bodyFile';
  }
}

/** The request `invd api [METHOD] <path> [-F k=v] [-f k=v] [-H 'Name: value'] [--input file]` describes. */
export async function apiRequestFrom(first: string, second: string | undefined, opts: ApiOpts): Promise<RequestOptions> {
  const upper = first.toUpperCase();
  const [method, rawPath] = second !== undefined
    ? [upper as HttpMethod, second]
    : METHODS.includes(upper as HttpMethod) ? [upper as HttpMethod, ''] : ['GET' as HttpMethod, first];
  if (!METHODS.includes(method)) throw new UsageError(`${first} is not an HTTP method (${METHODS.join(', ')})`);
  if (!rawPath) throw new UsageError('invd api needs a path, e.g. invd api /v1/companies/AAPL');
  const url = new URL(apiPathOf(rawPath), 'http://placeholder');
  const query: Record<string, string[]> = {};
  url.searchParams.forEach((value, key) => { (query[key] ??= []).push(value); });

  const fields: Array<[string, unknown]> = [];
  for (const pair of opts.field ?? []) {
    const [key, value] = splitPair(pair, '=', '-F');
    fields.push([key, await typedValue(value, method !== 'GET' && method !== 'DELETE')]);
  }
  for (const pair of opts.rawField ?? []) fields.push(splitPair(pair, '=', '-f'));
  const headers: Record<string, string> = {};
  for (const pair of opts.header ?? []) {
    const [name, value] = splitPair(pair, ':', '-H');
    headers[name] = value;
  }

  let body: unknown;
  if (opts.input !== undefined) {
    const text = opts.input === '-' ? await readStdin() : await readFile(opts.input, 'utf8');
    try {
      body = JSON.parse(text);
    } catch (error) {
      throw new UsageError(`--input is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (method === 'GET' || method === 'DELETE') {
    for (const [key, value] of fields) (query[key] ??= []).push(String(value));
  } else if (fields.length > 0) {
    if (body !== undefined && (typeof body !== 'object' || body === null || Array.isArray(body))) {
      throw new UsageError('--input must hold a JSON object to combine with -F / -f');
    }
    body = { ...(body as Record<string, unknown> | undefined), ...Object.fromEntries(fields) };
  }
  return {
    path: url.pathname,
    method,
    query,
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(body !== undefined ? { body } : {}),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function print(body: unknown, jq: string | undefined, mode: MachineMode | undefined): void {
  if (body === undefined) return;
  if (mode === 'json') {
    writeFinal(isRecord(body) ? body : { data: body });
    return;
  }
  emit(jq ? runJq(jq, body).join('\n') : typeof body === 'string' ? body : JSON.stringify(body, null, 2));
}

/**
 * `invd api`: any operation of the spec, raw. `--paginate` follows `next_cursor` / `Link rel="next"` and prints
 * every page (each through `--jq`), so `invd api /v1/filings?symbol=AAPL --paginate --jq '.data[].accession'`
 * streams accessions. `--json` / `--jsonl` are the machine channel of every data command. The manifest tells which
 * operation a path is, for the price of a dry run and for what only a person may confirm.
 */
export function registerApiCommand(program: Command, manifest: () => Manifest): void {
  program
    .command('api')
    .description('Call any API path directly (the escape hatch for anything the command tree lacks)')
    .argument('<method-or-path>', 'GET (default), POST, PATCH, DELETE … or the path')
    .argument('[path]', 'The path when a method is given, e.g. /v1/filings?symbol=AAPL')
    .option('-F, --field <key=value>', 'A parameter (query on GET / DELETE, JSON body field otherwise); typed: numbers, true / false, null, @file', collect, [])
    .option('-f, --raw-field <key=value>', 'Like -F, always a string', collect, [])
    .option('-H, --header <name:value>', 'An extra request header', collect, [])
    .addOption(new BodyFileOption('--input <file>', 'The JSON request body from a file (- = stdin)'))
    .option('--paginate', 'Follow next_cursor / Link rel="next" and print every page')
    .option('--max-pages <n>', 'With --paginate: stop after this many pages (default 1000); what is left makes the result partial (exit 7)')
    .option('--json', 'Print exactly one JSON object, a failure included (with --paginate: every row in one data list)')
    .option('--jsonl', 'With --paginate: one JSON record per row and a last one that says complete, partial or error')
    .option('--jq <expr>', 'Filter each response with a jq expression (strings print raw)')
    .option('--dry-run', 'Print the request and, for a known path, its credit estimate; send nothing')
    .option('--yes', 'Answers no question here: a DELETE, a secret rotation or a test delivery needs a person at a terminal')
    .option('--no-input', 'Never prompt (a request that needs a person fails instead)')
    .option('--show-cost', 'Print the credits this command cost to stderr')
    .addHelpText('before', [
      'Examples:',
      '  $ invd api /v1/companies/AAPL',
      "  $ invd api GET /v1/filings?symbol=AAPL --paginate --jq '.data[].accession'",
      '',
    ].join('\n'))
    .addHelpText('after', '\nA DELETE, a secret rotation and a test delivery ask a person at a terminal first; no flag answers for them.\nPaths: invd completion <shell> completes every /v1 path of the spec after `invd api`.\n')
    .action(withErrorHandling(async (first: string, second: string | undefined, _raw: Record<string, unknown>, command: Command) => {
      const opts = command.opts<Omit<ApiOpts, 'input'> & { input?: boolean; bodyFile?: string }>();
      const request = await apiRequestFrom(first, second, { ...opts, input: opts.bodyFile });
      const mode = machineMode();
      if (opts.jq !== undefined && opts.jsonl) throw new UsageError('--jq prints its own lines; it cannot be combined with --jsonl');
      if (opts.json && opts.jsonl) throw new UsageError('--json and --jsonl contradict each other');
      if (opts.jsonl && !opts.paginate) throw new UsageError('--jsonl streams rows; add --paginate');
      if (opts.maxPages !== undefined && !opts.paginate) throw new UsageError('--max-pages limits --paginate; add --paginate');
      const maxPages = parseMaxPages(opts.maxPages);
      const method = request.method ?? 'GET';
      if (opts.paginate && !isRead(method, request.path)) throw new UsageError(`--paginate repeats the request; ${method} ${request.path} changes something`);
      const url = buildUrl(request.path, request.query);
      const sentPath = new URL(url).pathname;
      if (method !== 'GET' && isApprovalDecision(sentPath)) {
        throw issueError({
          param: 'path', reason: 'conflict', detail: 'invd does not decide changes an assistant prepared',
          remedy: 'Open the approval link in the Data API Dashboard and decide there.',
        }, 'ask');
      }
      const operation = operationAt(manifest(), method, sentPath);
      const effect = inPersonEffect(method, operation, request.body);
      setCallerFlags(new Map());
      if (opts.jq !== undefined) checkJq(opts.jq);
      if (mode || opts.jq) setJsonMode(true);
      if (opts.dryRun) {
        if (mode) {
          writeFinal({
            ...(mode === 'jsonl' ? { type: 'complete', rows: 0, has_more: false, next_cursor: null } : {}),
            dry_run: true,
            request: `${method} ${url}`,
            ...(request.body !== undefined ? { body: request.body } : {}),
            ...(operation ? { operation: operation.operationId, tier: operation.tier, free_trial: operation.freeTrial, credits: operation.credits } : {}),
            ...(effect ? { needs_person: effect } : {}),
          });
          return;
        }
        emit(`${method} ${url}${request.body !== undefined ? `\nbody: ${JSON.stringify(request.body)}` : ''}${operation ? `\n${operation.operationId} (${accessLabel(operation)}) · ${operation.credits} credit${operation.credits === 1 ? '' : 's'} base per response` : ''}\ndry run: no request was sent`);
        return;
      }
      if (effect) await confirmInPerson(`${method} ${request.path}: ${effect}`, { yes: opts.yes, input: opts.input !== false });
      const first_ = await apiCall({ ...request, anyText: true });
      if (!opts.paginate) {
        print(first_.body, opts.jq, mode);
        if (first_.body === undefined) console.error(errStyle.green(`${first_.status} (no body)`));
        if (first_.body === undefined && mode === 'json') writeFinal({ ok: true, status: first_.status });
        return;
      }
      const state = new WalkState(mode, first_.body);
      const release = holdPartial(() => state.partial());
      const unregister = resumeOnInterrupt(() => ({ written: state.written, cursor: state.cursor }));
      try {
        for await (const page of walkPages(request, first_, { maxPages })) {
          if (!mode) print(page.body, opts.jq, mode);
          state.add(page.body, rowsOf(page.body), mode ? undefined : rowsOf(page.body).length || 1);
        }
      } catch (error) {
        if (state.written > 0) throw new PartialResultError(error, state.written, state.cursor);
        if (state.cursor) console.error(errStyle.yellow(`Stopped${resumeSuffix(state.cursor)}`));
        throw error;
      } finally {
        unregister();
      }
      release();
      state.complete();
    }));
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}
