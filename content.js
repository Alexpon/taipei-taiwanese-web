// 讀 content.json，把用到的照片做成大小兩種，順便去掉拍攝地點等資訊；做過的不重做
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SOURCE = path.join(__dirname, '..'); // photos_fb/、photos_handbook/ 放在 repo 外面
const CACHE = path.join(__dirname, '.photo-cache');

function photo(p, name) {
  const file = (size) => path.join(CACHE, `${name}${size}.jpg`);
  const src = path.join(SOURCE, p.from);
  const stamp = path.join(CACHE, `${name}.txt`);
  const key = `${p.from} ${p.crop || ''} ${p.rotate || ''}`;
  if (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== key) {
    fs.mkdirSync(path.dirname(stamp), { recursive: true });
    const crop = [...(p.crop ? ['-crop', p.crop, '+repage'] : []), ...(p.rotate ? ['-rotate', String(p.rotate)] : [])];
    for (const [size, px, q] of [['', '1600x1600>', '82'], ['-s', '760x760>', '78'], ['-p', '1000x1000>', '70']]) {
      execFileSync('convert', [src, '-auto-orient', ...crop, '-resize', px, '-strip', '-interlace', 'Plane', '-quality', q, file(size)]);
    }
    fs.writeFileSync(stamp, key);
  }
  const [w, h] = execFileSync('identify', ['-format', '%w %h', file('')]).toString().split(' ').map(Number);
  return { ...p, w, h, large: `photos/${name}.jpg`, small: `photos/${name}-s.jpg` };
}

function loadContent() {
  const content = JSON.parse(fs.readFileSync(path.join(__dirname, 'content.json'), 'utf8'));
  content.settings.heroPhoto = photo(content.settings.heroPhoto, 'pages/hero');
  for (const e of content.events) e.photos = e.photos.map((p, i) => photo(p, `${e.id}/${String(i + 1).padStart(2, '0')}`));
  for (const [k, v] of Object.entries(content.pagePhotos)) {
    content.pagePhotos[k] = Array.isArray(v) ? v.map((p, i) => photo(p, `pages/${k}-${i + 1}`)) : photo(v, `pages/${k}`);
  }
  return content;
}

module.exports = { loadContent, CACHE, SOURCE };
