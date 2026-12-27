// node build.js：讀 content.json，產生 dist/（整個網站）和單檔預覽
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { renderSite } = require('./render.js');
const { loadContent, CACHE } = require('./content.js');
const { adminConfig, adminPage } = require('./build-apps-script.js');

const HERE = __dirname;
const DIST = path.join(HERE, 'dist');
const content = loadContent();

const pages = renderSite(content);
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
const used = [content.settings.heroPhoto, ...content.events.flatMap((e) => e.photos), ...Object.values(content.pagePhotos).flat()];

fs.rmSync(DIST, { recursive: true, force: true });
for (const [p, html] of Object.entries(pages)) write(path.join(DIST, p), html);
for (const d of ['assets', 'admin']) fs.cpSync(path.join(HERE, d), path.join(DIST, d), { recursive: true });
const file = path.join(HERE, 'config.json');
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { siteId: 'demo' };
write(path.join(DIST, 'admin/config.js'), adminConfig(config));
write(path.join(DIST, 'admin/index.html'), adminPage(config));
for (const p of used) for (const f of [p.large, p.small]) write(path.join(DIST, f), fs.readFileSync(path.join(CACHE, f.replace(/^photos\//, ''))));

// 單檔預覽：所有頁面和照片包成一個 HTML。換頁只靠 CSS 的 :target，
// 手機、LINE、信箱的內建預覽不執行程式也看得到；程式只負責點照片放大
const uri = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
const shrunk = (file, args, type) => `data:${type};base64,${execFileSync('convert', [file, ...args, type === 'image/png' ? 'png:-' : 'jpg:-'], { maxBuffer: 1e8 }).toString('base64')}`;
const emblem = shrunk(path.join(HERE, 'assets/emblem.png'), ['-resize', '130x130', '-colors', '128'], 'image/png');
const small = {};
const picture = (file) => {
  if (file.endsWith('emblem.png')) return emblem;
  const name = file.replace(/^photos\//, '');
  if (!small[file]) {
    small[file] = name.endsWith('-s.jpg')
      ? shrunk(path.join(CACHE, name), ['-resize', '600x600>', '-quality', '62'], 'image/jpeg')
      : uri(path.join(CACHE, name.replace(/\.jpg$/, '-p.jpg')), 'image/jpeg');
  }
  return small[file];
};
const anchor = (p) => `p-${p.replace(/\/?index\.html$/, '').replace(/\//g, '_') || 'home'}`;
const views = Object.entries(pages).filter(([p]) => p !== '404.html').map(([p, html]) => {
  const body = html.match(/<body>([\s\S]*?)<script /)[1]
    .replace(/<a class="skip".*?<\/a>/, '').replace(' id="main"', '')
    .replace(/ (src|href)="((?!https?:|#)[^"]+)"/g, (_, attr, to) => {
      const t = path.posix.join(path.posix.dirname(p), to);
      if (t.endsWith('.html')) return ` href="#${anchor(t)}"`;
      return attr === 'src' ? ` src="${picture(t)}"` : '';
    });
  return `<div class="p" id="${anchor(p)}">${body}</div>`;
});
// 首頁放最後，前面沒有任何一頁被點開時才顯示它
const single = `<!doctype html>
<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>台北市台灣語協會</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400..900&display=swap">
<style>${fs.readFileSync(path.join(HERE, 'assets/style.css'), 'utf8')}
.p{display:none}.p:target,#p-home{display:block}.p:target~#p-home{display:none}</style></head><body>
${[...views.slice(1), views[0]].join('\n')}
<script>document.querySelectorAll('a.zoom').forEach(a=>a.href=a.querySelector('img').src);
${fs.readFileSync(path.join(HERE, 'assets/site.js'), 'utf8')}</script></body></html>`;
const preview = path.join(HERE, 'taigi-website-preview.html');
fs.writeFileSync(preview, single);
console.log(`${Object.keys(pages).length} 頁、${used.length} 張照片；單檔預覽 ${(single.length / 1e6).toFixed(1)} MB：${preview}`);
