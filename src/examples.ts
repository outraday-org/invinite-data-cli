import { POSITION_DETAIL, POSITION_OBSERVATIONS, POSITIONS_LIST } from './output/insider-positions.js';
import { commandName, exampleValue, type ManifestOperation, type ManifestParam } from './spec-manifest.js';

/**
 * The example invocations of a generated command, valued from the spec's parameter `example`s (AAPL, a CIK, an
 * accession …): shown first in every `--help` and, the second one, in the skill's command block. A `<name>`
 * placeholder only where the spec has no example.
 */

/** A word the shell reads as itself; anything else is quoted (double quotes unless the text needs single ones). */
export const shellWord = (text: string): string => {
  if (/^[\w.,:/@+=-]+$/.test(text)) return text;
  if (!/["$`\\!]/.test(text)) return `"${text}"`;
  return `'${text.replace(/'/g, "'\\''")}'`;
};

/** A flag's example value: the spec's example, else the enum's first value, else `<name>`. */
export const placeholder = (param: Pick<ManifestParam, 'example' | 'enum' | 'name'>): string =>
  param.example !== undefined ? shellWord(exampleValue(param.example)) : (param.enum?.[0] ?? `<${param.name}>`);

/** The first spelling a flag is shown with: its one-letter alias, else the long flag. */
export const flagSpelling = (param: Pick<ManifestParam, 'alias' | 'flag'>): string =>
  (param.alias ? `-${param.alias}` : `--${param.flag}`);

/** The parameters a command takes as flags (the positional one and implied ones are not flags to show as required). */
export const isRequiredFlag = (operation: ManifestOperation, param: ManifestParam, implied: readonly string[] = []) =>
  param.required && param.name !== operation.positional?.name && !implied.includes(param.name);

function positionalWords(operation: ManifestOperation): string[] {
  const positional = operation.positional;
  if (!positional) return [];
  const param = operation.params.find(candidate => candidate.name === positional.name);
  if (!param) return [];
  if (param.example === undefined) return [`<${param.name}>`];
  const value = exampleValue(param.example);
  return positional.variadic === 'comma' ? value.split(',').map(shellWord) : [shellWord(value)];
}

function flagWords(operation: ManifestOperation, params: ManifestParam[]): string[] {
  return params.map(param => (param.type === 'boolean' ? flagSpelling(param) : `${flagSpelling(param)} ${placeholder(param)}`));
}

function bodyWords(operation: ManifestOperation): string[] {
  if (!operation.body || !(operation.body.required || operation.body.example !== undefined)) return [];
  return [`--body ${operation.body.example === undefined ? "'<json>'" : shellWord(JSON.stringify(operation.body.example))}`];
}

/**
 * Two examples: the minimal call (positional + required flags), then the fuller one (+ the spec's
 * `x-example-params`, `extra` words such as a selector, and `--json`).
 */
export function exampleLines(
  operation: ManifestOperation,
  options: { implied?: readonly string[]; extra?: readonly string[] } = {},
): [string, string] {
  const implied = options.implied ?? [];
  const head = ['invd', commandName(operation), ...positionalWords(operation)];
  const required = operation.params.filter(param => isRequiredFlag(operation, param, implied));
  const shown = new Set(operation.exampleParams ?? []);
  if (operation.operationId === POSITION_DETAIL || operation.operationId === POSITION_OBSERVATIONS) shown.add('snapshot');
  const optional = operation.params.filter(param =>
    shown.has(param.name) && !required.includes(param) && param.name !== operation.positional?.name);
  const body = bodyWords(operation);
  const first = [...head, ...flagWords(operation, required), ...body].join(' ');
  const second = [...head, ...flagWords(operation, [...required, ...optional]), ...(options.extra ?? []), ...body, '--json'].join(' ');
  return [first, second];
}

/** Usage notes specific to the Positions response envelope and its pinned drilldowns. */
export function positionsHelp(operationId: string): string | undefined {
  if (operationId === POSITIONS_LIST) {
    return `
These are latest reported positions and can lag later changes. Supply a company, --owner, or both.
--include-unresolved includes separate issue records. The full-filter unresolved count is always shown.
A performance target is conditional. The summary separates stock, potential stock and performance target.
An unknown quantity is shown as a dash in tables. Use the record id and --snapshot for source drilldown.
Use a single page for summary extraction. With --all, --jq runs on each page and JSONL/CSV contain rows.
If the snapshot expires, start again and replace partial output.

  $ invd insider-trades positions --owner 0001214156
  $ invd insider-trades positions AAPL --jq '.meta.summaries[].totals'
  $ invd insider-trades positions AAPL --all --jq '.data[]'
`;
  }
  if (operationId === POSITION_DETAIL || operationId === POSITION_OBSERVATIONS) {
    return `
Use the record id and --snapshot from the list to inspect the same reported evidence.
An unresolved issue's record id identifies the issue; its position_id is empty.
If the snapshot expires, start the Positions list again.
`;
  }
  return undefined;
}

/**
 * Notes and examples of the politician / insider-profile commands (Data API 19.6): a person is an id or a name (case,
 * spaces, `-` and `_` do not matter); a name that fits several people exits 2 with the candidates listed.
 */
export function peopleHelp(operationId: string): string | undefined {
  switch (operationId) {
    case 'listPoliticians':
      return `
A member of the House or Senate (STOCK Act). --sort -excess_m3_filed with --min-trades ranks by the return of a follower.

  $ invd politicians list pelosi
  $ invd politicians list --sort -excess_m3_filed --min-trades 5
`;
    case 'listPoliticianTrades':
      return `
Trades as filed (amount ranges, up to 45 days after the trade). Without a politician: the newest across Congress.
returns_after holds the price returns from the trade date and from the filing date, with the excess over SPY.

  $ invd politicians trades P000197
  $ invd politicians trades nancy-pelosi --company NVDA --json
`;
    case 'getPoliticianPortfolio':
      return `
Estimated from disclosed ranges (method politician-portfolio-v1), not exact holdings. --as-of reads any date.

  $ invd politicians portfolio nancy-pelosi --as-of 2026-01-02
`;
    case 'getPoliticianPerformance':
      return `
A daily index from the estimated weights and our closes; labelled estimated.

  $ invd politicians performance nancy-pelosi --from 2025-01-01
`;
    case 'listInsiders':
      return `
Find an insider by name; the directory lists the companies each one reports for. Covers the issuers we ingest.

  $ invd insider-trades insiders jobs
  $ invd insider-trades insiders --sort -excess_m3_filed --min-trades 5
`;
    case 'getInsiderPortfolio':
      return `
Exact share counts from Forms 3, 4 and 5 (non-derivative), valued at the close of --as-of; weights sum to 1.

  $ invd insider-trades portfolio 0001214156
  $ invd insider-trades portfolio steven-jobs --as-of 2011-09-30
`;
    case 'listInsiderPortfolioChanges':
      return `
One row per changed position with the shares and weights before and after.

  $ invd insider-trades changes 0001214156 --change increased
`;
    case 'getInsiderPerformance':
      return `
A time-weighted index: grants, exercises, tax withholding, buys and sells only reset the weights. positions_count 1 means
the curve is that one stock.

  $ invd insider-trades performance 0001214156
`;
    default:
      return undefined;
  }
}

/** Usage notes for Screen's flat AND flags, mixed-period pins, grouped JSON (`where`), and Matrix CSV selectors. */
export function screenHelp(operationId: string): string | undefined {
  if (operationId === 'listMetricsMatrix') {
    return `
Pin any period-bearing metric with @annual, @quarterly or @ttm; unpinned metrics inherit --basis (default: ttm).
Identity fields (sector, sic, country_code, …) never take a period pin. Mixed requests reject duplicate effective
(field, basis) selections and preserve the exact ordered keys in tables and JSON.

  $ invd metrics matrix AAPL MSFT --metrics is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue --basis ttm
  $ invd metrics matrix AAPL MSFT --metrics growth_total_revenue:yoy@quarterly,ratio_net_margin_pct --basis ttm --json
`;
  }
  if (operationId !== 'screenCompanies') return undefined;
  return `
Repeat --filter for flat AND filters, pass a grouped JSON body with "where" via --body / --body-file <path> /
--body-file - (stdin), or omit both with --columns (1–30 fields) to walk the whole universe. Never combine --filter
(or "filters") with "where". Shared flags such as --basis merge into a JSON body. Append @annual, @quarterly or @ttm
to any period-bearing metric in --filter, --columns or --sort (for example growth_total_revenue:yoy@quarterly:gt:20,
where 20 means 20 percentage points); never pin identity fields or cik. Pinned --columns and --sort lower to JSON
objects; plain flags keep strings. For an unsorted latest whole-universe --all walk, invd defaults to CIK order,
--consistency relaxed and --limit 200, and asks before cumulative spend exceeds 50 credits (pass --yes to accept).

  $ invd screen --columns is_total_revenue,ratio_gross_margin_pct --all --yes
  $ invd screen --filter is_total_revenue@annual:gt:10000000000 --filter growth_total_revenue:yoy@quarterly:gt:20 --filter ratio_net_margin_pct:gt:15 --columns is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue --sort -is_total_revenue@annual --basis ttm
  $ invd screen --filter sector:in:Technology --filter ratio_gross_margin_pct:gte:40 --basis ttm
  $ invd screen --body-file screen.json --basis ttm --json
  $ invd screen --body-file screen.json --cursor <next_cursor> --json
  $ cat screen.json | invd screen --body-file - --all
  $ invd screen --body-file screen.json --dry-run
`;
}

/** Usage notes and the seven update-contract points for `invd bulk export`. */
export function bulkExportHelp(operationId: string): string | undefined {
  if (operationId !== 'createBulkExport') return undefined;
  return `
Bulk exports (all plans; 1 credit per 1,000 values, min 5; 0 for an empty update; signed link valid 1 hour, file deleted after 24 hours).
--out and --save imply --wait. Saving a latest metrics export writes a <file>.invd.json sidecar so --update <file> can refresh it in place.

The update contract (latest metrics only; refresh with --update, never by ordering a new full export):
  1. What you send: update_of = the export_id of the last export applied to your file. The server reuses its columns, basis, companies and include_delisted.
  2. What you get: ONLY rows that changed since that export (kind: update, filename invinite-metrics-changes-...), never the whole universe. It can have zero rows.
  3. Whole rows: a changed company arrives as its complete row with every column of your file, not just changed cells.
  4. How to apply: leading column \`change\` — upsert replaces by key (cik) or appends; remove deletes by key (empty value cells; missing key is a no-op).
  5. How to go on: keep the new export_id as your next update_of (even after skipping days or months); applying the same update twice is harmless.
  6. What it costs: 1 credit per 1,000 values of upsert rows (min 5); zero upserts and remove rows cost 0 credits.
  7. Its limits: today's values only (not as_of or from/to), your own finished metrics export within 60 days (else 400 update_base_unusable). Price-based fields change daily — keep them in a small separate full export.

  $ invd bulk export --dataset metrics --columns "*" --out .
  $ invd bulk export --dataset metrics --columns is_total_revenue,ratio_net_margin_pct --save metrics.csv
  $ invd bulk export --update metrics.csv
  $ invd bulk export --dataset f13 --company AAPL --from 2026-01-01 --to 2026-06-30 --out .
`;
}

/** Usage notes for permanent 32-hex UUIDv7 instrument ID selectors on the 10 supported operations. */
export function instrumentIdHelp(operationId: string): string | undefined {
  const id = '019a1234567870008000123456789abc';
  switch (operationId) {
    case 'listInstruments':
      return `
Permanent instrument ID lookup (mutually exclusive with --q, --cusip and --isin):

  $ invd instruments list --instrument-id ${id} --json
`;
    case 'getInstrument':
      return `
The positional accepts a ticker or a 32-character lowercase hex UUIDv7 instrument ID:

  $ invd instruments get ${id}
`;
    case 'getFund':
      return `
The positional accepts a ticker, a fund key (S000024908, cik:884394), or a 32-character lowercase hex UUIDv7 instrument ID:

  $ invd funds get ${id}
`;
    case 'listFundPositions':
      return `
The positional accepts a ticker, a fund key, or a 32-character lowercase hex UUIDv7 instrument ID:

  $ invd funds holdings ${id} --json
`;
    case 'listFundWeights':
      return `
The positional accepts a ticker, a fund key, or a 32-character lowercase hex UUIDv7 instrument ID:

  $ invd funds weights ${id} --json
`;
    case 'listDividends':
      return `
Pass either positional symbol(s) or a single comma-separated --instrument-id <32hex> list (up to 50 IDs, never repeated flags):

  $ invd dividends --instrument-id ${id} --json
`;
    case 'getDividendSummary':
      return `
Pass either one positional symbol or --instrument-id <32hex> (not both):

  $ invd dividends summary --instrument-id ${id} --json
`;
    case 'listSplits':
      return `
Pass either positional symbol(s) or a single comma-separated --instrument-id <32hex> list (up to 50 IDs, never repeated flags):

  $ invd splits --instrument-id ${id} --json
`;
    case 'listHolders':
      return `
Pass either one positional symbol or --instrument-id <32hex> (not both; --source 13dg is issuer-level and does not accept --instrument-id):

  $ invd holders --instrument-id ${id} --source 13f --json
`;
    case 'listHolderChanges':
      return `
Pass either one positional symbol or --instrument-id <32hex> (not both):

  $ invd holders changes --instrument-id ${id} --json
`;
    default:
      return undefined;
  }
}
