/**
 * The human table of `invd insider-trades summary` (`getInsiderTradeSummary`, Data API 21.6): one line per person,
 * transaction code and share class (`Class`, 22.4; `not shares` = an option, warrant or convertible, whose `Shares` are
 * units and must not be added to shares), share gifts as lines of their own. The answer is one object whose rows sit in `persons[]`, while the
 * contract's columns name fields of a person. JSON, CSV, `--jq` and `--fields` / `--json <fields>` stay the contract object.
 */
export const INSIDER_SUMMARY = 'getInsiderTradeSummary';

type Row = Record<string, unknown>;

const COLUMNS = ['Person', 'Title', 'Kind', 'Code', 'Class', 'Derivative', 'Rows', 'Shares', 'Value', 'First', 'Last'];
const GIFTS: readonly (readonly [string, string])[] = [
  ['given_shares', 'gift given'],
  ['received_shares', 'gift received'],
  ['moved_between_own_holdings_shares', 'gift between own holdings'],
];

const isRecord = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const records = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** The sums over all persons, a trade that several report counted once (`totals`, 22.5); a person's lines repeat it. */
const totalLines = (totals: unknown): Row[] =>
  records(totals).map(sum => ({
    Person: 'All persons (joint trades once)',
    Kind: sum.kind,
    Code: sum.coding_code,
    Class: sum.is_derivative === true && sum.share_class === null ? 'not shares' : sum.share_class,
    Derivative: sum.is_derivative,
    Rows: sum.trades,
    Shares: sum.shares,
    Value: sum.value,
  }));

function personLines(person: Row): Row[] {
  const head = { Company: person.cik, Person: person.reporting_person_name, Title: person.reporting_person_officer_title };
  const gifts = isRecord(person.gifts) ? person.gifts : {};
  const lines = [
    ...records(person.activity).map(sum => ({
      ...head,
      Kind: sum.kind,
      Code: sum.coding_code,
      Class: sum.is_derivative === true && sum.share_class === null ? 'not shares' : sum.share_class,
      Derivative: sum.is_derivative,
      Rows: sum.rows,
      Shares: sum.shares,
      Value: sum.value,
      First: sum.first_date,
      Last: sum.last_date,
    })),
    ...GIFTS.filter(([field]) => typeof gifts[field] === 'number' && gifts[field] !== 0)
      .map(([field, kind]) => ({ ...head, Kind: kind, Code: 'G', Derivative: false, Shares: gifts[field] })),
  ];
  return lines.length > 0 ? lines : [head];
}

/** The company's CIK is a column only when the answer covers several companies (`--owner`, a comma list). */
export function insiderSummaryTable(body: unknown): { rows: Row[]; columns: string[] } {
  const persons = isRecord(body) ? records(body.persons) : [];
  const several = new Set(persons.map(person => person.cik)).size > 1;
  const totals = isRecord(body) ? totalLines(body.totals) : [];
  return { rows: [...persons.flatMap(personLines), ...totals], columns: several ? ['Company', ...COLUMNS] : COLUMNS };
}
