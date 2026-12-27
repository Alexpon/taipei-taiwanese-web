// node build-apps-script.js：把 render.js、版面檔案、第一次匯入的內容和 apps-script/ 組成
// apps-script/dist/（用 clasp push 上去），並把要匯入的照片放進 photo-pack/（上傳到雲端硬碟「網站照片」）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { SOURCE } = require('./content.js');

const SRC = path.join(__dirname, 'apps-script');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');

// 同一張照片（裁法也一樣）只放一份，檔名用第一次出現的地方
function makeSeed(content) {
  const pack = new Map();
  const add = (p, name) => {
    const key = JSON.stringify([p.from, p.crop || '', p.rotate || '']);
    if (!pack.has(key)) pack.set(key, { ...p, file: `${name}.jpg` });
    return { file: pack.get(key).file, caption: p.caption || '' };
  };
  const { siteUrl, heroPhoto, ...settings } = content.settings;
  const events = content.events.map((e) => ({ ...e, photos: e.photos.map((p, i) => add(p, `${e.id}_${String(i + 1).padStart(2, '0')}`)) }));
  const layout = { hero: [add(heroPhoto, 'page-hero')] };
  for (const [k, v] of Object.entries(content.pagePhotos)) layout[k] = [].concat(v).map((p, i) => add(p, `page-${k}_${i + 1}`));
  return { seed: { settings, events, layout, photos: [...pack.values()].map((p) => p.file) }, pack: [...pack.values()] };
}

// render.js 最後一行是給 Node 用的 module.exports，在 Apps Script 會自動略過
// 管理頁要連到哪裡。這些值本來就會出現在公開網頁上，不是密碼
const adminConfig = ({ siteId, projectId = siteId, apiKey = '', adminApi = '' }) => `window.ADMIN = ${JSON.stringify({ apiKey, authDomain: `${projectId}.firebaseapp.com`, api: adminApi })};\n`;
const adminPage = ({ siteId, projectId = siteId }) => read('admin/index.html').replace('AUTH_DOMAIN', `${projectId}.firebaseapp.com`);

function bundle(config, seed) {
  const { siteId, projectId = siteId, apiKey = '', owner = '', live = false, googleVerify = '' } = config;
  const assets = Object.fromEntries(['assets', 'admin'].flatMap((d) => fs.readdirSync(path.join(__dirname, d)).map((f) => [`${d}/${f}`, fs.readFileSync(path.join(__dirname, d, f)).toString('base64')])));
  assets['admin/index.html'] = Buffer.from(adminPage(config)).toString('base64');
  assets['admin/config.js'] = Buffer.from(adminConfig(config)).toString('base64');
  const out = { 'render.js': read('render.js') };
  for (const f of fs.readdirSync(SRC)) if (/\.js(on)?$/.test(f)) out[f] = read(`apps-script/${f}`);
  out['Data.js'] = `// 由 build-apps-script.js 產生\nconst SITE_ID = ${JSON.stringify(siteId)};\nconst PROJECT_ID = ${JSON.stringify(projectId)};\nconst API_KEY = ${JSON.stringify(apiKey)};\nconst OWNER = ${JSON.stringify(owner)};\nconst LIVE = ${live === true};\nconst GOOGLE_VERIFY = ${JSON.stringify(googleVerify)};\nconst ASSETS = ${JSON.stringify(assets)};\nconst SEED = ${JSON.stringify(seed, null, 1)};\n`;
  // 程式有沒有換過：catchUp 看到不一樣就會重新產生網站
  out['Data.js'] += `const BUILD = '${crypto.createHash('sha256').update(JSON.stringify(out)).digest('hex').slice(0, 16)}';\n`;
  return out;
}

module.exports = { makeSeed, bundle, adminConfig, adminPage };

if (require.main === module) {
  const config = JSON.parse(read('config.json'));
  const { seed, pack } = makeSeed(JSON.parse(read('content.json')));
  const dist = path.join(SRC, 'dist');
  const photos = path.join(__dirname, 'photo-pack');
  for (const d of [dist, photos]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  for (const [f, text] of Object.entries(bundle(config, seed))) fs.writeFileSync(path.join(dist, f), text);
  for (const p of pack) {
    const crop = [...(p.crop ? ['-crop', p.crop, '+repage'] : []), ...(p.rotate ? ['-rotate', String(p.rotate)] : [])];
    execFileSync('convert', [path.join(SOURCE, p.from), '-auto-orient', ...crop, '-resize', '2400x2400>', '-strip', '-quality', '92', path.join(photos, p.file)]);
  }
  console.log(`程式：${dist}\n照片：${photos}（${pack.length} 張）`);
}
