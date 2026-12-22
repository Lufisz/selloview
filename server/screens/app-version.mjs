// Fingerprint of the served page files: a paired TV reloads itself when it changes.
// Uses names, sizes and times instead of contents, so it is cheap to recheck often.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RECHECK_MS = 30 * 1000;

/** The returned function recomputes the version at most every 30 seconds. */
export function createAppVersion(publicDir, filePaths) {
  const sortedPaths = [...filePaths].sort();
  let version = '';
  let computedAt = -Infinity;

  function compute() {
    const hash = crypto.createHash('sha256');
    for (const filePath of sortedPaths) {
      try {
        const stats = fs.statSync(path.join(publicDir, filePath));
        hash.update(`${filePath}:${stats.size}:${stats.mtimeMs}\n`);
      } catch {
        hash.update(`${filePath}:missing\n`);
      }
    }
    return hash.digest('base64url').slice(0, 16);
  }

  return function currentVersion(nowMs = Date.now()) {
    if (nowMs - computedAt >= RECHECK_MS) {
      version = compute();
      computedAt = nowMs;
    }
    return version;
  };
}
