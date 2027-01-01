import { spawnSync } from 'node:child_process';
import chalk from 'chalk';
import { getSetting } from '../config/config-manager.js';
import { pick } from '../formatters/flatten.js';
import { UsageError } from '../shared/errors.js';
import { writeLine } from '../shared/json-mode.js';
import { cagrTable } from './cagr.js';
import { debtScheduleTable } from './debt-schedules.js';
import { insiderSummaryTable } from './insider-summary.js';
import { OUTLINE_PLAIN_COLUMNS, outlineBlocks, outlinePlainRows } from './outline.js';
import { CHANGE_COLUMNS, POSITION_COLUMNS, portfolioChangeRows, portfolioRows } from './portfolio.js';
import { screenMatrixTable } from './screen-matrix.js';
import { transcriptText } from './transcript.js';
import { guidanceTable } from './guidance.js';
import { runJq } from './jq.js';
import type { FieldSelection, GuidanceMetrics } from '../spec-manifest.js';
import type { ScreenMatrixShape } from '../screen-filter.js';
import { acceptsField } from './field-selection.js';

/**
 * Every generated command prints through here: data to stdout (`table` on a terminal, `plain` tab-separated when
 * piped, or `json` / `jsonl` / `csv` on request), progress / cost / coverage notes to stderr (callers), long human
 * output through `INVD_PAGER` / `PAGER` on a terminal.
 */
export const OUTPUT_FORMATS = ['table', 'plain', 'json', 'jsonl', 'csv'] as const;
/** `records` = `--jsonl`: typed rows and a terminal record (`src/output/walk-state.ts`); no `--output` value. */
export type OutputFormat = (typeof OUTPUT_FORMATS)[number] | 'records';

export interface OutputSettings {
  format: OutputFormat;
  /** `--json a,b`: the fields each row (or the object) keeps. */
  select?: string[];
  /** `--fields a,b` on an operation without a `fields` parameter: pruned client-side like `select`. */
  prune?: string[];
  /** `--fields a,b` the API prunes (`fields=`): only the column order of table / plain / CSV output. */
  order?: string[];
  jq?: string;
}

export interface ShapeInfo {
  list: boolean;
  view: 'table' | 'keyValue' | 'json';
  columns?: string[];
  /** Stable row columns for streamed and single-page CSV over a heterogeneous union. */
  csvFields?: string[];
  /** Explicit listCagr expansion; only the unprojected terminal table uses its display adapter. */
  cagrCalculations?: boolean;
  /** Present on listGuidance; older producer specs do not have a vocabulary extension. */
  guidance?: { metrics?: GuidanceMetrics };
  /** listDebtSchedules: the human table shows one line per printed maturity bucket. */
  debtSchedules?: boolean;
  /** getEventOutline: the human view is a call's topics and its questions as two blocks (`src/output/outline.ts`). */
  outline?: boolean;
  /** getTranscript: on a terminal the turns as text (`src/output/transcript.ts`); a pipe keeps the JSON. */
  transcript?: boolean;
  /** The valued portfolio / its change records: the human table has weight bars (`src/output/portfolio.ts`). */
  portfolio?: 'positions' | 'changes';
  /** Mixed-period Screen / Matrix human table metadata: ordered selectors and requested bases. */
  screenMatrix?: ScreenMatrixShape;
  /** getNoteDiff: the human table prints each change entry from `changes[]` (`op`, `numbers_only`, `before`, `after`). */
  noteDiff?: boolean;
  /** getInsiderTradeSummary: the human table is one line per person and transaction code (`src/output/insider-summary.ts`). */
  insiderSummary?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A row reduced to `fields` (dotted paths kept as their dotted key). */
export function selectFields(row: unknown, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.map(field => [field, pick(row, field) ?? null]));
}

/** Fails on a `--json` field the operation's rows do not have, listing the ones they do. */
export function checkFields(fields: readonly string[], known: readonly string[], flag = '--json', selection?: FieldSelection): void {
  if (known.length === 0 && !selection) return;
  const unknown = fields.filter(field => selection ? !acceptsField(selection, field) : !known.includes(field.split('.')[0] ?? field));
  if (unknown.length > 0) {
    throw new UsageError(`${flag}: unknown field ${unknown.join(', ')}. Fields: ${known.join(', ')}`);
  }
}

/** The body with `select` / `prune` applied to its rows (a list keeps its envelope) or to the object. */
export function shapeBody(body: unknown, shape: ShapeInfo, settings: OutputSettings): unknown {
  const fields = settings.select ?? settings.prune;
  if (!fields || !isRecord(body)) return body;
  if (shape.list && Array.isArray(body.data)) return { ...body, data: body.data.map(row => selectFields(row, fields)) };
  return selectFields(body, fields);
}

/** One line of text: a tab or a line break would break a table row in two. */
const oneLine = (text: string): string => text.replace(/[\t\n]/g, ' ');

function cell(value: unknown, column?: string): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') {
    if (column && /(^|_)(year|quarter)$/.test(column)) return String(value);
    if (Number.isInteger(value) && Math.abs(value) >= 1000) return value.toLocaleString('en-US');
    if (!Number.isInteger(value)) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(item => (isRecord(item) ? JSON.stringify(item) : oneLine(String(item)))).join(', ');
  if (isRecord(value)) return JSON.stringify(value);
  return oneLine(String(value));
}

const plainCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return oneLine(String(value));
};

export function tableText(rows: Record<string, unknown>[], columns?: readonly string[]): string {
  if (rows.length === 0) return chalk.yellow('No results.');
  const cols = columns && columns.length > 0 ? [...columns] : Object.keys(rows[0] ?? {});
  const widths = cols.map(col => Math.max(col.length, ...rows.map(row => cell(row[col], col).length)));
  const lines = [
    cols.map((col, i) => chalk.bold(col.padEnd(widths[i] ?? 0))).join('  '),
    cols.map((_col, i) => '─'.repeat(widths[i] ?? 0)).join('  '),
    ...rows.map(row => cols.map((col, i) => cell(row[col], col).padEnd(widths[i] ?? 0)).join('  ').trimEnd()),
  ];
  return lines.join('\n');
}

export function plainText(rows: Record<string, unknown>[], columns?: readonly string[]): string {
  const cols = columns && columns.length > 0 ? [...columns] : Object.keys(rows[0] ?? {});
  return [cols.join('\t'), ...rows.map(row => cols.map(col => plainCell(row[col])).join('\t'))].join('\n');
}

export function keyValueText(row: Record<string, unknown>): string {
  const width = Math.max(0, ...Object.keys(row).map(key => key.length));
  return Object.entries(row).map(([key, value]) => `  ${chalk.bold(key.padEnd(width))}  ${cell(value, key)}`).join('\n');
}

const csvCell = (value: unknown): string => {
  const text = plainCell(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The CSV columns of some rows: every key, first-seen order. */
export const csvColumns = (rows: unknown[]): string[] =>
  [...new Set(rows.flatMap(row => (isRecord(row) ? Object.keys(row) : [])))];

export const csvHeader = (columns: readonly string[]): string => columns.map(csvCell).join(',');
export const csvRow = (row: unknown, columns: readonly string[]): string =>
  columns.map(column => csvCell(isRecord(row) ? (column in row ? row[column] : pick(row, column)) : undefined)).join(',');

/** The rows a body contributes to JSONL / CSV: a list's `data[]`, else the object itself. */
export const bodyRows = (body: unknown, shape: ShapeInfo): unknown[] =>
  shape.list && isRecord(body) && Array.isArray(body.data) ? body.data : body === undefined ? [] : [body];

const tableRows = (rows: unknown[], columns?: readonly string[]): Record<string, unknown>[] =>
  rows.map(row => (columns ? selectFields(row, columns) : isRecord(row) ? row : { value: row }));

/** The human view of one body: the operation's columns as a table / key-value list, else indented JSON. */
export function humanText(body: unknown, shape: ShapeInfo, settings: OutputSettings): string {
  const fields = settings.select ?? settings.prune;
  const columns = fields ?? settings.order ?? shape.columns;
  const plain = settings.format === 'plain';
  if (shape.portfolio && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
    const table = shape.portfolio === 'positions'
      ? { rows: portfolioRows(body), columns: [...POSITION_COLUMNS] }
      : { rows: portfolioChangeRows(bodyRows(body, shape)), columns: [...CHANGE_COLUMNS] };
    return plain ? plainText(table.rows, table.columns) : tableText(table.rows, table.columns);
  }
  if (shape.transcript && settings.format === 'table' && !fields && !settings.order && !settings.jq) return transcriptText(body);
  if (shape.outline && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
    if (plain) return plainText(outlinePlainRows(body), OUTLINE_PLAIN_COLUMNS);
    return outlineBlocks(body)
      .map(block => `${chalk.bold(block.heading)}\n${block.rows.length > 0 ? tableText(block.rows, block.columns) : 'None.'}`)
      .join('\n\n');
  }
  if (shape.noteDiff && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
    const changes = isRecord(body) && Array.isArray(body.changes) ? body.changes : [];
    const rows = tableRows(changes, columns);
    return plain ? plainText(rows, columns) : tableText(rows, columns);
  }
  if (shape.insiderSummary && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
    const sums = insiderSummaryTable(body);
    return plain ? plainText(sums.rows, sums.columns) : tableText(sums.rows, sums.columns);
  }
  if (shape.list) {
    if (shape.cagrCalculations && settings.format === 'table' && !fields && !settings.order && !settings.jq) {
      const expanded = cagrTable(bodyRows(body, shape), shape.columns);
      return tableText(expanded.rows, expanded.columns);
    }
    const list = bodyRows(body, shape);
    if (shape.guidance && list.length > 0 && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
      const outlook = guidanceTable(list, shape.guidance.metrics);
      return plain ? plainText(outlook.rows, outlook.columns) : tableText(outlook.rows, outlook.columns);
    }
    if (shape.debtSchedules && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
      const buckets = debtScheduleTable(list);
      return plain ? plainText(buckets.rows, buckets.columns) : tableText(buckets.rows, buckets.columns);
    }
    if (shape.screenMatrix && (plain || settings.format === 'table') && !fields && !settings.order && !settings.jq) {
      const isMixed = shape.screenMatrix.mixed || list.some(row => isRecord(row) && isRecord(row.period_ends));
      if (isMixed) {
        const mixed = screenMatrixTable(list, shape.screenMatrix, plain ? 'plain' : 'table');
        return plain ? plainText(mixed.rows, mixed.columns) : tableText(mixed.rows, mixed.columns);
      }
    }
    const rows = tableRows(list, columns);
    return plain ? plainText(rows, columns) : tableText(rows, columns);
  }
  if (isRecord(body) && (shape.view === 'keyValue' || fields)) {
    const data = body.data;
    const source = !fields && !settings.order && columns && isRecord(data)
      && columns.every(col => !((col.split('.')[0] ?? '') in body))
      && columns.some(col => (col.split('.')[0] ?? '') in data)
      ? data
      : body;
    const row = columns ? selectFields(source, columns) : source;
    return plain ? plainText([row], Object.keys(row)) : keyValueText(row);
  }
  return JSON.stringify(body, null, 2);
}

/** The whole text of one (non-streamed) body in the chosen format. */
export function renderBody(body: unknown, shape: ShapeInfo, settings: OutputSettings): string {
  if (settings.jq) return runJq(settings.jq, body).join('\n');
  const shaped = shapeBody(body, shape, settings);
  switch (settings.format) {
    case 'json':
      return JSON.stringify(shaped);
    case 'jsonl':
      return bodyRows(shaped, shape).map(row => JSON.stringify(row)).join('\n');
    case 'csv': {
      const rows = bodyRows(shaped, shape);
      const columns = settings.select ?? settings.prune ?? settings.order ?? shape.csvFields ?? csvColumns(rows);
      return [csvHeader(columns), ...rows.map(row => csvRow(row, columns))].join('\n');
    }
    default:
      return humanText(body, shape, settings);
  }
}

/** The pager command for human output: `INVD_PAGER` / config `pager`, else `PAGER`; `''` / `cat` = none. */
export function pagerCommand(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const configured = getSetting('pager').value || env.PAGER || '';
  return configured && configured !== 'cat' ? configured : undefined;
}

/**
 * Writes `text` to stdout; human output longer than the terminal goes through the pager when stdout is a
 * terminal and a pager is set.
 */
export function emit(text: string, opts: { human?: boolean } = {}): void {
  if (text === '') return;
  const pager = opts.human && process.stdout.isTTY ? pagerCommand() : undefined;
  if (pager && text.split('\n').length > (process.stdout.rows || 24)) {
    const result = spawnSync(pager, { shell: true, input: `${text}\n`, stdio: ['pipe', 'inherit', 'inherit'] });
    if (!result.error) return;
  }
  writeLine(text);
}

/** The format when none was asked for: the `output` setting, else `table` on a terminal and `plain` in a pipe. */
export function defaultFormat(): OutputFormat {
  const configured = getSetting('output').value;
  if ((OUTPUT_FORMATS as readonly string[]).includes(configured)) return configured as OutputFormat;
  return process.stdout.isTTY ? 'table' : 'plain';
}
