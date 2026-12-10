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

/** A nested row's label names its printed parent (`Notes › Fixed-rate`); null for a table's one unlabelled row. */
function rowLabel(row: Record<string, unknown>): string | null {
  const label = text(row.label);
  const parent = text(row.parent_label);
  return label !== null && parent !== null ? `${parent} › ${label}` : label;
}

/** One filing's lines: a line per bucket, else one line carrying its status (and the reason it has no buckets). */
function filingLines(filing: Record<string, unknown>): DebtScheduleLine[] {
  const head = {
    'Report date': text(filing.period_end),
    Form: text(filing.form),
    Status: text(filing.status),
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
  if (lines.length > 0) return lines;
  const reason = text(filing.reason);
  return [{ ...head, Status: reason !== null && head.Status !== null ? `${head.Status} (${reason})` : head.Status, Table: null, Row: null, Bucket: null, Amount: null, Unit: null }];
}

/** The page's filings as bucket lines, in the order the API returned them (newest report first). */
export function debtScheduleTable(filings: readonly unknown[]): { rows: DebtScheduleLine[]; columns: string[] } {
  return { rows: filings.filter(isRecord).flatMap(filingLines), columns: [...DEBT_SCHEDULE_COLUMNS] };
}
