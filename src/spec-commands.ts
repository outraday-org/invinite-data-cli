import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { errStyle } from './shared/style.js';
import { Command, Option } from 'commander';
import { apiCall, buildUrl, type ApiResponse, type HttpMethod, type QueryValue, type RequestOptions } from './client/api-client.js';
import { DownloadStatusError, exists, safeFileName, saveVerified, type VerifiedFile } from './client/download.js';
import { nextCursorOf, parseMaxPages, positionsPin, rowsOf, walkPages } from './client/pagination.js';
import { getApiKey } from './config/auth.js';
import { getBaseUrl, getSetting } from './config/config-manager.js';
import { bulkExportHelp, exampleLines, instrumentIdHelp, peopleHelp, positionsHelp, screenHelp } from './examples.js';
import {
  buildSidecarFromJob,
  checksumMismatchError,
  commitStaged,
  countCsvRows,
  deriveAccountProfile,
  formatUpdateSummary,
  mergeCsvBytes,
  missingSidecarError,
  parquetRefusalError,
  readSidecar,
  recoverTransaction,
  sha256Bytes,
  sha256FileSync,
  sidecarPathFor,
  withPathLock,
  type MetricsSidecarV1,
} from './bulk-update.js';
import { JOB_WAITS, waitForJob } from './job-wait.js';
import { pick } from './formatters/flatten.js';
import { alertHoldNote, alertHoldsNote } from './output/alert-hold.js';
import { batchRefusal, batchResults, batchShape } from './output/batch.js';
import { runJq } from './output/jq.js';
import { DEBT_SCHEDULES_LIST, debtScheduleReasonNote } from './output/debt-schedules.js';
import { INSIDER_SUMMARY } from './output/insider-summary.js';
import { EVENT_OUTLINE, OUTLINE_NOTE } from './output/outline.js';
import { portfolioKindOf, portfolioNotes } from './output/portfolio.js';
import { isPositionsOperation, positionsColumns, positionsEmptyTableNote, positionsNotes, POSITIONS_LIST } from './output/insider-positions.js';
import { addOutputOptions, resolveOutput, type OutputFlags } from './output/options.js';
import { WalkState } from './output/walk-state.js';
import {
  bodyRows,
  csvColumns,
  csvHeader,
  csvRow,
  emit,
  humanText,
  renderBody,
  shapeBody,
  type OutputSettings,
  type ShapeInfo,
} from './output/render.js';
import { TRANSCRIPT } from './output/transcript.js';
import { inPersonEffect } from './shared/consent.js';
import {
  EXIT,
  issueError,
  JobEndedError,
  LocalError,
  PartialResultError,
  resumeSuffix,
  setCallerFlags,
  UsageError,
  withAnswer,
  withErrorHandling,
} from './shared/errors.js';
import { holdPartial, setMachineMode, writeFinal } from './shared/json-mode.js';
import { splitList } from './shared/options.js';
import { confirmCost, confirmInPerson } from './shared/prompt.js';
import { onInterrupt, resumeOnInterrupt } from './shared/signals.js';
import { requestBody, variantHelp } from './spec-body.js';
import {
  validateMatrixMetrics,
  validateScreenBody,
  type ScreenIdentityField,
  type ScreenMatrixShape,
} from './screen-filter.js';
import { attributeName, GLOBAL_PARAM_FLAGS } from './spec-flags.js';
import { checkValue, isCalendarDay, listChoices, validateInstrumentId, valueError } from './spec-values.js';
import {
  accessLabel,
  commandName,
  exampleValue,
  type GuidanceMetrics,
  type Manifest,
  type ManifestBodyField,
  type ManifestOperation,
  type ManifestParam,
} from './spec-manifest.js';

/**
 * Registers the manifest's operations: `invd <group> <action>` (a group's `list` is its default, so
 * `invd filings AAPL` lists), one positional for the natural key, one flag per parameter, the output / paging /
 * metering flags, and `invd financials` as ONE command over its six operations (`--basis` × `--view`). A selector
 * group's other operations are its subcommands (`invd financials debt-schedules AAPL`): commander dispatches a first
 * word that names one, and every other first word stays the selector's positional (`invd financials AAPL`).
 */
export function registerSpecCommands(program: Command, manifest: Manifest): void {
  const listEvents = manifest.operations.find(operation => operation.operationId === 'listEvents');
  const byId = new Map(manifest.operations.map(operation => [operation.operationId, operation]));
  const waits = new Map<string, JobWaitPlan>();
  for (const [operationId, wait] of Object.entries(JOB_WAITS)) {
    const status = byId.get(wait.status);
    const download = byId.get(wait.download);
    if (byId.has(operationId) && status && download) waits.set(operationId, { status, download, id: wait.id });
  }
  const screenIdentity = byId.get('screenCompanies')?.body?.fields.find(field => field.type === 'screen-filter')?.identity;
  for (const group of manifest.groups) {
    const operations = manifest.operations.filter(operation => operation.group === group.name);
    const groupCommand = program.command(group.name).description(group.description);
    const multi = operations.filter(operation => operation.action === '');
    if (multi.length > 0) defineSelectorCommand(groupCommand, multi, { listEvents, waits, screenIdentity });
    for (const operation of operations.filter(candidate => candidate.action !== '')) {
      // A selector group has no default subcommand: its own action runs for any other first word.
      if (multi.length > 0 && operation.action === 'list') {
        throw new Error(`invd ${group.name} list: a selector group cannot have a default list subcommand`);
      }
      const command = groupCommand
        .command(operation.action, operation.action === 'list' ? { isDefault: true } : {})
        .description(operation.summary);
      defineOperationCommand(command, operation, { listEvents, waits, screenIdentity });
    }
  }
}

/** `--wait` on an operation that starts a job (`JOB_WAITS`): the job's read and download operations. */
interface JobWaitPlan {
  status: ManifestOperation;
  download: ManifestOperation;
  id: string;
}

interface Context {
  listEvents?: ManifestOperation;
  waits?: ReadonlyMap<string, JobWaitPlan>;
  screenIdentity?: readonly ScreenIdentityField[];
}

type Opts = Record<string, unknown> & OutputFlags;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
};

/**
 * Deterministic UTC-day key for `--wait` job submissions when `--idempotency-key` is omitted: retrying the same
 * command replays the existing job instead of queuing a duplicate, while a different body gets a different key.
 */
export function defaultWaitIdempotencyKey(operationId: string, body: unknown, now: Date = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  const digest = createHash('sha256').update(`${operationId}\n${canonicalJson(body)}`).digest('hex').slice(0, 32);
  if (isRecord(body) && typeof body.update_of === 'string' && body.update_of !== '') {
    return `invd-update-${body.update_of}-${day}-${digest}`;
  }
  return `invd-wait-${day}-${digest}`;
}

const HTTP_METHOD: Record<ManifestOperation['method'], HttpMethod> = {
  get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE',
};

/** Parameters the CLI fills when the flag is absent (spec proposal D10: `period` default on the financials). */
const IMPLIED: Record<string, (values: Map<string, QueryValue>) => string> = {
  period: values => (['1', '2', '3'].includes(String(values.get('fiscal_quarter'))) ? 'quarterly' : 'annual'),
};
const IMPLIED_NOTE: Record<string, string> = { period: 'quarterly with --fiscal-quarter 1–3, else annual' };
const impliedFor = (operation: ManifestOperation): string[] =>
  operation.select ? operation.params.filter(param => param.name in IMPLIED && param.required).map(param => param.name) : [];

function describeParam(param: Pick<ManifestParam, 'description' | 'default' | 'example' | 'type' | 'enum' | 'pattern' | 'format' | 'minimum' | 'maximum'>): string {
  const notes: string[] = [];
  if (param.type === 'array') notes.push(param.enum ? `comma-separated: ${param.enum.join(', ')}` : 'comma-separated');
  const choices = param.enum ? undefined : listChoices(param.pattern);
  if (choices) notes.push(`comma-separated: ${choices.join(', ')}`);
  if (param.format === 'date') notes.push('YYYY-MM-DD');
  if (param.minimum !== undefined && param.maximum !== undefined) notes.push(`${param.minimum} to ${param.maximum}`);
  else if (param.minimum !== undefined) notes.push(`at least ${param.minimum}`);
  else if (param.maximum !== undefined) notes.push(`at most ${param.maximum}`);
  if (param.default !== undefined) notes.push(`default: ${JSON.stringify(param.default)}`);
  if (param.example !== undefined) notes.push(`e.g. ${exampleValue(param.example)}`);
  return [param.description ?? '', notes.length ? `(${notes.join('; ')})` : ''].filter(Boolean).join(' ');
}

/** Operations where `--instrument-id` accepts a single comma-separated list of up to 50 IDs (never repeated flags). */
const MULTI_INSTRUMENT_ID_OPERATIONS: ReadonlySet<string> = new Set(['listDividends', 'listSplits']);

/** Operations requiring exactly one of positional `symbol` or `--instrument-id`. */
const INSTRUMENT_ID_XOR_SYMBOL_OPERATIONS: ReadonlySet<string> = new Set([
  'listDividends',
  'getDividendSummary',
  'listSplits',
  'listHolders',
  'listHolderChanges',
]);

/** The options of one parameter: `--flag <value>`, or `--flag` / `--no-flag` for a boolean. */
function paramOptions(param: ManifestParam, required: boolean): Option[] {
  const short = param.alias ? `-${param.alias}, ` : '';
  if (param.type === 'boolean') {
    return [
      new Option(`${short}--${param.flag}`, `${describeParam(param)} (sends true)`),
      new Option(`--no-${param.flag}`, `Sends ${param.name}=false`),
    ];
  }
  const placeholder = param.name === 'instrument_id' ? '32hex' : (param.type === 'array' ? 'list' : 'value');
  const option = new Option(`${short}--${param.flag} <${placeholder}>`, describeParam(param));
  if (param.name === 'instrument_id') {
    // Collect occurrences so duplicate `--instrument-id` flags are rejected in `planRequest` instead of silently overwritten.
    option.argParser((value: string, prior?: string[]) => [...(prior ?? []), value]);
  }
  if (required) option.makeOptionMandatory();
  if (param.enum && param.type !== 'array') option.choices(param.enum);
  return [option];
}

function bodyOptions(field: ManifestBodyField): Option[] {
  const short = field.alias ? `-${field.alias}, ` : '';
  const description = `${field.description ?? ''} (body ${field.path.join('.')})`.trim();
  if (field.type === 'screen-filter') {
    const typed = (['text', 'boolean', 'date'] as const)
      .map(type => ({ type, names: (field.identity ?? []).filter(entry => entry.valueType === type).map(entry => entry.field) }))
      .filter(group => group.names.length > 0)
      .map(group => `${group.type}: ${group.names.join(', ')}`);
    const help = `${description}. Numeric keys take numbers; typed fields take text (in, not_in: comma-separated), true|false or YYYY-MM-DD`
      + ' (see `invd catalog screen-fields` for each field\'s operators)'
      + (typed.length ? `; typed fields — ${typed.join('; ')}` : '')
      + '. Examples: country_code:in:US,CA  is_spac:eq:false  list_date:gte:2020-01-01  sic:between:3570,3579  closing_price_to_earnings_ratio:lte:15  market_rsi_14d:lt:30';
    return [new Option(`--${field.flag} <filter>`, help).argParser((value: string, prior: string[] = []) => [...prior, value])];
  }
  if (field.type === 'boolean') {
    return [new Option(`${short}--${field.flag}`, `${description}: true`), new Option(`--no-${field.flag}`, `${description}: false`)];
  }
  const valueName = ({ json: 'json', array: 'list', 'screen-columns': 'list' } as Record<string, string>)[field.type] ?? 'value';
  return [new Option(`${short}--${field.flag} <${valueName}>`, description)];
}

/** One flag value validated and converted to what goes on the wire; refuses by flag name (exit 2). */
export function wireValue(param: ManifestParam, raw: unknown): QueryValue {
  if (param.type === 'boolean') {
    if (typeof raw !== 'boolean') throw valueError(param, raw);
    return String(raw);
  }
  checkValue(param, raw);
  const text = String(raw);
  if (param.type === 'array') return splitList(text);
  // A decimal is sent as typed, never re-spelled; a whole number only loses its leading zeros.
  if (param.type === 'integer' && Number.isSafeInteger(Number(text))) return String(Number(text));
  return param.type === 'number' ? text.trim() : text;
}

/** Local mutual-exclusion and conditional-requirement checks for `--instrument-id` (Task 7 §2 / §5). */
function checkInstrumentIdSelectors(operation: ManifestOperation, values: ReadonlyMap<string, QueryValue>): void {
  const hasId = values.has('instrument_id');
  if (operation.operationId === 'listInstruments' && hasId) {
    const conflicts = ['q', 'cusip', 'isin'].filter(name => values.has(name));
    if (conflicts.length > 0) {
      throw issueError({
        param: 'instrument_id',
        flag: '--instrument-id',
        reason: 'conflict',
        expected: { conflicts_with: ['q', 'cusip', 'isin'] },
        detail: `--instrument-id cannot be combined with ${conflicts.map(name => `--${name}`).join(', ')}`,
        remedy: 'Pass only --instrument-id <32hex>, or remove it to filter by --q, --cusip or --isin.',
      });
    }
  }
  if (INSTRUMENT_ID_XOR_SYMBOL_OPERATIONS.has(operation.operationId)) {
    const hasSymbol = values.has('symbol');
    if (hasSymbol && hasId) {
      throw issueError({
        param: 'instrument_id',
        flag: '--instrument-id',
        reason: 'conflict',
        expected: { conflicts_with: ['symbol'] },
        detail: 'Pass either a positional symbol or --instrument-id, not both',
        remedy: 'Remove the positional symbol to query by --instrument-id, or drop --instrument-id to query by symbol.',
      });
    }
    if (!hasSymbol && !hasId) {
      throw issueError({
        param: 'symbol',
        reason: 'required',
        detail: 'Supply a positional symbol or --instrument-id <32hex>',
        remedy: 'Pass a symbol (e.g. AAPL) or --instrument-id <32hex>.',
      });
    }
  }
  if (operation.operationId === 'listHolders' && hasId && values.get('source') === '13dg') {
    throw issueError({
      param: 'instrument_id',
      flag: '--instrument-id',
      reason: 'conflict',
      expected: { conflicts_with: ['source=13dg'] },
      detail: '--instrument-id is not supported with --source 13dg (Schedule 13D/13G filings are issuer-level)',
      remedy: 'Use a positional ticker or CIK with --source 13dg, or omit --source 13dg when querying by --instrument-id.',
    });
  }
}

/** Two flags that each choose the point in time: the person picks one, nothing is assumed. */
function checkCutoffs(operation: ManifestOperation, values: ReadonlyMap<string, QueryValue>): void {
  if (!values.has('as_of') || !values.has('filing') || !operation.params.some(param => param.name === 'filing')) return;
  throw issueError({
    param: 'filing', flag: '--filing', reason: 'conflict', expected: { conflicts_with: ['as_of'] },
    detail: '--as-of and --filing select a point in time each; send one of them',
    remedy: 'Pass either --as-of (a New York date) or --filing (an accession number), not both.',
  }, 'ask');
}

/** Validate the supplied comma-list entries using the pinned producer grammar, preserving the original wire value. */
function validateGuidanceFilter(contract: GuidanceMetrics, param: ManifestParam, value: string): void {
  if (param.name === 'metric') {
    const patterns = Object.values(contract.metric_key.patterns).map(pattern => new RegExp(pattern, 'u'));
    const invalid = splitList(value).find(key => key.length > contract.metric_key.max_length
      || !(contract.metrics.some(metric => metric.key === key) || patterns.some(pattern => pattern.test(key))));
    if (invalid !== undefined) throw new UsageError(`--${param.flag}: ${JSON.stringify(invalid)} is not a canonical Guidance metric key. ${param.description ?? ''}`);
  }
  if (param.name === 'statement_kind') {
    const allowed = [...contract.statement_kind.values, ...contract.statement_kind.query_only];
    const invalid = splitList(value).find(kind => !allowed.includes(kind));
    if (invalid !== undefined) throw new UsageError(`--${param.flag}: ${JSON.stringify(invalid)} is invalid. Use ${allowed.join(', ')}.`);
  }
}

/** `2026Q3`, `2026 Q3`, `FY2026Q3` → fiscal year and quarter. */
export function parseFiscalPeriod(text: string): { fiscalYear: string; fiscalQuarter: string } | undefined {
  const match = /^(?:FY)?(\d{4})\s*-?\s*Q([1-4])$/i.exec(text.trim());
  return match?.[1] && match[2] ? { fiscalYear: match[1], fiscalQuarter: match[2] } : undefined;
}

const helpExamples = (lines: readonly string[]) => `Examples:\n${lines.map(line => `  $ ${line}`).join('\n')}\n`;

const creditLabel = (credits: number) => `${credits} credit${credits === 1 ? '' : 's'}`;

export function helpFooter(operations: readonly ManifestOperation[]): string {
  const [first] = operations;
  if (!first) return '';
  const cost = operations.length === 1
    ? `Base cost: ${creditLabel(first.credits)} per response · ${accessLabel(first)}`
    : `Base cost per response: ${operations.map(operation => `${Object.values(operation.select ?? {}).join('/')} ${creditLabel(operation.credits)} (${accessLabel(operation)})`).join(', ')}`;
  const fieldSets = operations.map(operation => operation.fields.join(', '));
  const uniqueFieldSets = [...new Set(fieldSets.filter(Boolean))];
  let fields = '';
  if (uniqueFieldSets.length === 1) {
    fields = `\nFields (--json a,b): ${uniqueFieldSets[0]}`;
  } else if (uniqueFieldSets.length > 1) {
    const perVariant = operations
      .filter(operation => operation.fields.length > 0)
      .map(operation => `${Object.values(operation.select ?? {}).join('/')}: ${operation.fields.join(', ')}`);
    fields = `\nFields (--json a,b):\n  ${perVariant.join('\n  ')}`;
  }
  const pages = operations.every(operation => operation.list)
    ? '\nPages: one page per call (--limit); the next one with --cursor <next_cursor> and the same filters; --all reads every page, each billed'
    : '';
  const effect = operations.length === 1 ? inPersonEffect(first.method, first) : undefined;
  const consent = effect ? `\nAsks first: ${effect} Only a person at a terminal can confirm it; --yes does not.` : '';
  return `\n${cost}${pages}${consent}${fields}\n`;
}

function addPositionals(command: Command, operation: ManifestOperation): void {
  const positional = operation.positional;
  if (!positional) {
    // Commands without a positional refuse stray arguments (e.g. `invd funds SPY` never silently runs `funds list`).
    command.allowExcessArguments(false);
    return;
  }
  const param = operation.params.find(candidate => candidate.name === positional.name);
  const description = param?.description ?? positional.name;
  if (positional.name === 'event_id') {
    command.argument('<event_id>', `${description}; or a company followed by a fiscal period (NVDA 2026Q3)`);
    command.argument('[fiscal_period]', 'With a company in place of the event id: the fiscal period (2026Q3), resolved through GET /v1/events');
    command.allowExcessArguments(false);
    return;
  }
  if (operation.group === 'macro' && positional.name === 'series') {
    command.argument('[series]', description).option('--series <id>', description).allowExcessArguments(false);
    return;
  }
  const name = positional.variadic ? `${positional.name}...` : positional.name;
  const note = positional.variadic === 'comma' ? ' (one or more; sent as a comma list)' : '';
  command.argument(positional.required ? `<${name}>` : `[${name}]`, `${description}${note}`);
  // One value only (a member id, ONE held symbol since invd 8.0): a second word is a usage error, never dropped.
  if (!positional.variadic) command.allowExcessArguments(false);
}

function addParamOptions(command: Command, operation: ManifestOperation, params: readonly ManifestParam[]): void {
  const implied = impliedFor(operation);
  for (const param of params) {
    if (param.name === operation.positional?.name || GLOBAL_PARAM_FLAGS.includes(param.flag)) continue;
    const options = paramOptions(param, param.required && !implied.includes(param.name));
    if (implied.includes(param.name) && options[0]) {
      options[0].description = `${options[0].description} — absent: ${IMPLIED_NOTE[param.name] ?? 'filled by invd'}`;
    }
    for (const option of options) command.addOption(option);
  }
}

function addCommandOptions(command: Command, operation: ManifestOperation, context: Context): void {
  if (operation.body) {
    for (const field of operation.body.fields) for (const option of bodyOptions(field)) command.addOption(option);
    command.option('--body <json>', 'The whole JSON request body (flags above override its fields)');
    command.option('--body-file <path>', 'Read the JSON request body from a file (- = stdin)');
  }
  const wait = context.waits?.get(operation.operationId);
  if (wait) {
    command.option('--wait', 'Poll the job (starting at 2 s, backing off to 60 s) until it is ready, failed or expired (Ctrl-C stops waiting, the job keeps running)');
  }
  if (operation.operationId === 'createBulkExport') {
    command.option('--update <file>', 'Refresh a saved metrics CSV / CSV.GZ file in place using its <file>.invd.json sidecar');
  }
  if (operation.download !== undefined || wait) {
    const when = wait ? 'Save the finished job\'s file (implies --wait)' : 'Save the file this response points to';
    command.option('--save <file>', `${when} (size and SHA-256 verified)`);
    if (operation.downloadNamed || wait?.download.downloadNamed) {
      command.option('--out <dir>', `${when} into this directory under the answer's file name`);
    }
    command.option('--force', `With --save${operation.downloadNamed || wait ? ' / --out / --update' : ''}: replace an existing file or rebuild a modified file`);
  }
  if (operation.signedDownload) {
    command.option('--print-url', 'Print the short-lived download URL and download nothing (never store or share it)');
  }
  addOutputOptions(command, { list: operation.list, fieldsParam: operation.params.some(param => param.name === 'fields') });
}

function addBodyHelp(command: Command, operation: ManifestOperation): void {
  const body = operation.body;
  const isAlertTypeVariants = Boolean(body?.variants && (body.variants[0]?.discriminator ?? 'type') === 'type');
  if (!isAlertTypeVariants || !body?.variants) {
    command.addHelpText('before', helpExamples(exampleLines(operation)));
    return;
  }
  command.addHelpText('after', () => variantHelp(operation, command.opts().type));
  command.configureHelp({
    visibleOptions: cmd => {
      const variant = body.variants?.find(item => item.type === cmd.opts().type);
      const bodyFlags = new Set(body.fields.map(field => field.flag));
      return cmd.options.filter(option => {
        const flag = option.long?.replace(/^--(?:no-)?/, '') ?? '';
        if (!bodyFlags.has(flag)) return true;
        if (!variant) return flag === 'type';
        return variant.fields.some(field => field.flag === flag);
      });
    },
  });
}

function defineOperationCommand(command: Command, operation: ManifestOperation, context: Context): void {
  addPositionals(command, operation);
  addParamOptions(command, operation, operation.params);
  addCommandOptions(command, operation, context);
  addBodyHelp(command, operation);
  command.addHelpText('after', helpFooter([operation]));
  const positions = positionsHelp(operation.operationId);
  if (positions) command.addHelpText('after', positions);
  const people = peopleHelp(operation.operationId);
  if (people) command.addHelpText('after', people);
  const screen = screenHelp(operation.operationId);
  if (screen) command.addHelpText('after', screen);
  const bulkHelp = bulkExportHelp(operation.operationId);
  if (bulkHelp) command.addHelpText('after', bulkHelp);
  const idHelp = instrumentIdHelp(operation.operationId);
  if (idHelp) command.addHelpText('after', idHelp);
  command.action(withErrorHandling(async (...args: unknown[]) => {
    const invoked = args[args.length - 1] as Command;
    await runOperation(operation, invoked.processedArgs, invoked.opts<Opts>(), context);
  }));
}

/** `invd financials`: one command, the operation picked by the selector flags (`--basis`, `--view`). */
function defineSelectorCommand(command: Command, operations: ManifestOperation[], context: Context): void {
  const keys = [...new Set(operations.flatMap(operation => Object.keys(operation.select ?? {})))];
  const choices = (key: string) => [...new Set(operations.map(operation => operation.select?.[key] ?? ''))];
  // The first operation of each key's first value is the default (standardized, summary).
  const primary = operations.find(operation => keys.every(key => operation.select?.[key] === defaultChoice(key, choices(key)))) ?? operations[0];
  if (!primary) return;
  const params = new Map<string, ManifestParam>();
  for (const operation of operations) for (const param of operation.params) if (!params.has(param.name)) params.set(param.name, param);

  addPositionals(command, primary);
  for (const key of keys) {
    command.addOption(new Option(`--${key} <${key}>`, `Which ${key}`).choices(choices(key)).default(defaultChoice(key, choices(key))));
  }
  addParamOptions(command, primary, [...params.values()]);
  addCommandOptions(command, primary, context);
  const [first] = exampleLines(primary, { implied: impliedFor(primary) });
  const detailed = operations.find(operation => operation.select?.view === 'detailed' && operation.select?.basis === primary.select?.basis);
  const [, second] = exampleLines(detailed ?? primary, { implied: impliedFor(primary), extra: detailed ? ['--view detailed'] : [] });
  command.addHelpText('before', helpExamples([first, second]));
  command.addHelpText('after', helpFooter(operations));
  // A selector flag before a subcommand's name (`invd financials -p annual debt-schedules AAPL`) would be parsed by the
  // selector and silently dropped: refused, naming where it goes.
  command.hook('preSubcommand', (selector, subcommand) => {
    const given = selector.options.filter(option => selector.getOptionValueSource(option.attributeName()) === 'cli');
    if (given.length > 0) {
      selector.error(`${given.map(option => option.long ?? option.flags).join(', ')} before \`${subcommand.name()}\` belongs to \`invd ${selector.name()}\`: put the flags after \`invd ${selector.name()} ${subcommand.name()} <${subcommand.registeredArguments[0]?.name() ?? 'args'}>\``, { code: 'invd.selectorFlagBeforeSubcommand', exitCode: 2 });
    }
  });
  command.action(withErrorHandling(async (...args: unknown[]) => {
    const invoked = args[args.length - 1] as Command;
    const opts = invoked.opts<Opts>();
    const operation = operations.find(candidate => keys.every(key => candidate.select?.[key] === opts[key]));
    if (!operation) throw new UsageError(`No operation for ${keys.map(key => `--${key} ${String(opts[key])}`).join(' ')}`);
    const foreign = [...params.values()].filter(param =>
      !operation.params.some(own => own.name === param.name) && opts[attributeName(param.flag)] !== undefined);
    if (foreign.length > 0) {
      const where = operations.filter(candidate => candidate.params.some(own => own.name === foreign[0]?.name))
        .map(candidate => keys.map(key => `--${key} ${candidate.select?.[key]}`).join(' '));
      const bases = [...new Set(where.map(spelling => spelling.split(' --view')[0]))];
      throw new UsageError(`--${foreign[0]?.flag} applies to ${(bases.length === 1 ? bases : where).join(' | ')} only`);
    }
    await runOperation(operation, invoked.processedArgs, opts, context);
  }));
}

const defaultChoice = (key: string, values: string[]): string =>
  ({ basis: 'standardized', view: 'summary' } as Record<string, string>)[key] ?? values[0] ?? '';

interface Plan {
  request: RequestOptions;
  /** A lookup that must run first (`<company> <period>` → the event id). */
  lookup?: { request: RequestOptions; company: string; period: string; credits: number };
  /** Validated mixed-period Screen / Matrix table shape, when applicable. */
  screenMatrix?: ScreenMatrixShape;
}

/** The request this command line describes, validated; nothing is sent. */
async function planRequest(operation: ManifestOperation, positionals: unknown[], opts: Opts, context: Context): Promise<Plan> {
  const values = new Map<string, QueryValue>();
  const positional = operation.positional;
  let lookup: Plan['lookup'];
  if (positional) {
    const [first, second] = positionals;
    if (positional.name === 'event_id' && typeof second === 'string' && second !== '') {
      const period = parseFiscalPeriod(second);
      if (!period) throw new UsageError(`${second} is not a fiscal period (expected e.g. 2026Q3)`);
      const listEvents = context.listEvents;
      if (!listEvents) throw new UsageError('The pinned contract cannot resolve a fiscal period; supply an event id.');
      lookup = {
        request: {
          path: listEvents.path,
          auth: listEvents.auth,
          query: { company: String(first), fiscal_year: period.fiscalYear, fiscal_quarter: period.fiscalQuarter, limit: '1' },
        },
        company: String(first),
        period: second,
        credits: listEvents.credits,
      };
    } else if (Array.isArray(first)) {
      if (first.length > 0) values.set(positional.name, first.map(String).join(positional.variadic === 'space' ? ' ' : ','));
    } else if (first !== undefined) {
      values.set(positional.name, String(first));
    }
  }
  if (operation.group === 'macro' && positional?.name === 'series') {
    const arg = values.get('series');
    const flag = opts.series;
    if (arg !== undefined && flag !== undefined && arg !== flag) throw new UsageError('The positional series and --series must name the same series');
    const id = arg ?? flag;
    const param = operation.params.find(p => p.name === 'series');
    if (typeof id !== 'string' || !id) throw new UsageError('Supply a series ID or --series <id>');
    if (param?.enum && !param.enum.includes(id)) throw new UsageError(`Unknown series for this family: ${id}. List IDs with invd macro series.`);
    values.set('series', id);
  }
  for (const param of operation.params) {
    if (param.name === positional?.name) continue;
    const raw = GLOBAL_PARAM_FLAGS.includes(param.flag) ? opts[param.flag] : opts[attributeName(param.flag)];
    if (raw === undefined) continue;
    const value = param.name === 'instrument_id'
      ? validateInstrumentId(raw, { multi: MULTI_INSTRUMENT_ID_OPERATIONS.has(operation.operationId) })
      : wireValue(param, raw);
    if (operation.guidanceMetrics && typeof value === 'string') {
      validateGuidanceFilter(operation.guidanceMetrics, param, value);
    }
    values.set(param.name, value);
  }
  checkInstrumentIdSelectors(operation, values);
  checkCutoffs(operation, values);
  for (const name of impliedFor(operation)) {
    if (values.has(name)) continue;
    const value = IMPLIED[name]?.(values);
    if (value === undefined) continue;
    values.set(name, value);
    console.error(errStyle.dim(`--${name} ${value} assumed (pass --${name} to choose)`));
  }

  if (operation.operationId === POSITIONS_LIST && !values.has('company') && !values.has('owner')) {
    throw new UsageError('Supply a company, --owner <cik>, or both to intersect the two filters.');
  }

  let screenMatrix: ScreenMatrixShape | undefined;
  if (operation.operationId === 'listMetricsMatrix') {
    const metricsValue = values.get('metrics');
    if (typeof metricsValue === 'string') {
      const validated = validateMatrixMetrics(metricsValue, values.get('basis'), context.screenIdentity);
      values.set('metrics', validated.wire);
      screenMatrix = validated.shape;
    }
  }

  const query: Record<string, QueryValue> = {};
  const headers: Record<string, string> = {};
  for (const param of operation.params) {
    const value = values.get(param.name);
    if (param.in === 'query') query[param.name] = value;
    if (param.in === 'header' && typeof value === 'string') headers[param.name] = value;
  }
  const path = operation.path.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    if (lookup && name === 'event_id') return '{event_id}';
    const value = values.get(name);
    if (typeof value !== 'string' || value === '') throw new UsageError(`Missing ${name}`);
    return encodeURIComponent(value);
  });
  const body = operation.body ? await requestBody(operation, opts, async () => {
    const found = (await apiCall({ path, method: 'GET', auth: operation.auth })).body;
    if (!isRecord(found) || typeof found.type !== 'string') throw new UsageError('Alert lookup returned no type; no PATCH was sent');
    return found.type;
  }) : undefined;
  if (operation.operationId === 'screenCompanies') {
    if (opts.all === true && isRecord(body) && !('filters' in body) && !('where' in body) && body.as_of === undefined) {
      if (body.sort === undefined && body.consistency === undefined) {
        body.sort = 'cik';
        body.consistency = 'relaxed';
      }
      if (query.limit === undefined) query.limit = '200';
    }
    screenMatrix = validateScreenBody(body, context.screenIdentity);
  }
  const acceptsIdempotency = operation.params.some(param => param.in === 'header' && param.name === 'Idempotency-Key');
  const waiting = Boolean(context.waits?.has(operation.operationId) && (opts.wait === true || typeof opts.save === 'string' || typeof opts.out === 'string'));
  if (waiting && acceptsIdempotency && headers['Idempotency-Key'] === undefined) {
    headers['Idempotency-Key'] = defaultWaitIdempotencyKey(operation.operationId, body);
  }
  return {
    request: {
      path,
      method: HTTP_METHOD[operation.method],
      query,
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(body !== undefined ? { body } : {}),
      auth: operation.auth,
    },
    ...(lookup ? { lookup } : {}),
    ...(screenMatrix ? { screenMatrix } : {}),
  };
}

const describeRequest = (request: RequestOptions) =>
  `${request.method ?? 'GET'} ${buildUrl(request.path, request.query).replace('%7Bevent_id%7D', '<event_id>')}`;

function printPlan(operation: ManifestOperation, plan: Plan, settings: OutputSettings, opts: Opts, all: boolean): void {
  const machine = settings.format === 'json' || settings.format === 'records';
  const asJson = machine || opts.jq !== undefined || opts.output === 'jsonl';
  const effect = inPersonEffect(plan.request.method ?? 'GET', operation, plan.request.body);
  const steps = [
    ...(plan.lookup ? [{ step: 'resolve', request: describeRequest(plan.lookup.request), operation: 'listEvents', credits: plan.lookup.credits }] : []),
    {
      step: 'request',
      request: describeRequest(plan.request),
      operation: operation.operationId,
      tier: operation.tier,
      free_trial: operation.freeTrial,
      credits: operation.credits,
      ...(plan.request.body !== undefined ? { body: plan.request.body } : {}),
    },
  ];
  const perPage = operation.credits;
  const lookupCredits = plan.lookup?.credits ?? 0;
  const surcharge = perPage > 0 ? 'Some responses add 1 credit per started 1,000 rows beyond the first 1,000.' : undefined;
  const estimate = all
    ? `${lookupCredits ? `${lookupCredits} + ` : ''}${perPage} × pages (the page count is known only during the walk)`
    : String(lookupCredits + perPage);
  if (asJson) {
    const described = {
      dry_run: true, steps, all, credits_estimate: estimate, credits_estimate_basis: 'base',
      ...(surcharge ? { credits_estimate_note: surcharge } : {}),
      ...(effect ? { needs_person: effect } : {}),
    };
    if (settings.format === 'records') writeFinal({ type: 'complete', rows: 0, has_more: false, next_cursor: null, ...described });
    else if (machine && !settings.jq) writeFinal(described);
    else emit(JSON.stringify(described));
    return;
  }
  const lines = steps.map(step => `${step.step}: ${step.request}\n  ${step.operation}${'tier' in step ? ` (${accessLabel(operation)})` : ''} · ${creditLabel(step.credits)} base per response${'body' in step ? `\n  body: ${JSON.stringify(step.body)}` : ''}`);
  lines.push(`base credits estimate: ${estimate}`);
  if (surcharge) lines.push(surcharge);
  if (effect) lines.push(`needs a person at a terminal: ${effect}`);
  lines.push('dry run: no request was sent');
  emit(lines.join('\n'));
}

/** Optional filing dates are whole calendar days, never a timestamp prefix or a normalized impossible day. */
function filingDay(value: unknown): string | undefined {
  return typeof value === 'string' && isCalendarDay(value) ? value : undefined;
}

/** An overview section's label (`meta.sections[].source`): the 13F one and, since Data API 19.0, the 13D / 13G one. */
type SectionLabel = '13F' | '13D / 13G';

function coverageLines(value: unknown, research: boolean, section?: SectionLabel, latest = true): string[] {
  if (!isRecord(value) || typeof value.state !== 'string') return [];
  const label = section ? `${section} coverage` : 'coverage';
  const lines: string[] = [];
  if (value.state !== 'complete') {
    const retry = typeof value.retry_after_s === 'number' ? `; retry in ${value.retry_after_s}s` : '';
    const meaning = value.state === 'pending' ? 'not available yet — no rows is not "nothing exists"' : 'the answer is incomplete';
    const reason = value.reason === 'registration_publication_failed' || value.reason === 'registration_scope_unresolved'
      ? `; ${REASON_LABELS[value.reason]}`
      : '';
    lines.push(`${label}: ${value.state} — ${meaning}${reason}${retry}`);
    if (value.reason === 'missing_price') lines.push(REASON_LABELS.missing_price!);
  } else if (value.reason === 'no_legacy_outline') {
    lines.push(`${label}: complete — ${REASON_LABELS.no_legacy_outline}`);
  }
  // Older research servers supplied a maximum-success date under through; that does not prove a boundary.
  if (!research && typeof value.through === 'string') lines.push(`Complete through: ${value.through}`);
  const date = latest ? filingDay(value.latest_processed_filing_date) : undefined;
  if (date && (!section || value.state === 'complete' || value.state === 'partial')) {
    lines.push(`${section ? `${section} latest` : 'Latest'} processed filing: ${date}`);
  }
  return lines;
}

/**
 * While a 13D / 13G or Form 144 scope is not complete (Data API 19.0 computes it from the loaded filings), the first
 * filing date from which every filing of it is served (`coverage_start`); nothing on a complete one.
 */
function coverageStartLines(state: unknown, start: unknown, section?: SectionLabel): string[] {
  const date = filingDay(start);
  if (!date || (state !== 'partial' && state !== 'pending')) return [];
  return [`${section ? `${section} complete` : 'Complete'} from: ${date} (earlier filings are still being loaded)`];
}

type CoverageScope = 'manager-quarter' | 'research' | 'overview';

/** The shared stderr note, keeping quarter-wide 13F metadata separate from an overview's other sources. */
export function coverageNote(body: unknown, scope?: CoverageScope): string | undefined {
  const sections = pick(body, 'meta.sections');
  const overview = scope === 'overview'
    || (Array.isArray(sections) && sections.some(section => isRecord(section) && section.source === '13f'));
  const lines = coverageLines(pick(body, 'meta.coverage'), scope !== undefined || overview, undefined, !overview && !Array.isArray(sections));
  lines.push(...coverageStartLines(pick(body, 'meta.coverage.state'), pick(body, 'meta.coverage_start')));
  if (Array.isArray(sections)) {
    for (const section of sections) {
      if (isRecord(section) && section.source === '13f') lines.push(...coverageLines(section, true, '13F'));
      // An ETF's or ETN's 13dg section is `not_covered` by design (no 13D / 13G subject): only a loading one is noted.
      if (isRecord(section) && section.source === '13dg' && (section.state === 'partial' || section.state === 'pending')) {
        lines.push(...coverageLines(section, true, '13D / 13G'), ...coverageStartLines(section.state, section.coverage_start, '13D / 13G'));
      }
    }
  }
  return lines.length ? lines.join('\n') : undefined;
}

function coverageScopeOf(operation: ManifestOperation, request: RequestOptions): CoverageScope | undefined {
  if (operation.operationId === 'listFilerHoldings' || operation.operationId === 'listFilerHoldingChanges') return 'manager-quarter';
  if (operation.operationId === 'listHolderChanges') return 'research';
  if (operation.operationId !== 'listHolders') return undefined;
  if (request.query?.source === '13f') return 'research';
  return request.query?.source === undefined ? 'overview' : undefined;
}

/** An incomplete manager report has a coverage notice in place of an ordinary empty-table message. */
function hasIncompleteManagerQuarter(body: unknown, scope: CoverageScope | undefined): boolean {
  const state = pick(body, 'meta.coverage.state');
  return scope === 'manager-quarter' && (state === 'pending' || state === 'partial');
}

/**
 * A 13F range's per-quarter availability (`meta.periods[].availability` / `prior_availability`, Data API 15.3
 * `MetaPeriod` / `MetaPeriodPair`) as words; `tests/unit/spec-commands.test.ts` reads the enum from `openapi.json`.
 */
export const PERIOD_AVAILABILITY_LABELS: Readonly<Record<string, string>> = {
  complete: 'complete',
  complete_empty: 'complete, no positions reported',
  partial: 'partial — some filings of the quarter may be missing',
  pending: 'still processing',
  excluded: 'excluded from the store',
  quarter_unavailable: 'unavailable — the store holds no 13F data for this quarter',
};

const COMPLETE_AVAILABILITY: ReadonlySet<unknown> = new Set(['complete', 'complete_empty']);

const availabilityLabel = (value: unknown): string =>
  typeof value === 'string' ? (PERIOD_AVAILABILITY_LABELS[value] ?? value) : 'unknown';

/**
 * The stderr note of a 13F period range (`--period-end-gte` / `--period-end-lte`): how many quarters (or compared
 * pairs) the range covers and one line per quarter or pair that is not complete, so a missing quarter is named, never
 * a silent gap in the table. A pair with a missing side is a comparison that could not be made: it has no change rows.
 * `undefined` without `meta.periods` (a one-quarter answer). Printed like `coverageNote` (stderr, every output format:
 * it is about the answer's completeness, not its rows), never like `sourceNote` (a table header); machine output keeps
 * `meta.periods` itself.
 */
export function periodsNote(body: unknown): string | undefined {
  const periods = pick(body, 'meta.periods');
  if (!Array.isArray(periods)) return undefined;
  const entries = periods.filter(isRecord);
  const pairs = entries.some(entry => typeof entry.prior_period_end === 'string');
  const incomplete = entries.filter(entry =>
    !COMPLETE_AVAILABILITY.has(entry.availability) || (pairs && !COMPLETE_AVAILABILITY.has(entry.prior_availability)));
  const noun = `${pairs ? 'quarter pair' : 'quarter'}${entries.length === 1 ? '' : 's'}`;
  const lines = [`range: ${entries.length} ${noun}, newest first; ${incomplete.length === 0 ? 'all complete' : `${incomplete.length} not complete`}`];
  for (const entry of incomplete) {
    const quarter = String(entry.period_end);
    if (!pairs) {
      lines.push(`  ${quarter}: ${availabilityLabel(entry.availability)}`);
      continue;
    }
    const sides = [
      ...(COMPLETE_AVAILABILITY.has(entry.availability) ? [] : [`${quarter} ${availabilityLabel(entry.availability)}`]),
      ...(COMPLETE_AVAILABILITY.has(entry.prior_availability) ? [] : [`${String(entry.prior_period_end)} ${availabilityLabel(entry.prior_availability)}`]),
    ];
    const missing = [entry.availability, entry.prior_availability].some(value => value !== 'partial' && !COMPLETE_AVAILABILITY.has(value));
    lines.push(`  ${quarter} vs ${String(entry.prior_period_end)}: ${missing ? 'comparison unavailable' : 'comparison partial'} (${sides.join('; ')})`);
  }
  return lines.join('\n');
}

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  '13dg': 'current Schedule 13D / 13G filings (5 % holders)',
  issuer_daily: 'issuer file (daily)',
  issuer_monthly: 'issuer file (monthly)',
  nport: 'SEC N-PORT report',
};

/**
 * Every `meta.reason` of the contract as words: the composition / weights enum of `invd funds holdings|weights`
 * (`tests/unit/spec-commands.test.ts` reads it from `openapi.json`, so a new enum value cannot go unlabelled) and the
 * holder lists' store reasons (`invd holders`, a free string in the contract).
 */
export const REASON_LABELS: Readonly<Record<string, string>> = {
  no_legacy_outline: 'this known document has no available item outline',
  missing_price: 'historical valuation ratios are absent for periods with no eligible closing price',
  single_asset_trust: 'the fund holds one asset; there is no holdings list',
  source_stale: 'the issuer file is more than 5 trading days old',
  issuer_source_unavailable: 'the issuer file is unavailable; answered from the fund\'s N-PORT report',
  weights_unavailable: 'no weights for this source',
  no_composition: 'no composition in any source yet (coverage pending)',
  no_etf_holders: 'no ETF issuer file holds it',
  fund_cusip_unknown: 'the fund\'s own CUSIP is not known yet, so its holders cannot be told apart from its trust\'s other funds',
  etn_cusip_unknown: 'the note\'s own CUSIP is not known yet',
  no_structured_statements: 'this offering or filing has no structured registration statements',
  registration_form_not_supported: 'structured statements are not covered for this registration form',
  registration_publication_failed: 'the structured statements could not be published',
  registration_scope_unresolved: 'the filings covered by this offering have not been established',
  awaiting_source: 'the filed original is not stored yet',
  statements_not_verified: 'the filing was read, but its statements did not pass the checks',
  // A company export's `coverage.reason` / `error_code` (`invd bulk export-status`).
  before_postgres_window: 'the earlier part of the range is only in the raw SEC bulk files (invd bulk files --kind raw)',
  capped_window: 'a period date range read releases filed up to one year after its end',
  history_incomplete: 'historical coverage is incomplete for part of the requested companies or range',
  too_large: 'the export exceeded the maximum value limit; narrow the columns, companies or date range',
};

/** A company export's `coverage.scope` (N-PORT exports read the served scope, the N-PORT bulk files hold every fund). */
export const SCOPE_LABELS: Readonly<Record<string, string>> = {
  listed_funds_full_unlisted_funds_holders_only:
    'N-PORT: listed funds with every holding, unlisted funds as holders only (the nport bulk files hold every fund)',
};

/**
 * The stderr line of a single answer whose `coverage` object states why it was cut (`reason`) or what it spans
 * (`scope`): a company export (`invd bulk export-status`, `export --wait`). `undefined` for a complete one.
 */
export function jobCoverageNote(body: unknown): string | undefined {
  const coverage = isRecord(body) ? body.coverage : undefined;
  if (!isRecord(coverage)) return undefined;
  const parts = [
    ...(typeof coverage.reason === 'string' ? [REASON_LABELS[coverage.reason] ?? coverage.reason] : []),
    ...(typeof coverage.scope === 'string' ? [SCOPE_LABELS[coverage.scope] ?? coverage.scope] : []),
  ];
  return parts.length > 0 ? `coverage: ${parts.join(' · ')}` : undefined;
}

/**
 * The header line of an answer that states where its rows come from (`meta.source` + `meta.as_of`, e.g. an ETF's
 * composition from the issuer's daily file or the fund's N-PORT report) and the reason of a deliberate empty answer
 * (`meta.reason`). Printed above the table on stderr; machine output keeps both in its rows / `meta`.
 */
export function sourceNote(body: unknown): string | undefined {
  const source = pick(body, 'meta.source');
  const asOf = pick(body, 'meta.as_of');
  const reason = pick(body, 'meta.reason');
  const parts = [
    ...(typeof source === 'string' ? [`source: ${SOURCE_LABELS[source] ?? source}`] : []),
    ...(typeof asOf === 'string' ? [`as of ${asOf}`] : []),
    ...(typeof reason === 'string' ? [REASON_LABELS[reason] ?? reason] : []),
  ];
  const sections = pick(body, 'meta.sections');
  if (Array.isArray(sections)) {
    const sectionParts = sections
      .filter(isRecord)
      .filter(section => typeof section.source === 'string')
      .map(section => {
        const name = String(section.source);
        const state = typeof section.state === 'string' ? section.state : undefined;
        const rows = typeof section.rows === 'number' ? section.rows : undefined;
        const total = typeof section.total === 'number' ? section.total : undefined;
        const sectionReason = typeof section.reason === 'string' ? (REASON_LABELS[section.reason] ?? section.reason) : undefined;
        const details: string[] = [];
        if (rows !== undefined && total !== undefined) details.push(rows < total ? `${rows}/${total}` : String(total));
        else if (total !== undefined) details.push(String(total));
        else if (rows !== undefined) details.push(String(rows));
        if (state && state !== 'complete') details.push(state);
        if (sectionReason) details.push(sectionReason);
        return details.length > 0 ? `${name}: ${details.join(' · ')}` : name;
      });
    if (sectionParts.length > 0) parts.push(`sections: ${sectionParts.join(' | ')}`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

async function resolveLookup(plan: Plan): Promise<Plan> {
  if (!plan.lookup) return plan;
  const { body } = await apiCall({ ...plan.lookup.request, silent: true });
  const row = isRecord(body) && Array.isArray(body.data) ? body.data[0] : undefined;
  const eventId = isRecord(row) && typeof row.event_id === 'string' ? row.event_id : undefined;
  if (!eventId) {
    throw new LocalError(`No event for ${plan.lookup.company} ${plan.lookup.period} (GET /v1/events)`, EXIT.notFound, {
      code: 'not_found', action: 'discover', remedy: `List the company's calls: invd events list ${plan.lookup.company}`,
    });
  }
  console.error(errStyle.dim(`resolved ${plan.lookup.company} ${plan.lookup.period} → event ${eventId} (GET /v1/events, ${creditLabel(plan.lookup.credits)} base)`));
  return { request: { ...plan.request, path: plan.request.path.replace('{event_id}', encodeURIComponent(eventId)) } };
}

/** Where `--save` / `--out` put the file. */
interface SaveTarget {
  file?: string;
  dir?: string;
  force: boolean;
}

/** The answer's download object (`operation.download`: `""` = the answer itself). */
const downloadTarget = (operation: ManifestOperation, body: unknown): unknown =>
  (operation.download === '' ? body : pick(body, operation.download ?? ''));

/** What the rendered answer shows in place of a signed download URL. */
export const hiddenUrl = (expiresAt: unknown): string =>
  `<hidden: valid until ${typeof expiresAt === 'string' && expiresAt !== '' ? expiresAt : 'it expires'}; use --save, --out or --print-url>`;

/** Redacts a signed download URL in an arbitrary body (root signed download or nested `download.url`). */
function redactNestedDownload(body: unknown): unknown {
  if (!isRecord(body)) return body;
  if (isRecord(body.download) && typeof body.download.url === 'string' && 'expires_at' in body.download) {
    return { ...body, download: { ...body.download, url: hiddenUrl(body.download.expires_at) } };
  }
  return body;
}

/**
 * The answer as it is rendered: a signed download URL (`operation.signedDownload`, or a nested `download` object with
 * `expires_at` such as `BulkExportCreated`) replaced by `hiddenUrl`, in every output format, so a terminal log or a
 * captured `--json` never holds the credential. A permanent public URL (transcript PDF, audio, news PDF, investor
 * document) is printed as before.
 */
export function withHiddenUrl(operation: ManifestOperation, body: unknown): unknown {
  const redactedNested = redactNestedDownload(body);
  if (!operation.signedDownload) return redactedNested;
  const target = downloadTarget(operation, redactedNested);
  if (!isRecord(target) || typeof target.url !== 'string') return redactedNested;
  const hidden = { ...target, url: hiddenUrl(target.expires_at) };
  if (operation.download === '' || operation.download === undefined || !isRecord(redactedNested)) return hidden;
  return { ...redactedNested, [operation.download]: hidden };
}

/** `--save` / `--out` / `--print-url` of one command line, refused when they contradict each other (exit 2). */
function saveTargetOf(opts: Opts, all: boolean): SaveTarget | undefined {
  const file = typeof opts.save === 'string' ? opts.save : undefined;
  const dir = typeof opts.out === 'string' ? opts.out : undefined;
  if (file !== undefined && dir !== undefined) throw new UsageError('Pass --save <file> or --out <dir>, not both');
  if (opts.printUrl === true && (file !== undefined || dir !== undefined)) {
    throw new UsageError('--print-url downloads nothing; it cannot be combined with --save or --out');
  }
  if (all && (file !== undefined || dir !== undefined)) {
    throw new UsageError(`${file !== undefined ? '--save' : '--out'} saves one response; it cannot be combined with --all`);
  }
  return file !== undefined || dir !== undefined ? { file, dir, force: opts.force === true } : undefined;
}

async function saveOnce(operation: ManifestOperation, body: unknown, target: SaveTarget): Promise<VerifiedFile> {
  const found = downloadTarget(operation, body);
  const url = isRecord(found) ? found.url : undefined;
  if (typeof url !== 'string' || url === '') {
    throw new Error(`Nothing to save: ${operation.download ? `${operation.download}.url` : 'url'} is empty in this response`);
  }
  const record = found as Record<string, unknown>;
  let file = target.file;
  if (file === undefined) {
    const name = typeof record.filename === 'string' ? safeFileName(record.filename, '') : '';
    if (name === '') throw new Error('This response names no file name for --out; save it with --save <file>');
    file = join(target.dir ?? '.', name);
  }
  const saved = await saveVerified(signal => fetch(url, { signal }), file, {
    force: target.force,
    expected: {
      ...(typeof record.sha256 === 'string' ? { sha256: record.sha256 } : {}),
      ...(typeof record.bytes === 'number' ? { bytes: record.bytes } : {}),
      ...(typeof record.content_type === 'string' ? { contentTypes: [record.content_type.split(';')[0]?.trim().toLowerCase() ?? ''] } : {}),
    },
  });
  console.error(errStyle.green(`${saved.skipped ? 'Already saved' : 'Saved'} ${saved.path} (${saved.bytes} bytes, sha256 ${saved.sha256})`));
  return saved;
}

/**
 * Saves the file a response points to and returns the response and verified file metadata. A signed URL the file host
 * refuses with 403 (it expired) is asked for once more through `refetch` (the API counts that as another download);
 * a second 403 fails with a sentence. Any other failure is thrown as it is.
 */
async function saveDownload(
  operation: ManifestOperation,
  body: unknown,
  target: SaveTarget,
  refetch: () => Promise<unknown>,
): Promise<{ body: unknown; saved: VerifiedFile }> {
  try {
    const saved = await saveOnce(operation, body, target);
    return { body, saved };
  } catch (error) {
    if (!(operation.signedDownload && error instanceof DownloadStatusError && error.status === 403)) throw error;
  }
  console.error(errStyle.yellow('The download URL was refused (it expired); asking for a new one, which counts as another download'));
  const fresh = await refetch();
  try {
    const saved = await saveOnce(operation, fresh, target);
    return { body: fresh, saved };
  } catch (error) {
    if (error instanceof DownloadStatusError && error.status === 403) {
      throw new Error('The file host refused the new download URL as well; nothing was saved. Run the command again later.');
    }
    throw error;
  }
}

/** `--print-url`: the signed URL alone on stdout, nothing downloaded. */
function printUrl(operation: ManifestOperation, body: unknown, settings: OutputSettings): void {
  const found = downloadTarget(operation, body);
  const url = isRecord(found) ? found.url : undefined;
  if (typeof url !== 'string' || url === '') throw new Error('Nothing to print: this response holds no download URL');
  if (settings.format === 'json' && !settings.jq) writeFinal({ url });
  else emit(url);
}

/** The one JSON object of an answer: the body itself, or a body that is no object under `data`. */
const answerObject = (body: unknown): Record<string, unknown> => (isRecord(body) ? body : { data: body });

const machineOf = (settings: OutputSettings): 'json' | 'jsonl' | undefined => {
  if (settings.jq) return undefined;
  if (settings.format === 'json') return 'json';
  return settings.format === 'records' ? 'jsonl' : undefined;
};

/** Reads `X-Credits-Charged` from an API response, or `undefined` when absent/unparseable. */
function chargedHeaderOf(headers: Headers | undefined): number | undefined {
  const raw = headers?.get('X-Credits-Charged');
  if (raw === null || raw === undefined || !/^\d+$/u.test(raw)) return undefined;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) ? amount : undefined;
}

const SCREEN_CONFIRM_CUMULATIVE_CREDITS = 50;

/**
 * `--all`: every page, streamed in the row formats, held for the tables and the one `--json` object. A failure after
 * delivered rows exits 7 with the resume cursor, Ctrl-C prints the cursor and exits 130 (`resumeOnInterrupt`); both
 * still deliver the rows read so far, which were billed.
 */
async function streamAll(
  request: RequestOptions,
  first: Awaited<ReturnType<typeof apiCall>>,
  shape: ShapeInfo,
  settings: OutputSettings,
  coverageScope: CoverageScope | undefined,
  operation: ManifestOperation,
  maxPages: number,
  opts: Opts,
): Promise<void> {
  const operationId = operation.operationId;
  const positions = isPositionsOperation(operationId);
  const positionList = operationId === POSITIONS_LIST;
  const pin = positions ? positionsPin(first.body) : undefined;
  if (positions && !pin) throw new Error('The Positions page is missing its snapshot and expiry.');
  const human = !settings.jq && (settings.format === 'table' || settings.format === 'plain');
  const start = pin && typeof request.query?.cursor === 'string' ? request.query.cursor : undefined;
  const state = new WalkState(machineOf(settings), first.body, { cursor: start, pinned: positions });
  let columns: string[] | undefined;
  const collected: unknown[] = [];
  let incompleteManagerQuarter = false;
  let spentCredits = 0;
  let confirmedOverLimit = opts.yes === true;
  const release = holdPartial(() => state.partial());
  const unregister = resumeOnInterrupt(() => ({ written: state.written, cursor: state.cursor, snapshot: pin?.snapshot }));
  const unregisterHuman = human ? onInterrupt(() => {
    if (collected.length > 0) emit(humanText({ data: collected }, shape, settings));
  }) : undefined;
  const header = sourceNote(first.body);
  if (header && human) console.error(errStyle.cyan(header));
  // Every page of a range states the same quarters: named once.
  const periods = periodsNote(first.body);
  if (periods) console.error(errStyle.yellow(periods));
  if (positions) for (const note of positionsNotes(first.body, { list: positionList, human })) console.error(errStyle.cyan(note));
  try {
    for await (const page of walkPages(request, first, {
      pin,
      maxPages,
      beforeNextPage: async () => {
        if (operationId === 'screenCompanies' && !confirmedOverLimit && spentCredits + operation.credits > SCREEN_CONFIRM_CUMULATIVE_CREDITS) {
          await confirmCost(
            `Continuing invd screen --all will exceed ${SCREEN_CONFIRM_CUMULATIVE_CREDITS} credits (${spentCredits} credits spent across ${state.pageCount} pages). Continue?`,
            opts,
          );
          confirmedOverLimit = true;
        }
      },
    })) {
      spentCredits += chargedHeaderOf(page.headers) ?? operation.credits;
      const note = coverageNote(page.body, coverageScope);
      incompleteManagerQuarter ||= hasIncompleteManagerQuarter(page.body, coverageScope);
      if (note) console.error(errStyle.yellow(note));
      const debtReason = operationId === DEBT_SCHEDULES_LIST ? debtScheduleReasonNote(page.body) : undefined;
      if (debtReason) console.error(errStyle.yellow(debtReason));
      if (settings.jq) {
        const lines = runJq(settings.jq, page.body);
        const output = lines.join('\n');
        emit(output);
        const shown = output === '' ? 0 : lines.length;
        state.add(page.body, [], positions ? shown : rowsOf(page.body).length || 1);
        continue;
      }
      const rows = bodyRows(shapeBody(page.body, shape, settings), shape);
      if (settings.format === 'csv') {
        if (!columns && (rows.length || shape.csvFields)) {
          columns = settings.select ?? settings.prune ?? settings.order ?? shape.csvFields ?? csvColumns(rows);
          emit(csvHeader(columns));
        }
        emit(rows.map(row => csvRow(row, columns ?? [])).join('\n'));
      } else if (human) {
        for (const row of bodyRows(page.body, shape)) collected.push(row);
      } else if (settings.format === 'jsonl') {
        emit(rows.map(row => JSON.stringify(row)).join('\n'));
      }
      state.add(page.body, rows);
    }
  } catch (error) {
    state.failed(error);
    if (error instanceof UsageError && error.problem.code === 'approval_required') {
      throw error;
    }
    if (state.written > 0) {
      if (human) emit(humanText({ data: collected }, shape, settings), { human });
      throw new PartialResultError(error, state.written, state.cursor, pin?.snapshot);
    }
    if (state.cursor) console.error(errStyle.yellow(`Stopped${resumeSuffix(state.cursor, pin?.snapshot)}`));
    throw error;
  } finally {
    unregisterHuman?.();
    unregister();
  }
  release();
  state.complete();
  if (human) {
    const holdsNote = alertHoldsNote(operationId, collected);
    if (holdsNote) console.error(errStyle.yellow(holdsNote));
    const emptyNote = positions && collected.length === 0 ? positionsEmptyTableNote(first.body, positionList) : undefined;
    if (emptyNote) console.error(errStyle.yellow(emptyNote));
    const suppressEmptyTable = settings.format === 'table' && collected.length === 0 && (incompleteManagerQuarter || emptyNote);
    if (!suppressEmptyTable) emit(humanText({ data: collected }, shape, settings), { human: true });
  }
  if (operationId === 'screenCompanies') {
    console.error(errStyle.dim(`${state.pageCount} page${state.pageCount === 1 ? '' : 's'}, ${spentCredits} credit${spentCredits === 1 ? '' : 's'}`));
  }
}

/** The table of `invd holders --source 13dg` (Data API 19.0 `BeneficialHolder`: a percent of class, no value or weight). */
export const HOLDERS_13DG_COLUMNS: readonly string[] = [
  'holder.name', 'schedule', 'percent_of_class', 'shares', 'group_size', 'as_of', 'filing_date',
];

/**
 * `invd holders` table columns by source: the spec's columns describe a position (13f / nport / issuer_file); a 13dg
 * list gets its own, and the overview, which ends with the 13dg section, adds its percent of class.
 */
function holdersColumns(operation: ManifestOperation, request: RequestOptions): string[] | undefined {
  if (operation.operationId !== 'listHolders' || !operation.columns) return undefined;
  if (request.query?.source === '13dg') return [...HOLDERS_13DG_COLUMNS];
  return request.query?.source === undefined ? [...operation.columns, 'percent_of_class'] : undefined;
}

/** Ensure `invd instruments list` and `invd instruments get` include the full `instrument_id` column. */
function instrumentsColumns(operation: ManifestOperation): string[] | undefined {
  if ((operation.operationId !== 'listInstruments' && operation.operationId !== 'getInstrument')
    || !operation.columns || operation.columns.includes('instrument_id')) return undefined;
  return [...operation.columns, 'instrument_id'];
}

/** Ensure `invd funds list` always displays the `structure` column after `type`. */
function fundsColumns(operation: ManifestOperation): string[] | undefined {
  if (operation.operationId !== 'listFunds' || !operation.columns || operation.columns.includes('structure')) return undefined;
  const typeIndex = operation.columns.indexOf('type');
  return typeIndex === -1
    ? [...operation.columns, 'structure']
    : [...operation.columns.slice(0, typeIndex + 1), 'structure', ...operation.columns.slice(typeIndex + 1)];
}

/**
 * List operations whose CSV header is fixed to the contract's row fields so optional fields that first appear on
 * later pages (such as `reason_codes`, `unavailable`, `calculations`, or heterogeneous union fields) are never dropped.
 */
const CSV_SCHEMA_OPERATIONS: ReadonlySet<string> = new Set([
  POSITIONS_LIST,
  'getStandardizedFinancials',
  'getStandardizedFinancialsDetailed',
  'getStandardizedFinancialsPresentation',
  'getAsReportedFinancials',
  'getAsReportedFinancialsDetailed',
  'getAsReportedFinancialsPresentation',
  'listRatios',
  'listGrowth',
  'listCagr',
  'listMetricsMatrix',
]);

async function runOperation(operation: ManifestOperation, positionals: unknown[], opts: Opts, context: Context): Promise<void> {
  const fieldsParam = operation.params.some(param => param.name === 'fields');
  const settings = resolveOutput(opts, { knownFields: operation.fields, fieldSelection: operation.fieldSelection, fieldsParam, list: operation.list });
  setMachineMode(machineOf(settings));
  const all = opts.all === true;
  const wait = context.waits?.get(operation.operationId);
  if (operation.operationId === 'createBulkExport' && typeof opts.update === 'string') {
    if (!wait) throw new Error('Bulk export wait configuration is missing');
    await runBulkUpdate(operation, wait, opts.update, opts, settings);
    return;
  }
  const target = saveTargetOf(opts, all);
  // `--out` and `--save` imply `--wait` on job-creating commands (`invd bulk export`).
  const waiting = Boolean(wait && (opts.wait === true || target !== undefined));
  // Refused before the job is created, not after minutes of waiting.
  if (waiting && target?.file !== undefined && !target.force && await exists(target.file)) {
    throw new UsageError(`${target.file} already exists (use --force to overwrite)`);
  }
  const maxPages = parseMaxPages(opts.maxPages);
  setCallerFlags(new Map(operation.params.filter(param => param.name !== operation.positional?.name).map(param => [param.name, `--${param.flag}`])));
  let plan = await planRequest(operation, positionals, opts, context);
  if (opts.dryRun) {
    printPlan(operation, plan, settings, opts, all);
    return;
  }
  const effect = inPersonEffect(operation.method, operation, plan.request.body);
  if (effect) await confirmInPerson(`${describeRequest(plan.request)}: ${effect}`, opts);
  const threshold = Number(getSetting('confirm_credits').value);
  if (all && Number.isFinite(threshold) && operation.credits >= threshold && threshold > 0) {
    await confirmCost(`invd ${commandName(operation)} --all has a base cost of ${creditLabel(operation.credits)} per page. Page count and actual debit may vary. Continue?`, opts);
  }
  plan = await resolveLookup(plan);
  const columns = operation.group === 'macro' && operation.columns?.includes('reference_date')
    ? [...operation.columns, operation.action.startsWith('inflation') ? 'change_1m_pct' : 'change_prior']
    : positionsColumns(operation.operationId) ?? holdersColumns(operation, plan.request) ?? fundsColumns(operation) ?? instrumentsColumns(operation) ?? operation.columns;
  const positionList = operation.operationId === POSITIONS_LIST;
  const positions = isPositionsOperation(operation.operationId);
  const shape: ShapeInfo = {
    list: operation.list, view: operation.view, ...(columns ? { columns } : {}),
    ...(CSV_SCHEMA_OPERATIONS.has(operation.operationId) ? { csvFields: operation.fields } : {}),
    ...(operation.operationId === 'listGuidance' ? { guidance: { metrics: operation.guidanceMetrics } } : {}),
    ...(operation.operationId === 'listCagr' && plan.request.query?.expand === 'calculations' ? { cagrCalculations: true } : {}),
    ...(operation.operationId === DEBT_SCHEDULES_LIST ? { debtSchedules: true } : {}),
    ...(operation.operationId === EVENT_OUTLINE ? { outline: true } : {}),
    ...(operation.operationId === TRANSCRIPT ? { transcript: true } : {}),
    ...(portfolioKindOf(operation.operationId) ? { portfolio: portfolioKindOf(operation.operationId)! } : {}),
    ...(plan.screenMatrix ? { screenMatrix: plan.screenMatrix } : {}),
    ...(operation.operationId === 'getNoteDiff' ? { noteDiff: true } : {}),
    ...(operation.operationId === INSIDER_SUMMARY ? { insiderSummary: true } : {}),
  };
  const first = await apiCall(plan.request);
  const coverageScope = coverageScopeOf(operation, plan.request);
  if (all) {
    await streamAll(plan.request, first, shape, settings, coverageScope, operation, maxPages, opts);
    return;
  }
  const note = coverageNote(first.body, coverageScope);
  if (note) console.error(errStyle.yellow(note));
  const debtReason = operation.operationId === DEBT_SCHEDULES_LIST ? debtScheduleReasonNote(first.body) : undefined;
  if (debtReason) console.error(errStyle.yellow(debtReason));
  const periods = periodsNote(first.body);
  if (periods) console.error(errStyle.yellow(periods));
  const header = sourceNote(first.body);
  if (header && (settings.format === 'table' || settings.format === 'plain') && !settings.jq) console.error(errStyle.cyan(header));
  if (first.body === undefined) {
    if (settings.format === 'table' || settings.format === 'plain') console.error(errStyle.green('Done.'));
    if (machineOf(settings) === 'json') writeFinal({ ok: true, status: first.status });
    return;
  }
  if (waiting && wait) {
    await finishJob(operation, wait, first, plan.request.body, target, settings);
    return;
  }
  if (opts.printUrl === true) {
    printUrl(operation, first.body, settings);
    return;
  }
  const human = !settings.jq && (settings.format === 'table' || settings.format === 'plain');
  if (positions) {
    for (const note of positionsNotes(first.body, { list: positionList, human })) console.error(errStyle.cyan(note));
  }
  const holdNote = alertHoldNote(operation.operationId, first.body) ?? alertHoldsNote(operation.operationId, rowsOf(first.body));
  if (human && holdNote) console.error(errStyle.yellow(holdNote));
  if (human && operation.operationId === EVENT_OUTLINE) console.error(errStyle.cyan(OUTLINE_NOTE));
  if (human && portfolioKindOf(operation.operationId) === 'positions') {
    for (const note of portfolioNotes(first.body)) console.error(errStyle.cyan(note));
  }
  let body: unknown = first.body;
  if (target) {
    try {
      body = (await saveDownload(operation, body, target, async () => (await apiCall(plan.request)).body)).body;
    } catch (error) {
      // The answer was billed: under --json it stands beside the error of its file.
      throw error instanceof Error ? withAnswer(error, withHiddenUrl(operation, body)) : error;
    }
  }
  const coverage = operation.list ? undefined : jobCoverageNote(body);
  if (coverage && human) console.error(errStyle.yellow(coverage));
  if (operation.operationId === 'getAlertEvent' && pick(body, 'type') === 'alert.fired') {
    const details = pick(body, 'payload.reason.details');
    shape.columns = [...(shape.columns ?? operation.fields), 'payload.alert_type', ...(isRecord(details) ? Object.keys(details).map(key => `payload.reason.details.${key}`) : [])];
    shape.view = 'keyValue';
  }
  const emptyTable = human && settings.format === 'table' && operation.list && bodyRows(body, shape).length === 0;
  const emptyNote = emptyTable && positions ? positionsEmptyTableNote(body, positionList) : undefined;
  if (emptyNote) console.error(errStyle.yellow(emptyNote));
  const suppressEmptyTable = emptyTable && (hasIncompleteManagerQuarter(body, coverageScope) || emptyNote);
  const shown = withHiddenUrl(operation, body);
  const batch = batchResults(operation.operationId, body);
  const refusal = batch && batchRefusal(batch);
  if (machineOf(settings) === 'json') {
    const answered = answerObject(shapeBody(shown, shape, settings));
    if (refusal) throw withAnswer(refusal, answered);
    writeFinal(answered);
  } else if (machineOf(settings) === 'jsonl') {
    const page = new WalkState('jsonl', first.body, { pinned: positions });
    page.add(shown, bodyRows(shapeBody(shown, shape, settings), shape));
    page.complete();
  } else if (batch && !settings.jq && !settings.select && !settings.prune) {
    emit(renderBody({ data: batch }, batchShape(shape), settings), { human });
  } else if (!suppressEmptyTable) {
    emit(renderBody(shown, shape, settings), { human });
  }
  if (refusal) throw refusal;
  const cursor = operation.list ? nextCursorOf(first.body) : undefined;
  if (cursor && human) {
    const pin = positions ? positionsPin(first.body) : undefined;
    console.error(errStyle.dim(
      pin ? `More rows${resumeSuffix(cursor, pin.snapshot)}.`
        : `More rows: --all for every page, or --cursor ${cursor} (same flags) for the next one.`,
    ));
  }
}

/** Downloads a signed ticket's bytes into a Buffer, verifying byte length and SHA-256; refetches once on 403. */
async function fetchVerifiedBytes(
  ticket: unknown,
  refetch: () => Promise<unknown>,
): Promise<Buffer> {
  const downloadOnce = async (record: unknown): Promise<Buffer> => {
    if (!isRecord(record) || typeof record.url !== 'string' || record.url === '') {
      throw new Error('Download ticket is missing a url');
    }
    const response = await fetch(record.url);
    if (!response.ok) throw new DownloadStatusError(response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (typeof record.bytes === 'number' && bytes.length !== record.bytes) {
      throw new LocalError(`Downloaded ${bytes.length} bytes, expected ${record.bytes}; nothing was updated`, EXIT.integrity, {
        code: 'integrity_failed', action: 'wait', remedy: 'Run the command again.',
      });
    }
    if (typeof record.sha256 === 'string' && sha256Bytes(bytes) !== record.sha256.toLowerCase()) {
      throw new LocalError(`Downloaded SHA-256 differs from stated ${record.sha256}; nothing was updated`, EXIT.integrity, {
        code: 'integrity_failed', action: 'stop',
      });
    }
    return bytes;
  };
  try {
    return await downloadOnce(ticket);
  } catch (error) {
    if (!(error instanceof DownloadStatusError && error.status === 403)) throw error;
  }
  console.error(errStyle.yellow('The download URL was refused (it expired); asking for a new one, which counts as another download'));
  const fresh = await refetch();
  return downloadOnce(fresh);
}

/** Writes (or removes, for non-updatable history/SEC files) the Sidecar v1 for a saved bulk export file. */
async function syncSavedSidecar(
  saved: VerifiedFile,
  job: unknown,
  requestedCompany: readonly string[] | undefined,
): Promise<void> {
  if (!isRecord(job)) return;
  const apiKey = await getApiKey().catch(() => '');
  const accountProfile = deriveAccountProfile(getBaseUrl(), apiKey);
  const rowCount = typeof job.row_count === 'number'
    ? job.row_count
    : (job.format === 'csv' || job.format === 'csv_gz'
      ? countCsvRows(await readFile(saved.path), job.format === 'csv_gz')
      : 0);
  const sidecar = buildSidecarFromJob({
    job,
    accountProfile,
    requestedCompany,
    fileSha256: saved.sha256,
    fileBytes: saved.bytes,
    rowCount,
  });
  const sidecarPath = sidecarPathFor(saved.path);
  await withPathLock(saved.path, async () => {
    recoverTransaction(saved.path);
    if (sidecar) {
      commitStaged({
        targetPath: saved.path,
        sidecarPath,
        dataBytes: null,
        dataSha256: saved.sha256,
        sidecarObj: sidecar,
        removeSidecar: false,
      });
    } else {
      commitStaged({
        targetPath: saved.path,
        sidecarPath,
        dataBytes: null,
        dataSha256: saved.sha256,
        sidecarObj: null,
        removeSidecar: true,
      });
    }
  });
}

/**
 * `--wait` / `--out` / `--save` (`JOB_WAITS`): polls if queued/running (starting at 2 s), uses immediate `download`
 * when present, enforces `max_credits` before downloading, reports actual `X-Credits-Charged`, hides nested
 * `download.url` in every format, and writes Sidecar v1 for latest `metrics` exports.
 */
async function finishJob(
  operation: ManifestOperation,
  wait: JobWaitPlan,
  createdResponse: ApiResponse,
  requestBodyObj: unknown,
  target: SaveTarget | undefined,
  settings: OutputSettings,
): Promise<void> {
  const created = createdResponse.body;
  const id = isRecord(created) ? created[wait.id] : undefined;
  if (typeof id !== 'string' || id === '') throw new Error(`The response names no ${wait.id}; nothing to wait for`);
  const maxCredits = isRecord(requestBodyObj) && typeof requestBodyObj.max_credits === 'number' ? requestBodyObj.max_credits : undefined;
  const requestedCompany = isRecord(requestBodyObj) && Array.isArray(requestBodyObj.company) ? requestBodyObj.company.map(String) : undefined;
  let actualCharged: number | undefined = chargedHeaderOf(createdResponse.headers);
  const readResp = (step: ManifestOperation) => async () => apiCall({
    path: step.path.replace(`{${wait.id}}`, encodeURIComponent(id)),
    ...(step === wait.download && maxCredits !== undefined ? { query: { max_credits: String(maxCredits) } } : {}),
    method: 'GET',
    auth: step.auth,
    silent: true,
  });
  const readBody = (step: ManifestOperation) => async () => (await readResp(step)()).body;
  const follow = `invd ${commandName(wait.status)} ${id}`;
  const fetchFile = `invd ${commandName(wait.download)} ${id} ${wait.download.downloadNamed ? '--out <dir>' : '--save <file>'}`;
  const resumeHint = (status: string) => `${id} is ${status} and keeps running; follow it with ${follow}, then ${fetchFile}`;
  // On stderr in every format (the spinner is silent under --json and without a terminal): the handle on the job.
  console.error(errStyle.dim(`${commandName(operation)}: ${id} created; waiting (Ctrl-C stops waiting, the job keeps running)`));
  let job: unknown = created;
  // Whatever ends the wait, the one --json object keeps the job and its id (never a signed URL).
  const release = holdPartial(() => ({ written: 0, members: answerObject(redactNestedDownload(job)) }));
  try {
    job = await waitForJob(created, { id, read: readBody(wait.status), resumeHint: status => `Stopped waiting; ${resumeHint(status)}` });
  } catch (error) {
    console.error(errStyle.yellow(`Stopped waiting; ${resumeHint('not finished yet')}`));
    throw error;
  }
  const status = isRecord(job) && typeof job.status === 'string' ? job.status : 'unknown';
  const human = !settings.jq && (settings.format === 'table' || settings.format === 'plain');
  const coverage = jobCoverageNote(job);
  if (coverage && human) console.error(errStyle.yellow(coverage));
  const shape: ShapeInfo = { list: false, view: wait.status.view, ...(wait.status.columns ? { columns: wait.status.columns } : {}) };
  const redactedJob = redactNestedDownload(job);
  // Under --json the job is written once, at the end: with the error when its file could not be had.
  const machine = machineOf(settings) === 'json';
  if (!machine) emit(renderBody(redactedJob, shape, settings), { human });
  if (status === 'ready' && target) {
    const jobCredits = isRecord(job) && typeof job.credits === 'number' ? job.credits : undefined;
    if (maxCredits !== undefined && jobCredits !== undefined && jobCredits > maxCredits) {
      throw withAnswer(
        new LocalError(
          `Export ${id} costs ${creditLabel(jobCredits)}, which exceeds --max-credits ${maxCredits}; nothing was charged or downloaded`,
          EXIT.failure,
          { code: 'max_credits_exceeded', action: 'edit', remedy: `Download without the ceiling using ${fetchFile}, or raise --max-credits.` },
        ),
        redactedJob,
      );
    }
    const retry = `${id} is ready; download it with ${fetchFile}`;
    const unregister = onInterrupt(() => console.error(retry));
    try {
      const immediateDownload = isRecord(job) && isRecord(job.download) && typeof job.download.url === 'string'
        ? job.download
        : undefined;
      const ticket = immediateDownload ?? await (async () => {
        const resp = await readResp(wait.download)();
        const dlCharged = chargedHeaderOf(resp.headers);
        if (dlCharged !== undefined) actualCharged = dlCharged;
        return resp.body;
      })();
      const { saved } = await saveDownload(wait.download, ticket, target, async () => {
        const resp = await readResp(wait.download)();
        const dlCharged = chargedHeaderOf(resp.headers);
        if (dlCharged !== undefined) actualCharged = dlCharged;
        return resp.body;
      });
      await syncSavedSidecar(saved, job, requestedCompany);
      if (actualCharged !== undefined) {
        console.error(errStyle.dim(`credits charged: ${actualCharged}`));
      }
    } catch (error) {
      console.error(errStyle.yellow(retry));
      throw error;
    } finally {
      unregister();
    }
  }
  if (status === 'failed') {
    const errorCode = isRecord(job) && typeof job.error_code === 'string' ? job.error_code : undefined;
    const reasonText = errorCode && REASON_LABELS[errorCode] ? ` — ${REASON_LABELS[errorCode]}` : '';
    const code = errorCode ? ` (${errorCode})` : '';
    throw new JobEndedError(`${id} failed${code}${reasonText}; nothing to download (create a new one with invd ${commandName(operation)})`, status);
  }
  if (status === 'expired') {
    throw new JobEndedError(`${id} expired and its file was deleted (create a new one with invd ${commandName(operation)})`, status);
  }
  if (status !== 'ready') throw new JobEndedError(`${id} answered the unknown status ${status}; follow it with ${follow}`, status);
  release();
  if (machine) writeFinal(answerObject(shapeBody(redactedJob, shape, settings)));
}

/** Flags that cannot be combined with `--update <file>` (selection comes from the sidecar). */
const UPDATE_FORBIDDEN_FLAGS: readonly string[] = [
  'dataset', 'columns', 'basis', 'as-of', 'from', 'to', 'company', 'filer', 'date-field',
  'include-delisted', 'format', 'update-of', 'body', 'body-file', 'out', 'save', 'print-url',
];

/**
 * `invd bulk export --update <file>`: refreshes a saved metrics CSV or CSV.GZ file in place using its Sidecar v1
 * (`<file>.invd.json`), an exclusive path lock, and a recoverable atomic journal.
 */
async function runBulkUpdate(
  operation: ManifestOperation,
  wait: JobWaitPlan,
  filePath: string,
  opts: Opts,
  settings: OutputSettings,
): Promise<void> {
  const conflict = UPDATE_FORBIDDEN_FLAGS.find(flag => opts[attributeName(flag)] !== undefined);
  if (conflict) {
    throw new UsageError(`--update cannot be combined with --${conflict}; the selection is read from ${sidecarPathFor(filePath)}`);
  }
  let maxCredits: number | undefined;
  if (opts.maxCredits !== undefined) {
    const parsed = Number(opts.maxCredits);
    if (!Number.isInteger(parsed) || parsed < 1) throw new UsageError('--max-credits expects a positive integer');
    maxCredits = parsed;
  }
  const targetPath = resolve(filePath);
  const sidecarPath = sidecarPathFor(targetPath);

  await withPathLock(targetPath, async () => {
    recoverTransaction(targetPath);
    const sidecar = readSidecar(sidecarPath);
    if (!sidecar) throw missingSidecarError(filePath);
    if (sidecar.format === 'parquet') throw parquetRefusalError(filePath, sidecar);

    const fileExists = await exists(targetPath);
    const intact = fileExists && sha256FileSync(targetPath) === sidecar.sha256.toLowerCase();
    if (!intact && !opts.force) {
      throw checksumMismatchError(filePath);
    }

    const rebuildFull = !intact && opts.force === true;
    const reqBody: Record<string, unknown> = rebuildFull
      ? {
        dataset: sidecar.dataset,
        columns: sidecar.selection.columns,
        basis: sidecar.selection.basis,
        ...(sidecar.selection.company
          ? { company: sidecar.selection.company }
          : sidecar.selection.company_ciks ? { company: sidecar.selection.company_ciks } : {}),
        include_delisted: sidecar.selection.include_delisted,
        format: sidecar.format,
        ...(maxCredits !== undefined ? { max_credits: maxCredits } : {}),
      }
      : {
        dataset: sidecar.dataset,
        update_of: sidecar.export_id,
        format: sidecar.format,
        ...(maxCredits !== undefined ? { max_credits: maxCredits } : {}),
      };

    const headers: Record<string, string> = {};
    if (typeof opts.idempotencyKey === 'string' && opts.idempotencyKey !== '') {
      headers['Idempotency-Key'] = opts.idempotencyKey;
    } else {
      headers['Idempotency-Key'] = defaultWaitIdempotencyKey(operation.operationId, reqBody);
    }

    const request: RequestOptions = {
      path: operation.path,
      method: 'POST',
      headers,
      body: reqBody,
      auth: operation.auth,
    };

    if (opts.dryRun) {
      printPlan(operation, { request }, settings, opts, false);
      return;
    }

    const createdResp = await apiCall(request);
    let actualCharged: number | undefined = chargedHeaderOf(createdResp.headers);
    const created = createdResp.body;
    const id = isRecord(created) ? created[wait.id] : undefined;
    if (typeof id !== 'string' || id === '') throw new Error(`The response names no ${wait.id}; nothing to update`);

    const readResp = (step: ManifestOperation) => async () => apiCall({
      path: step.path.replace(`{${wait.id}}`, encodeURIComponent(id)),
      ...(step === wait.download && maxCredits !== undefined ? { query: { max_credits: String(maxCredits) } } : {}),
      method: 'GET',
      auth: step.auth,
      silent: true,
    });
    const readBody = (step: ManifestOperation) => async () => (await readResp(step)()).body;
    const follow = `invd ${commandName(wait.status)} ${id}`;
    const resumeHint = (status: string) => `${id} is ${status} and keeps running; follow it with ${follow}`;

    const job = await waitForJob(created, { id, read: readBody(wait.status), resumeHint });
    const status = isRecord(job) && typeof job.status === 'string' ? job.status : 'unknown';
    if (status === 'failed') {
      const errorCode = isRecord(job) && typeof job.error_code === 'string' ? job.error_code : undefined;
      const reasonText = errorCode && REASON_LABELS[errorCode] ? ` — ${REASON_LABELS[errorCode]}` : '';
      throw new JobEndedError(`${id} failed${errorCode ? ` (${errorCode})` : ''}${reasonText}`, status);
    }
    if (status === 'expired') throw new JobEndedError(`${id} expired and its file was deleted`, status);
    if (status !== 'ready') throw new JobEndedError(`${id} answered the unknown status ${status}`, status);
    if (!isRecord(job)) throw new Error('Expected export object');

    const jobCredits = typeof job.credits === 'number' ? job.credits : undefined;
    if (maxCredits !== undefined && jobCredits !== undefined && jobCredits > maxCredits) {
      throw withAnswer(
        new LocalError(
          `Export ${id} costs ${creditLabel(jobCredits)}, which exceeds --max-credits ${maxCredits}; nothing was charged or updated`,
          EXIT.failure,
          { code: 'max_credits_exceeded', action: 'edit', remedy: `Raise --max-credits to at least ${jobCredits} and re-run.` },
        ),
        redactNestedDownload(job),
      );
    }

    const snapshotAt = typeof job.snapshot_at === 'string' && job.snapshot_at !== ''
      ? job.snapshot_at
      : sidecar.snapshot_at;
    const apiKey = await getApiKey().catch(() => '');
    const accountProfile = deriveAccountProfile(getBaseUrl(), apiKey);

    const resolveTicket = async (): Promise<unknown> => {
      if (isRecord(job.download) && typeof job.download.url === 'string') return job.download;
      const resp = await readResp(wait.download)();
      const dlCharged = chargedHeaderOf(resp.headers);
      if (dlCharged !== undefined) actualCharged = dlCharged;
      return resp.body;
    };
    const refetchTicket = async (): Promise<unknown> => {
      const resp = await readResp(wait.download)();
      const dlCharged = chargedHeaderOf(resp.headers);
      if (dlCharged !== undefined) actualCharged = dlCharged;
      return resp.body;
    };

    const compressed = sidecar.format === 'csv_gz';

    if (rebuildFull) {
      const ticket = await resolveTicket();
      const fullBytes = await fetchVerifiedBytes(ticket, refetchTicket);
      const newSha = sha256Bytes(fullBytes);
      const rowCount = typeof job.row_count === 'number' ? job.row_count : countCsvRows(fullBytes, compressed);
      const nextSidecar = buildSidecarFromJob({
        job,
        accountProfile,
        requestedCompany: sidecar.selection.company,
        fileSha256: newSha,
        fileBytes: fullBytes.length,
        rowCount,
      }) ?? {
        ...sidecar,
        account_profile: accountProfile,
        export_id: id,
        snapshot_at: snapshotAt,
        sha256: newSha,
        bytes: fullBytes.length,
        row_count: rowCount,
        updated_at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
      };
      commitStaged({
        targetPath,
        sidecarPath,
        dataBytes: fullBytes,
        dataSha256: newSha,
        sidecarObj: nextSidecar,
        removeSidecar: false,
      });
      const credits = actualCharged ?? jobCredits ?? 0;
      const msg = `Rebuilt ${targetPath} (${rowCount} rows, ${creditLabel(credits)}); file is current as of ${snapshotAt}`;
      if (machineOf(settings) === 'json') {
        writeFinal({ ...answerObject(redactNestedDownload(job)), path: targetPath, rebuilt: true, credits_charged: credits, row_count: rowCount });
      } else {
        console.error(errStyle.green(msg));
      }
      return;
    }

    const changedRows = typeof job.changed_rows === 'number' ? job.changed_rows : (typeof job.row_count === 'number' ? job.row_count : 0);
    const removedRows = typeof job.removed_rows === 'number' ? job.removed_rows : 0;

    if (changedRows === 0 && removedRows === 0) {
      const nextSidecar: MetricsSidecarV1 = {
        ...sidecar,
        export_id: id,
        snapshot_at: snapshotAt,
        updated_at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
      };
      commitStaged({
        targetPath,
        sidecarPath,
        dataBytes: null,
        dataSha256: sidecar.sha256,
        sidecarObj: nextSidecar,
        removeSidecar: false,
      });
      const credits = actualCharged ?? 0;
      const summary = formatUpdateSummary({ updated: 0, added: 0, removed: 0, credits, snapshotAt });
      if (machineOf(settings) === 'json') {
        writeFinal({ ...answerObject(redactNestedDownload(job)), path: targetPath, updated: 0, added: 0, removed: 0, credits_charged: credits });
      } else {
        console.error(errStyle.green(summary));
      }
      return;
    }

    // Apply update (including removal-only updates where changedRows === 0 && removedRows > 0 even when free).
    const ticket = await resolveTicket();
    const updateBytes = await fetchVerifiedBytes(ticket, refetchTicket);
    const baseBytes = await readFile(targetPath);
    const updateKey = Array.isArray(job.update_key) && job.update_key.length > 0
      ? job.update_key.map(String)
      : sidecar.update_key;
    const merged = mergeCsvBytes(baseBytes, updateBytes, updateKey, compressed);
    const mergedSha = sha256Bytes(merged.mergedBytes);
    const nextSidecar: MetricsSidecarV1 = {
      ...sidecar,
      account_profile: accountProfile,
      update_key: updateKey,
      export_id: id,
      snapshot_at: snapshotAt,
      sha256: mergedSha,
      bytes: merged.mergedBytes.length,
      row_count: merged.rowCount,
      updated_at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
    };
    commitStaged({
      targetPath,
      sidecarPath,
      dataBytes: merged.mergedBytes,
      dataSha256: mergedSha,
      sidecarObj: nextSidecar,
      removeSidecar: false,
    });
    const credits = actualCharged ?? jobCredits ?? 0;
    const summary = formatUpdateSummary({
      updated: merged.updated,
      added: merged.added,
      removed: merged.removed,
      credits,
      snapshotAt,
    });
    if (machineOf(settings) === 'json') {
      writeFinal({
        ...answerObject(redactNestedDownload(job)),
        path: targetPath,
        updated: merged.updated,
        added: merged.added,
        removed: merged.removed,
        row_count: merged.rowCount,
        credits_charged: credits,
      });
    } else {
      console.error(errStyle.green(summary));
    }
  });
}
