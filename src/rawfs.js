'use strict';

// The file system, without Electron's asar patch.
//
// Inside Electron, `fs` treats any path containing ".asar" as an archive, so writing,
// chmod-ing, walking or deleting an installed app's resources\app.asar fails (ENOENT /
// ENOTDIR). Every module that unpacks, moves or deletes OTHER apps' files uses this
// instead. `original-fs` is Electron's unpatched copy; under plain Node (tests, CLI) it
// is `fs` itself.
//
// Preferred over toggling process.noAsar: that is global, and would also stop git-updater
// loading its own files out of its own app.asar while an install is awaiting.
module.exports = process.versions.electron ? require('original-fs') : require('fs');
