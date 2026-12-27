import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../../src/cli.js';
import { bundledConnector, mcpConfigPath, mergeClaudeMcp, mergeCodexMcp } from '../../../src/commands/agent-setup.js';
import { apiPathOf, apiRequestFrom } from '../../../src/commands/api.js';
import { completionScript, completionTable } from '../../../src/commands/completion.js';
import { isNewer, updateCheckEnabled } from '../../../src/update-notifier.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('invd api', () => {
  let out: string[];
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    process.env.INVD_API_KEY = 'k';
    process.env.INVD_BASE_URL = 'https://api.example.com';
    out = [];
    vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { out.push(String(line ?? '')); });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.INVD_API_KEY;
    delete process.env.INVD_BASE_URL;
  });

  it('method optional (GET), the path query kept, -F typed on GET into the query and into the body otherwise', async () => {
    expect(await apiRequestFrom('/v1/filings?company=AAPL', undefined, { field: ['limit=5'] }))
      .toEqual({ path: '/v1/filings', method: 'GET', query: { company: ['AAPL'], limit: ['5'] } });
    expect(await apiRequestFrom('post', '/v1/webhooks', { field: ['active=true', 'n=3'], rawField: ['url=https://x'], header: ['Idempotency-Key: k1'] }))
      .toEqual({ path: '/v1/webhooks', method: 'POST', query: {}, headers: { 'Idempotency-Key': 'k1' }, body: { active: true, n: 3, url: 'https://x' } });
    await expect(apiRequestFrom('FETCH', '/v1/x', {})).rejects.toThrow('not an HTTP method');
    await expect(apiRequestFrom('GET', undefined as unknown as string, {})).rejects.toThrow();
  });

  it('an absolute URL is followed only on the API origin; another host is refused before any request (the key)', async () => {
    expect(apiPathOf('https://api.example.com/v1/companies/AAPL?x=1', 'https://api.example.com')).toBe('/v1/companies/AAPL?x=1');
    expect(apiPathOf('https://h.test/api/v1/me', 'https://h.test/api')).toBe('/v1/me');
    expect(apiPathOf('v1/me', 'https://api.example.com')).toBe('/v1/me');
    for (const foreign of ['https://evil.test/v1/me', '//evil.test/v1/me', 'http://api.example.com/v1/me', 'file:///etc/passwd']) {
      expect(() => apiPathOf(foreign, 'https://api.example.com'), foreign).toThrow('invd api only calls https://api.example.com');
    }
    await expect(createProgram().parseAsync(['node', 'invd', 'api', 'GET', 'https://evil.test/v1/me'])).rejects.toThrow('exit 2');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('invd api GET /v1/filings?company=AAPL --paginate --jq .data[].accession streams accessions across pages', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ data: [{ accession: 'a1' }, { accession: 'a2' }], has_more: true, next_cursor: 'c2', meta: {} }))
      .mockResolvedValueOnce(json({ data: [{ accession: 'a3' }], has_more: false, next_cursor: null, meta: {} }));
    await createProgram().parseAsync(['node', 'invd', 'api', 'GET', '/v1/filings?company=AAPL', '--paginate', '--jq', '.data[].accession']);
    expect(out).toEqual(['a1\na2', 'a3']);
    expect(String(vi.mocked(fetch).mock.calls[1]?.[0])).toBe('https://api.example.com/v1/filings?company=AAPL&cursor=c2');
  });

  it('keeps identifiers: a query value as typed, leading zeros and long digits in a body as text', async () => {
    expect(await apiRequestFrom('/v1/filings', undefined, { field: ['cik=0000320193', 'since=null'] }))
      .toMatchObject({ query: { cik: ['0000320193'], since: ['null'] } });
    expect(await apiRequestFrom('POST', '/v1/x', { field: ['cik=0000320193', 'id=12345678901234567890', 'n=-3', 'price=1.25', 'zero=0', 'exact=0.12345678901234567890'] }))
      .toMatchObject({ body: { cik: '0000320193', id: '12345678901234567890', n: -3, price: 1.25, zero: 0, exact: '0.12345678901234567890' } });
  });

  it('a page walk never repeats a write, and streams records only over pages', async () => {
    for (const args of [['POST', '/v1/alerts', '--paginate'], ['/v1/filings', '--jsonl'], ['/v1/filings', '--max-pages', '2'], ['/v1/filings', '--paginate', '--max-pages', '0'], ['/v1/filings', '--paginate', '--jsonl', '--jq', '.data']]) {
      await expect(createProgram().parseAsync(['node', 'invd', 'api', ...args]), args.join(' ')).rejects.toThrow('exit 2');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves the API tier and exposes trial eligibility for a prepaid-accessible search', async () => {
    await createProgram().parseAsync(['node', 'invd', 'api', '/v1/search/news', '--dry-run', '--json']);
    expect(JSON.parse(out.join('\n'))).toMatchObject({ operation: 'searchNews', credits: 2, free_trial: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('--dry-run sends nothing and names the operation and its cost; no flag confirms a DELETE', async () => {
    await createProgram().parseAsync(['node', 'invd', 'api', '/v1/companies/AAPL', '--dry-run']);
    expect(out.join('\n')).toContain('GET https://api.example.com/v1/companies/AAPL\ngetCompany (plan: all plans, Free trial and existing prepaid accounts)');
    await expect(createProgram().parseAsync(['node', 'invd', 'api', 'DELETE', '/v1/webhooks/whk_1'])).rejects.toThrow('exit 2');
    await expect(createProgram().parseAsync(['node', 'invd', 'api', 'DELETE', '/v1/webhooks/whk_1', '--yes'])).rejects.toThrow('exit 2');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('invd completion', () => {
  it('the table holds every command path with its subcommands and flags', () => {
    const table = completionTable(createProgram());
    expect(table.get('')).toEqual(expect.arrayContaining(['financials', 'events', 'api', 'auth', '--version']));
    expect(table.get('events')).toEqual(expect.arrayContaining(['transcript', 'list', 'qa']));
    expect(table.get('financials')).toEqual(expect.arrayContaining(['--basis', '--view', '--statement', '--json']));
  });

  it('bash / zsh / fish scripts carry the commands and the spec paths after invd api', () => {
    const program = createProgram();
    const bash = completionScript('bash', program, ['/v1/filings', '/v1/companies/{company}']);
    expect(bash).toContain('complete -o default -F _invd invd');
    expect(bash).toContain("'/v1/filings /v1/companies/{company}'");
    expect(completionScript('zsh', program, [])).toContain('bashcompinit');
    const fish = completionScript('fish', program, ['/v1/filings']);
    expect(fish).toContain("complete -c invd -f -a '(__invd_complete)'");
    expect(fish).toContain("'/v1/filings'");
    expect(() => completionScript('tcsh', program, [])).toThrow('Unknown shell tcsh');
  });
});

describe('invd agent-setup', () => {
  const connector = { name: 'invinite-financial-data', url: 'https://api.data.invinite.com/mcp' };

  it('reads the plugin connector', () => {
    expect(bundledConnector()).toEqual(connector);
  });

  it('merges the connector into Claude Code JSON, keeping every other key and server', () => {
    const merged = JSON.parse(mergeClaudeMcp(JSON.stringify({ theme: 'dark', mcpServers: { other: { url: 'x' } } }), connector));
    expect(merged).toEqual({ theme: 'dark', mcpServers: { other: { url: 'x' }, 'invinite-financial-data': { type: 'http', url: connector.url } } });
    expect(JSON.parse(mergeClaudeMcp(undefined, connector)).mcpServers['invinite-financial-data'].url).toBe(connector.url);
    expect(() => mergeClaudeMcp('[1]', connector)).toThrow('not a JSON object');
  });

  it('adds (or replaces) the Codex [mcp_servers.<name>] table', () => {
    const current = 'model = "o4"\n\n[mcp_servers.invinite-financial-data]\nurl = "https://old"\n\n[profiles.x]\na = 1\n';
    const merged = mergeCodexMcp(current, connector);
    expect(merged).toContain('model = "o4"');
    expect(merged).toContain('[profiles.x]');
    expect(merged.match(/\[mcp_servers\.invinite-financial-data\]/g)).toHaveLength(1);
    expect(merged).toContain(`url = "${connector.url}"`);
    expect(mergeCodexMcp(undefined, connector)).toBe(`[mcp_servers.invinite-financial-data]\nurl = "${connector.url}"\n`);
  });

  it('knows where each runtime reads its MCP servers', () => {
    expect(mcpConfigPath('claude', 'local', '/p', '/h')).toBe('/p/.mcp.json');
    expect(mcpConfigPath('claude', 'global', '/p', '/h')).toBe('/h/.claude.json');
    expect(mcpConfigPath('codex', 'global', '/p', '/h')).toBe('/h/.codex/config.toml');
  });

  it('--dry-run writes nothing', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'invd-agent-'));
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    const lines: string[] = [];
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation((line?: unknown) => { lines.push(String(line ?? '')); });
    writeFileSync(join(cwd, 'keep.txt'), '');
    await createProgram().parseAsync(['node', 'invd', 'agent-setup', '--claude', '--local', '--dry-run']);
    expect(lines.join('\n')).toContain('would write MCP invinite-financial-data');
    expect(stdout).not.toHaveBeenCalled();
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(cwd)).toEqual(['keep.txt']);
    vi.restoreAllMocks();
  });

  it('writes the connector and the same skill folders as invd plugin install (Claude and Codex)', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'invd-agent-'));
    try {
      vi.spyOn(process, 'cwd').mockReturnValue(cwd);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await createProgram().parseAsync(['node', 'invd', 'agent-setup', '--all', '--local']);
      const { existsSync } = await import('node:fs');
      const { installedPaths } = await import('../../../src/commands/plugin.js');
      expect(existsSync(join(cwd, '.mcp.json'))).toBe(true);
      expect(existsSync(join(cwd, '.codex/config.toml'))).toBe(true);
      for (const [runtime, dir] of [['claude', '.claude'], ['codex', '.codex']] as const) {
        const paths = installedPaths(runtime);
        expect(paths).toContain('skills/invinite-financial-data/references/ownership.md');
        expect(paths).toContain('skills/invinite-data-cli/references/commands.md');
        for (const file of paths) expect(existsSync(join(cwd, dir, file)), `${dir}/${file}`).toBe(true);
      }
    } finally {
      vi.restoreAllMocks();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('--no-input on the hand-written prompts', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [['plugin', 'install', '--no-input'], ['--claude', '--all', '--global', '--local']],
    [['plugin', 'uninstall', '--claude', '--no-input'], ['--global', '--local']],
    [['agent-setup', '--no-input'], ['--claude', '--codex', '--all', '--global', '--local']],
  ])('invd %j exits 2 and names the flags that answer it', async (args, flags) => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line?: unknown) => { errors.push(String(line ?? '')); });
    await expect(createProgram().parseAsync(['node', 'invd', ...args])).rejects.toThrow('exit 2');
    for (const flag of flags) expect(errors.join('\n')).toContain(flag);
    expect(errors.join('\n')).toContain('under --no-input');
  });
});

describe('update notifier', () => {
  it('never in CI, under tests, without a terminal, or when switched off', () => {
    expect(updateCheckEnabled({}, true)).toBe(true);
    expect(updateCheckEnabled({ CI: 'true' }, true)).toBe(false);
    expect(updateCheckEnabled({ INVD_NO_UPDATE_NOTIFIER: '1' }, true)).toBe(false);
    expect(updateCheckEnabled({ VITEST: 'true' }, true)).toBe(false);
    expect(updateCheckEnabled({}, false)).toBe(false);
  });

  it('compares plain versions', () => {
    expect(isNewer('4.0.1', '4.0.0')).toBe(true);
    expect(isNewer('4.0.0', '4.0.0')).toBe(false);
    expect(isNewer('3.9.9', '4.0.0')).toBe(false);
    expect(isNewer('4.1.0-beta.1', '4.0.0')).toBe(false);
  });
});
