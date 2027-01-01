/**
 * The stderr notes for alerts that are not evaluated yet (`Alert.hold`, Data API 21.7): an alert on automatic support /
 * resistance zones waits while its instrument has too few closed bars. People only (`table` / `plain`); machine output
 * carries `hold` itself. A stored hold is current only while `status` is `active`. `hold: null` means "nothing known",
 * never "enough history", so it prints nothing.
 */
const LIST_ALERTS = 'listAlerts';
/** The operations that answer one alert a person waits on; a paused one (`pauseAlert`) waits for nothing. */
const ONE_ALERT: ReadonlySet<string> = new Set(['getAlert', 'createAlert', 'updateAlert', 'resumeAlert']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface Hold {
  reason: string;
  required?: number;
  available?: number;
}

function holdOf(alert: unknown): Hold | undefined {
  if (!isRecord(alert) || alert.status !== 'active' || !isRecord(alert.hold)) return undefined;
  const { reason, required_bars: required, available_bars: available } = alert.hold;
  if (typeof reason !== 'string') return undefined;
  return {
    reason,
    ...(typeof required === 'number' ? { required } : {}),
    ...(typeof available === 'number' ? { available } : {}),
  };
}

const words = (reason: string): string => reason.replaceAll('_', ' ');

/** The line of one answered alert; a reason this version does not know is named as it came. */
export function alertHoldNote(operationId: string, body: unknown): string | undefined {
  const hold = ONE_ALERT.has(operationId) ? holdOf(body) : undefined;
  if (!hold) return undefined;
  if (hold.reason === 'insufficient_history' && hold.required !== undefined && hold.available !== undefined) {
    return `note: not evaluated yet: ${hold.available} of ${hold.required} bars of history. The alert starts by itself once the bars exist.`;
  }
  return `note: not evaluated yet (${words(hold.reason)}).`;
}

/** The one line of a whole alert list (every page of an `--all` walk): how many of its alerts wait, and why. */
export function alertHoldsNote(operationId: string, alerts: readonly unknown[]): string | undefined {
  if (operationId !== LIST_ALERTS) return undefined;
  const holds = alerts.map(holdOf).filter(hold => hold !== undefined);
  if (holds.length === 0) return undefined;
  const reasons = [...new Set(holds.map(hold => words(hold.reason)))].join(', ');
  const subject = holds.length === 1 ? '1 alert is' : `${holds.length} alerts are`;
  return `note: ${subject} not evaluated yet (${reasons}); see "invd alerts get <id>".`;
}
