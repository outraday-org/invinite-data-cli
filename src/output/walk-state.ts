import { nextCursorOf, positionsPin, rowsOf } from '../client/pagination.js';
import { ApiError } from '../shared/errors.js';
import { writeFinal, writeRecord, type PartialState } from '../shared/json-mode.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * What a walk over the pages of a list has delivered so far, and the end it writes on the machine channel: the ONE
 * object of `--json --all` (every row in `data`) or the terminal record of `--jsonl`. The same members describe a
 * complete and a cut walk, so a script reads `has_more` and `next_cursor` either way.
 */
export class WalkState {
  written = 0;
  cursor: string | undefined;
  /** The pinned snapshot of an insider-positions list: its cursor is only valid with it. */
  readonly snapshot: string | undefined;
  private pages = 0;
  private restart = false;
  /** The last page's `has_more`, also when it named no cursor to go on with. */
  private more = false;
  private readonly rows: unknown[] = [];
  private readonly metas: unknown[] = [];

  constructor(
    private readonly mode: 'json' | 'jsonl' | undefined,
    private readonly first: unknown,
    options: { cursor?: string; pinned?: boolean } = {},
  ) {
    this.snapshot = options.pinned ? positionsPin(first)?.snapshot : undefined;
    this.cursor = options.cursor;
  }

  get pageCount(): number {
    return this.pages;
  }

  /** One delivered page. `rows` are its rows as shown (projected); `count` where one page's output is not its rows (`--jq`). */
  add(body: unknown, rows: readonly unknown[] = rowsOf(body), count = rows.length): void {
    this.pages += 1;
    if (this.mode) this.metas.push(isRecord(body) ? body.meta : undefined);
    if (this.mode === 'json') for (const row of rows) this.rows.push(row);
    if (this.mode === 'jsonl') for (const row of rows) writeRecord({ type: 'row', data: row });
    this.written += count;
    this.cursor = nextCursorOf(body);
    this.more = this.cursor !== undefined || (isRecord(body) && body.has_more === true);
  }

  /** The API no longer accepts the cursor: the walk has to start again. */
  failed(error: unknown): void {
    if (this.snapshot && error instanceof ApiError && error.code === 'restart_required') {
      this.restart = true;
      this.cursor = undefined;
    }
  }

  private members(): Record<string, unknown> {
    const end = {
      has_more: this.restart || this.more,
      next_cursor: this.cursor ?? null,
      ...(this.snapshot && !this.restart ? { snapshot: this.snapshot } : {}),
      pages: this.pages,
    };
    const [meta] = this.metas;
    const texts = new Set(this.metas.map(value => JSON.stringify(value)));
    const metas = { ...(meta === undefined ? {} : { meta }), ...(texts.size > 1 ? { page_meta: this.metas } : {}) };
    if (this.mode === 'jsonl') return { rows: this.written, ...end, ...metas };
    return { ...(isRecord(this.first) ? this.first : {}), data: this.rows, ...end, ...metas };
  }

  partial(): PartialState {
    return { written: this.written, members: this.members() };
  }

  /** Everything asked for was delivered. */
  complete(): void {
    if (this.mode === 'json') writeFinal(this.members());
    if (this.mode === 'jsonl') writeFinal({ type: 'complete', ...this.members() });
  }
}
