import { describe, it, expect } from 'vitest';
import type { Command } from 'commander';
import { createProgram, loadManifest } from '../../src/cli.js';
import { HAND_WRITTEN_COMMANDS } from '../../src/hand-written-commands.js';

/**
 * Every leaf of the command tree as `group action` (a group with no subcommand is its own leaf). A group that takes
 * arguments runs on its own beside its subcommands (`invd financials` and `invd financials debt-schedules`): both.
 */
function leaves(command: Command, prefix: string[] = []): string[] {
  return command.commands.flatMap(child => {
    const path = [...prefix, child.name()];
    if (child.commands.length === 0) return [path.join(' ')];
    return [...(child.registeredArguments.length > 0 ? [path.join(' ')] : []), ...leaves(child, path)];
  });
}

const operationNames = () => loadManifest().operations.map(operation => `${operation.group} ${operation.action}`.trim());
const rosterNames: string[] = HAND_WRITTEN_COMMANDS.map(entry => entry.command);

/** A leaf is covered by a roster entry naming it or naming its top-level group. */
const rosterCovers = (leaf: string) => rosterNames.some(name => leaf === name || leaf.startsWith(`${name} `));

/** The leaves the hand-written roster does not account for, given a program and the manifest's operations. */
function strayCommands(program: Command, operations: readonly string[]): string[] {
  const generated = new Set(operations);
  return leaves(program).filter(leaf => !generated.has(leaf) && !rosterCovers(leaf));
}

describe('the hand-written roster', () => {
  it('every command is a manifest operation or rostered', () => {
    expect(strayCommands(createProgram(), operationNames())).toEqual([]);
  });

  it('every roster entry registers a command (no stale entry)', () => {
    const tree = leaves(createProgram());
    for (const name of rosterNames) {
      expect(tree.some(leaf => leaf === name || leaf.startsWith(`${name} `)), name).toBe(true);
    }
  });

  it('no roster entry is also a manifest operation, and every entry gives its reason', () => {
    const operations = operationNames();
    for (const entry of HAND_WRITTEN_COMMANDS) {
      expect(operations.filter(name => name === entry.command || name.startsWith(`${entry.command} `)), entry.command)
        .toEqual([]);
      expect(entry.reason.length, entry.command).toBeGreaterThan(0);
    }
  });

  it('generates the insider-position and the insider-profile commands inside the historical group', () => {
    const commands = loadManifest().operations.filter(operation => operation.group === 'insider-trades');
    expect(commands.map(operation => operation.action).sort()).toEqual([
      'changes', 'get', 'holdings', 'insider', 'insiders', 'list', 'performance', 'portfolio', 'position', 'position-observations', 'positions', 'summary',
    ]);
    const registered = createProgram().commands.find(command => command.name() === 'insider-trades')?.commands;
    expect(registered?.find(command => command.name() === 'positions')?.helpInformation()).toContain('--include-unresolved');
    expect(registered?.find(command => command.name() === 'position')?.helpInformation()).not.toContain('--snapshot');
    expect(registered?.find(command => command.name() === 'position-observations')?.helpInformation()).toContain('--all');
  });

  it('invd financials is one command over its six operations, with debt-schedules as its one subcommand', () => {
    const financials = loadManifest().operations.filter(operation => operation.group === 'financials');
    const selector = financials.filter(operation => operation.action === '');
    expect(selector).toHaveLength(6);
    expect(new Set(selector.map(operation => JSON.stringify(operation.select))).size).toBe(6);
    expect(financials.filter(operation => operation.action !== '').map(operation => [operation.action, operation.select])).toEqual([
      ['debt-schedules', undefined],
    ]);
    expect(leaves(createProgram()).filter(leaf => leaf.startsWith('financials'))).toEqual(['financials', 'financials debt-schedules']);
  });

  it('generates the xbrl group and catalog note-topics from x-cli', () => {
    const xbrl = loadManifest().operations.filter(operation => operation.group === 'xbrl');
    expect(xbrl.map(operation => operation.action).sort()).toEqual([
      'concepts', 'facts', 'note', 'note-diff', 'notes',
    ]);
    const catalog = loadManifest().operations.filter(operation => operation.group === 'catalog');
    expect(catalog.map(operation => operation.action)).toContain('note-topics');
  });

  it('generates the discovery group from x-cli', () => {
    const discovery = loadManifest().operations.filter(operation => operation.group === 'discovery');
    expect(discovery.map(operation => operation.action).sort()).toEqual(['evidence', 'filings', 'transcripts']);
  });

  it('the tree is the v2 groups plus the hand-written roster, no command twice', () => {
    const top = createProgram().commands.map(command => command.name()).sort();
    expect(top).toEqual([
      'agent-setup', 'alert-events', 'alert-templates', 'alert-users', 'alerts', 'api', 'auth', 'bulk', 'catalog', 'companies',
      'completion', 'config', 'discovery', 'dividends', 'documents', 'events', 'filers', 'filings', 'financials',
      'funds', 'guidance', 'holders', 'insider-trades', 'instruments', 'investor-documents', 'ipos', 'macro', 'market', 'me',
      'metrics', 'news', 'offerings', 'ownership', 'people', 'plugin', 'politicians', 'screen', 'script-versions', 'scripts', 'search', 'segments', 'splits', 'webhooks', 'xbrl',
    ]);
    const tree = leaves(createProgram());
    expect(new Set(tree).size).toBe(tree.length);
  });

  it('every manifest operation is registered exactly once', () => {
    const tree = leaves(createProgram());
    for (const name of operationNames()) {
      expect(tree.filter(leaf => leaf === name), name).toHaveLength(1);
    }
  });

  it('no option of any command claims -h (help) or -V (the root version); invd metrics cagr -h shows help', () => {
    const program = createProgram();
    const claims: string[] = [];
    const visit = (command: Command, path: string[]): void => {
      for (const option of command.options) {
        if (command === program && option.long === '--version') continue;
        if (option.short === '-h' || option.short === '-V') claims.push(`${[...path, option.flags].join(' ')}`);
      }
      command.commands.forEach(child => visit(child, [...path, child.name()]));
    };
    visit(program, ['invd']);
    expect(claims).toEqual([]);

    let help = '';
    const write = { writeOut: (chunk: string) => { help += chunk; } };
    program.configureOutput(write);
    const metrics = program.commands.find(command => command.name() === 'metrics');
    metrics?.commands.forEach(command => command.configureOutput(write));
    expect(() => program.parse(['node', 'invd', 'metrics', 'cagr', '-h'])).toThrow();
    expect(help).toContain('Usage: invd metrics cagr');
    expect(help).toContain('--horizon');
  });

  it('a stray hand-written command fails by name', () => {
    const program = createProgram();
    program.commands.find(command => command.name() === 'companies')?.command('summary');
    program.command('screener');
    expect(strayCommands(program, operationNames())).toEqual(['companies summary', 'screener']);
  });
});
