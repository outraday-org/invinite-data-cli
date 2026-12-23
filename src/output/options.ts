import { Command, Option } from 'commander';
import { DEFAULT_MAX_PAGES } from '../client/pagination.js';
import { splitList } from '../shared/options.js';
import { issueError, UsageError } from '../shared/errors.js';
import type { MachineMode } from '../shared/json-mode.js';
import { setJsonMode } from '../shared/spinner.js';
import { checkJq } from './jq.js';
import { checkFields, defaultFormat, OUTPUT_FORMATS, type OutputFormat, type OutputSettings } from './render.js';
import type { FieldSelection } from '../spec-manifest.js';

/**
 * The output / paging / metering flags every data command carries (the program uses positional options, so they are
 * the command's own, never the root's): `--json [fields]`, `--output`, `--jq`, `--plain`, `--fields`, `--show-cost`,
 * `--dry-run`, `--yes`, `--no-input`, and on a list `--jsonl [fields]`, `--all` and `--max-pages`.
 */
export function addOutputOptions(command: Command, opts: { list: boolean; fieldsParam?: boolean }): Command {
  command
    .option('--json [fields]', 'Print exactly one JSON object, a failure included; with a comma list, only those fields of each row (see Fields below)')
    .addOption(new Option('--output <format>', 'Output format').choices([...OUTPUT_FORMATS]))
    .option('--jq <expr>', 'Filter the JSON with a jq expression (strings print raw)')
    .option('--plain', 'Tab-separated rows without colour or decoration (the default when piped)')
    .option('--fields <list>', opts.fieldsParam
      ? 'Only these root fields (sent as fields=, pruned by the API)'
      : 'Only these fields of each row (pruned locally)');
  if (opts.list) {
    command
      .option('--jsonl [fields]', 'Stream one JSON record per row ({"type":"row"}) and a last one that says complete, partial or error')
      .option('--all', 'Fetch every page, each billed: raw rows as JSONL, one object with --json, records with --jsonl, or --output csv')
      .option('--max-pages <n>', `With --all: stop after this many pages (default ${DEFAULT_MAX_PAGES}); what is left makes the result partial (exit 7)`);
  }
  command
    .option('--dry-run', 'Print the request plan and its credit estimate; send nothing')
    .option('--yes', 'Accept the cost of an --all walk without being asked (never confirms a delete, a secret rotation or a test)')
    .option('--no-input', 'Never prompt (a confirmation that is needed fails instead)')
    .option('--show-cost', 'Print the credits this command cost to stderr (or set INVD_SHOW_COST=1)');
  return command;
}

export interface OutputFlags {
  json?: boolean | string;
  jsonl?: boolean | string;
  output?: string;
  jq?: string;
  plain?: boolean;
  fields?: string;
  all?: boolean;
  maxPages?: string;
  dryRun?: boolean;
  yes?: boolean;
  input?: boolean;
  showCost?: boolean;
}

const given = (value: boolean | string | undefined): value is true | string => value !== undefined && value !== false;

/** The format flags name one format; two different ones contradict each other. */
function askedFormat(flags: OutputFlags): OutputFormat | undefined {
  const asked = [
    ...(given(flags.json) ? [{ flag: '--json', format: 'json' as const }] : []),
    ...(given(flags.jsonl) ? [{ flag: '--jsonl', format: 'records' as const }] : []),
    ...(flags.output ? [{ flag: `--output ${flags.output}`, format: flags.output as OutputFormat }] : []),
    ...(flags.plain ? [{ flag: '--plain', format: 'plain' as const }] : []),
  ];
  const [first] = asked;
  const other = asked.find(entry => entry.format !== first?.format);
  if (first && other) {
    throw issueError({
      param: other.flag, flag: other.flag, reason: 'conflict', expected: { conflicts_with: [first.flag] },
      detail: `${first.flag} and ${other.flag} contradict each other`, remedy: 'Pass one of them.',
    });
  }
  return first?.format;
}

/** The machine channel a command's flags ask for (the program's `preAction` hook, before anything can fail). */
export function machineModeFor(flags: OutputFlags, hasOutput: boolean): MachineMode | undefined {
  if (flags.jq !== undefined) return undefined;
  if (given(flags.json)) return 'json';
  if (given(flags.jsonl)) return 'jsonl';
  if (flags.output) return flags.output === 'json' ? 'json' : undefined;
  return hasOutput && !flags.plain && defaultFormat() === 'json' ? 'json' : undefined;
}

/** The output settings a command's flags ask for; `knownFields` checks `--json a,b`. */
export function resolveOutput(
  flags: OutputFlags,
  opts: { knownFields?: readonly string[]; fieldSelection?: FieldSelection; fieldsParam?: boolean; list?: boolean } = {},
): OutputSettings {
  const asked = askedFormat(flags);
  const settings: OutputSettings = { format: asked ?? defaultFormat() };
  for (const [flag, value] of [['--json', flags.json], ['--jsonl', flags.jsonl]] as const) {
    if (typeof value !== 'string') continue;
    const fields = splitList(value);
    if (fields.length === 0) throw new UsageError(`${flag} takes a comma list of fields, or nothing`);
    checkFields(fields, opts.knownFields ?? [], flag, opts.fieldSelection);
    settings.select = fields;
  }
  if (flags.jq !== undefined) {
    if (asked !== undefined && asked !== 'json' && asked !== 'jsonl') {
      throw new UsageError('--jq prints JSON; it cannot be combined with --jsonl, --plain or --output table|plain|csv');
    }
    checkJq(flags.jq);
    settings.jq = flags.jq;
  }
  if (flags.fields !== undefined && opts.fieldsParam) settings.order = splitList(flags.fields);
  if (flags.fields !== undefined && !opts.fieldsParam) {
    const fields = splitList(flags.fields);
    checkFields(fields, opts.knownFields ?? [], '--fields', opts.fieldSelection);
    settings.prune = fields;
  }
  if (flags.maxPages !== undefined && !flags.all) throw new UsageError('--max-pages limits --all; add --all');
  // Without a format, --all streams the raw rows; `output = json` keeps its one object.
  if (flags.all && asked === undefined && !settings.jq && settings.format !== 'json') settings.format = 'jsonl';
  if (settings.format !== 'table' && settings.format !== 'plain' || settings.jq) setJsonMode(true);
  return settings;
}
