import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { LocalError, EXIT, UsageError } from './shared/errors.js';

/**
 * Sidecar v1 (`<file>.invd.json`), atomic lock + recoverable journal, and generic `update_key` CSV/CSV_GZ merge
 * for `invd bulk export --update <file>`.
 *
 * Interoperates with the Python and TypeScript SDK `load_bulk` helpers (Sidecar v1 schema:
 * `reference/metrics-sidecar.schema.json`). Never stores credentials, API keys, or presigned URLs.
 */

export const SIDECAR_SCHEMA_VERSION = 1 as const;

export type BulkFormat = 'parquet' | 'csv' | 'csv_gz';

export interface MetricsSidecarResolvedColumn {
  name: string;
  key: string;
  basis: string;
  unit: string;
}

export interface MetricsSidecarSelection {
  columns: string[];
  basis: string;
  company: string[] | null;
  company_ciks: string[] | null;
  include_delisted: boolean;
}

export interface MetricsSidecarV1 {
  schema_version: 1;
  account_profile: string;
  dataset: string;
  selection: MetricsSidecarSelection;
  resolved_columns: MetricsSidecarResolvedColumn[];
  format: BulkFormat;
  update_key: string[];
  export_id: string;
  snapshot_at: string;
  sha256: string;
  bytes: number;
  row_count: number;
  updated_at: string;
}

export interface MergeCsvResult {
  mergedBytes: Buffer;
  rowCount: number;
  updated: number;
  added: number;
  removed: number;
}

export type CommitStep = 'after_data_rename' | 'after_sidecar_rename';

export function sidecarPathFor(filePath: string): string {
  return `${resolvePath(filePath)}.invd.json`;
}

export function lockPathFor(filePath: string): string {
  return `${resolvePath(filePath)}.invd.lock`;
}

export function txnPathFor(filePath: string): string {
  return `${resolvePath(filePath)}.invd.txn.json`;
}

export function sha256Bytes(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256FileSync(filePath: string): string {
  return sha256Bytes(readFileSync(filePath));
}

/**
 * Nonsecret account profile identifier matching the Python and TypeScript SDKs (`prof_<24-hex>`).
 * Prevents cache reuse across accounts or API hosts without persisting any credential.
 */
export function deriveAccountProfile(baseUrl: string, apiKey: string): string {
  const base = baseUrl.trim().replace(/\/+$/u, '').toLowerCase();
  const digest = createHash('sha256')
    .update(`invd-profile-v1\0${base}\0${apiKey}`, 'utf8')
    .digest('hex')
    .slice(0, 24);
  return `prof_${digest}`;
}

export function normalizeCompanyTokens(company: readonly string[] | null | undefined): string[] | null {
  if (!company || company.length === 0) return null;
  const cleaned = [...new Set(company.map(item => String(item).trim().toUpperCase()).filter(Boolean))].sort();
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeCiks(ciks: readonly string[] | null | undefined): string[] | null {
  if (!ciks || ciks.length === 0) return null;
  const cleaned = [...new Set(ciks.map(item => String(item).trim().padStart(10, '0')).filter(Boolean))].sort();
  return cleaned.length > 0 ? cleaned : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const arraysEqual = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((val, idx) => val === b[idx]);

const sleepMs = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

function writeTempFile(filePath: string, data: Uint8Array): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const fd = openSync(filePath, 'w', 0o644);
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function unlinkIfExists(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    unlinkSync(filePath);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
}

/** Exclusive per-path file lock with stale-lock recovery (shared protocol with the SDKs). */
export async function withPathLock<T>(
  targetPath: string,
  fn: () => Promise<T>,
  timeoutMs = 60_000,
  staleMs = 300_000,
): Promise<T> {
  const lockPath = lockPathFor(targetPath);
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const fd = openSync(lockPath, 'wx', 0o600);
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, created_at: Date.now() }));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      break;
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          try { unlinkSync(lockPath); } catch { /* another writer removed it */ }
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new LocalError(`Timed out waiting for lock ${lockPath}`, EXIT.failure, {
          code: 'lock_timeout', action: 'wait', remedy: 'Wait for the other process to finish, then try again.',
        });
      }
      await sleepMs(20);
    }
  }

  try {
    return await fn();
  } finally {
    try { unlinkSync(lockPath); } catch { /* ignore */ }
  }
}

interface TransactionJournal {
  version: number;
  target_data: string;
  target_sidecar: string;
  data_tmp: string | null;
  sidecar_tmp: string | null;
  remove_sidecar: boolean;
  expected_data_sha256: string;
  expected_sidecar_sha256: string | null;
}

/**
 * Recovers an interrupted atomic update:
 * - Crash before data rename (`data_tmp` still exists): removes staged temps, leaving old data + old sidecar intact.
 * - Crash after data rename: verifies target data SHA-256 and finishes the sidecar rename/removal.
 */
export function recoverTransaction(targetPath: string): void {
  const txnPath = txnPathFor(targetPath);
  if (!existsSync(txnPath)) return;

  let txn: TransactionJournal;
  try {
    txn = JSON.parse(readFileSync(txnPath, 'utf8')) as TransactionJournal;
  } catch {
    unlinkIfExists(txnPath);
    return;
  }

  if (txn.data_tmp && existsSync(txn.data_tmp)) {
    unlinkIfExists(txn.data_tmp);
    unlinkIfExists(txn.sidecar_tmp);
    unlinkIfExists(txnPath);
    return;
  }

  if (txn.expected_data_sha256 && existsSync(txn.target_data)) {
    if (sha256FileSync(txn.target_data) !== txn.expected_data_sha256) {
      unlinkIfExists(txn.sidecar_tmp);
      unlinkIfExists(txnPath);
      return;
    }
  }

  if (txn.remove_sidecar) {
    unlinkIfExists(txn.target_sidecar);
  } else if (txn.sidecar_tmp && existsSync(txn.sidecar_tmp)) {
    renameSync(txn.sidecar_tmp, txn.target_sidecar);
  }

  unlinkIfExists(txnPath);
}

/** Atomically commits staged data bytes and/or sidecar through a recoverable journal. */
export function commitStaged(params: {
  targetPath: string;
  sidecarPath: string;
  dataBytes: Uint8Array | null;
  dataSha256: string;
  sidecarObj: MetricsSidecarV1 | null;
  removeSidecar: boolean;
  onCommitStep?: (step: CommitStep) => void;
}): void {
  const { targetPath, sidecarPath, dataBytes, dataSha256, sidecarObj, removeSidecar, onCommitStep } = params;
  const resolvedTarget = resolvePath(targetPath);
  const resolvedSidecar = resolvePath(sidecarPath);
  mkdirSync(dirname(resolvedTarget), { recursive: true });
  const nonce = randomBytes(8).toString('hex');

  let dataTmp: string | null = null;
  if (dataBytes !== null) {
    dataTmp = `${resolvedTarget}.invd.tmp.${nonce}`;
    writeTempFile(dataTmp, dataBytes);
  }

  let sidecarTmp: string | null = null;
  let sidecarBytes: Buffer | null = null;
  if (sidecarObj !== null) {
    sidecarBytes = Buffer.from(`${JSON.stringify(sidecarObj, null, 2)}\n`, 'utf8');
    sidecarTmp = `${resolvedSidecar}.tmp.${nonce}`;
    writeTempFile(sidecarTmp, sidecarBytes);
  }

  const txnPath = txnPathFor(resolvedTarget);
  const txnTmp = `${txnPath}.tmp.${nonce}`;
  const journal: TransactionJournal = {
    version: 1,
    target_data: resolvedTarget,
    target_sidecar: resolvedSidecar,
    data_tmp: dataTmp,
    sidecar_tmp: sidecarTmp,
    remove_sidecar: removeSidecar,
    expected_data_sha256: dataSha256,
    expected_sidecar_sha256: sidecarBytes ? sha256Bytes(sidecarBytes) : null,
  };
  writeTempFile(txnTmp, Buffer.from(JSON.stringify(journal), 'utf8'));
  renameSync(txnTmp, txnPath);

  if (dataTmp !== null) {
    renameSync(dataTmp, resolvedTarget);
    onCommitStep?.('after_data_rename');
  }

  if (removeSidecar) {
    unlinkIfExists(resolvedSidecar);
  } else if (sidecarTmp !== null) {
    renameSync(sidecarTmp, resolvedSidecar);
  }
  onCommitStep?.('after_sidecar_rename');

  unlinkIfExists(txnPath);
}

/** Parses and validates a Sidecar v1 file; returns `null` when missing. Throws `UsageError` when malformed. */
export function readSidecar(sidecarPath: string): MetricsSidecarV1 | null {
  if (!existsSync(sidecarPath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(sidecarPath, 'utf8'));
  } catch (error) {
    throw new UsageError(`Sidecar ${sidecarPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed) || parsed.schema_version !== SIDECAR_SCHEMA_VERSION) {
    throw new UsageError(`Sidecar ${sidecarPath} is missing or has an unsupported schema_version (expected 1)`);
  }
  const requiredStrings = ['account_profile', 'dataset', 'format', 'export_id', 'snapshot_at', 'sha256', 'updated_at'] as const;
  for (const key of requiredStrings) {
    if (typeof parsed[key] !== 'string' || parsed[key] === '') {
      throw new UsageError(`Sidecar ${sidecarPath} is missing required field "${key}"`);
    }
  }
  if (!Array.isArray(parsed.update_key) || parsed.update_key.length === 0 || !parsed.update_key.every(k => typeof k === 'string' && k !== '')) {
    throw new UsageError(`Sidecar ${sidecarPath} is missing a non-empty update_key`);
  }
  if (!isRecord(parsed.selection) || !Array.isArray(parsed.selection.columns) || parsed.selection.columns.length === 0) {
    throw new UsageError(`Sidecar ${sidecarPath} is missing a valid selection`);
  }
  if (!['csv', 'csv_gz', 'parquet'].includes(String(parsed.format))) {
    throw new UsageError(`Sidecar ${sidecarPath} has unsupported format "${String(parsed.format)}"`);
  }
  return parsed as unknown as MetricsSidecarV1;
}

/** Builds a Sidecar v1 object from a completed latest `metrics` export job and saved local file. */
export function buildSidecarFromJob(params: {
  job: Record<string, unknown>;
  accountProfile: string;
  requestedCompany?: readonly string[] | null;
  fileSha256: string;
  fileBytes: number;
  rowCount: number;
  now?: Date;
}): MetricsSidecarV1 | null {
  const { job, accountProfile, requestedCompany, fileSha256, fileBytes, rowCount, now = new Date() } = params;
  const dataset = typeof job.dataset === 'string' ? job.dataset : '';
  const exportId = typeof job.export_id === 'string' ? job.export_id : '';
  const snapshotAt = typeof job.snapshot_at === 'string' ? job.snapshot_at : '';
  const format = typeof job.format === 'string' ? job.format : '';
  const updateKey = Array.isArray(job.update_key) ? job.update_key.filter((v): v is string => typeof v === 'string' && v !== '') : [];
  if (!dataset || !exportId || !snapshotAt || updateKey.length === 0 || !['csv', 'csv_gz', 'parquet'].includes(format)) {
    return null;
  }
  const req = isRecord(job.request) ? job.request : undefined;
  // A raw --update-of file is a delta, not the merged snapshot. Only --update advances an existing sidecar.
  if (job.kind === 'update' || typeof job.update_of === 'string' || typeof req?.update_of === 'string') return null;
  const hasHistory = (obj: Record<string, unknown>) =>
    (obj.as_of !== undefined && obj.as_of !== null)
    || (obj.from !== undefined && obj.from !== null)
    || (obj.to !== undefined && obj.to !== null);
  // History exports (as_of or from/to) never support incremental updates and do not write a sidecar.
  if (req && hasHistory(req)) return null;
  if (hasHistory(job)) return null;

  const columns = Array.isArray(req?.columns)
    ? req.columns.map(String)
    : Array.isArray(job.columns) ? job.columns.map(String) : [];
  if (columns.length === 0) return null;

  const basis = typeof req?.basis === 'string'
    ? req.basis
    : typeof job.basis === 'string' ? job.basis : 'ttm';
  const ciks = normalizeCiks(
    Array.isArray(req?.company) ? req.company.map(String)
      : Array.isArray(job.company_ciks) ? job.company_ciks.map(String) : null,
  );
  const company = requestedCompany !== undefined ? normalizeCompanyTokens(requestedCompany) : ciks;
  const includeDelisted = Boolean(req?.include_delisted ?? false);

  const resolvedColumns: MetricsSidecarResolvedColumn[] = Array.isArray(job.resolved_columns)
    ? job.resolved_columns
      .filter(isRecord)
      .filter(col => typeof col.name === 'string' && typeof col.key === 'string' && typeof col.basis === 'string' && typeof col.unit === 'string')
      .map(col => ({ name: String(col.name), key: String(col.key), basis: String(col.basis), unit: String(col.unit) }))
    : [];

  return {
    schema_version: SIDECAR_SCHEMA_VERSION,
    account_profile: accountProfile,
    dataset,
    selection: {
      columns,
      basis,
      company,
      company_ciks: ciks,
      include_delisted: includeDelisted,
    },
    resolved_columns: resolvedColumns,
    format: format as BulkFormat,
    update_key: updateKey,
    export_id: exportId,
    snapshot_at: snapshotAt,
    sha256: fileSha256,
    bytes: fileBytes,
    row_count: rowCount,
    updated_at: now.toISOString().replace(/\.\d{3}Z$/u, 'Z'),
  };
}

/** Usage error when `--update <file>` has no `<file>.invd.json` sidecar, naming both ways on. */
export function missingSidecarError(filePath: string): UsageError {
  const sidecarPath = sidecarPathFor(filePath);
  return new UsageError(
    `No sidecar found at ${sidecarPath}. Either order a full export (`
    + `invd bulk export --dataset metrics --columns <columns> --save ${filePath}`
    + ') or download the raw update file without merging ('
    + 'invd bulk export --dataset metrics --update-of <export_id> --save update.csv).',
    {
      code: 'missing_sidecar',
      action: 'edit',
      remedy: `Run a full export with --save ${filePath}, or pass --update-of <export_id> to download the raw update file without merging.`,
    },
  );
}

/** Usage error when the local file's SHA-256 differs from its sidecar without `--force`. */
export function checksumMismatchError(filePath: string): UsageError {
  return new UsageError(
    `${filePath} was modified since its last export (checksum mismatch). Order a full export, restore the file, or pass --force to rebuild from the saved selection.`,
    {
      code: 'checksum_mismatch',
      action: 'edit',
      remedy: `Order a full export, restore ${filePath}, or pass --force to rebuild from the saved selection.`,
    },
  );
}

/** Usage error refusing in-place Parquet merge in the CLI, with the DuckDB statement to apply an update. */
export function parquetRefusalError(filePath: string, sidecar: Pick<MetricsSidecarV1, 'export_id' | 'update_key' | 'dataset'>): UsageError {
  const keys = sidecar.update_key;
  const escaped = filePath.replace(/'/g, "''");
  const keyExpr = keys.length === 1 ? keys[0]! : `(${keys.join(', ')})`;
  const keySelect = keys.join(', ');
  const duckdbSql = [
    'COPY (',
    `  SELECT * FROM read_parquet('${escaped}')`,
    `  WHERE ${keyExpr} NOT IN (SELECT ${keySelect} FROM read_parquet('update.parquet'))`,
    '  UNION ALL',
    '  SELECT * EXCLUDE (change) FROM read_parquet(\'update.parquet\')',
    '  WHERE change = \'upsert\'',
    `) TO '${escaped}' (FORMAT PARQUET, COMPRESSION ZSTD);`,
  ].join('\n');
  return new UsageError(
    `invd bulk export --update supports csv and csv_gz files only (got parquet for ${filePath}). `
    + 'Download the raw update file and apply it with DuckDB:\n\n'
    + `  invd bulk export --dataset ${sidecar.dataset} --update-of ${sidecar.export_id} --format parquet --save update.parquet\n\n`
    + `${duckdbSql}`,
    {
      code: 'unsupported_update_format',
      action: 'edit',
      remedy: `Download the raw update with --update-of ${sidecar.export_id} --format parquet and merge with DuckDB (or use the Python/TypeScript SDK load_bulk helper).`,
    },
  );
}

/** RFC 4180 CSV parser preserving exact cell strings, quotes, embedded commas, and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      if (ch === '\r' && i + 1 < text.length && text[i + 1] === '\n') i += 2;
      else i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }

  if (inQuotes) {
    throw new LocalError('Malformed CSV: unterminated quoted field', EXIT.failure, {
      code: 'malformed_csv', action: 'stop',
    });
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/gu, '""')}"`;
  }
  return value;
}

export function serializeCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines: string[] = [header.map(escapeCsvCell).join(',')];
  for (const row of rows) lines.push(row.map(escapeCsvCell).join(','));
  return `${lines.join('\n')}\n`;
}

function readCsvBytes(rawBytes: Uint8Array, compressed: boolean): { header: string[]; rows: string[][] } {
  const buf = compressed ? gunzipSync(rawBytes) : Buffer.from(rawBytes);
  const parsed = parseCsv(buf.toString('utf8'));
  if (parsed.length === 0) return { header: [], rows: [] };
  return { header: parsed[0]!, rows: parsed.slice(1) };
}

export function countCsvRows(rawBytes: Uint8Array, compressed: boolean): number {
  return readCsvBytes(rawBytes, compressed).rows.length;
}

function compareStringTuples(a: readonly string[], b: readonly string[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i]! < b[i]!) return -1;
    if (a[i]! > b[i]!) return 1;
  }
  return a.length - b.length;
}

/**
 * Applies an update export (`change` = `upsert` | `remove`) onto a base CSV or CSV.GZ file using the export's
 * `update_key` columns (single or composite). Preserves raw CSV cell strings with zero float coercion and produces
 * rows sorted deterministically by `update_key`.
 */
export function mergeCsvBytes(
  baseBytes: Uint8Array,
  updateBytes: Uint8Array,
  updateKey: readonly string[],
  compressed: boolean,
): MergeCsvResult {
  if (updateKey.length === 0) {
    throw new LocalError('Update export is missing update_key', EXIT.failure, { code: 'invalid_update', action: 'stop' });
  }
  const base = readCsvBytes(baseBytes, compressed);
  const upd = readCsvBytes(updateBytes, compressed);

  if (upd.header.length === 0 || upd.header[0] !== 'change') {
    throw new LocalError("Update export is missing the leading 'change' column", EXIT.failure, {
      code: 'invalid_update', action: 'stop',
    });
  }
  if (!arraysEqual(upd.header.slice(1), base.header)) {
    throw new LocalError(
      `Update export header does not match base file header: ${JSON.stringify(upd.header.slice(1))} != ${JSON.stringify(base.header)}`,
      EXIT.failure,
      { code: 'header_mismatch', action: 'stop' },
    );
  }

  const keyIndices = updateKey.map(col => {
    const idx = base.header.indexOf(col);
    if (idx < 0) {
      throw new LocalError(`update_key column "${col}" not found in file header`, EXIT.failure, {
        code: 'invalid_update', action: 'stop',
      });
    }
    return idx;
  });

  const byKey = new Map<string, { keyTuple: string[]; row: string[] }>();
  for (const row of base.rows) {
    const keyTuple = keyIndices.map(idx => row[idx] ?? '');
    byKey.set(JSON.stringify(keyTuple), { keyTuple, row: [...row] });
  }

  let updated = 0;
  let added = 0;
  let removed = 0;

  for (const urow of upd.rows) {
    if (urow.length === 0) continue;
    const change = urow[0];
    const dataRow = urow.slice(1);
    const keyTuple = keyIndices.map(idx => dataRow[idx] ?? '');
    const keyId = JSON.stringify(keyTuple);
    if (change === 'remove') {
      if (byKey.delete(keyId)) removed += 1;
    } else if (change === 'upsert') {
      if (byKey.has(keyId)) updated += 1;
      else added += 1;
      byKey.set(keyId, { keyTuple, row: [...dataRow] });
    } else {
      throw new LocalError(`Unknown update change kind: "${String(change)}"`, EXIT.failure, {
        code: 'invalid_update', action: 'stop',
      });
    }
  }

  const sorted = [...byKey.values()].sort((a, b) => compareStringTuples(a.keyTuple, b.keyTuple));
  const mergedRows = sorted.map(entry => entry.row);
  const csvBuffer = Buffer.from(serializeCsv(base.header, mergedRows), 'utf8');
  const mergedBytes = compressed ? gzipSync(csvBuffer) : csvBuffer;
  return { mergedBytes, rowCount: mergedRows.length, updated, added, removed };
}

/** Formats the CLI's `--update` summary line. */
export function formatUpdateSummary(params: {
  updated: number;
  added: number;
  removed: number;
  credits: number;
  snapshotAt: string;
}): string {
  const { updated, added, removed, credits, snapshotAt } = params;
  if (updated === 0 && added === 0 && removed === 0) {
    return `Already current. ${credits} credits.`;
  }
  return `${updated} rows updated, ${added} added, ${removed} removed, ${credits} credits; file is current as of ${snapshotAt}`;
}
