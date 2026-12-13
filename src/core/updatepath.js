'use strict';
// Decides how this copy of Tokentank gets new versions.
//  - 'self':  download and install in the background (electron-updater).
//  - 'link':  only check GitHub and offer a "Download version X" link.
// On macOS, installing an update in place needs an app signed with an Apple
// Developer ID: macOS rejects an update for an unsigned or ad-hoc signed app.
// So a Mac build updates itself only when it was built signed (the signed
// build sets "macSigned": true in its package.json).
function updatePath({ platform, packaged, hasFeed, demo, portable, macSigned }) {
  if (!packaged || demo || portable || !hasFeed) return 'link';
  if (platform === 'win32') return 'self';
  if (platform === 'darwin') return macSigned ? 'self' : 'link';
  return 'link';
}

module.exports = { updatePath };
