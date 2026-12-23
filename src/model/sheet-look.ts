/**
 * The look of an exported ruleset workbook: the NetAtlas Light theme's
 * colours and fonts (REQ-RULESETS, look and feel). These are the values of
 * the Light theme's tokens in src/styles.css; test/rulesets-codec.test.mjs
 * reads styles.css and fails when a token here no longer matches it, so
 * the colours have one definition and a check.
 */

/** Light-theme token → colour ("#rrggbb", as in styles.css). */
export const SHEET_TOKENS = {
  /** the header row's fill */
  accent: '#1864ab',
  /** the header row's text */
  'on-accent': '#ffffff',
  /** body text */
  text: '#1f2328',
  /** every other row's fill */
  bg: '#f6f7f9',
  /** cell borders */
  border: '#d0d7de',
  /** the netatlas-id column's text */
  muted: '#5f6879',
  /** a warning's text (conditional formatting, the macros' marks) */
  warn: '#a85200',
  /** a warning's fill */
  'an-soft': '#fff4e6',
  /** the column groups' band (row 1), by tone (model/column-groups.ts) */
  'rg-1': '#dbe9f6',
  'rg-2': '#dff3e4',
  'rg-3': '#f3e8fd',
  'rg-4': '#e3f4f1',
  'rg-5': '#eceef1',
} as const;

/** The fonts: the body's, and the monospaced one of addresses, ports and ids (the mono stack's first font Excel and LibreOffice have). */
export const SHEET_FONTS = { body: 'Calibri', mono: 'Consolas', size: 11 } as const;

/** A token's colour as an OOXML ARGB value ("FF1864AB"). */
export const argb = (hex: string): string => 'FF' + hex.slice(1).toUpperCase();
