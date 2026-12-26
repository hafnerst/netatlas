// Runs an in-page self-test in a headless Chromium-based browser (Chrome,
// Edge or Chromium) with DNS resolution disabled, and reports the results.
// Exit code 0 = all checks passed, 2 = no browser found (skipped), 1 = failures.
// With --strict (or NETATLAS_REQUIRE_BROWSER=1, as in CI) a missing browser is a failure (exit code 1).
//
//   node scripts/browser-selftest.mjs            the full self-test on the test build (build/netatlas-test.html#selftest:
//                                                public and internal examples)
//   node scripts/browser-selftest.mjs --section=<name>  only that section of the full self-test
//                                                (build/netatlas-test.html#selftest=<name>; the names: src/app/selftest.ts)
//   node scripts/browser-selftest.mjs --public   the released application's own self-test (dist/netatlas.html#selftest:
//                                                its public examples, both themes, the Objects list, offline)
//   node scripts/browser-selftest.mjs --shot     also write screenshots to dist/screenshots/
//   node scripts/browser-selftest.mjs --viewport the viewport check (build/netatlas-test.html#viewportcheck) at several window sizes
//
// "npm run build" writes both pages.
//
// Set NETATLAS_BROWSER=/path/to/chrome to choose the browser explicitly
// (NETATLAS_BROWSER=none: as if none were installed). With
// NETATLAS_DIAG_DIR set (scripts/run-tests.mjs), every result is also written
// there as JSON, for a failed test.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The released application (public examples only). */
export const releaseHtml = resolve(root, 'dist', 'netatlas.html');
/** The test build: the application with the internal examples, the full self-test and the viewport check. */
export const testHtml = resolve(root, 'build', 'netatlas-test.html');
const html = testHtml;
const strict = process.argv.includes('--strict') || process.env.NETATLAS_REQUIRE_BROWSER === '1';

export function findBrowser() {
  const env = process.env.NETATLAS_BROWSER;
  // "none": behave as if no browser were installed (to try what a machine without one does)
  if (env === 'none') return null;
  if (env && existsSync(env)) return env;
  const pf = process.env['ProgramFiles'] || 'C:\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    join(pf, 'Google/Chrome/Application/chrome.exe'),
    join(pf86, 'Google/Chrome/Application/chrome.exe'),
    join(local, 'Google/Chrome/Application/chrome.exe'),
    join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
    join(pf, 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/snap/bin/chromium',
  ];
  return candidates.find((c) => c && existsSync(c)) || null;
}

export function run(browser, url, extra) {
  const profile = mkdtempSync(join(tmpdir(), 'netatlas-'));
  try {
    return runChrome(browser, url, extra, profile);
  } catch (e) {
    // stopped (the real-time timeout) or failed: the page's console says how far the self-test got (it logs every check)
    const err = /** @type {Error & {stderr?: string | Buffer}} */ (e);
    const log = err.stderr ? String(err.stderr) : '';
    const done = [...log.matchAll(/netatlas-selftest (\d+): (.*?)"?, source:/g)];
    if (done.length) err.message += `; the last finished check was ${done[done.length - 1][1]}: ${done[done.length - 1][2]}`;
    const sec = [...log.matchAll(/netatlas-selftest-section (\S+?)"?, source:/g)];
    if (sec.length) err.message += `; the section running was "${sec[sec.length - 1][1]}"`;
    throw err;
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* the browser may still hold files briefly */
    }
  }
}

function runChrome(browser, url, extra, profile) {
  return execFileSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      // any DNS lookup fails: proves nothing on the page needs the network
      '--host-resolver-rules=MAP * ~NOTFOUND',
      // a mouse, as on a desktop, also on a machine without a pointing device (CI's Linux runners)
      '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
      `--user-data-dir=${profile}`,
      // the self-test's waits run on virtual time, and a busy page uses it up faster than an idle one: the same run needs under
      // 1 minute of it alone here, and more than 3 minutes on a loaded CI runner (it stopped part-way at 180000 there).
      // A finished page ends the browser at once whatever is left, so the budget only bounds a page that never finishes;
      // the real-time timeout below is the guard against a hang.
      '--virtual-time-budget=900000',
      // the page's console on stderr: the self-test logs every check, so a run that has to be stopped says where it was
      '--enable-logging=stderr',
      '--v=0',
      ...extra,
      url,
    ],
    // about 30 s alone, but several times that while npm test runs the other browser tests in parallel
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function decode(s) {
  return s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function runPage(hash, extra, page = testHtml) {
  const browser = findBrowser();
  if (!browser) return { skipped: true };
  if (!existsSync(page)) throw new Error(`${page} not found — run "npm run build" first`);
  const dom = run(browser, pathToFileURL(page).href + '#' + hash, [...extra, '--dump-dom']);
  const m = /<pre id="selftest"[^>]*>([\s\S]*?)<\/pre>/.exec(dom);
  let res;
  if (!m || !m[1].trim()) {
    const last = /data-selftest-last="([^"]*)"/.exec(dom);
    const secName = /data-selftest-section="([^"]*)"/.exec(dom);
    res = { browser, pass: false, error: 'the page produced no result' + (last ? `; the last finished check was ${last[1]}` : '') + (secName ? `; the section running was "${secName[1]}"` : ''), raw: dom.slice(0, 2000) };
  } else res = { browser, ...JSON.parse(decode(m[1])) };
  const diag = process.env.NETATLAS_DIAG_DIR;
  if (diag) {
    // the result without the captured downloads (large, and the run's own output)
    mkdirSync(diag, { recursive: true });
    const name = `${page === releaseHtml ? 'public' : 'test'}-${hash}-${(extra.find((x) => x.startsWith('--window-size=')) || '').slice(14).replace(',', 'x')}.json`;
    writeFileSync(join(diag, name), JSON.stringify({ ...res, downloads: res.downloads ? res.downloads.map((d) => d.name) : undefined }, null, 1));
  }
  return res;
}

/** The full self-test on the test build, or only its section `section`. */
export function runSelfTest(section) {
  // desktop size: model panel, diagram and side panel next to each other
  return runPage(section ? 'selftest=' + section : 'selftest', ['--window-size=1600,1000']);
}

/** The released application's own self-test (its public examples), at a desktop size or the given one. */
export function runPublicSelfTest(size = '1600,1000') {
  return runPage('selftest', ['--window-size=' + size], releaseHtml);
}

/**
 * Window sizes at which the page must fit its viewport: a maximized desktop
 * window, windows that are not maximized, the two narrow layouts, the
 * one-region layout (under 560 px high or 720 px wide), and zoomed pages. Browser zoom shrinks the viewport measured in CSS pixels (a
 * 1600x900 window at 200% has the viewport of an 800x450 window), so a
 * zoomed page is checked as that smaller window.
 */
export const VIEWPORTS = [
  { name: 'maximized desktop', size: '1920,1080' },
  { name: 'desktop', size: '1600,1000' },
  { name: 'not maximized', size: '1280,620' },
  { name: 'short and wide', size: '1400,480' },
  // (tall enough to keep the panels side by side: a headless window's page is about 140px shorter than the window,
  // and at 640px of height or less the one-region layout takes over, which the sizes below cover)
  { name: 'narrow (under 1100px)', size: '1000,820' },
  { name: 'narrow (under 860px)', size: '800,820' },
  { name: '1920x1080 zoomed to 150%', size: '1280,720' },
  { name: '1600x900 zoomed to 200%', size: '800,450' },
  { name: '1920x1080 zoomed to 300%', size: '640,360' },
  { name: 'small window', size: '600,520' },
  // one region at a time (Diagram | Objects | Inspector): a short laptop window, and a 1400px screen zoomed to 200%
  { name: 'short laptop window (one region at a time)', size: '1280,540' },
  { name: '1400x1600 zoomed to 200% (one region at a time)', size: '700,800' },
];

/** Run the in-page viewport check (#viewportcheck) at one window size. */
export function runViewportCheck(v) {
  return runPage('viewportcheck', ['--window-size=' + v.size]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes('--viewport')) {
  // node scripts/browser-selftest.mjs --viewport : only the viewport check, at every size
  let failed = 0;
  for (const v of VIEWPORTS) {
    const res = runViewportCheck(v);
    if (res.skipped) {
      console.log(`${strict ? 'FAIL' : 'SKIPPED'}: no Chrome/Edge/Chromium found (set NETATLAS_BROWSER=/path/to/browser)`);
      process.exit(strict ? 1 : 2);
    }
    const bad = res.error ? [{ name: res.error, detail: '' }] : res.failed;
    console.log(`${bad.length ? 'FAIL' : 'ok  '}  ${v.name} (window ${v.size.replace(',', 'x')}, page viewport ${res.window || '?'}): ${res.total || 0} states`);
    for (const c of bad) console.log(`        ${c.name}  -- ${c.detail}`);
    failed += bad.length;
  }
  console.log(`\n${failed ? 'FAIL' : 'PASS'}: viewport check at ${VIEWPORTS.length} window sizes`);
  process.exit(failed ? 1 : 0);
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const section = (process.argv.find((a) => a.startsWith('--section=')) || '').slice(10);
  const res = process.argv.includes('--public') ? runPublicSelfTest() : runSelfTest(section || undefined);
  if (res.skipped) {
    console.log(`${strict ? 'FAIL' : 'SKIPPED'}: no Chrome/Edge/Chromium found (set NETATLAS_BROWSER=/path/to/browser)`);
    process.exit(strict ? 1 : 2);
  }
  console.log(`browser: ${res.browser}`);
  if (res.error) {
    console.log('ERROR:', res.error, res.raw || '');
    process.exit(1);
  }
  for (const c of res.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}${c.ok || !c.detail ? '' : '  -- ' + c.detail}`);
  // the YAML files the editor "downloaded" during the run (captured in the page), for review
  if (res.downloads && res.downloads.length) {
    const dir = join(root, 'dist', 'selftest-downloads');
    mkdirSync(dir, { recursive: true });
    for (const d of res.downloads.filter((x) => !/\.png$/.test(x.name))) writeFileSync(join(dir, d.name.replace(/[^A-Za-z0-9._-]/g, '_')), d.text);
    console.log(`\nsaved ${res.downloads.length} downloaded file(s) to dist/selftest-downloads/`);
  }
  // the test build's self-test reports its sections: how many checks each ran (a full run's total is their sum)
  if (res.sections) console.log('\n' + res.sections.map((s) => `${s.pass ? 'ok  ' : 'FAIL'}  section ${s.name}: ${s.checks} checks`).join('\n'));
  console.log(`\n${res.pass ? 'PASS' : 'FAIL'}: ${res.checks.filter((c) => c.ok).length}/${res.total} checks${res.sections ? ` in ${res.sections.length} section(s)` : ''}`);
  if (process.argv.includes('--shot')) {
    const outDir = join(root, 'dist', 'screenshots');
    mkdirSync(outDir, { recursive: true });
    const shots = [[0, 'physical'], [0, 'logical'], [1, 'physical'], [1, 'logical'], [2, 'logical'], [0, 'logical&select=relation:gre-muc'], [0, 'physical&select=relation:gre-muc']];
    for (const [ex, view] of shots) {
      const file = join(outDir, `example${ex}-${view.replace(/[^a-z0-9-]+/gi, "_")}.png`);
      run(res.browser, pathToFileURL(releaseHtml).href + `#example=${ex}&view=${view}`, ['--window-size=1600,1000', `--screenshot=${file}`, '--hide-scrollbars']);
      console.log('screenshot:', file);
    }
  }
  process.exit(res.pass ? 0 : 1);
}
