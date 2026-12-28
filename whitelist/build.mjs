#!/usr/bin/env node
/**
 * Adds the whitelist to a built YouTube AdFree and packages it, together with
 * the setup app.
 *
 *   node build.mjs                 uses ../dist, made by `pnpm run build`
 *   node build.mjs <file.ipk>      uses a released package of YouTube AdFree
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = import.meta.dirname;
const out = path.join(root, 'out');
const bin = path.join(root, 'node_modules', '.bin');
const source = path.resolve(process.argv[2] || path.join(root, '..', 'dist'));
const app = path.join(out, 'app');

const run = (command, args, cwd = root) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

function readApp() {
  if (!source.endsWith('.ipk')) {
    fs.cpSync(source, app, { recursive: true });
    return;
  }
  const unpacked = path.join(out, 'ipk');
  fs.mkdirSync(unpacked, { recursive: true });
  run('ar', ['x', source], unpacked);
  run('tar', ['xzf', 'data.tar.gz'], unpacked);
  const apps = path.join(unpacked, 'usr', 'palm', 'applications');
  fs.cpSync(path.join(apps, fs.readdirSync(apps)[0]), app, { recursive: true });
}

/**
 * 0.5.3 with revision 2 gives 1.503.2: higher with each version of YouTube
 * AdFree, and with each revision of the whitelist.
 */
function getVersion(appVersion) {
  const [major, minor, patch] = appVersion.split('.').map(Number);
  const { revision } = require('./package.json');
  const version = `1.${major * 10000 + minor * 100 + patch}.${revision}`;
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Unexpected version of YouTube AdFree: ${appVersion}`);
  }
  return version;
}

/** Changes a file of the app, which has to be where it is expected. */
function change(file, edit) {
  const target = path.join(app, file);
  if (!fs.existsSync(target)) {
    throw new Error(`YouTube AdFree has no ${file} anymore: adapt build.mjs`);
  }
  fs.writeFileSync(target, edit(fs.readFileSync(target, 'utf8')));
}

function readBundle(name, version) {
  const code = fs.readFileSync(path.join(out, 'bundles', `${name}.js`), 'utf8');
  // An error in it must not keep YouTube AdFree from running.
  return `try{${code.split('@VERSION@').join(version)}}catch(e){console.error('[whitelist]',e)}/*whitelist end*/\n`;
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
run(path.join(bin, 'webpack'), ['--mode=production']);
readApp();

let version;
change('appinfo.json', (text) => {
  const appinfo = JSON.parse(text);
  version = getVersion(appinfo.version);
  return JSON.stringify({ ...appinfo, version }, null, 2);
});
change(
  'index.js',
  (code) =>
    `${readBundle('start', version)}if(!window.whitelistStarted){${code}\n}\n`
);
change(
  'webOSUserScripts/userScript.js',
  (code) => readBundle('main', version) + code
);
for (const file of ['index.js.map', 'webOSUserScripts/userScript.js.map']) {
  fs.rmSync(path.join(app, file), { force: true });
}

const setupApp = path.join(out, 'setup-app');
const setupService = path.join(out, 'setup-service');
fs.cpSync(path.join(root, 'setup-app'), setupApp, { recursive: true });
fs.cpSync(path.join(root, 'setup-service'), setupService, { recursive: true });
fs.copyFileSync(
  require.resolve('qrcode-generator'),
  path.join(setupApp, 'qrcode.js')
);

const pack = (...dirs) =>
  run(path.join(bin, 'ares-package'), ['-n', '-o', out, ...dirs]);
pack(app);
pack(setupApp, setupService);
