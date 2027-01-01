import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOT, sha256 } from '../../../scripts/reference-artifacts.js';
import { resolve } from 'node:path';

describe('owner reference provenance', () => {
  it('exports registration only with isolated configuration and network disabled', () => {
    const generator = readFileSync(resolve(ROOT, 'scripts/snapshot-data-cli-reference.ts'), 'utf8');
    expect(generator).toContain('createProgram();');
    expect(generator).not.toMatch(/program\.parse(?:Async)?\(/u);
    expect(generator).toContain('mkdtempSync');
    expect(generator).toContain('INVD_CONFIG_DIR');
    expect(generator).toContain('Network disabled');
    expect(generator).toContain('finally');
  });
  it('pins the versioned API owner contract', () => {
    const upstream = JSON.parse(readFileSync(resolve(ROOT, 'api-contract.json'), 'utf8'));
    expect(upstream.provenance.repository).toBe('https://github.com/outraday-org/invinite-data-api');
    expect(upstream.provenance.specSha256).toBe(sha256('openapi.json'));
  });
  it('exports the Positions commands as spec-owned registration without a snapshot option', () => {
    const artifact = JSON.parse(readFileSync(resolve(ROOT, 'reference/data-cli-reference.snapshot.json'), 'utf8'));
    const commands = artifact.commands.filter(({ command }: { command: string }) => command.startsWith('insider-trades position'));
    expect(commands.map(({ command, origin, operations }: { command: string; origin: string; operations: unknown }) =>
      ({ command, origin, operations }))).toEqual([
      { command: 'insider-trades position', origin: 'spec', operations: [{ method: 'GET', path: '/v1/insider-positions/{id}' }] },
      { command: 'insider-trades position-observations', origin: 'spec', operations: [{ method: 'GET', path: '/v1/insider-positions/{id}/observations' }] },
      { command: 'insider-trades positions', origin: 'spec', operations: [{ method: 'GET', path: '/v1/insider-positions' }] },
    ]);
    for (const command of commands) {
      expect(command.options.map(({ flags }: { flags: string }) => flags)).not.toContain('--snapshot <value>');
    }
  });
  it('exports the 20.0.0 financials, metrics explain, and ipos financials options without legacy fields', () => {
    const artifact = JSON.parse(readFileSync(resolve(ROOT, 'reference/data-cli-reference.snapshot.json'), 'utf8'));
    const manifest = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
    expect(artifact.provenance.version).toBe(manifest.version);
    const byCommand = new Map<string, { options: Array<{ flags: string }> }>(
      artifact.commands.map((entry: { command: string; options: Array<{ flags: string }> }) => [entry.command, entry]),
    );
    const financialsFlags = byCommand.get('financials')?.options.map(({ flags }) => flags) ?? [];
    expect(financialsFlags).toContain('--reported-only');
    expect(financialsFlags).toContain('--display-sign <value>');

    const explainFlags = byCommand.get('metrics explain')?.options.map(({ flags }) => flags) ?? [];
    expect(explainFlags).toEqual(expect.arrayContaining([
      '--as-of <value>',
      '--filing <value>',
      '--max-depth <value>',
      '--max-members <value>',
    ]));

    const iposFlags = byCommand.get('ipos financials')?.options.map(({ flags }) => flags) ?? [];
    expect(iposFlags).toEqual(expect.arrayContaining([
      '-b, --basis <value>',
      '--as-of <value>',
      '--reported-only',
      '--with-formula',
    ]));

    for (const command of ['xbrl concepts', 'xbrl facts', 'xbrl notes', 'xbrl note', 'xbrl note-diff', 'catalog note-topics']) {
      expect(byCommand.has(command), command).toBe(true);
    }
    const filingFactsFlags = byCommand.get('filings facts')?.options.map(({ flags }) => flags) ?? [];
    expect(filingFactsFlags).toEqual(expect.arrayContaining([
      '--axis <value>',
      '--member <value>',
      '--period-end-gte <value>',
      '--period-end-lte <value>',
      '--dimensions <value>',
      '--is-custom',
      '--no-is-custom',
    ]));

    for (const command of ['discovery transcripts', 'discovery filings', 'discovery evidence']) {
      expect(byCommand.has(command), command).toBe(true);
    }
    const filingsListFlags = byCommand.get('filings list')?.options.map(({ flags }) => flags) ?? [];
    expect(filingsListFlags).toEqual(expect.arrayContaining(['--merge', '--no-merge']));
    const eventsListFlags = byCommand.get('events list')?.options.map(({ flags }) => flags) ?? [];
    expect(eventsListFlags).toEqual(expect.arrayContaining([
      '--call-at-gte <value>',
      '--call-at-lte <value>',
      '--transcript-published-at-gte <value>',
      '--transcript-published-at-lte <value>',
    ]));
  });
  for (const name of ['data-cli-reference.snapshot.json', 'data-plugin-identity.snapshot.json']) {
    it(`checks ${name} source hashes and payload fingerprint offline`, () => {
      const artifact = JSON.parse(readFileSync(resolve(ROOT, 'reference', name), 'utf8'));
      for (const [file, hash] of Object.entries(artifact.provenance.sourceHashes))
        expect(sha256(file), file).toBe(hash);
      const { revision, fingerprint, ...provenance } = artifact.provenance;
      expect(revision).toMatch(/^[a-f0-9]{40}$/u);
      const digest = createHash('sha256')
        .update(JSON.stringify({ ...artifact, provenance }))
        .digest('hex');
      expect(digest).toBe(fingerprint);
    });
  }
});
