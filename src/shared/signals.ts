import { resumeSuffix, writeFailure } from './errors.js';
import { flushOutput, machineMode, muteOutput, outputPending, pendingWrite } from './json-mode.js';
import { stopSpinners } from './spinner.js';

/** Exit codes of the signals that stop a command (128 + signal number, as a shell reports them). */
export const ABORT_SIGNALS = { SIGINT: 130, SIGTERM: 143 } as const;

export type AbortSignalName = keyof typeof ABORT_SIGNALS;

/** A synchronous cleanup run before the exit (remove a `.part` file, print a resume cursor, close a server). */
export type InterruptCleanup = (signal: AbortSignalName) => void;

const cleanups: InterruptCleanup[] = [];
let installed = false;
let leaving = false;

/** How long an interrupted command waits for a slow reader to take what was already written. */
const INTERRUPT_FLUSH_MS = 2_000;

/** The interrupt on the machine channel; a write without its answer has an unknown outcome and is never sent again. */
function reportInterrupt(signal: AbortSignalName): void {
  const write = pendingWrite();
  if (write) console.error(`${write} was sent and its result is not known. Read the resource back before you send it again.`);
  if (machineMode() === undefined) return;
  writeFailure(undefined, {
    title: write ? 'Outcome unknown' : 'Interrupted',
    detail: write ? `Stopped by ${signal} after ${write} was sent; its result is not known.` : `Stopped by ${signal}.`,
    code: write ? 'outcome_unknown' : 'interrupted',
    retryable: false,
    action: write ? 'discover' : 'stop',
    ...(write ? { remedy: 'Read the resource back before you send the request again.' } : {}),
    origin: 'cli',
    exit_code: ABORT_SIGNALS[signal],
  });
}

/**
 * Stops the spinners, runs the registered cleanups (newest first), writes the machine record, then exits 130 / 143. A
 * second signal, or a reader that takes nothing for 2 s, ends the process at once.
 */
export function handleInterrupt(signal: AbortSignalName): void {
  if (leaving) {
    process.exit(ABORT_SIGNALS[signal]);
    return;
  }
  stopSpinners();
  for (const cleanup of [...cleanups].reverse()) {
    try {
      cleanup(signal);
    } catch {
      // one failing cleanup must not keep the others (or the exit) from running
    }
  }
  reportInterrupt(signal);
  if (!outputPending()) {
    process.exit(ABORT_SIGNALS[signal]);
    return;
  }
  leaving = true;
  muteOutput();
  const leave = () => process.exit(ABORT_SIGNALS[signal]);
  setTimeout(leave, INTERRUPT_FLUSH_MS);
  void flushOutput().then(leave);
}

/**
 * Installs the one SIGINT / SIGTERM handler of the process (idempotent): every command, interrupted, exits 130 / 143
 * (C1). `bin/invd.ts` calls it before parsing; `onInterrupt` calls it too, so a registered cleanup always runs.
 */
export function installSignalExit(): void {
  if (installed) return;
  installed = true;
  for (const signal of Object.keys(ABORT_SIGNALS) as AbortSignalName[]) process.on(signal, handleInterrupt);
}

/** Registers `cleanup` for an interrupt; the returned function unregisters it (call it in a `finally`). */
export function onInterrupt(cleanup: InterruptCleanup): () => void {
  installSignalExit();
  cleanups.push(cleanup);
  return () => {
    const index = cleanups.lastIndexOf(cleanup);
    if (index >= 0) cleanups.splice(index, 1);
  };
}

/**
 * While a walk runs, Ctrl-C / SIGTERM print `Stopped after N row(s) — resume with --cursor X` (when rows were written
 * and a cursor is known) before the interrupt exit 130 / 143. Returns the unregister function.
 */
export function resumeOnInterrupt(progress: () => { written: number; cursor?: string; snapshot?: string }): () => void {
  return onInterrupt(() => {
    const { written, cursor, snapshot } = progress();
    if (cursor) console.error(`Stopped after ${written} row(s)${resumeSuffix(cursor, snapshot)}`);
  });
}
