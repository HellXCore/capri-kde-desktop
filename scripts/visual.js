#!/usr/bin/env node
'use strict';

// Pixel tests for her drawing. Plays every animation scenario in a browser page with the real
// WebGL sprite and compares pictures. No dependencies: a static server, a browser to point at it.
//
//   npm run visual                    this tree against tests/visual/golden/digest.json (coarse digests)
//   npm run visual:update             rewrite that file from this tree (do it on the machine whose graphics you trust)
//   npm run visual:ab -- ../other     this tree against another checkout of the project: exact pixels
//
// Options: --only <text> (scenarios whose id contains it), --part k/n (every n-th scenario, from the k-th:
// a long run in pieces; with --update they add to the recorded digests), --driver electron|chrome,
// --chrome <path> (or CAPRI_CHROME), --pixel-tolerance <0-255>, --max-diff-pixels <n>,
// --digest-mean <n>, --digest-cell <n> (limits of the golden digests), --timeout <s>.
// Failed frames are written to tests/visual/__out__/. See tests/visual/README.md.

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const visual = path.join(root, 'tests', 'visual');
const outDir = path.join(visual, '__out__');

function parseArgs(argv) {
  const o = { mode: 'golden', other: null, only: null, part: null, driver: null, chrome: process.env.CAPRI_CHROME || null, tolerance: 0, maxDiff: 0, digestMean: null, digestCell: null, timeout: 600 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--update') o.mode = 'update';
    else if (a === '--ab') { o.mode = 'ab'; o.other = path.resolve(next()); }
    else if (a === '--only') o.only = next();
    else if (a === '--part') o.part = next();
    else if (a === '--driver') o.driver = next();
    else if (a === '--chrome') o.chrome = next();
    else if (a === '--pixel-tolerance') o.tolerance = Number(next());
    else if (a === '--max-diff-pixels') o.maxDiff = Number(next());
    else if (a === '--digest-mean') o.digestMean = next();
    else if (a === '--digest-cell') o.digestCell = next();
    else if (a === '--timeout') o.timeout = Number(next());
    else { console.error(`unknown argument ${a}`); process.exit(2); }
  }
  if (!o.driver) o.driver = o.chrome ? 'chrome' : 'electron';
  return o;
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.css': 'text/css', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };

function serve(opts, onReport) {
  const inside = (base, rel) => {
    const file = path.resolve(base, `.${path.sep}${rel}`);
    return file.startsWith(base + path.sep) ? file : null;
  };
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const send = (code, data, type = 'text/plain') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(data); };
      if (req.method === 'POST') {
        if (p === '/__report') { onReport(JSON.parse(body.toString())); return send(200, 'ok'); }
        if (p.startsWith('/__png/')) {
          fs.mkdirSync(outDir, { recursive: true });
          const file = inside(outDir, p.slice('/__png/'.length));
          if (file) fs.writeFileSync(file, body);
          return send(200, 'ok');
        }
        if (p === '/__golden/digest.json' && opts.mode === 'update') {
          fs.mkdirSync(path.join(visual, 'golden'), { recursive: true });
          fs.writeFileSync(path.join(visual, 'golden', 'digest.json'), `${JSON.stringify(JSON.parse(body.toString()))}\n`);
          return send(200, 'ok');
        }
        return send(403, 'no');
      }
      let base = root;
      let rel = p;
      if (p.startsWith('/__other/') && opts.other) { base = opts.other; rel = p.slice('/__other'.length); }
      else if (p.startsWith('/__golden/')) { base = path.join(visual, 'golden'); rel = p.slice('/__golden'.length); }
      const file = inside(base, rel);
      if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, 'not found');
      return send(200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
    });
  });
}

function launch(opts, url) {
  if (opts.driver === 'chrome') {
    if (!opts.chrome) throw new Error('--driver chrome needs --chrome <path to chrome or chrome-headless-shell> (or CAPRI_CHROME)');
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-visual-'));
    const child = spawn(opts.chrome, ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-gpu-sandbox', '--headless', `--user-data-dir=${profile}`, url], { stdio: 'ignore' });
    // the browser is still writing to its profile as it is killed: wait for it, and do not fail on what is left
    return { child, cleanup: () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* a temp directory */ } } };
  }
  let electron;
  try { electron = require('electron'); } catch { throw new Error('electron is not installed: npm install, or use --driver chrome --chrome <path>'); }
  const child = spawn(electron, [path.join(visual, 'electron-main.js'), url], { stdio: 'inherit' });
  return { child, cleanup() {} };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.other && !fs.existsSync(path.join(opts.other, 'src', 'renderer', 'js', 'capri.js'))) throw new Error(`${opts.other} is not a checkout of the project`);
  if (opts.mode === 'ab') fs.rmSync(outDir, { recursive: true, force: true });
  if (opts.mode === 'golden') fs.rmSync(outDir, { recursive: true, force: true });

  let finish;
  const done = new Promise((r) => { finish = r; });
  const server = serve(opts, finish);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const q = new URLSearchParams({ mode: opts.mode, pixelTolerance: String(opts.tolerance), maxDiffPixels: String(opts.maxDiff) });
  if (opts.only) q.set('only', opts.only);
  if (opts.part) q.set('part', opts.part);
  if (opts.digestMean) q.set('digestMean', opts.digestMean);
  if (opts.digestCell) q.set('digestCell', opts.digestCell);
  const url = `http://127.0.0.1:${port}/tests/visual/harness.html?${q}`;

  const { child, cleanup } = launch(opts, url);
  const timer = setTimeout(() => finish({ failures: [{ id: '(runner)', kind: 'error', detail: `no report after ${opts.timeout} s` }], scenarios: 0, frames: 0, ms: 0 }), opts.timeout * 1000);
  child.on('exit', (code) => { if (code) finish({ failures: [{ id: '(runner)', kind: 'error', detail: `the browser exited with ${code} before reporting` }], scenarios: 0, frames: 0, ms: 0 }); });

  const report = await done;
  clearTimeout(timer);
  const exited = new Promise((r) => { child.once('exit', r); setTimeout(r, 3000); });
  child.kill();
  await exited;
  server.close();
  cleanup();

  const where = { golden: 'tests/visual/golden/digest.json', ab: opts.other, update: 'tests/visual/golden/digest.json' }[opts.mode];
  console.log(`${opts.mode}: ${report.scenarios} scenarios, ${report.frames} frames, ${(report.ms / 1000).toFixed(1)} s (${where})`);
  if (opts.mode === 'update' && !report.failures.length) console.log('golden/digest.json written');
  for (const f of report.failures.slice(0, 30)) console.log(`  FAIL ${f.kind} ${f.id}: ${f.detail}`);
  if (report.failures.length > 30) console.log(`  ... and ${report.failures.length - 30} more`);
  if (report.failures.some((f) => f.kind === 'pixels' || f.kind === 'digest')) console.log(`pictures of the failed frames: ${path.relative(root, outDir)}/`);
  process.exit(report.failures.length ? 1 : 0);
}

main().catch((err) => { console.error(err.message); process.exit(2); });
