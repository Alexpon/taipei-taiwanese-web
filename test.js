// node --test：用表單送來的那種簡單內容，確認版面不會壞；再檢查 dist/ 的連結
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { renderSite, showDate } = require('./render.js');

const pic = (n) => ({ from: n, large: `photos/${n}.jpg`, small: `photos/${n}-s.jpg`, w: 1600, h: 1200 });
const base = () => ({
  settings: { siteUrl: '', heroPhoto: pic('hero'), facebook: 'https://example.com' },
  events: [
    { id: 'a', type: '出遊', title: '甲 <b>', date: '2027-01-16', text: '第一行\n\n第二行', photos: [pic('1'), pic('2')] },
    { id: 'b', type: '讀冊會', title: '乙', date: '2024', text: '', photos: [] },
    { id: 'c', type: '沒看過的種類', title: '丙', date: '2024-07', text: '', photos: [pic('3')] },
  ],
  pagePhotos: { class: pic('4'), reading: pic('5'), workshop: pic('6'), about: [pic('7')], join: pic('8') },
});

test('日期可以只有年或年月', () => {
  assert.equal(showDate('2024'), '2024 年');
  assert.equal(showDate('2024-07'), '2024 年 7 月');
  assert.equal(showDate('2026-12-26'), '2026 年 12 月 26 日（星期六）');
});

test('新的排前面，文字會跳脫，換行變段落', () => {
  const out = renderSite(base());
  const list = out['events/index.html'];
  assert.ok(list.indexOf('events/a/') < list.indexOf('events/c/') && list.indexOf('events/c/') < list.indexOf('events/b/'));
  assert.ok(!Object.values(out).some((h) => h.includes('甲 <b>')));
  assert.ok(out['events/a/index.html'].includes('<p>第一行</p><p>第二行</p>'));
});

test('沒有照片、沒有說明、沒有任何活動都能產生', () => {
  assert.ok(renderSite(base())['events/index.html'].includes('ph flag'));
  const none = renderSite({ ...base(), events: [] });
  assert.ok(none['events/index.html'].includes('還沒有活動'));
  assert.ok(!/undefined|NaN|null/.test(renderSite(base())['events/b/index.html']));
});

test('有網址時，每場活動分享出去有自己的照片', () => {
  const c = base();
  c.settings.siteUrl = 'https://x.web.app';
  const out = renderSite(c);
  assert.ok(out['events/a/index.html'].includes('og:image" content="https://x.web.app/photos/1.jpg"'));
  assert.ok(out['events/b/index.html'].includes('og:image" content="https://x.web.app/photos/hero.jpg"'));
});

test('有網址時，有給搜尋引擎看的網站地圖和固定網址', () => {
  const c = base();
  c.settings.siteUrl = 'https://x.web.app';
  c.settings.facebook = 'https://example.com/</script><b>';
  const out = renderSite(c);
  const locs = [...out['sitemap.xml'].matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.includes('https://x.web.app/') && locs.includes('https://x.web.app/events/a/'));
  assert.equal(locs.length, Object.keys(out).filter((p) => p.endsWith('.html')).length - 1);
  assert.ok(out['robots.txt'].includes('Sitemap: https://x.web.app/sitemap.xml'));
  assert.ok(out['events/a/index.html'].includes('rel="canonical" href="https://x.web.app/events/a/"'));
  assert.ok(!out['404.html'].includes('canonical'));
  const data = out['index.html'].match(/ld\+json">(.*?)<\/script>/)[1];
  const [site, org] = JSON.parse(data)['@graph'];
  assert.deepEqual([site['@type'], site.name, site.url], ['WebSite', '台北市台灣語協會', 'https://x.web.app/']);
  assert.equal(org.foundingDate, '2003');
  assert.equal(org.sameAs[0], c.settings.facebook);
  assert.ok(!('sitemap.xml' in renderSite(base())), '本機預覽不需要');
});

const dist = path.join(__dirname, 'dist');
test('dist 裡每個連結和照片都在，沒有漏字', { skip: !fs.existsSync(dist) && '還沒執行 node build.js' }, () => {
  const pages = fs.readdirSync(dist, { recursive: true }).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 20);
  for (const p of pages) {
    const html = fs.readFileSync(path.join(dist, p), 'utf8');
    assert.ok(!/undefined|NaN/.test(html), p);
    for (const [, to] of html.matchAll(/ (?:src|href)="((?!https?:|#)[^"]+)"/g)) {
      const file = to.startsWith('/') ? path.join(dist, to) : path.join(dist, path.dirname(p), to);
      assert.ok(fs.existsSync(file), `${p} → ${to}`);
    }
  }
});
