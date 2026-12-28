import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildSidecarFromJob,
  commitStaged,
  deriveAccountProfile,
  formatUpdateSummary,
  mergeCsvBytes,
  parquetRefusalError,
  readSidecar,
  recoverTransaction,
  serializeCsv,
  sha256Bytes,
  sidecarPathFor,
  txnPathFor,
  type MetricsSidecarV1,
} from '../../src/bulk-update.js';
import { createProgram } from '../../src/cli.js';
import { waitClock } from '../../src/job-wait.js';
import { setJsonMode } from '../../src/shared/spinner.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ROUNDTRIP = JSON.parse(readFileSync(resolve(ROOT, 'reference/metrics-roundtrip.fixture.json'), 'utf8')) as {
  update_key: string[];
  columns: string[];
  basis: string;
  include_delisted: boolean;
  header_full: string[];
  header_update: string[];
  full_a: string[][];
  update_u: string[][];
  full_b: string[][];
};
const SIDECAR_SCHEMA = JSON.parse(readFileSync(resolve(ROOT, 'reference/metrics-sidecar.schema.json'), 'utf8')) as {
  required: string[];
  properties: Record<string, unknown>;
};
const SIDECAR_FIXTURE = JSON.parse(readFileSync(resolve(ROOT, 'reference/metrics-sidecar.fixture.json'), 'utf8')) as MetricsSidecarV1;

const jsonResp = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const bytesResp = (bytes: Buffer, contentType = 'text/csv') =>
  new Response(bytes, { status: 200, headers: { 'Content-Type': contentType } });

describe('bulk-update core merge and recovery (shared roundtrip vector)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'invd-bulk-update-'));
  });

  it.each([
    ['csv', false],
    ['csv_gz', true],
  ])('A + U = B byte-equal rows on shared roundtrip.json (%s)', (_label, compressed) => {
    const csvA = Buffer.from(serializeCsv(ROUNDTRIP.header_full, ROUNDTRIP.full_a), 'utf8');
    const csvU = Buffer.from(serializeCsv(ROUNDTRIP.header_update, ROUNDTRIP.update_u), 'utf8');
    const csvB = Buffer.from(serializeCsv(ROUNDTRIP.header_full, ROUNDTRIP.full_b), 'utf8');

    const baseBytes = compressed ? gzipSync(csvA) : csvA;
    const updBytes = compressed ? gzipSync(csvU) : csvU;
    const merged = mergeCsvBytes(baseBytes, updBytes, ROUNDTRIP.update_key, compressed);

    const actualCsv = compressed ? gunzipSync(merged.mergedBytes).toString('utf8') : merged.mergedBytes.toString('utf8');
    expect(actualCsv).toBe(csvB.toString('utf8'));
    expect(merged.rowCount).toBe(5);
    expect(merged.updated).toBe(2);
    expect(merged.added).toBe(1);
    expect(merged.removed).toBe(2);
  });

  it('merges generic composite 2-column update_key without hardcoding cik', () => {
    const header = ['cik', 'accession', 'val'];
    const base = Buffer.from(serializeCsv(header, [
      ['0000000001', 'acc-1', '10'],
      ['0000000001', 'acc-2', '20'],
      ['0000000002', 'acc-1', '30'],
    ]), 'utf8');
    const upd = Buffer.from(serializeCsv(['change', ...header], [
      ['upsert', '0000000001', 'acc-2', '25'],
      ['remove', '0000000002', 'acc-1', ''],
      ['upsert', '0000000003', 'acc-9', '99'],
    ]), 'utf8');
    const merged = mergeCsvBytes(base, upd, ['cik', 'accession'], false);
    expect(merged.mergedBytes.toString('utf8')).toBe(serializeCsv(header, [
      ['0000000001', 'acc-1', '10'],
      ['0000000001', 'acc-2', '25'],
      ['0000000003', 'acc-9', '99'],
    ]));
    expect({ updated: merged.updated, added: merged.added, removed: merged.removed }).toEqual({ updated: 1, added: 1, removed: 1 });
  });

  it('does not mark a raw delta as a complete, refreshable file', () => {
    const metadata = {
      dataset: 'metrics', export_id: 'bx_delta', format: 'csv', update_key: ['cik'],
      snapshot_at: '2026-12-27T15:58:02Z', columns: ['is_total_revenue'],
    };
    const build = (job: Record<string, unknown>) => buildSidecarFromJob({
      job: { ...metadata, ...job }, accountProfile: 'profile', fileSha256: 'a'.repeat(64), fileBytes: 100, rowCount: 1,
    });
    expect(build({ kind: 'full', update_of: null })).not.toBeNull();
    expect(build({ kind: 'update' })).toBeNull();
    expect(build({ update_of: 'bx_base' })).toBeNull();
    expect(build({ request: { update_of: 'bx_base' } })).toBeNull();
  });

  it('builds a Sidecar v1 containing every required schema field and no credentials', () => {
    const profile = deriveAccountProfile('https://api.data.invinite.com/', 'secret_key_123');
    expect(profile).toMatch(/^prof_[0-9a-f]{24}$/);
    expect(profile).not.toContain('secret');

    const sidecar = buildSidecarFromJob({
      job: {
        export_id: 'bx_1',
        dataset: 'metrics',
        format: 'csv',
        snapshot_at: '2026-12-27T15:58:02Z',
        update_key: ['cik'],
        resolved_columns: SIDECAR_FIXTURE.resolved_columns,
        request: {
          columns: ['*'],
          basis: 'ttm',
          company: null,
          as_of: null,
          from: null,
          to: null,
          include_delisted: false,
          update_of: null,
          changed_since: null,
        },
      },
      accountProfile: profile,
      fileSha256: 'a'.repeat(64),
      fileBytes: 123,
      rowCount: 6,
    });
    expect(sidecar).not.toBeNull();
    for (const key of SIDECAR_SCHEMA.required) {
      expect(sidecar).toHaveProperty(key);
    }
    expect(Object.keys(sidecar!).sort()).toEqual([...SIDECAR_SCHEMA.required].sort());
    expect(JSON.stringify(sidecar)).not.toContain('secret_key_123');
  });

  it('refuses Parquet with the DuckDB SQL statement naming the update_key', () => {
    const err = parquetRefusalError('metrics.parquet', SIDECAR_FIXTURE);
    expect(err.exitCode).toBe(2);
    expect(err.message).toContain('read_parquet');
    expect(err.message).toContain('EXCLUDE (change)');
    expect(err.message).toContain('cik');
    expect(err.message).toContain(SIDECAR_FIXTURE.export_id);
  });

  it('recovers from an interrupted commit after data rename (completes sidecar rename)', () => {
    const targetPath = join(dir, 'metrics.csv');
    const sidecarPath = sidecarPathFor(targetPath);
    const oldBytes = Buffer.from('old\n', 'utf8');
    const newBytes = Buffer.from('new\n', 'utf8');
    writeFileSync(targetPath, oldBytes);
    writeFileSync(sidecarPath, JSON.stringify({ ...SIDECAR_FIXTURE, export_id: 'bx_old', sha256: sha256Bytes(oldBytes) }));

    const nextSidecar: MetricsSidecarV1 = { ...SIDECAR_FIXTURE, export_id: 'bx_new', sha256: sha256Bytes(newBytes), bytes: newBytes.length };
    expect(() => commitStaged({
      targetPath,
      sidecarPath,
      dataBytes: newBytes,
      dataSha256: sha256Bytes(newBytes),
      sidecarObj: nextSidecar,
      removeSidecar: false,
      onCommitStep: step => {
        if (step === 'after_data_rename') throw new Error('simulated crash');
      },
    })).toThrow('simulated crash');

    expect(existsSync(txnPathFor(targetPath))).toBe(true);
    expect(readSidecar(sidecarPath)?.export_id).toBe('bx_old');

    recoverTransaction(targetPath);
    expect(existsSync(txnPathFor(targetPath))).toBe(false);
    expect(readFileSync(targetPath, 'utf8')).toBe('new\n');
    expect(readSidecar(sidecarPath)?.export_id).toBe('bx_new');
  });

  it('formats zero-row and non-zero update summaries', () => {
    expect(formatUpdateSummary({ updated: 0, added: 0, removed: 0, credits: 0, snapshotAt: '2026-12-27T16:00:00Z' }))
      .toBe('Already current. 0 credits.');
    expect(formatUpdateSummary({ updated: 2, added: 1, removed: 2, credits: 5, snapshotAt: '2026-12-27T16:00:00Z' }))
      .toBe('2 rows updated, 1 added, 2 removed, 5 credits; file is current as of 2026-12-27T16:00:00Z');
  });
});

describe('invd bulk export --update end-to-end CLI flow', () => {
  let out: string[];
  let err: string[];
  let dir: string;

  const run = async (...args: string[]) => {
    await createProgram().parseAsync(['node', 'invd', ...args]);
  };
  const exitOf = async (...args: string[]): Promise<number> => {
    try {
      await run(...args);
      return 0;
    } catch (error) {
      const match = /^exit (\d+)$/.exec(error instanceof Error ? error.message : '');
      if (match) return Number(match[1]);
      throw error;
    }
  };

  beforeEach(() => {
    setJsonMode(false);
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(waitClock, 'sleep').mockResolvedValue();
    process.env.INVD_API_KEY = 'test-key';
    process.env.INVD_BASE_URL = 'https://api.example.com';
    out = [];
    err = [];
    dir = mkdtempSync(join(tmpdir(), 'invd-bulk-update-cli-'));
    vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { err.push(parts.map(String).join(' ')); });
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.INVD_API_KEY;
    delete process.env.INVD_BASE_URL;
  });

  const csvA = Buffer.from(serializeCsv(ROUNDTRIP.header_full, ROUNDTRIP.full_a), 'utf8');
  const csvU = Buffer.from(serializeCsv(ROUNDTRIP.header_update, ROUNDTRIP.update_u), 'utf8');
  const csvB = Buffer.from(serializeCsv(ROUNDTRIP.header_full, ROUNDTRIP.full_b), 'utf8');

  const metricsJob = (extra: Record<string, unknown>) => ({
    export_id: 'bx_full_1',
    status: 'ready',
    dataset: 'metrics',
    format: 'csv',
    kind: 'full',
    snapshot_at: '2026-12-26T16:00:00Z',
    update_key: ['cik'],
    resolved_columns: SIDECAR_FIXTURE.resolved_columns,
    request: {
      columns: ROUNDTRIP.columns,
      basis: 'ttm',
      company: null,
      as_of: null,
      from: null,
      to: null,
      include_delisted: false,
      update_of: null,
      changed_since: null,
    },
    row_count: 6,
    changed_rows: null,
    removed_rows: null,
    credits: 5,
    created_at: '2026-12-26T16:00:00Z',
    expires_at: '2026-12-27T16:00:00Z',
    error_code: null,
    coverage: null,
    ...extra,
  });

  it('saves full metrics export + sidecar, updates in place (A + U = B), then reports Already current on zero-row update', async () => {
    const file = join(dir, 'metrics.csv');
    const shaA = createHash('sha256').update(csvA).digest('hex');
    const shaU = createHash('sha256').update(csvU).digest('hex');

    // 1. Full export with --save (implies --wait)
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResp(metricsJob({
        download: {
          url: 'https://r2.example.com/full.csv?X-Amz-Signature=s1',
          expires_at: '2026-12-26T17:00:00Z',
          filename: 'invinite-metrics-2026-12-26.csv',
          bytes: csvA.length,
          sha256: shaA,
          content_type: 'text/csv',
        },
      }), 200, { 'X-Credits-Charged': '5' }))
      .mockResolvedValueOnce(bytesResp(csvA));

    await run('bulk', 'export', '--dataset', 'metrics', '--columns', 'is_total_revenue,is_diluted_eps', '--save', file);
    expect(readFileSync(file)).toEqual(csvA);
    const sidecar1 = readSidecar(sidecarPathFor(file));
    expect(sidecar1?.export_id).toBe('bx_full_1');
    expect(sidecar1?.sha256).toBe(shaA);

    // 2. --update with A + U = B
    err = [];
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResp(metricsJob({
        export_id: 'bx_upd_2',
        kind: 'update',
        snapshot_at: '2026-12-27T16:00:00Z',
        row_count: 3,
        changed_rows: 3,
        removed_rows: 2,
        credits: 5,
        download: {
          url: 'https://r2.example.com/upd.csv?X-Amz-Signature=s2',
          expires_at: '2026-12-27T17:00:00Z',
          filename: 'invinite-metrics-changes-2026-12-27.csv',
          bytes: csvU.length,
          sha256: shaU,
          content_type: 'text/csv',
        },
      }), 200, { 'X-Credits-Charged': '5' }))
      .mockResolvedValueOnce(bytesResp(csvU));

    await run('bulk', 'export', '--update', file);
    expect(readFileSync(file, 'utf8')).toBe(csvB.toString('utf8'));
    expect(err.join('\n')).toContain('2 rows updated, 1 added, 2 removed, 5 credits; file is current as of 2026-12-27T16:00:00Z');
    const updReqHeaders = vi.mocked(fetch).mock.calls[2]?.[1]?.headers as Record<string, string>;
    expect(updReqHeaders['Idempotency-Key']).toMatch(/^invd-update-bx_full_1-/);

    // 3. Second --update with zero rows -> Already current. 0 credits.
    err = [];
    vi.mocked(fetch).mockResolvedValueOnce(jsonResp(metricsJob({
      export_id: 'bx_upd_3',
      kind: 'update',
      snapshot_at: '2026-12-27T17:00:00Z',
      row_count: 0,
      changed_rows: 0,
      removed_rows: 0,
      credits: 0,
      download: null,
    }), 200, { 'X-Credits-Charged': '0' }));

    await run('bulk', 'export', '--update', file);
    expect(err.join('\n')).toContain('Already current. 0 credits.');
    expect(readSidecar(sidecarPathFor(file))?.export_id).toBe('bx_upd_3');
  });

  it('applies removal-only updates even when free (0 credits)', async () => {
    const file = join(dir, 'metrics.csv');
    const shaA = sha256Bytes(csvA);
    writeFileSync(file, csvA);
    writeFileSync(sidecarPathFor(file), JSON.stringify({ ...SIDECAR_FIXTURE, format: 'csv', sha256: shaA, bytes: csvA.length, row_count: 6 }));

    const removalOnlyCsv = Buffer.from(serializeCsv(ROUNDTRIP.header_update, [
      ['remove', '0000000003', '', '', '', '', '', '', '', '', '', '', '', ''],
    ]), 'utf8');
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResp(metricsJob({
        export_id: 'bx_rem_only',
        kind: 'update',
        snapshot_at: '2026-12-27T18:00:00Z',
        row_count: 0,
        changed_rows: 0,
        removed_rows: 1,
        credits: 0,
        download: {
          url: 'https://r2.example.com/rem.csv?X-Amz-Signature=s3',
          expires_at: '2026-12-27T19:00:00Z',
          filename: 'invinite-metrics-changes.csv',
          bytes: removalOnlyCsv.length,
          sha256: sha256Bytes(removalOnlyCsv),
          content_type: 'text/csv',
        },
      }), 200, { 'X-Credits-Charged': '0' }))
      .mockResolvedValueOnce(bytesResp(removalOnlyCsv));

    await run('bulk', 'export', '--update', file);
    expect(readFileSync(file, 'utf8')).not.toContain('0000000003');
    expect(err.join('\n')).toContain('0 rows updated, 0 added, 1 removed, 0 credits');
  });

  it('refuses hand-modified file without --force (exit 2), and rebuilds cleanly with --force', async () => {
    const file = join(dir, 'metrics.csv');
    writeFileSync(file, 'hand-edited-corrupt-data\n');
    writeFileSync(sidecarPathFor(file), JSON.stringify({ ...SIDECAR_FIXTURE, format: 'csv', sha256: sha256Bytes(csvA), bytes: csvA.length, row_count: 6 }));

    expect(await exitOf('bulk', 'export', '--update', file)).toBe(2);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(err.join('\n')).toContain('checksum mismatch');

    err = [];
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResp(metricsJob({
        export_id: 'bx_rebuilt',
        download: {
          url: 'https://r2.example.com/rebuilt.csv?X-Amz-Signature=s4',
          expires_at: '2026-12-27T19:00:00Z',
          filename: 'invinite-metrics.csv',
          bytes: csvB.length,
          sha256: sha256Bytes(csvB),
          content_type: 'text/csv',
        },
      }), 200, { 'X-Credits-Charged': '5' }))
      .mockResolvedValueOnce(bytesResp(csvB));

    await run('bulk', 'export', '--update', file, '--force');
    expect(readFileSync(file, 'utf8')).toBe(csvB.toString('utf8'));
    expect(readSidecar(sidecarPathFor(file))?.export_id).toBe('bx_rebuilt');
  });

  it('refuses missing sidecar (exit 2 naming full export and --update-of) and --update combined with selection flags (exit 2)', async () => {
    const file = join(dir, 'no-sidecar.csv');
    writeFileSync(file, csvA);

    expect(await exitOf('bulk', 'export', '--update', file)).toBe(2);
    expect(err.join('\n')).toContain('--update-of');
    expect(err.join('\n')).toContain('full export');

    err = [];
    expect(await exitOf('bulk', 'export', '--update', file, '--columns', 'is_total_revenue')).toBe(2);
    expect(err.join('\n')).toContain('cannot be combined with --columns');
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});
