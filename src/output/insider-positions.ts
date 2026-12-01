import { positionsPin } from '../client/pagination.js';
import { pick } from '../formatters/flatten.js';

export const POSITIONS_LIST = 'listInsiderPositions';
export const POSITION_DETAIL = 'getInsiderPosition';
export const POSITION_OBSERVATIONS = 'listInsiderPositionObservations';

export const isPositionsOperation = (id: string): boolean =>
  [POSITIONS_LIST, POSITION_DETAIL, POSITION_OBSERVATIONS].includes(id);

const POSITION_COLUMNS = [
  'id', 'position_id', 'resolution_status', 'issuer.symbol', 'owner.cik', 'security_class.title',
  'report_date', 'quantity', 'unit', 'quantity_basis', 'stock_equivalent.status',
  'stock_equivalent.quantity', 'stock_equivalent.quantity_basis', 'message',
];

export function positionsColumns(id: string): string[] | undefined {
  if (id === POSITIONS_LIST) return POSITION_COLUMNS;
  if (id === POSITION_DETAIL) {
    return [
      ...POSITION_COLUMNS.map(field => `data.${field}`),
      'data.effective_date', 'data.state', 'data.account', 'data.terms', 'data.reason_codes',
      'data.stock_equivalent.reasons', 'data.sources', 'lineage',
    ];
  }
  if (id === POSITION_OBSERVATIONS) {
    return [
      'id', 'kind', 'position_id', 'unresolved_group_id', 'effective_date', 'report_date', 'quantity',
      'unit', 'quantity_basis', 'underlying_quantity', 'source.accession', 'source.document_url',
    ];
  }
  return undefined;
}

export const POSITION_REASON_LABELS: Readonly<Record<string, string>> = {
  ambiguous_grant: 'Ambiguous award match',
  missing_source_history: 'Missing source history',
  same_day_order_unknown: 'Same-day filing order unknown',
  missing_conversion: 'Missing share conversion',
  unsupported_exposure: 'Unsupported share exposure',
  unproven_security_class: 'Unproven security class',
  unproven_split_basis: 'Unproven split basis',
  ownership_overlap: 'Overlapping ownership',
  legacy_field_attachment_unknown: 'Unclear legacy field attribution',
  source_incomplete: 'Incomplete source',
  expired_instrument: 'Expired instrument',
  conflicting_correction: 'Conflicting correction',
};

const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const textOf = (body: unknown, path: string): string | undefined => {
  const value = pick(body, path);
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const countOf = (body: unknown, path: string): number | undefined => {
  const value = pick(body, path);
  return typeof value === 'number' ? value : undefined;
};

function exclusionNotes(value: unknown): string[] {
  return listOf(value).flatMap(exclusion => {
    const reason = textOf(exclusion, 'reason');
    const count = countOf(exclusion, 'position_count');
    return reason && count !== undefined ? [`${POSITION_REASON_LABELS[reason] ?? reason} (${count})`] : [];
  });
}

function summaryNote(scope: unknown): string {
  const issuer = textOf(scope, 'issuer.symbol') ?? textOf(scope, 'issuer.cik') ?? 'Unknown issuer';
  const securityClass = textOf(scope, 'security_class.title') ?? 'Unknown class';
  const basis = textOf(scope, 'security_class.share_basis');
  const amount = (name: string) => textOf(scope, `totals.${name}`) ?? 'unknown';
  const exclusions = exclusionNotes(pick(scope, 'exclusions'));
  return [
    `${issuer} ${securityClass}${basis ? ` (${basis})` : ''}`,
    `stock ${amount('stock')}, potential stock ${amount('potential_stock')}, performance target ${amount('performance_target')}, combined ${amount('combined')}`,
    ...(exclusions.length ? [`class exclusions: ${exclusions.join(', ')}`] : []),
  ].join(' · ');
}

/** Full-filter diagnostics are printed once per invocation, even when the first row page is empty. */
export function positionsNotes(body: unknown, options: { list: boolean; human: boolean }): string[] {
  const pin = positionsPin(body);
  const readiness = textOf(body, 'meta.readiness.status');
  const date = textOf(body, 'meta.readiness.last_report_date');
  const unresolved = countOf(body, 'meta.unresolved_count');
  const exclusions = exclusionNotes(pick(body, 'meta.exclusions'));
  const coverage = [
    readiness,
    ...(date ? [`latest report date ${date}`] : []),
    ...(pick(body, 'meta.readiness.missing_history') === true ? ['missing source history'] : []),
    ...(pick(body, 'meta.readiness.pending_rebuild') === true ? ['rebuild pending'] : []),
  ].filter(Boolean);
  return [
    ...(coverage.length ? [`Positions coverage: ${coverage.join(' · ')}`] : []),
    ...(options.list && unresolved !== undefined ? [`Unresolved matches across the filter: ${unresolved}`] : []),
    ...(exclusions.length ? [`Excluded from position totals: ${exclusions.join(', ')}`] : []),
    ...(options.list && options.human
      ? listOf(pick(body, 'meta.summaries')).map(scope => `Full-filter summary · ${summaryNote(scope)}`)
      : []),
    ...(pin ? [`Snapshot expires ${pin.expiresAt}; use --snapshot ${pin.snapshot} for the same reported evidence.`] : []),
  ];
}

export function positionsEmptyTableNote(body: unknown, list: boolean): string | undefined {
  const readiness = textOf(body, 'meta.readiness.status');
  if (readiness === 'pending' || readiness === 'partial') return 'This page returned no rows. Position coverage is incomplete.';
  if (list && (countOf(body, 'meta.unresolved_count') ?? 0) > 0) {
    return 'This page returned no rows. Unresolved matches are reported separately.';
  }
  return undefined;
}
