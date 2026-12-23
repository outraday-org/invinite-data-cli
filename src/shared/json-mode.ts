import { getSetting } from '../config/config-manager.js';

/**
 * The machine channel of one invocation. `json`: exactly one compact JSON object on stdout, a failure included.
 * `jsonl`: one typed record per row, then exactly one terminal record. `undefined`: people's output and the row formats
 * (`--output jsonl|csv`, `--jq`), whose errors are on stderr only.
 */
export type MachineMode = 'json' | 'jsonl';

/** What a cut walk holds: the rows and the cursor of `--json`, the counts and the cursor of `--jsonl`. */
export interface PartialState {
  /** Rows written or held so far: 0 = the failure is an `error`, not a `partial`. */
  written: number;
  /** The members of the final object (`--json`) or terminal record (`--jsonl`) beside `ok` and `error`. */
  members: Record<string, unknown>;
}

let mode: MachineMode | undefined;
let resolved = false;
let finished = false;
let muted = false;
let partial: (() => PartialState) | undefined;
let writeInFlight: string | undefined;

/** Sets the mode of the command that starts now (the program's `preAction` hook) and forgets the previous one's state. */
export function setMachineMode(next: MachineMode | undefined): void {
  mode = next;
  resolved = true;
  finished = false;
  partial = undefined;
}

/** Back to "no command has started" (tests run many commands in one process). */
export function resetMachineMode(): void {
  setMachineMode(undefined);
  resolved = false;
}

const configuredMode = (): MachineMode | undefined => {
  try {
    return getSetting('output').value === 'json' ? 'json' : undefined;
  } catch {
    return undefined; // an unreadable config file is its own error, reported by the command that reads it
  }
};

/** The mode a command line asks for before commander accepted it (a parse error has no parsed options to read). */
export function machineModeOf(argv: readonly string[]): MachineMode | undefined {
  const end = argv.indexOf('--');
  const words = end < 0 ? argv : argv.slice(0, end);
  const has = (flag: string) => words.some(word => word === flag || word.startsWith(`${flag}=`));
  if (has('--jq')) return undefined;
  if (has('--json')) return 'json';
  if (has('--jsonl')) return 'jsonl';
  const at = words.findIndex(word => word === '--output' || word.startsWith('--output='));
  if (at >= 0) return (words[at]?.split('=')[1] ?? words[at + 1]) === 'json' ? 'json' : undefined;
  return has('--plain') ? undefined : configuredMode();
}

export const machineMode = (): MachineMode | undefined => (resolved ? mode : machineModeOf(process.argv.slice(2)));

/** One line on stdout; nothing once an interrupt is ending the process. */
export function writeLine(text: string): void {
  if (!muted) console.log(text);
}

export const writeRecord = (record: Record<string, unknown>): void => writeLine(JSON.stringify(record));

/** The one object of `--json` / the terminal record of `--jsonl`: a second one is never written. */
export function writeFinal(record: Record<string, unknown>): void {
  if (finished) return;
  finished = true;
  writeRecord(record);
}

export const finalWritten = (): boolean => finished;

/** While a walk runs: what it holds, for the record a failure or an interrupt writes. Returns the unregister function. */
export function holdPartial(state: () => PartialState): () => void {
  partial = state;
  return () => { partial = undefined; };
}

export const partialState = (): PartialState | undefined => partial?.();

/** The write whose answer has not arrived yet (`POST /v1/alerts`): interrupted, its outcome is unknown. */
export function setWriteInFlight(request: string | undefined): void {
  writeInFlight = request;
}

export const pendingWrite = (): string | undefined => writeInFlight;

const drain = (stream: NodeJS.WriteStream): Promise<void> =>
  new Promise(resolve => {
    if (stream.writableLength === 0 || stream.destroyed) {
      resolve();
      return;
    }
    const done = () => {
      stream.removeListener('error', done);
      resolve();
    };
    stream.once('error', done);
    stream.write('', done);
  });

/** Whether stdout or stderr still holds bytes a pipe has not taken: `process.exit` would drop them. */
export const outputPending = (): boolean => process.stdout.writableLength > 0 || process.stderr.writableLength > 0;

/** Resolves once everything written so far has left the process. */
export async function flushOutput(): Promise<void> {
  await Promise.all([drain(process.stdout), drain(process.stderr)]);
}

export const outputMuted = (): boolean => muted;

/** From here on nothing more is written to stdout (the interrupt record was the last line). */
export function muteOutput(): void {
  muted = true;
}
