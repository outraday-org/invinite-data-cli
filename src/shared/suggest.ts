/** Whether `a` and `b` are at most one edit apart (insert, delete, replace or swap of neighbours). */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - short.length > 1) return false;
  let at = 0;
  while (at < short.length && short[at] === long[at]) at += 1;
  if (short.length !== long.length) return short.slice(at) === long.slice(at + 1);
  if (short.slice(at + 1) === long.slice(at + 1)) return true;
  return short[at] === long[at + 1] && short[at + 1] === long[at] && short.slice(at + 2) === long.slice(at + 2);
}

/** The ONE accepted value a typo is a single edit away from; `undefined` when none or several fit. Offered, never applied. */
export function uniqueSuggestion(value: string, accepted: readonly string[]): string | undefined {
  const fits = accepted.filter(candidate => withinOneEdit(value.toLowerCase(), candidate.toLowerCase()));
  return fits.length === 1 ? fits[0] : undefined;
}
