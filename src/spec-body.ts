import { parseScreenColumns, parseScreenFilter, parseScreenSort, validateScreenBody, type ScreenIdentityField } from './screen-filter.js';
import { readFile } from 'node:fs/promises';
import { pick } from './formatters/flatten.js';
import { UsageError } from './shared/errors.js';
import { splitList } from './shared/options.js';
import { readStdin } from './shared/prompt.js';
import { attributeName } from './spec-flags.js';
import { checkValue, valueError } from './spec-values.js';
import { commandName, type ManifestBodyField, type ManifestBodyVariant, type ManifestOperation } from './spec-manifest.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOwn = (value: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

function checkScreenBody(operation: ManifestOperation, body: unknown, hasFilterFlag: boolean): void {
  if (operation.operationId !== 'screenCompanies' || !isRecord(body)) return;
  const hasWhere = hasOwn(body, 'where');
  const hasFilters = hasOwn(body, 'filters') || hasFilterFlag;
  if (hasFilters && hasWhere) {
    throw new UsageError(
      hasFilterFlag
        ? 'Cannot combine --filter with a JSON body containing "where": use either --filter / "filters" or "where" in --body / --body-file, not both'
        : 'Screen request body cannot contain both "filters" and "where": use either "filters" or "where", not both',
    );
  }
}

function setPath(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  const [head, ...rest] = path;
  if (head === undefined) return;
  if (['__proto__', 'constructor', 'prototype'].includes(head)) throw new UsageError('Invalid body field path');
  if (!rest.length) {
    target[head] = value;
    return;
  }
  const child = isRecord(target[head]) ? target[head] : {};
  target[head] = child;
  setPath(child, rest, value);
}

const constrained = (field: ManifestBodyField) => ({ ...field, name: field.path.join('.') });

function checkEnum(field: ManifestBodyField, value: unknown): void {
  if (field.enum && (Array.isArray(value) ? value : [value]).some(item => !field.enum?.includes(String(item)))) {
    throw valueError(constrained(field), Array.isArray(value) ? value.join(',') : value);
  }
}

function fieldValue(field: ManifestBodyField, raw: unknown, identityFields: readonly ScreenIdentityField[] = []): unknown {
  if (field.type === 'screen-filter') {
    if (!Array.isArray(raw) || !raw.every(value => typeof value === 'string')) throw new UsageError('--filter expects strings');
    if (raw.length < 1 || raw.length > 20) throw new UsageError('Pass 1 to 20 --filter options');
    return raw.map(value => parseScreenFilter(value, field.identity));
  }
  if (field.type === 'screen-columns') {
    return parseScreenColumns(String(raw), identityFields);
  }
  if (field.type === 'screen-sort') {
    return parseScreenSort(String(raw), identityFields);
  }
  if (field.type === 'json') {
    try {
      return JSON.parse(String(raw));
    } catch {
      throw new UsageError(`--${field.flag} expects JSON (quote the complete object or array)`);
    }
  }
  if (field.type === 'number' || field.type === 'integer') {
    checkValue(constrained(field), raw);
    return Number(raw);
  }
  if (field.type === 'string' && field.format) checkValue(constrained(field), raw);
  const numeric = field.items === 'integer' || field.items === 'number';
  const value = field.type === 'array' ? splitList(String(raw)).map(item => numeric ? Number(item) : item) : raw;
  const invalidNumber = (item: unknown) => typeof item === 'number' && (!Number.isFinite(item) || (field.items === 'integer' && !Number.isInteger(item)));
  if (Array.isArray(value) && value.some(invalidNumber)) {
    throw new UsageError(`--${field.flag} expects a list of ${field.items} values`);
  }
  checkEnum(field, value);
  return value;
}

async function rawBody(opts: Record<string, unknown>): Promise<unknown> {
  const inline = typeof opts.body === 'string' ? opts.body : undefined;
  const file = typeof opts.bodyFile === 'string' ? opts.bodyFile : undefined;
  if (inline !== undefined && file !== undefined) throw new UsageError('Pass --body or --body-file, not both');
  if (inline === undefined && file === undefined) return undefined;
  const text = inline ?? (file === '-' ? await readStdin() : await readFile(file ?? '', 'utf8'));
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`${inline !== undefined ? '--body' : '--body-file'} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function variantDiscriminator(variants: readonly ManifestBodyVariant[] | undefined): string {
  return variants?.[0]?.discriminator ?? 'type';
}

function selectedVariant(operation: ManifestOperation, body: Record<string, unknown>): ManifestBodyVariant | undefined {
  const variants = operation.body?.variants;
  if (!variants) return undefined;
  const discKey = variantDiscriminator(variants);
  if (body[discKey] === undefined) return undefined;
  const discVal = String(body[discKey]);
  const matches = variants.filter(candidate =>
    candidate.values ? candidate.values.includes(discVal) : candidate.type === discVal);
  if (matches.length === 0) {
    const allowed = [...new Set(variants.flatMap(candidate => candidate.values ?? [candidate.type]))];
    throw new UsageError(`--${discKey} must be one of ${allowed.join(', ')}`);
  }
  if (matches.length === 1) return matches[0];
  return matches.find(candidate => candidate.selectorField && body[candidate.selectorField] !== undefined)
    ?? matches.find(candidate => !candidate.selectorField)
    ?? matches[0];
}

function missingPath(value: unknown, path: readonly string[]): boolean {
  const [head, ...rest] = path;
  if (head === undefined) return value === undefined;
  if (value === undefined || value === null) return false;
  if (head === '*') {
    const entries = isRecord(value) ? Object.values(value) : value;
    return !Array.isArray(entries) || entries.some(item => !isRecord(item) || missingPath(item, rest));
  }
  if (!isRecord(value)) return true;
  return rest.length === 0 ? value[head] === undefined : missingPath(value[head], rest);
}

function checkVariant(operation: ManifestOperation, body: Record<string, unknown>, fields: ManifestBodyField[]): void {
  const variant = selectedVariant(operation, body);
  if (!variant) {
    if (operation.operationId === 'createAlert') throw new UsageError('Pass --type <type>; see --help for the available alert types');
    if (operation.operationId === 'createBulkExport') throw new UsageError('Pass --dataset <dataset> (metrics, f13, f345, formd, nport); see --help for details');
    return;
  }
  const discKey = variant.discriminator ?? 'type';
  for (const field of fields) {
    if (!variant.fields.some(candidate => candidate.flag === field.flag)) {
      throw new UsageError(`--${field.flag} is not a ${variant.type} field (${variant.type} takes: ${variant.fields.map(candidate => `--${candidate.flag}`).join(', ')})`);
    }
  }
  // Mixed raw input remains intact, but must not sneak a foreign field into a typed request.
  if (discKey === 'type') {
    for (const parent of ['condition', 'trigger']) {
      const value = body[parent];
      if (!isRecord(value)) continue;
      for (const name of Object.keys(value)) {
        if (!variant.fields.some(field => field.path[0] === parent && field.path[1] === name)) {
          throw new UsageError(`${parent}.${name} is not a ${variant.type} field`);
        }
      }
    }
  } else {
    for (const key of Object.keys(body)) {
      if (!variant.fields.some(field => field.path[0] === key)) {
        throw new UsageError(`${key} is not a ${variant.type} field (${variant.type} takes: ${variant.fields.map(candidate => `--${candidate.flag}`).join(', ')})`);
      }
    }
  }
  for (const field of variant.fields) {
    const value = pick(body, field.path.join('.'));
    if (value !== undefined) checkEnum(field, value);
  }
  const needsCondition = operation.operationId === 'createAlert' || body.condition !== undefined;
  if (operation.operationId === 'createAlert') body.condition ??= {};
  for (const path of variant.required) {
    if (path[0] === 'condition' && !needsCondition) continue;
    if (!missingPath(body, path)) continue;
    const field = variant.fields.find(candidate => candidate.path.every((part, index) => path[index] === part));
    const nested = field && field.path.length < path.length ? ` (${path.join('.')})` : '';
    throw new UsageError(`Missing --${field?.flag ?? path.join('-')}${nested} for ${variant.type}`);
  }
}

/** Raw-only requests retain server validation; mixed flags are checked against the effective variant after merging. */
export async function requestBody(
  operation: ManifestOperation,
  opts: Record<string, unknown>,
  inferType: () => Promise<string>,
): Promise<unknown> {
  let body = await rawBody(opts);
  const fields = (operation.body?.fields ?? []).filter(field => opts[attributeName(field.flag)] !== undefined);
  const screenIdentity = operation.body?.fields.find(field => field.type === 'screen-filter')?.identity ?? [];
  checkScreenBody(operation, body, fields.some(field => field.type === 'screen-filter'));
  if (!fields.length && body !== undefined) {
    if (operation.operationId === 'screenCompanies') validateScreenBody(body, screenIdentity);
    return body;
  }
  if (body !== undefined && !isRecord(body)) throw new UsageError('--body must be a JSON object to combine with field flags');
  const merged: Record<string, unknown> = isRecord(body) ? body : {};
  const discKey = variantDiscriminator(operation.body?.variants);
  const discAttr = attributeName(discKey.replace(/_/g, '-'));
  if (operation.body?.variants && opts[discAttr] !== undefined) merged[discKey] = opts[discAttr];
  if (operation.body?.variants) {
    for (const variant of operation.body.variants) {
      if (variant.selectorField) {
        const attr = attributeName(variant.selectorField.replace(/_/g, '-'));
        if (opts[attr] !== undefined) merged[variant.selectorField] = opts[attr];
      }
    }
  }
  const conditionEdit = merged.condition !== undefined || fields.some(field => field.path[0] === 'condition');
  if (operation.operationId === 'updateAlert' && conditionEdit && merged.type === undefined) {
    if (opts.dryRun) throw new UsageError('Condition flags need GET /v1/alerts/{id} to infer the type; --dry-run stays offline. Pass --type <type> for a resolved preview.');
    merged.type = await inferType();
  }
  const matchedVariant = operation.body?.variants ? (() => {
    try { return selectedVariant(operation, merged); } catch { return undefined; }
  })() : undefined;
  for (const field of fields) {
    const variantField = matchedVariant?.fields.find(candidate => candidate.flag === field.flag);
    const effective = field.path[0] === discKey && operation.body?.variants ? { ...field, enum: undefined } : variantField ?? field;
    setPath(merged, field.path, fieldValue(effective, opts[attributeName(field.flag)], screenIdentity));
  }
  if (operation.body?.variants) checkVariant(operation, merged, fields);
  body = fields.length || operation.body?.variants ? merged : body;
  if (body === undefined && operation.body?.required) throw new UsageError('This command needs a request body: field flags, --body / --body-file');
  if (operation.operationId === 'screenCompanies' && body !== undefined) validateScreenBody(body, screenIdentity);
  return body;
}

const shell = (value: string): string => /^[A-Za-z0-9_.,:/-]+$/.test(value) ? value : `'${value.replace(/'/g, '\'"\'"\'')}'`;

/** The schema example, losslessly represented using the same flags as the dispatcher. */
export function variantExample(operation: ManifestOperation, variant: ManifestBodyVariant): string {
  const example = variant.example;
  const flags = variant.fields.flatMap(field => {
    const value = pick(example, field.path.join('.'));
    if (value === undefined) return [];
    if (field.type === 'boolean') return [`--${value ? '' : 'no-'}${field.flag}`];
    let text = String(value);
    if (Array.isArray(value)) text = value.join(',');
    if (field.type === 'json') text = JSON.stringify(value);
    return [`--${field.flag} ${shell(text)}`];
  });
  return `invd ${commandName(operation)} ${flags.join(' ')}`;
}

export function variantHelp(operation: ManifestOperation, type: unknown): string {
  const variants = operation.body?.variants ?? [];
  const variant = variants.find(candidate => candidate.type === type);
  const lookup = operation.operationId === 'updateAlert' ? '\nCondition flags without --type first GET the alert to infer its type (one extra request). --dry-run requires explicit --type. Settings-only updates need no lookup.\n' : '';
  if (!variant) return `\nAlert types (use --help --type <type>):\n${variants.map(item => `  ${item.type}: ${item.description}`).join('\n')}\n${lookup}`;
  const groups = ['Condition', 'Trigger', 'Delivery'].map(group => {
    const parent = group.toLowerCase();
    const fields = variant.fields.filter(field => parent === 'delivery' ? !['condition', 'trigger'].includes(field.path[0] ?? '') : field.path[0] === parent);
    return `${group} (${variant.type}):\n${fields.map(field => `  --${field.flag}${field.type === 'json' ? ' <json>' : ''}${field.required ? ' (required)' : ''}: ${field.description ?? ''}`).join('\n')}`;
  });
  return `\n${groups.join('\n\n')}\n${variant.notes.join('\n')}\nExample: ${variantExample(operation, variant)}\n${lookup}`;
}
