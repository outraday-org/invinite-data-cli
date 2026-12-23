import { createInterface } from 'node:readline/promises';
import { UsageError } from './errors.js';
import { handleInterrupt } from './signals.js';

interface PromptFlags {
  yes?: boolean;
  input?: boolean;
}

/** A person can answer: the question is written to stderr and read from stdin, so both must be the terminal. */
const canAsk = (flags: PromptFlags): boolean =>
  flags.input !== false && process.stdin.isTTY === true && process.stderr.isTTY === true;

/** One `(y/N)` question; anything but y / yes, and a closed terminal, is a no. */
async function ask(question: string): Promise<void> {
  // On stderr: stdout is the command's data, also when only stdin and stderr are the terminal (`invd … | jq`).
  const reader = createInterface({ input: process.stdin, output: process.stderr });
  reader.once('SIGINT', () => handleInterrupt('SIGINT')); // a terminal in raw mode reads Ctrl-C as a key
  const closed = new Promise<string>(resolve => { reader.once('close', () => resolve('')); });
  let reply: string;
  try {
    reply = await Promise.race([reader.question(`${question} (y/N) `), closed]);
  } finally {
    reader.close();
  }
  if (!/^y(es)?$/i.test(reply.trim())) throw new UsageError('Cancelled; nothing was sent.', { code: 'approval_declined', action: 'stop' });
}

/**
 * Runs an Enquirer choice (`plugin`, `agent-setup`), drawn on stderr. Its Ctrl-C ends like every interrupt: Enquirer
 * 2.4 rejects, and on Node 24 also throws from its closed readline.
 */
export async function choose<T>(prompt: () => Promise<T>): Promise<T> {
  const onThrow = (error: NodeJS.ErrnoException) => {
    if (error.code === 'ERR_USE_AFTER_CLOSE') handleInterrupt('SIGINT');
    else throw error;
  };
  process.once('uncaughtException', onThrow);
  try {
    return await prompt();
  } catch (error) {
    if (error instanceof Error) throw error;
    handleInterrupt('SIGINT');
    throw new UsageError('Cancelled.', { code: 'approval_declined', action: 'stop' });
  } finally {
    process.removeListener('uncaughtException', onThrow);
  }
}

/**
 * Asks before something costly. `--yes` answers for the person; `--no-input` (or no terminal, e.g. CI) refuses with
 * exit 2 instead of waiting for an answer nobody can give.
 */
export async function confirmCost(question: string, flags: PromptFlags): Promise<void> {
  if (flags.yes) return;
  if (!canAsk(flags)) {
    throw new UsageError(`${question} Pass --yes to go ahead without a prompt.`, {
      code: 'approval_required', action: 'ask', remedy: 'Pass --yes to accept the cost.',
    });
  }
  await ask(question);
}

/**
 * Asks before something that cannot be undone or reaches a third party (`src/shared/consent.ts`). Only a person at a
 * terminal can say yes: `--yes`, a pipe and `--no-input` never do.
 */
export async function confirmInPerson(effect: string, flags: PromptFlags): Promise<void> {
  if (!canAsk(flags)) {
    throw new UsageError(`${effect} A person has to confirm this in a terminal${flags.yes ? '; --yes does not' : ''}.`, {
      code: 'approval_required', action: 'ask',
      remedy: 'Run the command in a terminal without --no-input and answer the question. Preview it with --dry-run.',
    });
  }
  await ask(`${effect} Continue?`);
}

/** Reads all of stdin as text (`--body-file -`, `auth login --with-token`). */
export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}
