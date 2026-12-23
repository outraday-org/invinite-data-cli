import { EXIT, LocalError } from '../shared/errors.js';
import type { ShapeInfo } from './render.js';

/**
 * The two batch writes answer 200 with one result per item, refused items included (`{results: [{index, ok, error}]}`).
 * The status alone would read as success, so the results decide what is shown and how the process ends.
 */
const BATCH_OPERATIONS: ReadonlySet<string> = new Set(['batchAlerts', 'batchAlertUsers']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The results of a batch answer, in input order; `undefined` for every other operation or an answer without them. */
export const batchResults = (operationId: string, body: unknown): Record<string, unknown>[] | undefined =>
  BATCH_OPERATIONS.has(operationId) && isRecord(body) && Array.isArray(body.results) ? body.results.filter(isRecord) : undefined;

/** One line per item: the operation's columns, then why an item was refused. */
export const batchShape = (shape: ShapeInfo): ShapeInfo =>
  ({ ...shape, list: true, view: 'table', columns: [...(shape.columns ?? []), 'error.code', 'error.detail'] });

/** The failure of a batch with refused items: exit 7 when others went through, exit 1 when none did. */
export function batchRefusal(results: readonly Record<string, unknown>[]): LocalError | undefined {
  const refused = results.filter(result => result.ok !== true).length;
  if (refused === 0) return undefined;
  const some = refused < results.length;
  return new LocalError(
    `${refused} of ${results.length} items ${refused === 1 ? 'was' : 'were'} refused${some ? '; the others were applied' : '; nothing was changed'}`,
    some ? EXIT.partial : EXIT.failure,
    { code: 'batch_items_refused', action: 'edit', remedy: 'Correct the refused items (results[].error) and send only those again.' },
  );
}
