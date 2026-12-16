'use strict';
// Image build only: downloads the GenieACS release named by package.json's
// version from npm, checks it against the hash below and unpacks it, unchanged,
// into ./app. To upgrade: bump the version and the hash (npm view
// genieacs@<version> dist.integrity), copy its dependencies into package.json
// and refresh package-lock.json.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { version } = require('./package.json');
const INTEGRITY = 'sha512-dS2WybTLa3+jvJ/eR1UXuJDD8TCIIpGBS0LiHYPZlDrN7bWmjgVKx3NjQBmEl+rXTMncU43ECxNC3Es1ox2rHg==';

async function main() {
  const res = await fetch(`https://registry.npmjs.org/genieacs/-/genieacs-${version}.tgz`);
  if (!res.ok) throw new Error(`npm answered ${res.status} for genieacs ${version}`);
  const file = Buffer.from(await res.arrayBuffer());
  const actual = `sha512-${createHash('sha512').update(file).digest('base64')}`;
  if (actual !== INTEGRITY) throw new Error(`genieacs ${version} does not match its expected hash`);

  const dir = path.join(__dirname, 'app');
  const tgz = path.join(__dirname, 'release.tgz');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(tgz, file);
  execFileSync('tar', ['-xzf', tgz, '-C', dir, '--strip-components=1', '--no-same-owner']);
  fs.rmSync(tgz);
  // Its own lock is not installed from (see the Dockerfile); left in the image
  // it would only make a scanner report libraries that are not there.
  fs.rmSync(path.join(dir, 'npm-shrinkwrap.json'));
}

main().catch((err) => { console.error(err.message); process.exit(1); });
