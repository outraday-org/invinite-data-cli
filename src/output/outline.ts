import { pick } from '../formatters/flatten.js';

/** `getEventOutline`: the topics of a call's prepared remarks and its questions, as two blocks in the human view. */
export const EVENT_OUTLINE = 'getEventOutline';

/** The titles are Invinite's wording: said once, on stderr, so nobody quotes one as a speaker's words. */
export const OUTLINE_NOTE = 'Titles are AI-generated in our own wording, not quotes.';

type Row = Record<string, unknown>;

const isRecord = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const entriesOf = (body: unknown, key: string): Row[] => {
  const list = pick(body, key);
  return Array.isArray(list) ? list.filter(isRecord) : [];
};
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** Milliseconds into the call as `m:ss`, the form a citation uses; null on a call without times. */
export function clock(ms: unknown): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const analystOf = (question: Row): string | null =>
  [text(pick(question, 'analyst.name')), text(pick(question, 'analyst.firm'))].filter(Boolean).join(', ') || null;

export interface OutlineBlock {
  heading: string;
  columns: string[];
  rows: Row[];
}

/** The terminal's two tables. A follow-up is indented; a question without a title says so. */
export function outlineBlocks(body: unknown): OutlineBlock[] {
  return [
    {
      heading: 'Prepared remarks',
      columns: ['Time', 'Topic', 'Speaker'],
      rows: entriesOf(body, 'topics').map(topic => ({
        Time: clock(topic.start_ms), Topic: text(topic.title), Speaker: text(pick(topic, 'speaker.name')),
      })),
    },
    {
      heading: 'Questions',
      columns: ['Time', 'No.', 'Question', 'Analyst'],
      rows: entriesOf(body, 'questions').map(question => ({
        Time: clock(question.start_ms),
        'No.': String(question.seq),
        Question: `${question.is_follow_up === true ? '  ↳ ' : ''}${text(question.title) ?? '(no title yet)'}`,
        Analyst: analystOf(question),
      })),
    },
  ];
}

export const OUTLINE_PLAIN_COLUMNS = ['kind', 'time', 'seq', 'title', 'speaker', 'is_follow_up'] as const;

/** The same two blocks for a pipe: one line per entry, topics first, each naming its kind. */
export function outlinePlainRows(body: unknown): Row[] {
  return [
    ...entriesOf(body, 'topics').map(topic => ({
      kind: 'topic', time: clock(topic.start_ms), seq: topic.seq, title: text(topic.title), speaker: text(pick(topic, 'speaker.name')), is_follow_up: null,
    })),
    ...entriesOf(body, 'questions').map(question => ({
      kind: 'question', time: clock(question.start_ms), seq: question.seq, title: text(question.title), speaker: analystOf(question), is_follow_up: question.is_follow_up,
    })),
  ];
}
