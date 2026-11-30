'use strict';

// The capri:// scheme: the app's own files, and the user's sound overrides from their profile.
// Nothing outside the two roots is served.

const path = require('node:path');
const { pathToFileURL } = require('node:url');

function registerProtocol(protocol) {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'capri', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

function serveProtocol({ protocol, net, root, soundsDir }) {
  protocol.handle('capri', (request) => {
    const url = new URL(request.url);
    const base = url.host === 'usersounds' ? soundsDir() : root;
    const target = path.resolve(base, '.' + decodeURIComponent(url.pathname));
    if (target !== base && !target.startsWith(base + path.sep)) {
      return new Response('forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(target).toString());
  });
}

module.exports = { registerProtocol, serveProtocol };