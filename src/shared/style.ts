import chalk, { chalkStderr } from 'chalk';

/**
 * Colour for stderr. chalk's default instance follows stdout: used for stderr it writes ANSI codes into
 * `2> errors.txt` whenever stdout is a terminal.
 */
export const errStyle = chalkStderr;

/** `NO_COLOR` turns colour off unless `FORCE_COLOR` asks for it (chalk reads `FORCE_COLOR` itself). */
export function applyColorEnv(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.NO_COLOR || env.FORCE_COLOR) return;
  chalk.level = 0;
  chalkStderr.level = 0;
}
