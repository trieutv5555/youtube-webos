#!/usr/bin/env node

/** Packages the setup app (setup/), which needs no build step. */
const { execFileSync } = require('child_process');
const fs = require('fs');

const outdir = 'dist-setup';

fs.rmSync(outdir, { recursive: true, force: true });
fs.cpSync('setup', outdir, { recursive: true });
fs.copyFileSync(require.resolve('qrcode-generator'), `${outdir}/app/qrcode.js`);
execFileSync('ares-package', ['-n', `${outdir}/app`, `${outdir}/service`], {
  stdio: 'inherit'
});
