// Манифест обновления (протокол expo-updates v1) из результата `npx expo export --platform ios`.
//   node scripts/make-update-manifest.js <папка dist> <адрес, где будет лежать dist> <runtimeVersion>
// Пишет <dist>/manifest.json. id зависит только от содержимого: тот же код — тот же id, обновления «нет».
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [dist, baseUrl, runtimeVersion] = process.argv.slice(2);
if (!dist || !baseUrl || !runtimeVersion) {
  console.error('использование: make-update-manifest.js <dist> <baseUrl> <runtimeVersion>');
  process.exit(1);
}
const base = baseUrl.replace(/\/$/, '');
const meta = JSON.parse(fs.readFileSync(path.join(dist, 'metadata.json'), 'utf8')).fileMetadata.ios;

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', json: 'application/json',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', gguf: 'application/octet-stream',
};

function asset(rel, ext, launch) {
  const rp = rel.replace(/\\/g, '/');
  const data = fs.readFileSync(path.join(dist, rp));
  const a = {
    hash: crypto.createHash('sha256').update(data).digest('base64url'),
    key: crypto.createHash('md5').update(data).digest('hex'),
    contentType: launch ? 'application/javascript' : MIME[ext] || 'application/octet-stream',
    url: `${base}/${rp}`,
  };
  if (!launch) a.fileExtension = `.${ext}`;
  return a;
}

const launchAsset = asset(meta.bundle, 'hbc', true);
const assets = meta.assets.map((x) => asset(x.path, x.ext, false));

const h = crypto
  .createHash('sha256')
  .update(runtimeVersion + launchAsset.hash + assets.map((a) => a.hash).join(''))
  .digest('hex');
const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;

const manifest = {
  id,
  createdAt: new Date().toISOString(),
  runtimeVersion,
  launchAsset,
  assets,
  metadata: {},
  extra: {},
};
fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`manifest: ${id}, ${assets.length} файлов, runtime ${runtimeVersion}`);
