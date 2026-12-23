#!/usr/bin/env node
import { CommanderError } from 'commander';
import { createProgram } from '../src/cli.js';
import { EXIT, exitCodeOfCommanderError, failWith, usageErrorOf, writeFailure } from '../src/shared/errors.js';
import { flushOutput } from '../src/shared/json-mode.js';
import { installSignalExit } from '../src/shared/signals.js';

// Ctrl-C / SIGTERM exit 130 / 143 in every command, after the cleanups a command registered (onInterrupt).
installSignalExit();
// The reader went away (`invd … --all | head`): stop at once, so that no further page is asked for and billed.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(EXIT.partial);
  throw error;
});
try {
  await createProgram().parseAsync();
} catch (error) {
  // `exitOverride` turns commander's own exits into errors: help / version keep their code, a usage error is 2. Its
  // text is on stderr already; a script gets the same refusal on the machine channel.
  if (error instanceof CommanderError) {
    const code = exitCodeOfCommanderError(error);
    if (code !== EXIT.ok) writeFailure(usageErrorOf(error));
    await flushOutput();
    process.exit(code);
  }
  await failWith(error);
}
