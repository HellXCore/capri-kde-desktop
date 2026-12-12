'use strict';

// What the development scripts' little web servers share: the file types they serve, and the
// check that a request stays inside the folder it is served from.

const path = require('node:path');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.md': 'text/plain; charset=utf-8',
};

const mimeOf = (file) => MIME[path.extname(file)] || 'application/octet-stream';

// `rel` (a path from a URL) as a file inside `base`, or null when it would leave it
function inside(base, rel) {
  const file = path.resolve(base, `.${path.sep}${rel}`);
  return file.startsWith(base + path.sep) ? file : null;
}

module.exports = { MIME, mimeOf, inside };
