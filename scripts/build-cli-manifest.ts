/**
 * openapi.json → src/generated/cli-manifest.json, the committed manifest `invd` registers its generated commands
 * from (`src/spec-commands.ts`). `--check` exits 1 when the committed file is not what the bundled spec produces.
 *
 *   pnpm cli:manifest          rewrite the manifest
 *   pnpm cli:manifest:check    the drift gate
 *
 * Only the `/v1` operations become commands (`/health` and `/status*` stay hand-written; since invd 5.0 the contract
 * designed as v2 is served under `/v1`). The spec's `x-cli` is validated at its source (`invinite-data-api`
 * conventions lint); this builder derives what the §7 `x-cli` no longer states — list-ness from the response envelope, the view from the shape,
 * body flags from the request schema, the download object — and refuses what the MANIFEST would get wrong: flag
 * names that collide with the program's own, an unmappable parameter type, one command spelled twice.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  MANIFEST_FORMATS,
  MANIFEST_ITEM_TYPES,
  MANIFEST_METHODS,
  MANIFEST_PARAM_TYPES,
  commandName,
  guidanceMetricsSchema,
  parseManifest,
  type Manifest,
  type ManifestBodyField,
  type ManifestBodyVariant,
  type ManifestOperation,
  type ManifestParam,
  type FieldSelection,
} from '../src/spec-manifest.js';
import {
  COMMAND_FLAGS,
  GLOBAL_PARAM_FLAGS,
  RESERVED_ALIASES,
  RESERVED_FLAGS,
  SELECT_FLAGS,
  flagName,
} from '../src/spec-flags.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SPEC_PATH = resolve(REPO_ROOT, 'openapi.json');
export const DEFAULT_MANIFEST_PATH = resolve(REPO_ROOT, 'src/generated/cli-manifest.json');

/**
 * The `--help` line of a group whose operations span several spec tags or share their tag with another group (the
 * v2 `x-cli` has no `groupDescription`; proposed upstream as decision D7 of task 10). Any other group takes its
 * tag's description.
 */
export const GROUP_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'alert-events': 'The fire log of your alerts: the pull feed (`tail` follows it live) and one event',
  'alert-templates': 'The indicator templates an `indicator` alert names (RSI, MACD, EMA cross …), with their inputs',
  'alert-users': 'Create and update your alert end users, inspect their limits and usage, or pause and resume their alerts',
  alerts: 'Alert rules: create, change, pause, batch and test them, and read one alert\'s events',
  bulk: 'Bulk exports and SEC data sets as files (all plans): Screener metrics exports with incremental --update, raw SEC release files, parsed period files and company export jobs; downloads go to disk with --out / --save',
  catalog: 'Static catalogs (metrics, sections, forms, event types, document kinds, mapping rules, exchanges, sectors, KPIs, note topics) and the screen fields',
  companies: 'Operating companies: list, profile and fiscal periods (a fund is `invd funds`)',
  webhooks: 'Webhook endpoints alert events are delivered to: secrets, test deliveries and the delivery log',
  documents: 'Read an immutable SEC filing document, its sections and figures, or locate facts in the document',
  events: 'Earnings calls and other corporate events: transcripts, Q&A, media and call analytics',
  dividends: 'Cash dividends of any instrument (a stock, an ETF, a closed-end fund, an ETN)',
  filers: 'Every SEC filer (13F managers, pre-IPO issuers, former registrants), listed or not, and a 13F manager\'s portfolio and its changes',
  filings: 'List and inspect SEC filings, read their facts, notes and holdings, follow review chains and browse dataset releases',
  financials: 'Read standardized and as-reported financial statements in plain, detailed or presentation form, and the debt maturity schedules of 10-K / 10-Q filings (`financials debt-schedules`)',
  holders: 'Who holds a stock or a fund: 13F managers, funds\' N-PORT reports, ETF issuer files or 13D / 13G holders above 5 % (--source), and 13F changes',
  ipos: 'Offerings from registration to listing',
  market: 'US market holidays',
  me: 'Inspect your account and usage, or read and update the defaults for your alert end users',
  metrics: 'Ratios, growth, CAGR, the metrics matrix of named companies, the explanation of one standardized fact and the filed values (vintages) of one concept',
  offerings: 'Form D private offerings (Regulation D exemptions), amendments folded per offering',
  ownership: 'Schedule 13D (activist) / 13G (passive) filings of holders above 5 % and Form 144 notices of planned insider sales, by company, by person or market-wide (one week)',
  'insider-trades': 'Insider trades (Forms 3, 4, 5), positions and sale notices; find insiders and their valued portfolios, changes and performance',
  people: 'Executives and analysts, and who took part in which event',
  'script-versions': 'The versions of one hosted chartlang script: compile status, diagnostics and alert ids',
  politicians: 'Trades and estimated portfolios of members of Congress (STOCK Act)',
  scripts: 'Hosted chartlang scripts for `script` alerts: upload (`upload` reads a .chart file), list, get, delete',
  search: 'Full-text search over SEC filings, transcripts, investor documents and news',
  segments: 'Segment revenue, expenses, operating income, assets and capex. Detailed results include lineage.',
  splits: 'Stock splits of any instrument (a stock, an ETF, a closed-end fund, an ETN)',
  xbrl: 'As-filed company XBRL concepts, facts over time, footnote disclosures and period-over-period note diffs',
};

/**
 * Spec aliases `invd` cannot honour because commander owns the letter (`-h` is help). Listed one by one so a new
 * collision still fails the build; proposed upstream as decision D8 of task 10 (`x-cli.flags.horizon: "H"`).
 */
export const DROPPED_ALIASES: Readonly<Record<string, string>> = { 'GET /v1/metrics/cagr horizon': 'h' };

/** The parameter a positional joins several words into: company / symbol lists with `,`, search text with a space. */
const VARIADIC: Readonly<Record<string, 'comma' | 'space'>> = { company: 'comma', symbol: 'comma', q: 'space' };

/**
 * Operations whose subject takes ONE value: `symbol` of the Data API 7.0 holders, `company` of the filed values of one
 * fact (Data API 11.2 `metrics vintages`) and of the debt maturity schedules (`financials debt-schedules`, one company
 * per call). Their positional is a single word.
 */
const SINGLE_SUBJECT: ReadonlySet<string> = new Set([
  'getDividendSummary',
  'listHolders',
  'listHolderChanges',
  'listFinancialVintages',
  'listDebtSchedules',
  'listXbrlConcepts',
  'listXbrlFacts',
  'listNotes',
]);

/**
 * Lists whose row is a union of row KINDS (insider positions; Data API 19.0 holders: a 13f / nport / issuer_file position
 * or a 13dg 5 % holder): `fields` (`--help`, the unknown-field message, the positions CSV) names every branch's field, not
 * the intersection other response unions use. `fieldSelection` keeps the branches either way.
 */
const ROW_UNION_FIELDS: ReadonlySet<string> = new Set(['listInsiderPositions', 'listHolders']);

const schemaSchema = z.object({
  type: z.unknown().optional(),
  items: z.object({ type: z.unknown().optional(), enum: z.array(z.unknown()).optional() }).passthrough().optional(),
  enum: z.array(z.unknown()).optional(),
  pattern: z.string().optional(),
  format: z.string().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  default: z.unknown().optional(),
}).passthrough();

const parameterSchema = z.object({
  name: z.string(),
  in: z.string(),
  required: z.boolean().optional(),
  description: z.string().optional(),
  schema: schemaSchema.optional(),
  example: z.unknown().optional(),
}).passthrough();

const refSchema = z.object({ $ref: z.string() });

const cliSchema = z.union([
  z.object({ exclude: z.string() }).passthrough(),
  z.object({
    group: z.string(),
    action: z.string(),
    positional: z.string().optional(),
    columns: z.array(z.string()).optional(),
    flags: z.record(z.string()).optional(),
    command: z.string().optional(),
    select: z.record(z.string()).optional(),
  }).passthrough(),
]);

const operationSchema = z.object({
  operationId: z.string().optional(),
  summary: z.string().optional(),
  tags: z.array(z.string()).optional(),
  parameters: z.array(z.union([refSchema, parameterSchema])).optional(),
  requestBody: z.object({ required: z.boolean().optional(), content: z.record(z.unknown()) }).passthrough().optional(),
  responses: z.record(z.unknown()).optional(),
  security: z.array(z.record(z.unknown())).optional(),
  'x-cli': cliSchema.optional(),
  'x-credits': z.number().optional(),
  'x-tier': z.string().optional(),
  'x-free-trial': z.literal(true).optional(),
  'x-example-params': z.array(z.string()).optional(),
  'x-guidance-metrics': guidanceMetricsSchema.optional(),
}).passthrough();

const specSchema = z.object({
  info: z.object({ version: z.string() }).passthrough(),
  tags: z.array(z.object({ name: z.string(), description: z.string().optional() }).passthrough()).optional(),
  components: z.object({
    parameters: z.record(parameterSchema).optional(),
    schemas: z.record(z.unknown()).optional(),
  }).passthrough().optional(),
  security: z.array(z.record(z.unknown())).optional(),
  paths: z.record(z.record(z.unknown())),
}).passthrough();

type Spec = z.infer<typeof specSchema>;
type SpecParameter = z.infer<typeof parameterSchema>;
type JsonSchema = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** The date and range constraints a flag value is checked against before a request (`src/spec-values.ts`). */
const constraintsOf = (schema: JsonSchema): Pick<ManifestParam, 'format' | 'minimum' | 'maximum'> => {
  const format = MANIFEST_FORMATS.find(candidate => candidate === schema.format);
  return {
    ...(format ? { format } : {}),
    ...(typeof schema.minimum === 'number' ? { minimum: schema.minimum } : {}),
    ...(typeof schema.maximum === 'number' ? { maximum: schema.maximum } : {}),
  };
};
const isMethod = (value: string): value is ManifestOperation['method'] =>
  MANIFEST_METHODS.some(method => method === value);
const isParamType = (value: unknown): value is ManifestParam['type'] =>
  MANIFEST_PARAM_TYPES.some(type => type === value);
const isItemType = (value: unknown): value is NonNullable<ManifestParam['items']> =>
  MANIFEST_ITEM_TYPES.some(type => type === value);

function resolveParameter(spec: Spec, raw: unknown, where: string): SpecParameter {
  const ref = refSchema.safeParse(raw);
  if (ref.success) {
    const name = ref.data.$ref.replace(/^#\/components\/parameters\//, '');
    const target = spec.components?.parameters?.[name];
    if (!target) throw new Error(`${where}: unresolvable parameter $ref ${ref.data.$ref}`);
    return target;
  }
  return parameterSchema.parse(raw);
}

/** A schema with its `$ref`s followed and an `allOf` merged (properties only); `{}` when unresolvable. */
function resolveSchema(spec: Spec, raw: unknown, depth = 0): JsonSchema {
  if (!isRecord(raw) || depth > 20) return {};
  if (typeof raw.$ref === 'string') {
    const target = spec.components?.schemas?.[raw.$ref.replace(/^#\/components\/schemas\//, '')];
    return resolveSchema(spec, target, depth + 1);
  }
  if (Array.isArray(raw.allOf)) {
    const parts = raw.allOf.map(part => resolveSchema(spec, part, depth + 1));
    const properties = Object.assign({}, ...parts.map(part => (isRecord(part.properties) ? part.properties : {})));
    const required = [...new Set(parts.flatMap(part => Array.isArray(part.required) ? part.required.map(String) : []))];
    return { ...Object.assign({}, ...parts), ...raw, ...(Object.keys(properties).length ? { properties } : {}), ...(required.length ? { required } : {}) };
  }
  return raw;
}

const propertiesOf = (spec: Spec, schema: JsonSchema): Record<string, JsonSchema> => {
  const own = isRecord(schema.properties)
    ? Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, resolveSchema(spec, value)]))
    : {};
  if (Array.isArray(schema.oneOf)) {
    const branches = schema.oneOf.map(branch => propertiesOf(spec, resolveSchema(spec, branch)));
    const first = branches[0] ?? {};
    const shared = Object.fromEntries(Object.entries(first).filter(([key]) => branches.every(branch => key in branch)));
    return { ...shared, ...own };
  }
  return own;
};

/** Preserve the response graph instead of truncating recursive objects or flattening away union branches. */
function fieldSelection(spec: Spec, schema: JsonSchema): FieldSelection {
  const nodes: FieldSelection['nodes'] = {};
  const seen = new Map<object, string>();
  const visit = (value: unknown): string => {
    const raw = isRecord(value) ? value : {};
    const previous = seen.get(raw);
    if (previous !== undefined) return previous;
    const id = String(seen.size);
    seen.set(raw, id);
    const node: FieldSelection['nodes'][string] = {};
    nodes[id] = node;
    if (typeof raw.$ref === 'string') {
      const target = spec.components?.schemas?.[raw.$ref.replace(/^#\/components\/schemas\//, '')];
      node.variants = [visit(target)];
      return id;
    }
    const branches = ['oneOf', 'anyOf', 'allOf'].flatMap(key => Array.isArray(raw[key]) ? raw[key] : []);
    if (branches.length) node.variants = branches.map(visit);
    if (isRecord(raw.properties)) {
      node.properties = Object.fromEntries(Object.entries(raw.properties).map(([key, child]) => [key, visit(child)]));
    }
    if (raw.items !== undefined) node.items = visit(raw.items);
    if (raw.additionalProperties === true) node.additional = true;
    else if (isRecord(raw.additionalProperties)) node.additional = visit(raw.additionalProperties);
    // Named contract objects are closed for selection. Unstructured objects remain open maps.
    else if (!node.properties && !node.variants && !node.items && raw.type !== 'null' &&
      (raw.type === 'object' || raw.type === undefined) && raw.additionalProperties !== false) node.additional = true;
    return id;
  };
  return { root: visit(schema), nodes };
}

function successSchema(spec: Spec, operation: z.infer<typeof operationSchema>): JsonSchema | undefined {
  const responses = operation.responses ?? {};
  const response = [responses['200'], responses['201']].find(isRecord);
  const content = response && isRecord(response.content) ? response.content['application/json'] : undefined;
  return isRecord(content) ? resolveSchema(spec, content.schema) : undefined;
}

/** A file the API states: an object with `url` and its `bytes` or `sha256`. */
const isDownloadObject = (spec: Spec, schema: JsonSchema): boolean => {
  const properties = propertiesOf(spec, schema);
  return 'url' in properties && ('bytes' in properties || 'sha256' in properties);
};

/** The download object's properties (`path` `""` = the answer itself). */
const downloadProperties = (spec: Spec, schema: JsonSchema, path: string): Record<string, JsonSchema> => {
  const target = path === '' ? schema : propertiesOf(spec, schema)[path];
  return target === undefined ? {} : propertiesOf(spec, target);
};

function downloadPath(spec: Spec, schema: JsonSchema): string | undefined {
  if (isDownloadObject(spec, schema)) return '';
  for (const [key, child] of Object.entries(propertiesOf(spec, schema))) {
    if (isDownloadObject(spec, child)) return key;
  }
  return undefined;
}

function manifestParam(
  parameter: SpecParameter,
  alias: string | undefined,
  where: string,
  reserved: readonly string[],
): ManifestParam {
  const at = `${where} parameter "${parameter.name}"`;
  if (parameter.in !== 'query' && parameter.in !== 'path' && parameter.in !== 'header') {
    throw new Error(`${at}: parameters "in: ${parameter.in}" cannot be a flag`);
  }
  const schema = parameter.schema ?? {};
  if (!isParamType(schema.type)) throw new Error(`${at}: unmappable type ${JSON.stringify(schema.type)}`);
  const flag = flagName(parameter.name);
  if (!GLOBAL_PARAM_FLAGS.includes(flag) && reserved.includes(flag)) {
    throw new Error(`${at}: --${flag} collides with an invd flag of its own`);
  }
  if (alias !== undefined && RESERVED_ALIASES.includes(alias) && DROPPED_ALIASES[`${where} ${parameter.name}`] !== alias) {
    throw new Error(`${at}: -${alias} collides with an invd flag of its own`);
  }
  const param: ManifestParam = {
    name: parameter.name,
    in: parameter.in,
    required: parameter.in === 'path' || parameter.required === true,
    type: schema.type,
    flag,
  };
  let values = schema.enum;
  if (schema.type === 'array') {
    if (!isItemType(schema.items?.type)) {
      throw new Error(`${at}: unmappable array item type ${JSON.stringify(schema.items?.type)}`);
    }
    param.items = schema.items.type;
    values = schema.items.enum;
  }
  if (values) param.enum = values.map(value => String(value));
  if (schema.pattern !== undefined) param.pattern = schema.pattern;
  Object.assign(param, constraintsOf(schema));
  if (schema.default !== undefined) param.default = schema.default;
  if (parameter.example !== undefined) param.example = parameter.example;
  if (parameter.description) param.description = parameter.description;
  if (alias !== undefined && !RESERVED_ALIASES.includes(alias)) param.alias = alias;
  return param;
}

function isObjectBranchWith(spec: Spec, schema: JsonSchema, keys: readonly string[]): boolean {
  const props = propertiesOf(spec, schema);
  return schema.type === 'object' && keys.every(key => key in props);
}

function manifestBodyField(
  spec: Spec,
  path: string[],
  property: JsonSchema,
  required: boolean,
  flag: string,
  alias: string | undefined,
  structured: boolean,
): ManifestBodyField | undefined {
  if (property['x-cli-screen-filter'] === true) {
    if (path.join('.') !== 'filters' || property.type !== 'array') throw new Error('x-cli-screen-filter must annotate a filters array');
    const table = property['x-cli-screen-identity'];
    if (!Array.isArray(table) || table.length === 0) throw new Error('x-cli-screen-filter requires an x-cli-screen-identity table');
    const identity = table.map((entry: unknown) => {
      if (!isRecord(entry) || typeof entry.field !== 'string' || !['text', 'boolean', 'date'].includes(String(entry.value_type))
        || !Array.isArray(entry.operators) || entry.operators.length === 0 || !entry.operators.every(op => typeof op === 'string')) {
        throw new Error('x-cli-screen-identity entries need field, value_type (text|boolean|date) and operators');
      }
      return { field: entry.field, valueType: entry.value_type as 'text' | 'boolean' | 'date', operators: entry.operators.map(String) };
    });
    return { path, type: 'screen-filter', required, flag, identity, description: 'Repeat a screen filter as field:operator[:value]' };
  }
  if (property.type === 'array' && isRecord(property.items) && Array.isArray(property.items.oneOf)) {
    const branches = property.items.oneOf.map(branch => resolveSchema(spec, branch));
    if (branches.some(branch => branch.type === 'string') && branches.some(branch => isObjectBranchWith(spec, branch, ['field', 'basis']))) {
      const field: ManifestBodyField = { path, type: 'screen-columns', required, flag };
      if (typeof property.description === 'string') field.description = property.description;
      if (alias !== undefined) field.alias = alias;
      return field;
    }
  }
  if (Array.isArray(property.oneOf)) {
    const branches = property.oneOf.map(branch => resolveSchema(spec, branch));
    if (branches.some(branch => branch.type === 'string') && branches.some(branch => isObjectBranchWith(spec, branch, ['field', 'basis', 'direction']))) {
      const field: ManifestBodyField = { path, type: 'screen-sort', required, flag };
      if (typeof property.description === 'string') field.description = property.description;
      if (alias !== undefined) field.alias = alias;
      return field;
    }
  }
  const items = isRecord(property.items) ? property.items.type : undefined;
  const json = structured && (property.type === 'object' || (property.type === 'array' && !isItemType(items)));
  let type: ManifestBodyField['type'];
  if (json) type = 'json';
  else if (isParamType(property.type) && (property.type !== 'array' || isItemType(items))) type = property.type;
  else return undefined;
  const field: ManifestBodyField = { path, type, required, flag };
  if (!json && property.type === 'array' && isItemType(items)) field.items = items;
  const values = property.type === 'array' && isRecord(property.items) ? property.items.enum : property.enum;
  if (Array.isArray(values)) field.enum = values.map(String);
  if (type === 'string' || type === 'integer' || type === 'number') Object.assign(field, constraintsOf(property));
  if (typeof property.description === 'string') field.description = property.description;
  if (alias !== undefined) field.alias = alias;
  return field;
}

/**
 * Flags for a JSON body's scalar and list properties, one object level deep (`filters.ciks` → `--ciks`). A nested name
 * that two parent objects share (`condition.mode` and `trigger.mode` since Data API 6.1) is prefixed with its parent on
 * every side (`--condition-mode`, `--trigger-mode`): order-independent, so a new field never renames another's flag.
 */
function bodyFields(
  spec: Spec,
  schema: JsonSchema,
  aliases: Record<string, string>,
  taken: Set<string>,
  where: string,
  collisions?: ReadonlySet<string>,
  structured = false,
): ManifestBodyField[] {
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  const fields: ManifestBodyField[] = [];
  const nestedParents = new Map<string, number>();
  for (const property of Object.values(propertiesOf(spec, schema))) {
    if (property.type !== 'object') continue;
    for (const inner of Object.keys(propertiesOf(spec, property))) {
      nestedParents.set(inner, (nestedParents.get(inner) ?? 0) + 1);
    }
  }
  const add = (path: string[], property: JsonSchema, isRequired: boolean) => {
    const name = path[path.length - 1] ?? '';
    const shared = path.length > 1 && (collisions ? collisions.has(name) : (nestedParents.get(name) ?? 0) > 1);
    const flag = property['x-cli-screen-filter'] === true ? 'filter' : flagName(shared ? path.join('_') : name);
    const field = manifestBodyField(spec, path, property, isRequired, flag, aliases[name], structured);
    if (!field) return;
    if (taken.has(flag) || RESERVED_FLAGS.includes(flag) || COMMAND_FLAGS.includes(flag)) {
      throw new Error(`${where} body property "${path.join('.')}": --${flag} collides with another flag`);
    }
    taken.add(flag);
    fields.push(field);
  };
  for (const [key, property] of Object.entries(propertiesOf(spec, schema))) {
    if (property.type === 'object' && (!structured || key === 'condition' || key === 'trigger')) {
      for (const [inner, innerProperty] of Object.entries(propertiesOf(spec, property))) {
        add([key, inner], innerProperty, structured && Array.isArray(property.required) && property.required.includes(inner));
      }
    } else {
      add([key], property, required.has(key));
    }
  }
  return fields;
}

/** Required paths include structured flag contents; `*` marks each array item. Optional parents are checked only when present. */
function requiredPaths(spec: Spec, schema: JsonSchema, path: string[] = [], depth = 0): string[][] {
  if (depth > 20) return [];
  if (schema.type === 'array') return requiredPaths(spec, resolveSchema(spec, schema.items), [...path, '*'], depth + 1);
  const properties = propertiesOf(spec, schema);
  const own = Array.isArray(schema.required) ? schema.required.map(name => [...path, String(name)]) : [];
  const mapped = isRecord(schema.additionalProperties) ? requiredPaths(spec, resolveSchema(spec, schema.additionalProperties), [...path, '*'], depth + 1) : [];
  return [...own, ...mapped, ...Object.entries(properties).flatMap(([name, property]) => requiredPaths(spec, property, [...path, name], depth + 1))];
}

/** Resolve create's mapped variants (alerts `type.enum`, bulk exports `dataset.enum` + nested sub-variants) and PATCH's typed branches. */
function bodyVariants(spec: Spec, schema: JsonSchema, aliases: Record<string, string>, taken: Set<string>, where: string): ManifestBodyVariant[] | undefined {
  if (!Array.isArray(schema.oneOf)) return undefined;
  const branches = schema.oneOf.map(branch => resolveSchema(spec, branch));
  const hasTypeEnum = branches.some(branch => Array.isArray(propertiesOf(spec, branch).type?.enum));
  const hasDatasetEnum = !hasTypeEnum && branches.some(branch => Array.isArray(propertiesOf(spec, branch).dataset?.enum));
  if (!hasTypeEnum && !hasDatasetEnum) return undefined;

  if (hasTypeEnum) {
    const parents = new Map<string, Set<string>>();
    for (const branch of branches) {
      for (const [parent, property] of Object.entries(propertiesOf(spec, branch))) {
        if (property.type !== 'object' || !['condition', 'trigger'].includes(parent)) continue;
        for (const name of Object.keys(propertiesOf(spec, property))) {
          const owners = parents.get(name) ?? new Set<string>();
          owners.add(parent);
          parents.set(name, owners);
        }
      }
    }
    const collisions = new Set([...parents].filter(([, owners]) => owners.size > 1).map(([name]) => name));
    const variants = branches.flatMap(branch => {
      const props = propertiesOf(spec, branch);
      const type = Array.isArray(props.type?.enum) ? props.type.enum[0] : undefined;
      if (typeof type !== 'string') return [];
      const fields = bodyFields(spec, branch, aliases, new Set(taken), where, collisions, true);
      const required = requiredPaths(spec, branch);
      return [{
        type,
        description: typeof branch.description === 'string' ? branch.description : type,
        notes: ['condition', 'trigger'].flatMap(key => typeof props[key]?.description === 'string' ? [props[key].description] : []),
        fields,
        required,
        ...(branch.example !== undefined ? { example: branch.example } : {}),
      }];
    });
    return variants.length > 0 ? variants : undefined;
  }

  // `dataset.enum` union (e.g. `createBulkExport`: SEC datasets + metrics full + metrics update).
  const branchEntries = branches.flatMap(branch => {
    const props = propertiesOf(spec, branch);
    const values = Array.isArray(props.dataset?.enum) ? props.dataset.enum.filter((v): v is string => typeof v === 'string') : [];
    if (values.length === 0) return [];
    return [{ branch, props, values }];
  });
  const variants: ManifestBodyVariant[] = branchEntries.map(({ branch, props, values }) => {
    const siblings = branchEntries.filter(other => other.branch !== branch && other.values.some(v => values.includes(v)));
    const reqList = Array.isArray(branch.required) ? branch.required.map(String) : [];
    let selectorField: string | undefined;
    if (siblings.length > 0) {
      // Find a required property unique to this branch (e.g. `update_of` on metrics-update, not `columns` on metrics-full).
      const uniqueReq = reqList.filter(key => key !== 'dataset' && siblings.every(sib => !(key in sib.props)));
      if (uniqueReq.includes('update_of')) selectorField = 'update_of';
      else if (uniqueReq.length === 1 && siblings.some(sib => Array.isArray(sib.branch.required) && sib.branch.required.includes('columns'))) {
        selectorField = uniqueReq[0];
      }
    }
    const baseName = values.length === 1 ? values[0]! : 'sec';
    const type = selectorField ? `${baseName}-${selectorField.replace(/_/g, '-')}` : baseName;
    const fields = bodyFields(spec, branch, aliases, new Set(taken), where, undefined, false);
    const required = requiredPaths(spec, branch);
    return {
      type,
      discriminator: 'dataset',
      values,
      ...(selectorField ? { selectorField } : {}),
      description: typeof branch.description === 'string' ? branch.description : type,
      notes: [],
      fields,
      required,
      ...(branch.example !== undefined ? { example: branch.example } : {}),
    };
  });
  return variants.length > 0 ? variants : undefined;
}

/** The pure transform; `specText` is hashed so a stale manifest is visible on its face. */
export function buildManifest(rawSpec: unknown, specText: string): Manifest {
  const spec = specSchema.parse(rawSpec);
  const tagDescriptions = new Map((spec.tags ?? []).map(tag => [tag.name, tag.description ?? '']));
  const operations: ManifestOperation[] = [];
  const groupTags = new Map<string, Set<string>>();
  const commands = new Map<string, string>();

  for (const [path, item] of Object.entries(spec.paths)) {
    if (!path.startsWith('/v1/')) continue;
    const shared = Array.isArray(item.parameters) ? item.parameters : [];
    for (const [method, rawOperation] of Object.entries(item)) {
      if (!isMethod(method)) continue; // `parameters`, and the non-HTTP `ws`
      const where = `${method.toUpperCase()} ${path}`;
      const operation = operationSchema.parse(rawOperation);
      const cli = operation['x-cli'];
      if (!cli) throw new Error(`${where}: no x-cli`);
      if ('exclude' in cli) continue;
      if (!operation.operationId) throw new Error(`${where}: no operationId`);
      if (operation['x-credits'] === undefined || operation['x-tier'] === undefined) {
        throw new Error(`${where}: x-credits / x-tier missing`);
      }

      const multi = cli.command !== undefined;
      const group = cli.command ?? cli.group;
      const action = multi ? '' : cli.action;
      const reserved = [...RESERVED_FLAGS, ...COMMAND_FLAGS, ...(multi ? SELECT_FLAGS : [])];
      const parameters = [...shared, ...(operation.parameters ?? [])].map(raw => resolveParameter(spec, raw, where));
      const params = parameters.map(parameter => manifestParam(parameter, cli.flags?.[parameter.name], where, reserved));

      const success = successSchema(spec, operation);
      const successProps = success ? propertiesOf(spec, success) : {};
      const list = 'next_cursor' in successProps && 'data' in successProps;
      const row = list ? resolveSchema(spec, successProps.data?.items) : (success ?? {});
      const fields = ROW_UNION_FIELDS.has(operation.operationId) && Array.isArray(row.oneOf)
        ? [...new Set(row.oneOf.flatMap(branch => Object.keys(propertiesOf(spec, resolveSchema(spec, branch)))))]
        : Object.keys(propertiesOf(spec, row));

      const out: ManifestOperation = {
        operationId: operation.operationId,
        group,
        action,
        method,
        path,
        // The operation's own `security` wins over the document's; none at all = public.
        auth: (operation.security ?? spec.security ?? []).length > 0,
        summary: operation.summary ?? '',
        credits: operation['x-credits'],
        tier: operation['x-tier'],
        freeTrial: operation['x-free-trial'] === true,
        params,
        list,
        view: cli.columns ? (list ? 'table' : 'keyValue') : 'json',
        fields,
        fieldSelection: fieldSelection(spec, row),
      };

      if (isRecord(row.discriminator) && isRecord(row.discriminator.mapping)) out.discriminatorValues = Object.keys(row.discriminator.mapping);

      if (cli.positional !== undefined) {
        const param = params.find(candidate => candidate.name === cli.positional);
        if (!param) throw new Error(`${where}: x-cli.positional names no parameter: ${cli.positional}`);
        out.positional = { name: param.name, required: param.required };
        const variadic = param.in === 'query' && !SINGLE_SUBJECT.has(operation.operationId) ? VARIADIC[param.name] : undefined;
        if (variadic) out.positional.variadic = variadic;
      }
      if (cli.select) out.select = cli.select;

      const exampleParams = operation['x-example-params'];
      if (exampleParams && exampleParams.length > 0) {
        const unknown = exampleParams.filter(name => !params.some(param => param.name === name));
        if (unknown.length > 0) throw new Error(`${where}: x-example-params names no parameter: ${unknown.join(', ')}`);
        out.exampleParams = exampleParams;
      }

      if (operation.requestBody) {
        const types = Object.keys(operation.requestBody.content);
        if (types.length !== 1 || types[0] !== 'application/json') {
          throw new Error(`${where}: request body ${types.join(', ')} is not application/json`);
        }
        const media = operation.requestBody.content['application/json'];
        const schema = isRecord(media) ? resolveSchema(spec, media.schema) : {};
        const taken = new Set(params.map(param => param.flag));
        const variants = bodyVariants(spec, schema, cli.flags ?? {}, taken, where);
        let unionFields: ManifestBodyField[] | undefined;
        if (variants) {
          const merged = new Map<string, ManifestBodyField>();
          for (const variant of variants) {
            for (const field of variant.fields) {
              const existing = merged.get(field.flag);
              if (!existing) {
                merged.set(field.flag, { ...field });
              } else if (existing.enum || field.enum) {
                const combined = [...new Set([...(existing.enum ?? []), ...(field.enum ?? [])])];
                merged.set(field.flag, { ...existing, enum: combined });
              }
            }
          }
          unionFields = [...merged.values()];
        }
        out.body = {
          required: operation.requestBody.required === true,
          contentType: 'application/json',
          fields: unionFields ?? bodyFields(spec, schema, cli.flags ?? {}, taken, where),
          ...(variants ? { variants } : {}),
        };
        if (isRecord(media) && 'example' in media) out.body.example = media.example;
      }
      if (cli.columns) out.columns = cli.columns;
      if (operation['x-guidance-metrics']) out.guidanceMetrics = operation['x-guidance-metrics'];
      const download = success && method === 'get' && !list ? downloadPath(spec, success) : undefined;
      if (download !== undefined) out.download = download;
      if (download !== undefined && success) {
        const properties = downloadProperties(spec, success, download);
        // A URL that expires is a short-lived signed one, never a permanent public URL.
        if ('expires_at' in properties) out.signedDownload = true;
        if ('filename' in properties) out.downloadNamed = true;
      }

      // One spelling per command; the operations of a multi-operation command differ by their `select`.
      const key = `${commandName(out)} ${JSON.stringify(out.select ?? null)}`;
      const previous = commands.get(key);
      if (previous) throw new Error(`${where}: invd ${commandName(out)} is also ${previous}`);
      commands.set(key, where);

      operations.push(out);
      const tags = groupTags.get(group) ?? new Set<string>();
      for (const tag of operation.tags ?? []) tags.add(tag);
      groupTags.set(group, tags);
    }
  }

  const groups = [...groupTags].map(([name, tags]) => {
    const explicit = GROUP_DESCRIPTIONS[name];
    if (explicit !== undefined) return { name, description: explicit };
    const [tag, ...more] = tags;
    if (tag === undefined || more.length > 0) {
      throw new Error(`group "${name}": spans ${tags.size} tags and has no GROUP_DESCRIPTIONS entry`);
    }
    const sharedWith = [...groupTags].filter(([other, otherTags]) => other !== name && !(other in GROUP_DESCRIPTIONS) && otherTags.has(tag)).map(([other]) => other);
    if (sharedWith.length > 0) {
      throw new Error(`group "${name}": shares tag "${tag}" with ${sharedWith.join(', ')} and has no GROUP_DESCRIPTIONS entry`);
    }
    return { name, description: tagDescriptions.get(tag) ?? '' };
  });

  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  groups.sort((a, b) => byName(a.name, b.name));
  operations.sort((a, b) => byName(a.group, b.group) || byName(a.action, b.action) || byName(a.operationId, b.operationId));

  return parseManifest({
    specVersion: spec.info.version,
    specSha256: createHash('sha256').update(specText).digest('hex'),
    groups,
    operations,
  }, 'built from openapi.json');
}

export function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Writes (or, with `check`, compares) the manifest; returns the exit code. */
export function runBuildCliManifest(options: { specPath: string; manifestPath: string; check: boolean }): number {
  const specText = readFileSync(options.specPath, 'utf8');
  const next = serializeManifest(buildManifest(JSON.parse(specText), specText));
  if (options.check) {
    let current = '';
    try {
      current = readFileSync(options.manifestPath, 'utf8');
    } catch {
      // missing → stale
    }
    if (current === next) {
      console.log(`cli manifest up to date (${options.manifestPath})`);
      return 0;
    }
    console.error(`cli manifest is stale: ${options.manifestPath} differs from what ${options.specPath} produces — run pnpm cli:manifest`);
    return 1;
  }
  mkdirSync(dirname(options.manifestPath), { recursive: true });
  writeFileSync(options.manifestPath, next);
  console.log(`wrote ${options.manifestPath}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = runBuildCliManifest({
      specPath: DEFAULT_SPEC_PATH,
      manifestPath: DEFAULT_MANIFEST_PATH,
      check: process.argv.includes('--check'),
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
