import { z } from 'zod';

/**
 * The compact, committed form of the Data API v2 spec that `invd` registers its generated commands from
 * (`src/generated/cli-manifest.json`, written by `scripts/build-cli-manifest.ts` from `openapi.json`'s `x-cli`).
 * One schema for the builder's output, the startup loader and the dispatcher.
 */

export const MANIFEST_PARAM_TYPES = ['string', 'integer', 'number', 'boolean', 'array'] as const;
export const MANIFEST_ITEM_TYPES = ['string', 'integer', 'number'] as const;
export const MANIFEST_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
/** The spec `format`s checked locally: a calendar day, a timestamp. */
export const MANIFEST_FORMATS = ['date', 'date-time'] as const;
export const MANIFEST_VIEWS = ['table', 'keyValue', 'json'] as const;

/** What the spec demands of one value, checked before a request (`src/spec-values.ts`). */
const constraintFields = {
  format: z.enum(MANIFEST_FORMATS).optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
};

const manifestParamSchema = z.object({
  name: z.string().min(1),
  in: z.enum(['query', 'path', 'header']),
  required: z.boolean(),
  type: z.enum(MANIFEST_PARAM_TYPES),
  /** Arrays only: the item type; the value is sent as a repeated parameter. */
  items: z.enum(MANIFEST_ITEM_TYPES).optional(),
  /** Allowed values, stringified; on an array they apply to each item. */
  enum: z.array(z.string()).optional(),
  /** The spec's `pattern` (comma lists like `income-statement,balance-sheet` are patterns, not arrays). */
  pattern: z.string().optional(),
  ...constraintFields,
  /** Shown in help, never sent — the API applies its own default. */
  default: z.unknown().optional(),
  /** The spec's `example`: shown in help and in the examples, never sent. */
  example: z.unknown().optional(),
  description: z.string().optional(),
  /** One-letter short flag (`-q`). */
  alias: z.string().length(1).optional(),
  /** The long flag without dashes (`filed_at.gte` → `filed-at-gte`). */
  flag: z.string().min(1),
}).strict();

const bodyFieldSchema = z.object({
  /** The property's path in the JSON body (`["filters", "ciks"]`). */
  path: z.array(z.string().min(1)).min(1),
  type: z.enum([...MANIFEST_PARAM_TYPES, 'json', 'screen-filter', 'screen-columns', 'screen-sort']),
  /** The API's typed Screen fields (`x-cli-screen-identity`): what `--filter` may name besides numeric catalog keys. */
  identity: z.array(z.object({
    field: z.string().min(1),
    valueType: z.enum(['text', 'boolean', 'date']),
    operators: z.array(z.string().min(1)).min(1),
  }).strict()).optional(),
  enum: z.array(z.string()).optional(),
  ...constraintFields,
  items: z.enum(MANIFEST_ITEM_TYPES).optional(),
  required: z.boolean(),
  description: z.string().optional(),
  alias: z.string().length(1).optional(),
  flag: z.string().min(1),
}).strict();

const bodyVariantSchema = z.object({
  type: z.string(),
  /** Body property selecting this variant (defaults to `"type"` when omitted, e.g. `"dataset"` on `createBulkExport`). */
  discriminator: z.string().optional(),
  /** Discriminator values that select this variant when one branch covers several values (e.g. SEC datasets). */
  values: z.array(z.string()).optional(),
  /** Disambiguating body property when two branches share the same discriminator value (e.g. `update_of` on `metrics`). */
  selectorField: z.string().optional(),
  description: z.string(),
  notes: z.array(z.string()),
  fields: z.array(bodyFieldSchema),
  required: z.array(z.array(z.string())),
  example: z.unknown().optional(),
}).strict();

const fieldSelectionSchema = z.object({
  root: z.string(),
  nodes: z.record(z.object({
    properties: z.record(z.string()).optional(),
    variants: z.array(z.string()).optional(),
    items: z.string().optional(),
    additional: z.union([z.boolean(), z.string()]).optional(),
  }).strict()),
}).strict();
export type FieldSelection = z.infer<typeof fieldSelectionSchema>;

/** The producer's pinned Guidance vocabulary, present only on specs that publish x-guidance-metrics. */
export const guidanceMetricsSchema = z.object({
  version: z.literal(1),
  semantic_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  metric_key: z.object({
    max_length: z.number().int().positive(),
    patterns: z.object({ segment: z.string(), custom: z.string(), unresolved: z.string() }).strict(),
  }).strict(),
  metrics: z.array(z.object({ key: z.string(), label: z.string(), unit: z.string(), per_share: z.boolean() }).strict()),
  units: z.array(z.string()),
  statement_kind: z.object({ values: z.array(z.string()), nullable: z.boolean(), query_only: z.array(z.string()) }).strict(),
}).strict();
export type GuidanceMetrics = z.infer<typeof guidanceMetricsSchema>;

const manifestOperationSchema = z.object({
  operationId: z.string().min(1),
  group: z.string().min(1),
  /** `""` = the group itself is the command (`invd financials`, the `x-cli.command` operations). */
  action: z.string(),
  method: z.enum(MANIFEST_METHODS),
  path: z.string().startsWith('/'),
  /** `false` = the operation needs no API key: no key is resolved or sent. */
  auth: z.boolean(),
  summary: z.string(),
  /** The spec's `x-credits`: the base cost of one response (`--dry-run`, the `--all` confirmation). */
  credits: z.number().nonnegative(),
  /** The spec's `x-tier` (free, lite, standard, pro, enterprise), retained as-is for machine output. */
  tier: z.string(),
  /** A missing `x-free-trial` marker never grants trial access. */
  freeTrial: z.boolean().default(false),
  params: z.array(manifestParamSchema),
  /** The parameter the first positional fills: a company list (`AAPL MSFT` → `company=AAPL,MSFT`), a member id, `q`. */
  positional: z.object({
    name: z.string().min(1),
    required: z.boolean(),
    /** Several words: joined with `,` (a company list) or ` ` (a search text). */
    variadic: z.enum(['comma', 'space']).optional(),
  }).strict().optional(),
  /** One command over several operations (`invd financials`): the `--basis` / `--view` values that pick this one. */
  select: z.record(z.string()).optional(),
  /** The spec's `x-example-params`: the OPTIONAL params an example invocation passes beside the required ones. */
  exampleParams: z.array(z.string().min(1)).min(1).optional(),
  body: z.object({
    required: z.boolean(),
    contentType: z.literal('application/json'),
    /** The spec's request-body `example`. */
    example: z.unknown().optional(),
    /** Flags for the body's scalar / list properties (`--url`, `--events a,b`, `--ciks` → `filters.ciks`). */
    fields: z.array(bodyFieldSchema),
    variants: z.array(bodyVariantSchema).optional(),
  }).strict().optional(),
  /** A cursor-paginated list (`{data, has_more, next_cursor, meta}`): `--all`, `--cursor`, JSONL / CSV rows. */
  list: z.boolean(),
  view: z.enum(MANIFEST_VIEWS),
  columns: z.array(z.string()).optional(),
  /** The JSON fields of one row (a list's `data[]` item, else the object): `--json a,b` and `--help`. */
  fields: z.array(z.string()),
  /** Contract graph for dotted local selectors, including variants, maps and recursive objects. */
  fieldSelection: fieldSelectionSchema.optional(),
  discriminatorValues: z.array(z.string()).optional(),
  guidanceMetrics: guidanceMetricsSchema.optional(),
  /**
   * Where the response carries a downloadable file (`{url, sha256?, bytes?, content_type?}`): `""` = the response
   * root, else a dotted path (`pdf`, `deck`). Present = the command takes `--save <file>`.
   */
  download: z.string().optional(),
  /**
   * The download object states `expires_at`: its URL is a short-lived signed credential (the bulk data downloads). Such
   * a URL is hidden in the rendered answer (`--print-url` prints it), and a 403 from the file host fetches a new one once.
   */
  signedDownload: z.literal(true).optional(),
  /** The download object states its `filename`: the command also takes `--out <dir>` (saved under that name). */
  downloadNamed: z.literal(true).optional(),
}).strict();

export const manifestSchema = z.object({
  specVersion: z.string(),
  specSha256: z.string().regex(/^[0-9a-f]{64}$/),
  groups: z.array(z.object({ name: z.string().min(1), description: z.string() }).strict()),
  operations: z.array(manifestOperationSchema),
}).strict();

export type ManifestParam = z.infer<typeof manifestParamSchema>;
export type ManifestBodyVariant = z.infer<typeof bodyVariantSchema>;
export type ManifestBodyField = z.infer<typeof bodyFieldSchema>;
export type ManifestOperation = z.infer<typeof manifestOperationSchema>;

/** A subscription floor is not an upgrade requirement for an ordinary read. */
export const accessLabel = (operation: Pick<ManifestOperation, 'tier' | 'freeTrial'>) =>
  operation.freeTrial
    ? 'plan: all plans, Free trial and existing prepaid accounts'
    : `plan: ${operation.tier} · Free trial: excluded`;
export type Manifest = z.infer<typeof manifestSchema>;

/** A param's spec example as its flag takes it: an array comma-joined, anything else as its text. */
export const exampleValue = (example: unknown): string =>
  Array.isArray(example) ? example.map(item => String(item)).join(',') : String(example);

/** `invd <group> <action>` without the program name (`financials`, `companies get`). */
export const commandName = (operation: Pick<ManifestOperation, 'group' | 'action'>): string =>
  [operation.group, operation.action].filter(Boolean).join(' ');

/** Parses a loaded manifest; a corrupt file fails by name rather than registering half a CLI. */
export function parseManifest(raw: unknown, source = 'src/generated/cli-manifest.json'): Manifest {
  const result = manifestSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Invalid command manifest ${source}: ${issue?.path.join('.') || '(root)'}: ${issue?.message}`);
  }
  return result.data;
}
