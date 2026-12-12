/**
 * CSV cells for every CSV export (the Analyze tables: addressing, single
 * points of failure, design checks), on the clipboard or in a file.
 *
 * A cell is text or a number, and the caller decides which by the value's
 * type, never by looking at the text:
 *
 *  - csvText: text from the model or about it. Text that starts with = + - @,
 *    a tab or a carriage return would be read as a formula by a spreadsheet
 *    (OWASP "CSV injection"), so it gets a leading apostrophe ('), which
 *    spreadsheets show as text. The same after a semicolon: a spreadsheet in
 *    a locale whose list separator is ";" (German, French …) splits a line at
 *    every ";" whatever the quotes say, so a part that starts with = + - @, a
 *    tab or a carriage return gets its apostrophe too. Then RFC 4180: quoted when it holds a comma, a
 *    double quote or a line break, with double quotes doubled.
 *  - csvNumber: a count, a size or a percentage the code computed (number or
 *    bigint): written as the number it is, so "-1" stays a number. A value
 *    that isn't a finite number is written as text.
 *
 * DOM-free, so node tests use it directly.
 */

/** The characters that make a spreadsheet read a cell as a formula when they start it. */
const FORMULA_START = /^[=+\-@\t\r]/;
/** The same characters right after a semicolon (a ";"-separated spreadsheet starts a new cell there). */
const FORMULA_AFTER_SEMICOLON = /;(?=[=+\-@\t\r])/g;
/** The characters that make a cell need quotes (RFC 4180). */
const NEEDS_QUOTES = /[",\r\n]/;

/** Does a spreadsheet read this text as a formula? */
export function looksLikeFormula(s: string): boolean {
  return FORMULA_START.test(s);
}

/** A text cell: neutralised when it would start a formula, then quoted per RFC 4180 when needed. */
export function csvText(s: string): string {
  const u = s.indexOf(';') >= 0 ? s.replace(FORMULA_AFTER_SEMICOLON, ";'") : s;
  const t = looksLikeFormula(u) ? "'" + u : u;
  return NEEDS_QUOTES.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

/**
 * A number cell: `v` as a decimal, with `fractionDigits` digits after the
 * point when given (a number only). A bigint is written exactly. NaN and
 * ±Infinity are not numbers a spreadsheet takes, so they are written as text.
 */
export function csvNumber(v: number | bigint, fractionDigits?: number): string {
  if (typeof v === 'bigint') return v.toString();
  if (!Number.isFinite(v)) return csvText(String(v));
  return fractionDigits === undefined ? String(v) : v.toFixed(fractionDigits);
}
