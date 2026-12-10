/**
 * The human table of `invd financials debt-schedules` (`listDebtSchedules`, Data API debt maturity schedules): one
 * line per printed maturity bucket, so the amounts a filing printed are readable without `--json`. A filing that
 * printed no table (`no_disclosure`) or whose table could not be read keeps one line with its status. JSON, JSONL,
 * CSV, `--jq` and `--fields` / `--json <fields>` stay the raw contract rows (accession, source URL, concepts).
 */
export const DEBT_SCHEDULES_LIST = 'listDebtSchedules';

export const DEBT_SCHEDULE_COLUMNS = ['Report date', 'Form', 'Status', 'Table', 'Row', 'Bucket', 'Amount', 'Unit'] as const;

type DebtScheduleLine = Record<(typeof DEBT_SCHEDULE_COLUMNS)[number], string | null>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** The basis words of a table whose amounts are not principal (the contract's second `basis`). */
const BASIS_NOTES: Readonly<Record<string, string>> = {
  expected_cash_payments_excluding_noncash_debt: 'expected cash payments',
};

/**
 * An exact decimal string with thousands separators, never through a float: the amounts can exceed 2^53
 * (`9007199254740993.125` stays exact). A value that is not a plain decimal is shown as received.
 */
export function groupDigits(amount: string): string {
  const match = /^(-?)(\d+)(\.\d+)?$/u.exec(amount);
  if (!match) return amount;
  const [, sign = '', whole = '', fraction = ''] = match;
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',')}${fraction}`;
}

/** A bucket's amount cell: the exact amount, or the printed dash named as such (a dash is never a zero). */
function amountCell(bucket: Record<string, unknown>): string | null {
  const amount = text(bucket.amount);
  if (amount !== null) return groupDigits(amount);
  return bucket.amount_status === 'dash' ? 'printed dash' : null;
}

function unitCell(schedule: Record<string, unknown>): string | null {
  const currency = text(schedule.currency);
  const basis = text(schedule.basis);
  const note = basis === null ? undefined : BASIS_NOTES[basis];
  return note ? [currency, note].filter(Boolean).join(', ') : currency;
}

/**
 * A nested row's label names its printed parent (`Notes › Fixed-rate`); null for a table's one unlabelled row. The
 * filer's own subtotal is marked, so a reader summing the Amount column does not count its rows twice.
 */
function rowLabel(row: Record<string, unknown>): string | null {
  const label = text(row.label);
  const parent = text(row.parent_label);
  const named = label !== null && parent !== null ? `${parent} › ${label}` : label;
  return row.kind === 'reported_subtotal' ? `${named ?? 'Total'} (subtotal)` : named;
}

/** One filing's lines: a line per bucket, else one line; each carries the status and its reason (`partial (…)`). */
function filingLines(filing: Record<string, unknown>): DebtScheduleLine[] {
  const status = text(filing.status);
  const reason = text(filing.reason);
  const head = {
    'Report date': text(filing.period_end),
    Form: text(filing.form),
    Status: status !== null && reason !== null ? `${status} (${reason})` : status,
  };
  const lines = records(filing.schedules).flatMap(schedule => records(schedule.rows).flatMap(row =>
    records(row.buckets).map(bucket => ({
      ...head,
      Table: text(schedule.scope),
      Row: rowLabel(row),
      Bucket: text(bucket.label),
      Amount: amountCell(bucket),
      Unit: unitCell(schedule),
    }))));
  return lines.length > 0 ? lines : [{ ...head, Table: null, Row: null, Bucket: null, Amount: null, Unit: null }];
}

/**
 * The door's reasons an empty page names (`meta.coverage.reason`: an exact `--accession` read, or a window without a
 * published filing), as words.
 */
export const DEBT_SCHEDULE_REASONS: Readonly<Record<string, string>> = {
  debt_schedule_publication_missing:
    'no published schedule for this company or filing (coverage: a limited set of large US companies)',
  debt_schedule_projection_failed: 'the filing\'s maturity table could not be read',
  debt_schedule_projection_unsupported: 'the filing\'s maturity table could not be read in full',
  debt_schedule_projection_pending: 'the filing has not been read yet',
  debt_schedule_source_missing: 'the filing\'s document is not in the store yet',
  unproved_schedule: 'the printed table could not be proved to be a debt maturity schedule',
  primary_missing: 'the filing has no primary document',
  primary_too_large: 'the filing\'s primary document is too large to read',
  primary_unreadable: 'the filing\'s primary document could not be read',
  projection_pending: 'the filing has not been read yet',
};

/**
 * The stderr line naming why a debt-schedules answer is incomplete (`meta.coverage.reason`, an empty page of an
 * exact `--accession` read); `undefined` for a complete answer or one without a reason.
 */
export function debtScheduleReasonNote(body: unknown): string | undefined {
  const coverage = isRecord(body) && isRecord(body.meta) ? body.meta.coverage : undefined;
  if (!isRecord(coverage) || coverage.state === 'complete') return undefined;
  const reason = text(coverage.reason);
  return reason === null ? undefined : `reason: ${DEBT_SCHEDULE_REASONS[reason] ?? reason} (${reason})`;
}

/** The page's filings as bucket lines, in the order the API returned them (newest report first). */
export function debtScheduleTable(filings: readonly unknown[]): { rows: DebtScheduleLine[]; columns: string[] } {
  return { rows: filings.filter(isRecord).flatMap(filingLines), columns: [...DEBT_SCHEDULE_COLUMNS] };
}
