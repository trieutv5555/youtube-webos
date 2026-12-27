#!/usr/bin/env node

/**
 * Makes the folder that is published on the `webos-goi` branch: the package
 * and a repository with just this app, for the Homebrew Channel.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const outdir = process.argv[2];
if (!outdir) throw new Error('Usage: gen-homebrew <outdir>');

const appinfo = require('../assets/appinfo.json');
const pkgJson = require('../package.json');
const baseUrl =
  'https://raw.githubusercontent.com/trieutv5555/youtube-webos/webos-goi/';
const title = 'YouTube AdFree Whitelist';
const description =
  'YouTube không quảng cáo, có chế độ chỉ xem kênh được duyệt, thiết lập bằng điện thoại';

const ipkfile = `${appinfo.id}_${pkgJson.version}_all.ipk`;
const ipk = fs.readFileSync(ipkfile);

const manifest = {
  id: appinfo.id,
  version: pkgJson.version,
  type: appinfo.type,
  title,
  appDescription: description,
  iconUri: `${baseUrl}icon.png`,
  sourceUrl: 'https://github.com/trieutv5555/youtube-webos',
  rootRequired: false,
  ipkUrl: baseUrl + ipkfile,
  ipkHash: { sha256: crypto.createHash('sha256').update(ipk).digest('hex') }
};

const repository = {
  paging: { page: 1, count: 1, maxPage: 1, itemsTotal: 1 },
  packages: [
    {
      id: appinfo.id,
      title,
      iconUri: manifest.iconUri,
      manifestUrl: `${baseUrl}manifest.json`,
      shortDescription: description
    }
  ]
};

function writeJson(name, data) {
  fs.writeFileSync(
    path.join(outdir, name),
    `${JSON.stringify(data, null, 2)}\n`
  );
}

fs.mkdirSync(outdir, { recursive: true });
fs.writeFileSync(path.join(outdir, ipkfile), ipk);
fs.copyFileSync('assets/largeIcon.png', path.join(outdir, 'icon.png'));
writeJson('manifest.json', manifest);
writeJson('apps.json', repository);
