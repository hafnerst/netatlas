/**
 * The grammar checks of the ruleset sheets that a spreadsheet formula can make without a macro (DECISIONS-RS-UX D11):
 * an IPv4 range or address (octets 0–255 written plainly, a prefix 0–32), the light shape of an IPv6 range, a ports
 * cell (ANY, one port, a list, an ascending range), one port, an ICMP type or code. Each function returns the text of
 * a formula that is TRUE when the cell at `x` (a cell reference, e.g. `$H3`) breaks the grammar and FALSE when it is
 * empty, ANY (where the contract allows it) or fine. They are the conditional-format and data-validation formulas of
 * `sheetWarnings` / `sheetChecks`.
 *
 * Fixed code: the text never contains model text, and uses only functions that Excel 2007 and LibreOffice have
 * (IFERROR, SUMPRODUCT, SUBSTITUTE, MID, FIND, REPT, TEXT, ROW). The contract's verdict (model/ruleset.ts
 * parseCidrCell, parsePortsCell, parsePortCell, parseIpv4Cell, parseIcmpCell) is the reference: check:office
 * evaluates these formulas on the shared vectors in LibreOffice, and test/sheet-formulas.test.mjs pins their text.
 * `icmpCodeBad` is the one rule across cells: an ICMP code that doesn't fit its type.
 * Not checked by formula (the macro's and the import's job): the groups of an IPv6 address, host bits, lengths over
 * the contract's limits.
 *
 * DOM-free.
 */
import { ICMPV6_SHARED_CODES, ICMP_TYPES } from './icmp-types';

/** TRIM of the cell (spreadsheet TRIM also folds inner runs of spaces: the contract's cellText does not, so such a cell is flagged by the other checks, never passed here). */
const trimmed = (x: string): string => `TRIM(${x})`;

/** A prefix length: at most three plain digits (no sign, no leading zero) up to `hi`; `x` is the whole cell. */
function prefixOk(x: string, hi: number): string {
  const t = trimmed(x);
  const p = `MID(${t},FIND("/",${t}&"/")+1,9)`;
  return `IFERROR(AND(LEN(${p})<=3,TEXT(--${p},REPT("0",LEN(${p})))=${p},--${p}<=${hi}),FALSE)`;
}

/** The four dotted octets of the address part (before any "/"): the formula for octet k (1–4) as text. */
function octet(x: string, k: number): string {
  const t = trimmed(x);
  const len = `LEN(${t})`;
  const addr = `LEFT(${t},FIND("/",${t}&"/")-1)`;
  const spread = `SUBSTITUTE(${addr},".",REPT(" ",${len}))`;
  return `TRIM(MID(${spread},${k - 1}*${len}+1,${len}))`;
}

const octetOk = (v: string): string => `IFERROR(AND(TEXT(--${v},"0")=${v},--${v}>=0,--${v}<=255),FALSE)`;

/** The dotted-quad part: three dots, four plain octets 0-255. */
function dottedQuad(x: string): string[] {
  const t = trimmed(x);
  const addr = `LEFT(${t},FIND("/",${t}&"/")-1)`;
  return [`LEN(${addr})-LEN(SUBSTITUTE(${addr},".",""))=3`, ...[1, 2, 3, 4].map((k) => octetOk(octet(x, k)))];
}

/** An address range cell (the contract's `cidr`): ANY, an IPv4 range a.b.c.d/n, or an IPv6 range (shape only). TRUE: bad. */
export function cidrBad(x: string): string {
  const t = trimmed(x);
  const len = `LEN(${t})`;
  const addr = `LEFT(${t},FIND("/",${t}&"/")-1)`;
  const slash = `${len}-LEN(SUBSTITUTE(${t},"/",""))=1`;
  const v4 = `AND(${[slash, ...dottedQuad(x), prefixOk(x, 32)].join(',')})`;
  // IPv6, light: only hex digits, ":" and "." in the address, ":::" never, "::" at most once, a prefix up to 128
  let s = `LOWER(${addr})`;
  for (const ch of '0123456789abcdef:.') s = `SUBSTITUTE(${s},"${ch}","")`;
  const v6 = `AND(${[slash, `LEN(${s})=0`, `ISERROR(FIND(":::",${t}))`, `LEN(${addr})-LEN(SUBSTITUTE(${addr},"::",""))<=2`, prefixOk(x, 128)].join(',')})`;
  return `IF(OR(${len}=0,UPPER(${t})="ANY"),FALSE,IF(ISERROR(FIND(":",${t})),NOT(${v4}),NOT(${v6})))`;
}

/** One IPv4 address, no prefix, no ANY (the contract's `ipv4`: a NAT rule's addresses). TRUE: bad. */
export function ipv4Bad(x: string): string {
  const t = trimmed(x);
  const len = `LEN(${t})`;
  return `IF(${len}=0,FALSE,NOT(AND(${[`ISERROR(FIND("/",${t}))`, ...dottedQuad(x)].join(',')})))`;
}

/**
 * A NAT row's translation-ip (ruleset.ts translationProblem): one IPv4 address, or for a source NAT an interface's name;
 * a NO_NAT row names only an interface. `snat`, `noNat`: formulas of the row's type. TRUE: bad.
 */
export function translationBad(x: string, snat: string, noNat: string): string {
  const t = trimmed(x);
  const noIface = `OR(UPPER(${t})="ANY",LEN(${t})>64,LEN(${t})-LEN(SUBSTITUTE(${t},".",""))>2,${[',', ';', ':', ' '].map((c) => `ISNUMBER(FIND("${c}",${t}))`).join(',')})`;
  return `IF(LEN(${t})=0,FALSE,IF(${noNat},${noIface},AND(${ipv4Bad(x)},OR(NOT(${snat}),${noIface}))))`;
}

/** A ports cell (the contract's `ports`): ANY, 443, a list 80,443 (at most 64), or one ascending range 1024-65535. TRUE: bad. */
export function portsBad(x: string): string {
  const t = trimmed(x);
  const len = `LEN(${t})`;
  const s0 = `SUBSTITUTE(${t},"-",",")`;
  const commas = `(${len}-LEN(SUBSTITUTE(${t},",","")))`;
  const dashes = `(${len}-LEN(SUBSTITUTE(${t},"-","")))`;
  const n = `(${commas}+${dashes}+1)`;
  const s2 = `SUBSTITUTE(${s0},",",REPT(" ",${len}))`;
  const k = 'ROW($A$1:$A$128)';
  const item = `TRIM(MID(${s2},(${k}-1)*${len}+1,${len}))`;
  const v = `--("0"&${item})`;
  const lo = `--TRIM(LEFT(${t},FIND("-",${t}&"-")-1))`;
  const hi = `--TRIM(MID(${t},FIND("-",${t}&"-")+1,9))`;
  // a list and a range are not mixed, no empty ends, more than 64 items, a range must ascend
  const shape = `OR(AND(${dashes}>=1,OR(${commas}>0,${dashes}>1)),${commas}>=64,AND(${dashes}=1,${commas}=0,IFERROR(${lo}>=${hi},FALSE)))`;
  return `IF(OR(${len}=0,UPPER(${t})="ANY"),FALSE,IFERROR(OR(${n}>128,${shape},SUMPRODUCT((${k}<=${n})*(1-(TEXT(${v},"0")=${item})*(${v}>=1)*(${v}<=65535)))>0),TRUE))`;
}

/** One port 1–65535, plainly written (the contract's `port`: a NAT rule's). TRUE: bad. */
export function portBad(x: string): string {
  const t = trimmed(x);
  return `IF(LEN(${t})=0,FALSE,NOT(IFERROR(AND(TEXT(--${t},"0")=${t},--${t}>=1,--${t}<=65535),FALSE)))`;
}

/** An ICMP type or code (the contract's `icmp`): ANY or 0–255, plainly written. TRUE: bad. */
export function icmpBad(x: string): string {
  const t = trimmed(x);
  return `IF(OR(LEN(${t})=0,UPPER(${t})="ANY"),FALSE,NOT(IFERROR(AND(TEXT(--${t},"0")=${t},--${t}>=0,--${t}<=255),FALSE)))`;
}

/** The ICMP types and codes as "|type:code|…|" (model/icmp-types.ts): one string constant (Excel keeps at most 255 characters). */
export const ICMP_PAIRS = '|' + ICMP_TYPES.map((t) => t.codes.map((c) => `${t.type}:${c.code}`).join('|')).join('|') + '|';
if (ICMP_PAIRS.length > 255) throw new Error('sheet-formulas: the ICMP code table is longer than an Excel string constant');

/**
 * An ICMP row's code that doesn't fit its type (model/ruleset.ts icmpCodeFit): with p-type ICMP, a numeric code of good
 * grammar needs a numeric type and must be one of that type's codes; with the type ANY or empty only ANY. A type
 * not in the table takes any code; ICMPv6's shared numbers take their codes too. `code`, `type` and `ptype` are cell
 * references of the same row. TRUE: bad.
 */
export function icmpCodeBad(code: string, type: string, ptype: string): string {
  const c = trimmed(code);
  const t = trimmed(type);
  const missing = (needle: string): string => `ISERROR(FIND(${needle},"${ICMP_PAIRS}"))`;
  const has = (needle: string): string => `NOT(${missing(needle)})`;
  const v6 = Object.keys(ICMPV6_SHARED_CODES).map((n) => `IFERROR(AND(${t}="${n}",--${c}<=${ICMPV6_SHARED_CODES[Number(n)]}),FALSE)`);
  const numeric = `AND(LEN(${c})>0,UPPER(${c})<>"ANY",NOT(${icmpBad(code)}))`;
  const noType = `OR(LEN(${t})=0,UPPER(${t})="ANY")`;
  const notOfType = `AND(${[has(`"|"&${t}&":"`), missing(`"|"&${t}&":"&${c}&"|"`)].concat(v6.map((x) => `NOT(${x})`)).join(',')})`;
  return `IF(UPPER(TRIM(${ptype}))<>"ICMP",FALSE,AND(${numeric},OR(${noType},${notOfType})))`;
}

/** What each grammar kind of the contract is checked by (kinds not listed have no formula check). */
export const GRAMMAR_FORMULA: { [kind: string]: (x: string) => string } = { cidr: cidrBad, ipv4: ipv4Bad, ports: portsBad, port: portBad, icmp: icmpBad };

/** The sentence a data validation shows for a column kind (at most 255 characters, no model text). */
export const GRAMMAR_MESSAGE: { [kind: string]: string } = {
  cidr: 'An address range such as 10.0.1.0/24 or 2001:db8::/32, or ANY. A bare address needs /32 (IPv6: /128); one range per cell.',
  ipv4: 'One IPv4 address such as 203.0.113.5, without a prefix length.',
  ports: 'ANY, one port (443), a list (80,443) or one range (1024-65535). Ports are 1-65535; do not mix a list and a range.',
  port: 'One port, a number from 1 to 65535.',
  icmp: 'ANY or a number from 0 to 255.',
};
