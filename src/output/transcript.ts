import chalk from 'chalk';
import { pick } from '../formatters/flatten.js';
import { clock } from './outline.js';

/** `getTranscript`: on a terminal a text to read, turn by turn; every other format stays the contract object. */
export const TRANSCRIPT = 'getTranscript';

type Row = Record<string, unknown>;

const isRecord = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The paragraphs of a turn: `paragraph_offsets` count Unicode code points (a string index counts some characters twice). Absent, or
 * not fitting the text = one paragraph.
 */
export function paragraphsOf(turn: Row): string[] {
  const points = [...text(turn.text)];
  const offsets: unknown[] = Array.isArray(turn.paragraph_offsets) ? turn.paragraph_offsets : [];
  const fits = offsets.every((offset, index) =>
    typeof offset === 'number' && Number.isInteger(offset) && offset > Number(offsets[index - 1] ?? 0) && offset < points.length);
  const starts = fits ? [0, ...offsets.map(Number)] : [0];
  return starts.map((start, index) => points.slice(start, starts[index + 1]).join('').trim()).filter(paragraph => paragraph !== '');
}

function turnText(turn: Row): string {
  const name = text(turn.name) || (text(turn.speaker_label) ? `Speaker ${text(turn.speaker_label)}` : 'Unknown speaker');
  const header = [clock(turn.start_ms), chalk.bold(name), text(turn.title)].filter(Boolean).join('  ');
  return [header, paragraphsOf(turn).join('\n\n')].filter(Boolean).join('\n');
}

/** What the text is of: the call, the version, the layer, where the Q&A starts, and the PDF. */
function headText(body: unknown): string {
  const words = pick(body, 'word_count');
  const qaStart = clock(pick(body, 'qa_start_ms'));
  const facts = [
    text(pick(body, 'event.symbol')),
    text(pick(body, 'event.conference_date')).slice(0, 10),
    `version ${String(pick(body, 'version') ?? '—')} (${text(pick(body, 'layer')) || 'raw'})`,
    typeof words === 'number' ? `${words.toLocaleString('en-US')} words` : '',
    qaStart ? `Q&A from ${qaStart}` : '',
  ].filter(Boolean).join(' · ');
  const pdf = text(pick(body, 'pdf.url'));
  return pdf ? `${facts}\nPDF: ${pdf}` : facts;
}

/** Turns apart by a blank line and a header each; the paragraphs of a long turn by a blank line. */
export function transcriptText(body: unknown): string {
  const turns = pick(body, 'turns');
  const rows = Array.isArray(turns) ? turns.filter(isRecord) : [];
  return [headText(body), ...(rows.length > 0 ? rows.map(turnText) : ['No turns.'])].join('\n\n');
}
