import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_FAILED_READS, pollDelayMs, waitClock, waitForJob } from '../../src/job-wait.js';
import { ApiError } from '../../src/shared/errors.js';
import { handleInterrupt } from '../../src/shared/signals.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const hint = (status: string) => `stopped at ${status}; resume with invd bulk export-status bx_1`;

describe('pollDelayMs', () => {
  it('starts at 2 s and doubles every 3 checks up to 60 s', () => {
    expect([0, 2, 3, 5, 6, 8, 9, 12, 15, 30].map(pollDelayMs)).toEqual([2_000, 2_000, 4_000, 4_000, 8_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
  });
});

describe('waitForJob', () => {
  it('reads until a terminal status and returns that answer', async () => {
    vi.spyOn(waitClock, 'sleep').mockResolvedValue();
    const read = vi.fn()
      .mockResolvedValueOnce({ status: 'running' })
      .mockResolvedValueOnce({ status: 'ready', row_count: 3 });
    expect(await waitForJob({ status: 'queued' }, { id: 'bx_1', read, resumeHint: hint })).toEqual({ status: 'ready', row_count: 3 });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('skips a 429 / 5xx / network-error read, but gives up after MAX_FAILED_READS in a row; another error ends the wait at once', async () => {
    vi.spyOn(waitClock, 'sleep').mockResolvedValue();
    const unavailable = new ApiError(503, 'Unavailable', 'down');
    const read = vi.fn().mockRejectedValueOnce(unavailable).mockResolvedValueOnce({ status: 'failed' });
    expect(await waitForJob({ status: 'queued' }, { id: 'bx_1', read, resumeHint: hint })).toEqual({ status: 'failed' });
    const always = vi.fn().mockRejectedValue(unavailable);
    await expect(waitForJob({ status: 'queued' }, { id: 'bx_1', read: always, resumeHint: hint })).rejects.toBe(unavailable);
    expect(always).toHaveBeenCalledTimes(MAX_FAILED_READS);
    const offline = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce({ status: 'ready' });
    expect(await waitForJob({ status: 'queued' }, { id: 'bx_1', read: offline, resumeHint: hint })).toEqual({ status: 'ready' });
    const notFound = new ApiError(404, 'Not found', 'gone', undefined, 'not_found');
    const once = vi.fn().mockRejectedValue(notFound);
    await expect(waitForJob({ status: 'queued' }, { id: 'bx_1', read: once, resumeHint: hint })).rejects.toBe(notFound);
    expect(once).toHaveBeenCalledTimes(1);
  });

  it('Ctrl-C prints the job id and how to resume before the interrupt exit', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line?: unknown) => { lines.push(String(line)); });
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    vi.spyOn(waitClock, 'sleep').mockImplementation(async () => { handleInterrupt('SIGINT'); });
    await expect(waitForJob({ status: 'running' }, { id: 'bx_1', read: vi.fn(), resumeHint: hint })).rejects.toThrow('exit 130');
    expect(lines).toEqual([hint('running')]);
  });
});
