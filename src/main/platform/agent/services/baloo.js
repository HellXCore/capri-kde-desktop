'use strict';

// Finding files with KDE's Baloo index (baloosearch6, or baloosearch on Plasma 5): by name first,
// then by what is in documents. Resolves with a list of paths, or null where Baloo is not there or
// is off. The tool runner is handed in.

const path = require('node:path');
const { execFile } = require('node:child_process');

const BINS = ['baloosearch6', 'baloosearch'];
const CODE = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'map', 'lock', 'yml', 'yaml', 'py', 'css', 'html', 'md', 'txt', 'xml', 'log']);

/** @param {string} cmd @param {string[]} args @returns {Promise<string>} */
const run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 8000, maxBuffer: 2 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out))));
});

/** @param {unknown} out @returns {string[]} */
const pathsIn = (out) => String(out).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('/'));

/**
 * @param {string[]} terms
 * @param {string[]} exts
 * @param {{ home: string, limit?: number, exec?: (cmd: string, args: string[]) => Promise<string> }} o
 */
async function search(terms, exts, { home, limit = 24, exec = run }) {
  const safe = terms.map((t) => t.replace(/[^\p{L}\p{N}.]/gu, '')).filter(Boolean);
  if (!safe.length) return null;
  const wanted = new Set(exts.map((e) => e.toLowerCase()));
  /** @param {string} p */
  const ofKind = (p) => !wanted.size || wanted.has(path.extname(p).slice(1).toLowerCase());
  /** @param {string[]} words @returns {Promise<string[]>} */
  const ask = async (words) => {
    let lastError = null;
    for (const bin of BINS) {
      try {
        return pathsIn(await exec(bin, ['-d', home, '-l', String(limit), ...words]));
      } catch (err) {
        lastError = err;
        if (/** @type {any} */ (err).code !== 'ENOENT') break;
      }
    }
    throw lastError;
  };
  try {
    const found = (await ask(safe.map((t) => `filename:${t}`))).filter(ofKind);
    if (found.length >= 8 || wanted.size) return [...new Set(found)];
    const inside = (await ask(safe)).filter((p) => !CODE.has(path.extname(p).slice(1).toLowerCase()));
    return [...new Set([...found, ...inside])];
  } catch {
    return null; // intentional: no index is "nothing found here", the caller walks instead
  }
}

module.exports = { search, pathsIn };