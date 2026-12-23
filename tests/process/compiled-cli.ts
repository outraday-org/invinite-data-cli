import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export interface Outcome {
  code: number | null;
  stdout: string;
  stderr: string;
}

/**
 * The CLI as it ships: compiled by the same `tsc` as `pnpm build`, run with plain `node`. A copy of its own (below
 * `node_modules`, so its imports resolve), because `pnpm test` runs before `pnpm build` and a leftover `dist/` could be
 * an older version. Every process gets a new home, config directory and working directory: no test reads the person's
 * config, keychain key, `./.env` or `./.invd.toml`.
 */
export class CompiledCli {
  private readonly out: string;
  private readonly homes: string[] = [];

  constructor() {
    const cache = join(ROOT, 'node_modules', '.cache');
    mkdirSync(cache, { recursive: true });
    this.out = mkdtempSync(join(cache, 'invd-process-'));
    execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', ROOT, '--outDir', join(this.out, 'dist'), '--declaration', 'false', '--sourceMap', 'false']);
    mkdirSync(join(this.out, 'dist/src/generated'), { recursive: true });
    copyFileSync(join(ROOT, 'src/generated/cli-manifest.json'), join(this.out, 'dist/src/generated/cli-manifest.json'));
    copyFileSync(join(ROOT, 'package.json'), join(this.out, 'package.json'));
  }

  get entry(): string {
    return join(this.out, 'dist/bin/invd.js');
  }

  /** A clean environment: nothing of the caller's `INVD_*`, keys, proxies or Node options reaches the process. */
  sandbox(extra: Record<string, string> = {}): { env: Record<string, string>; cwd: string } {
    const home = mkdtempSync(join(tmpdir(), 'invd-process-home-'));
    this.homes.push(home);
    const cwd = join(home, 'work');
    mkdirSync(cwd);
    return {
      cwd,
      env: {
        PATH: process.env.PATH ?? '', TERM: 'xterm-256color', HOME: home, USERPROFILE: home,
        XDG_CONFIG_HOME: join(home, 'xdg'), INVD_CONFIG_DIR: join(home, 'config'),
        APPDATA: join(home, 'appdata'), LOCALAPPDATA: join(home, 'localappdata'),
        INVD_NO_UPDATE_NOTIFIER: '1', ...extra,
      },
    };
  }

  start(args: readonly string[], sandbox = this.sandbox()): { child: ChildProcess; done: Promise<Outcome> } {
    const child = spawn(process.execPath, [this.entry, ...args], { ...sandbox, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    const done = new Promise<Outcome>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', code => resolve({ code, stdout, stderr }));
    });
    return { child, done };
  }

  run(args: readonly string[], sandbox?: { env: Record<string, string>; cwd: string }): Promise<Outcome> {
    return this.start(args, sandbox).done;
  }

  /** The same with a real terminal on the named streams (`tests/process/pty_run.py`). */
  terminal(
    args: readonly string[],
    options: { tty: ReadonlyArray<'stdin' | 'stdout' | 'stderr'>; answers?: Array<[string, string]>; sandbox?: { env: Record<string, string>; cwd: string } },
  ): Promise<Outcome & { terminal: string; timedOut: boolean }> {
    const sandbox = options.sandbox ?? this.sandbox();
    const spec = { argv: [process.execPath, this.entry, ...args], ...sandbox, tty: options.tty, answers: options.answers ?? [], timeout: 40 };
    return new Promise((resolve, reject) => {
      const child = spawn('python3', ['-I', join(ROOT, 'tests/process/pty_run.py'), JSON.stringify(spec)], { stdio: ['ignore', 'pipe', 'inherit'] });
      let text = '';
      child.stdout.on('data', (chunk: Buffer) => { text += chunk.toString(); });
      child.on('error', reject);
      child.on('close', () => {
        try {
          resolve(JSON.parse(text));
        } catch (error) {
          reject(error as Error);
        }
      });
    });
  }

  dispose(): void {
    for (const path of [this.out, ...this.homes]) rmSync(path, { recursive: true, force: true });
  }
}
