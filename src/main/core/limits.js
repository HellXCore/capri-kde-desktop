'use strict';

// Limits that both ends of a boundary must agree on. The file search goes through IPC and then the
// agent protocol: every kind of file chat.js can ask for at once has to pass both.
const SEARCH_EXTS = Object.freeze({ max: 40, length: 16 });

module.exports = { SEARCH_EXTS };