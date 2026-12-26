import chalk from 'chalk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderBody, type OutputSettings, type ShapeInfo } from '../../../src/output/render.js';
import { paragraphsOf } from '../../../src/output/transcript.js';

const shape: ShapeInfo = { list: false, view: 'json', transcript: true };
const long = 'Up 📈 a lot. Next year. Thank you.';
const body = {
  event: { event_id: 'e1', cik: '0001045810', symbol: 'NVDA', conference_date: '2026-11-17T22:00:00.000Z' },
  version: 5, version_kind: 'final', word_count: 8865, qa_start_ms: 1_575_000, layer: 'cleaned',
  pdf: { url: 'https://storage.invinite.com/x.pdf', version: 5 },
  turns: [
    { speaker_label: 'spk01', name: 'Colette Kress', title: 'CFO', role: 'executive', person_id: null, start_ms: 277_000, end_ms: null, text: long, paragraph_offsets: [11, 22] },
    { speaker_label: 'spk02', name: null, title: null, role: null, person_id: null, start_ms: null, end_ms: null, text: 'Thanks.' },
  ],
};
const render = (settings: OutputSettings, value: unknown = body) => renderBody(value, shape, settings);

describe('events transcript', () => {
  const level = chalk.level;
  beforeEach(() => { chalk.level = 0; });
  afterEach(() => { chalk.level = level; });

  it('on a terminal: the call, then each turn under its header, a long one in paragraphs', () => {
    expect(render({ format: 'table' })).toBe([
      'NVDA · 2026-11-17 · version 5 (cleaned) · 8,865 words · Q&A from 26:15\nPDF: https://storage.invinite.com/x.pdf',
      '4:37  Colette Kress  CFO\nUp 📈 a lot.',
      'Next year.',
      'Thank you.',
      'Speaker spk02\nThanks.',
    ].join('\n\n'));
  });

  it('a pipe, --json, --jq and chosen fields keep the contract object', () => {
    expect(render({ format: 'plain' })).toBe(JSON.stringify(body, null, 2));
    expect(JSON.parse(render({ format: 'json' }))).toEqual(body);
    expect(render({ format: 'table', jq: '.turns[0].paragraph_offsets[1]' })).toBe('22');
    expect(render({ format: 'table', select: ['version'] })).toContain('version');
    expect(render({ format: 'table', select: ['version'] })).not.toContain('Colette');
  });

  it.each([undefined, [], [0, 11], [11, 11], [2.5], [11, 500], ['11']])('offsets that do not fit the text (%j) = one paragraph', offsets => {
    expect(paragraphsOf({ text: long, paragraph_offsets: offsets })).toEqual([long]);
  });

  it('says when there is no turn', () => {
    expect(render({ format: 'table' }, { ...body, turns: [] })).toMatch(/No turns\.$/);
  });
});
