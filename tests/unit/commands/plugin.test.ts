import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  installedPaths,
  LEGACY_PATHS,
  pluginSkillFiles,
  RETIRED_SKILLS,
  RUNTIMES,
  uninstallRuntime,
  VENDORED_SKILL_FOOTER,
  type Runtime,
} from '../../../src/commands/plugin.js';

const SOURCE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../claude-plugin');

/** The three skill folders the plugin ships: two vendored from invinite-data-api + the CLI skill. */
const SKILLS = ['alert-setup', 'analyze-filing', 'invinite-data-cli'];

const SKILL_FILES = pluginSkillFiles(SOURCE_DIR);

const EXPECTED: Record<Runtime, string[]> = {
  claude: [...SKILL_FILES, 'agents/invinite-data.md'].sort(),
  opencode: ['agents/invinite-data.md', 'command/invinite-data-cli.md'],
  codex: SKILL_FILES,
  copilot: SKILL_FILES,
};

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter(rel => fs.statSync(path.join(dir, rel)).isFile())
    .map(rel => rel.split(path.sep).join('/'))
    .sort();
}

const read = (file: string) => fs.readFileSync(file, 'utf-8');

describe('plugin install / uninstall', () => {
  let target: string;

  beforeEach(() => {
    target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'invd-plugin-')), 'runtime');
  });

  afterEach(() => {
    fs.rmSync(path.dirname(target), { recursive: true, force: true });
  });

  it('ships the three skill folders with their references and no commands', () => {
    expect([...new Set(SKILL_FILES.map(file => file.split('/')[1]))]).toEqual(SKILLS);
    expect(SKILL_FILES).toContain('skills/invinite-data-cli/references/commands.md');
    expect(fs.existsSync(path.join(SOURCE_DIR, 'commands'))).toBe(false);
  });

  for (const runtime of Object.keys(EXPECTED) as Runtime[]) {
    it(`${runtime}: installs exactly its files and uninstall removes them`, () => {
      RUNTIMES[runtime].install(SOURCE_DIR, target);
      expect(filesUnder(target)).toEqual(EXPECTED[runtime]);
      expect([...installedPaths(runtime, SOURCE_DIR)].sort()).toEqual(EXPECTED[runtime]);

      expect(uninstallRuntime(runtime, target, SOURCE_DIR)).toBe(EXPECTED[runtime].length);
      expect(filesUnder(target)).toEqual([]);
      // Empty folders are pruned below the runtime's directory only: the directory itself (~/.claude, …) stays.
      expect(fs.readdirSync(target)).toEqual([]);
    });
  }

  it('claude copies every skill file and the agent unchanged', () => {
    RUNTIMES.claude.install(SOURCE_DIR, target);
    for (const file of [...SKILL_FILES, 'agents/invinite-data.md'])
      expect(read(path.join(target, file)), file).toBe(read(path.join(SOURCE_DIR, file)));
  });

  for (const runtime of ['codex', 'copilot'] as const) {
    it(`${runtime} keeps name + description only: the CLI skill loses allowed-tools, the vendored skills stay byte-equal`, () => {
      RUNTIMES[runtime].install(SOURCE_DIR, target);
      const cli = read(path.join(target, 'skills/invinite-data-cli/SKILL.md'));
      expect(cli).toMatch(/^---\nname: invinite-data-cli\ndescription: .+\n---\n/);
      expect(cli).not.toContain('allowed-tools');
      for (const file of SKILL_FILES.filter(candidate => !candidate.startsWith('skills/invinite-data-cli/')))
        expect(read(path.join(target, file)), file).toBe(read(path.join(SOURCE_DIR, file)));
    });
  }

  it('opencode flattens the CLI skill into one command with the command reference appended', () => {
    RUNTIMES.opencode.install(SOURCE_DIR, target);
    const command = read(path.join(target, 'command/invinite-data-cli.md'));
    expect(command).toMatch(/^---\ndescription: .+\ntools: shell\(invd \*\)\n---\n/);
    expect(command).not.toContain('](references/commands.md)');
    expect(command).toContain('<!-- invd:commands:start -->');
  });

  it('opencode removes the earnings-call command of plugin 0.71.1 and keeps a command of your own', () => {
    const file = path.join(target, 'command/analyze-earnings-call.md');
    const write = (content: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    };
    const installed = 'old\n\nWithout a connected Invinite Data MCP server, use the `/invinite-data-cli` command: it maps every tool named here to an `invd` command.\n';

    write(installed);
    RUNTIMES.opencode.install(SOURCE_DIR, target);
    expect(filesUnder(target)).toEqual(EXPECTED.opencode);

    write(installed);
    expect(uninstallRuntime('opencode', target, SOURCE_DIR)).toBe(EXPECTED.opencode.length + 1);
    expect(filesUnder(target)).toEqual([]);

    write('mine');
    RUNTIMES.opencode.install(SOURCE_DIR, target);
    uninstallRuntime('opencode', target, SOURCE_DIR);
    expect(read(file)).toBe('mine');
  });

  it('never writes or deletes through a symlinked skill folder (a checkout\'s dev links, a dotfiles repo)', () => {
    const linked = path.join(path.dirname(target), 'linked-skill');
    fs.mkdirSync(linked);
    fs.writeFileSync(path.join(linked, 'SKILL.md'), 'the link target');
    fs.mkdirSync(path.join(target, 'skills'), { recursive: true });
    fs.symlinkSync(linked, path.join(target, 'skills/analyze-filing'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    RUNTIMES.claude.install(SOURCE_DIR, target);
    expect(read(path.join(linked, 'SKILL.md'))).toBe('the link target');
    expect(errors.mock.calls.join('\n')).toContain('skills/analyze-filing');

    const removed = uninstallRuntime('claude', target, SOURCE_DIR);
    expect(read(path.join(linked, 'SKILL.md'))).toBe('the link target');
    expect(removed).toBe(EXPECTED.claude.filter(file => !file.startsWith('skills/analyze-filing/')).length);
    errors.mockRestore();
  });

  for (const runtime of ['claude', 'codex', 'copilot'] as const) {
    it(`${runtime}: install and uninstall remove what plugin 0.21.0 wrote, and only that`, () => {
      for (const legacy of LEGACY_PATHS[runtime]) {
        fs.mkdirSync(path.dirname(path.join(target, legacy)), { recursive: true });
        fs.writeFileSync(path.join(target, legacy), 'old');
      }
      const keep = path.join(target, runtime === 'claude' ? 'commands/my-own.md' : 'skills/my-own/SKILL.md');
      fs.mkdirSync(path.dirname(keep), { recursive: true });
      fs.writeFileSync(keep, 'mine');

      RUNTIMES[runtime].install(SOURCE_DIR, target);
      for (const legacy of LEGACY_PATHS[runtime]) expect(fs.existsSync(path.join(target, legacy)), legacy).toBe(false);
      expect(fs.existsSync(path.join(target, 'skills/invinite-financial-research'))).toBe(false);

      for (const legacy of LEGACY_PATHS[runtime]) {
        fs.mkdirSync(path.dirname(path.join(target, legacy)), { recursive: true });
        fs.writeFileSync(path.join(target, legacy), 'old');
      }
      uninstallRuntime(runtime, target, SOURCE_DIR);
      expect(filesUnder(target)).toEqual([path.relative(target, keep).split(path.sep).join('/')]);
    });
  }

  for (const runtime of ['claude', 'codex', 'copilot'] as const) {
    it(`${runtime}: removes the vendored copies of the retired skills and keeps a skill of your own`, () => {
      const write = (rel: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
        fs.writeFileSync(path.join(target, rel), content);
      };
      const retired = Object.entries(RETIRED_SKILLS).filter(([skill]) => skill !== 'compare-companies');
      for (const [skill, references] of retired) {
        write(`skills/${skill}/SKILL.md`, `old\n\n${VENDORED_SKILL_FOOTER}\n`);
        for (const name of references) write(`skills/${skill}/references/${name}.md`, 'old');
      }
      write('skills/compare-companies/SKILL.md', 'mine');

      RUNTIMES[runtime].install(SOURCE_DIR, target);
      expect(filesUnder(target)).toEqual([...EXPECTED[runtime], 'skills/compare-companies/SKILL.md'].sort());

      for (const [skill] of retired) write(`skills/${skill}/SKILL.md`, VENDORED_SKILL_FOOTER);
      uninstallRuntime(runtime, target, SOURCE_DIR);
      expect(filesUnder(target)).toEqual(['skills/compare-companies/SKILL.md']);
    });
  }
});
