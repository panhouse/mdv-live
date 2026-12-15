/**
 * Structured error used throughout src/cli/ to signal "the user did
 * something wrong, print a message (and optionally help), then exit
 * non-zero" — WITHOUT calling process.exit() directly.
 *
 * Every src/cli/ helper throws UsageError instead of exiting so it can be
 * unit-tested (calling process.exit() during a test run kills the test
 * process). bin/mdv.js's main() is the only place that catches UsageError
 * and turns it into an actual process.exit() call.
 *
 * `message` is the full, ready-to-print string (callers compose whatever
 * prefix is appropriate, e.g. "Error: ..." or "Error parsing arguments: ...")
 * so main() can print it verbatim and stay agnostic of call-site wording.
 */
export class UsageError extends Error {
  /**
   * @param {string} message - Full, ready-to-print error message.
   * @param {object} [options]
   * @param {number} [options.exitCode=1] - Process exit code main() should use.
   * @param {() => void} [options.showHelp] - Optional help printer to invoke before exiting.
   */
  constructor(message, { exitCode = 1, showHelp } = {}) {
    super(message);
    this.name = 'UsageError';
    this.exitCode = exitCode;
    this.showHelp = showHelp;
  }
}

/** A shell word: quoted with '…' unless it is plain. */
function shellWord(s) {
  const str = String(s);
  return /^[\w@%+=:,./-]+$/.test(str) ? str : `'${str.replace(/'/g, `'\\''`)}'`;
}

/**
 * 0.8.0: the answer to an undecided style (`mdv show` and `mdv pdf` alike) —
 * the code, why, and `next`: the same command with `--style <style>`, which
 * is remembered for the file (so the command without it works from then on).
 * @param {string} command - 'show' | 'pdf'
 * @param {string} file - the .md as given
 * @param {string[]} [flags] - the other flags of the command, in order
 * @returns {{code: 'STYLE_UNDECIDED', error: string, next: string}}
 */
export function styleUndecided(command, file, flags = []) {
  return {
    code: 'STYLE_UNDECIDED',
    error: 'no style is chosen for this file but the project has styles/ — run next with <style> = one of styleCandidates or a name from styles (it is remembered for the file; see: mdv styles)',
    next: ['mdv', command, file, ...flags, '--style', '<style>', '--json'].map((w) => (w === '<style>' ? w : shellWord(w))).join(' '),
  };
}

export default UsageError;
