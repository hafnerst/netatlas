// A small VBA-to-JavaScript translator for the PURE part of the generated VBA module (src/model/ruleset-vba.ts):
// the subset the generator writes (typed Dim, If/ElseIf/Else, For/Next, Do While/Loop, Select Case, Exit, string and
// array functions). It exists so that a test can run the VBA that Excel will run against the shared vectors; it
// throws on anything it does not know, so a construct outside the subset cannot slip into the module unnoticed.

const BUILTIN = new Set(['Len', 'Mid', 'Left', 'InStr', 'InStrRev', 'Split', 'UBound', 'CLng', 'CStr', 'AscW', 'ChrW', 'Chr', 'String', 'Replace', 'Int']);

export const VB = {
  Len: (s) => s.length,
  Mid: (s, start, len) => (start > s.length ? '' : len === undefined ? s.slice(start - 1) : s.substr(start - 1, len)),
  Left: (s, n) => {
    if (n < 0) throw new Error('Left with a negative length');
    return s.slice(0, n);
  },
  InStr: (a, b, c) => (c === undefined ? a.indexOf(b) + 1 : b.indexOf(c, a - 1) + 1),
  InStrRev: (s, sub) => s.lastIndexOf(sub) + 1,
  Split: (s, d) => (s === '' ? [] : s.split(d)),
  UBound: (a) => a.length - 1,
  CLng: (x) => {
    if (typeof x === 'string' && !/^-?[0-9]+$/.test(x)) throw new Error('CLng of "' + x + '"');
    return Number(x);
  },
  CStr: (x) => String(x),
  AscW: (c) => {
    if (c.length < 1) throw new Error('AscW of an empty string');
    const v = c.charCodeAt(0);
    return v >= 32768 ? v - 65536 : v;
  },
  ChrW: (n) => String.fromCharCode(n < 0 ? n + 65536 : n),
  Chr: (n) => String.fromCharCode(n),
  String: (n, c) => c.charAt(0).repeat(n),
  Replace: (s, a, b) => s.split(a).join(b),
  Int: (x) => Math.floor(x),
};

function tokens(expr) {
  const out = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (c === ' ' || c === '\t') {
      i++;
    } else if (c === '"') {
      let j = i + 1;
      let s = '';
      for (;;) {
        if (j >= expr.length) throw new Error('unterminated string in: ' + expr);
        if (expr[j] === '"') {
          if (expr[j + 1] === '"') {
            s += '"';
            j += 2;
            continue;
          }
          break;
        }
        s += expr[j++];
      }
      out.push({ t: 'str', v: s });
      i = j + 1;
    } else if (/[0-9]/.test(c)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      out.push({ t: 'num', v: expr.slice(i, j) });
      i = j;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j])) j++;
      out.push({ t: 'id', v: expr.slice(i, j) });
      i = j;
    } else if (expr.startsWith('<>', i) || expr.startsWith('<=', i) || expr.startsWith('>=', i)) {
      out.push({ t: 'op', v: expr.slice(i, i + 2) });
      i += 2;
    } else if ('()+-*/&=<>,^'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
    } else throw new Error('unknown character "' + c + '" in: ' + expr);
  }
  return out;
}

/** An expression as JavaScript. `ctx`: arrays (names), fn (the current function's name), known (user functions). */
function expr(text, ctx) {
  const tk = tokens(text);
  const stack = [];
  let js = '';
  for (let k = 0; k < tk.length; k++) {
    const x = tk[k];
    const next = tk[k + 1];
    if (x.t === 'str') js += JSON.stringify(x.v);
    else if (x.t === 'num') js += x.v;
    else if (x.t === 'id') {
      const w = x.v;
      if (w === 'And') js += ' && ';
      else if (w === 'Or') js += ' || ';
      else if (w === 'Not') js += '!';
      else if (w === 'Mod') js += ' % ';
      else if (w === 'True') js += 'true';
      else if (w === 'False') js += 'false';
      else if (ctx.arrays.has(w) && next && next.v === '(') {
        js += w + '[';
        stack.push(']');
        k++;
      } else if (BUILTIN.has(w)) js += 'VB.' + w;
      else if (w === ctx.fn && !(next && next.v === '(')) js += '__ret';
      else if (ctx.known.has(w) || ctx.vars.has(w) || ctx.consts.has(w)) js += w;
      else throw new Error('unknown name "' + w + '" in: ' + text);
    } else {
      const v = x.v;
      if (v === '(') {
        js += '(';
        stack.push(')');
      } else if (v === ')') js += stack.pop();
      else if (v === '&') js += ' + ';
      else if (v === '=') js += ' === ';
      else if (v === '<>') js += ' !== ';
      else if (v === '^') js += ' ** ';
      else js += ' ' + v + ' ';
    }
  }
  return js;
}

const DEFAULT = { String: '""', Long: '0', Boolean: 'false', Integer: '0' };

/** The pure VBA text as an object of its public functions. */
export function vbaToJs(vba, extraGlobals = {}) {
  const lines = vba.split(/\r?\n/);
  const consts = new Map();
  const known = new Set();
  // pass 1: function names and constants
  for (const raw of lines) {
    const m = /^(?:Public|Private) Function (\w+)\(/.exec(raw.trim());
    if (m) known.add(m[1]);
  }
  const out = [];
  let ctx = null;
  const selects = [];
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n].trim();
    if (line === '' || line.startsWith("'") || line.startsWith('Attribute ') || line === 'Option Explicit') continue;
    let m;
    const fail = (why) => {
      throw new Error(`vba-js line ${n + 1}: ${why}: ${line}`);
    };
    const E = (t) => expr(t, ctx || { arrays: new Set(), fn: '', known, vars: new Set(), consts: new Set(consts.keys()) });
    if ((m = /^(?:Private|Public) Const (\w+) As (\w+) = (.+)$/.exec(line))) {
      consts.set(m[1], true);
      out.push(`const ${m[1]} = ${E(m[3])};`);
    } else if ((m = /^(?:Public|Private) Function (\w+)\((.*)\) As (\w+)$/.exec(line))) {
      const params = m[2].trim() === '' ? [] : m[2].split(',').map((p) => /^(?:ByVal|ByRef) (\w+) As (\w+)$/.exec(p.trim()) || fail('parameter'));
      ctx = { fn: m[1], arrays: new Set(), vars: new Set(params.map((p) => p[1])), known, consts: new Set(consts.keys()) };
      out.push(`function ${m[1]}(${params.map((p) => p[1]).join(', ')}) { let __ret = ${DEFAULT[m[3]] || fail('return type')};`);
    } else if (line === 'End Function') {
      out.push('return __ret; }');
      ctx = null;
    } else if (!ctx) fail('outside a function');
    else if ((m = /^Dim (\w+)\(\) As (\w+)$/.exec(line))) {
      ctx.vars.add(m[1]);
      ctx.arrays.add(m[1]);
      out.push(`let ${m[1]} = [];`);
    } else if ((m = /^Dim (\w+)\(0 To (\d+)\) As (\w+)$/.exec(line))) {
      ctx.vars.add(m[1]);
      ctx.arrays.add(m[1]);
      out.push(`let ${m[1]} = new Array(${Number(m[2]) + 1}).fill(${DEFAULT[m[3]]});`);
    } else if ((m = /^Dim (\w+) As (\w+)$/.exec(line))) {
      ctx.vars.add(m[1]);
      out.push(`let ${m[1]} = ${DEFAULT[m[2]] || fail('type')};`);
    } else if ((m = /^If (.+) Then$/.exec(line))) out.push(`if (${E(m[1])}) {`);
    else if ((m = /^ElseIf (.+) Then$/.exec(line))) out.push(`} else if (${E(m[1])}) {`);
    else if (line === 'Else') out.push('} else {');
    else if (line === 'End If') out.push('}');
    else if ((m = /^For (\w+) = (.+) To (.+)$/.exec(line))) out.push(`for (${m[1]} = ${E(m[2])}; ${m[1]} <= ${E(m[3])}; ${m[1]}++) {`);
    else if (/^Next( \w+)?$/.test(line)) out.push('}');
    else if ((m = /^Do While (.+)$/.exec(line))) out.push(`while (${E(m[1])}) {`);
    else if (line === 'Loop') out.push('}');
    else if (line === 'Exit Do') out.push('break;');
    else if (line === 'Exit For') out.push('break;');
    else if (line === 'Exit Function') out.push('return __ret;');
    else if ((m = /^Select Case (.+)$/.exec(line))) {
      selects.push({ first: true });
      out.push(`{ const __sel = ${E(m[1])}; if (false) {`);
    } else if ((m = /^Case Else$/.exec(line))) out.push('} else {');
    else if ((m = /^Case (.+)$/.exec(line))) {
      const alts = m[1].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((a) => `__sel === ${E(a.trim())}`);
      out.push(`} else if (${alts.join(' || ')}) {`);
    } else if (line === 'End Select') {
      selects.pop();
      out.push('} }');
    } else if ((m = /^(\w+)(?:\((.+)\))? = (.+)$/.exec(line))) {
      const lhs = m[1] === ctx.fn && m[2] === undefined ? '__ret' : m[2] !== undefined && ctx.arrays.has(m[1]) ? `${m[1]}[${E(m[2])}]` : ctx.vars.has(m[1]) && m[2] === undefined ? m[1] : fail('assignment target');
      out.push(`${lhs} = ${E(m[3])};`);
    } else fail('unknown statement');
  }
  const names = Array.from(known);
  const src = `${out.join('\n')}\nreturn { ${names.join(', ')} };`;
  // eslint-disable-next-line no-new-func
  return new Function('VB', ...Object.keys(extraGlobals), src)(VB, ...Object.values(extraGlobals));
}
