/** What `lictory-machine` ends with, for people and for whatever starts it. */
export const EXIT = {
  ok: 0,
  failed: 1,
  /** The command line is wrong. */
  usage: 64,
} as const;

/** Something the person at the terminal can act on. */
export class CliError extends Error {
  readonly code: number;
  constructor(message: string, code: number = EXIT.failed) {
    super(message);
    this.name = "CliError";
    this.code = code;
  }
}

export const say = (line: string) => void process.stdout.write(`${line}\n`);
export const complain = (line: string) =>
  void process.stderr.write(`${line}\n`);
