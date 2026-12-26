import { describe, expect, it } from 'vitest';
import { renderBody, type OutputSettings, type ShapeInfo } from '../../../src/output/render.js';

const shape: ShapeInfo = { list: false, view: 'json', outline: true };
const analyst = { speaker_label: 'spk07', person_id: null, name: 'Amit Daryanani', firm: 'Evercore' };
const body = {
  event: { event_id: 'e1', cik: '0000320193', symbol: 'AAPL', conference_date: null },
  transcript_version: 2,
  qa_start_ms: 1_350_000,
  topics: [
    { seq: 1, title: 'Services revenue and offerings', start_ms: 548_000, turn_index: 0, turn_position: 0.7, speaker: { speaker_label: 'spk00', person_id: null, name: 'John Ternus', title: 'CEO' } },
  ],
  questions: [
    { seq: 5, title: 'Could AI agents shift customer relationships?', start_ms: 1_792_639, is_follow_up: false, analyst },
    { seq: 7, title: null, start_ms: 4_000_000, is_follow_up: true, analyst: { ...analyst, name: null } },
  ],
};
const render = (settings: OutputSettings, value: unknown = body) => renderBody(value, shape, settings);

describe('events outline', () => {
  it('prints topics and questions as two tables with times; a gap in seq and a missing title stay visible', () => {
    const lines = render({ format: 'table' }).split('\n');
    expect(lines[0]).toBe('Prepared remarks');
    expect(lines[3]).toMatch(/^9:08\s+Services revenue and offerings\s+John Ternus$/);
    expect(lines[5]).toBe('Questions');
    expect(lines[8]).toMatch(/^29:52\s+5\s+Could AI agents shift customer relationships\?\s+Amit Daryanani, Evercore$/);
    expect(lines[9]).toMatch(/^66:40\s+7\s+↳ \(no title yet\)\s+Evercore$/);
  });

  it('prints one tab-separated line per entry in a pipe, an unknown value empty', () => {
    expect(render({ format: 'plain' }).split('\n')).toEqual([
      'kind\ttime\tseq\ttitle\tspeaker\tis_follow_up',
      'topic\t9:08\t1\tServices revenue and offerings\tJohn Ternus\t',
      'question\t29:52\t5\tCould AI agents shift customer relationships?\tAmit Daryanani, Evercore\tfalse',
      'question\t66:40\t7\t\tEvercore\ttrue',
    ]);
  });

  it('a call without times shows none; a part without entries says so', () => {
    const untimed = { ...body, topics: body.topics.map(topic => ({ ...topic, start_ms: null })), questions: [] };
    const text = render({ format: 'table' }, untimed);
    expect(text).toMatch(/—\s+Services revenue/);
    expect(text).toMatch(/Questions\nNone\.$/);
  });

  it('--json, --jq and chosen fields keep the contract object', () => {
    expect(JSON.parse(render({ format: 'json' }))).toEqual(body);
    expect(render({ format: 'plain', jq: '.topics[0].turn_index' })).toBe('0');
    expect(JSON.parse(render({ format: 'json', select: ['transcript_version'] }))).toEqual({ transcript_version: 2 });
  });
});
