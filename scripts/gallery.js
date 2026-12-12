#!/usr/bin/env node
'use strict';

// The animation gallery (src/renderer/gallery.html): every act, played on a stage of its own.
//
//   npm run gallery                   a window of its own (Electron), serving the project's folder
//   npm run gallery -- --browser      open it in your browser instead
//   npm run gallery -- --no-open      only serve it; open the printed address wherever you like
//   npm run gallery -- --act curious  start on an act;  --port <n> to choose the port (default 8766)
//
// The page reads the act files straight from the project's folder: edit one, tick "watch files" on
// the page, and it reloads and keeps its place. It does not need the app to be running.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { inside, mimeOf } = require('./lib/static');

const root = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const o = { open: 'electron', port: 8766, act: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--browser') o.open = 'browser';
    else if (a === '--no-open') o.open = null;
    else if (a === '--port') o.port = Number(argv[++i]);
    else if (a === '--act') o.act = argv[++i];
    else { console.error(`unknown argument ${a}`); process.exit(2); }
  }
  return o;
}

function serve() {
  return http.createServer((req, res) => {
    const file = req.method === 'GET' ? inside(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)) : null;
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': mimeOf(file), 'cache-control': 'no-store' });
    res.end(fs.readFileSync(file));
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', (err) => (err.code === 'EADDRINUSE' ? listen(server, 0).then(resolve, reject) : reject(err)));
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const server = serve();
  const port = await listen(server, opts.port);
  const url = `http://127.0.0.1:${port}/src/renderer/gallery.html${opts.act ? `#act=${encodeURIComponent(opts.act)}` : ''}`;
  console.log(`gallery: ${url}`);

  if (opts.open === 'electron') {
    let electron;
    try { electron = require('electron'); } catch { console.error('electron is not installed (npm install); open the address above in a browser instead'); return; }
    const child = spawn(electron, [path.join(__dirname, 'gallery-electron.js'), url], { stdio: 'inherit' });
    child.on('exit', () => { server.close(); process.exit(0); });
  } else if (opts.open === 'browser') {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => console.log('could not open a browser: open the address above'));
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
