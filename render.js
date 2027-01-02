// 內容進、HTML 出，不用任何套件，Node 和 Apps Script 都能跑。
// 照片物件：{ large, small, w, h, caption? }，large／small 是從網站根目錄算起的路徑。

const NAME = '台北市台灣語協會';
const TYPES = [
  { name: '出遊', slug: 'trips' },
  { name: '讀冊會', slug: 'reading' },
  { name: '台語班', slug: 'class' },
  { name: '其他活動', slug: 'others' },
];
const NAV = [
  ['', '首頁'],
  ['events/', '活動'],
  ['classes/', '上課<i>和</i>讀冊<i>會</i>'], // 手機上只顯示「上課讀冊」，選單才排得進一行
  ['about/', '關於協會'],
  ['join/', '加入協會'],
];

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const paras = (s) => String(s || '').split(/\n+/).filter((l) => l.trim()).map((l) => `<p>${esc(l.trim())}</p>`).join('');

// 日期可以只有年、年月，或完整年月日
function showDate(d) {
  const [y, m, day] = String(d || '').split('-').map(Number);
  if (!y) return '';
  if (!m) return `${y} 年`;
  if (!day) return `${y} 年 ${m} 月`;
  const week = '日一二三四五六'[new Date(Date.UTC(y, m - 1, day)).getUTCDay()];
  return `${y} 年 ${m} 月 ${day} 日（星期${week}）`;
}

const byNewest = (a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1);

// 網頁只能載入自己的程式和照片，就算有人在活動裡塞程式碼也跑不起來
const SAFE = "default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'; form-action 'none'";

// 中文字型整套很大，只跟 Google 要這一頁用到的字（site.js 裡「看大圖」的按鈕也算）
const FONT = 'https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400..900&display=swap';
function fontLink(html) {
  const text = html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"' }[k]));
  const alts = (html.match(/ alt="[^"]*"/g) || []).join('');
  const chars = [...new Set(`${text}${alts}上一張下關閉第（）／0123456789`)].filter((c) => c > ' ').sort();
  return chars.length > 1200 ? FONT : `${FONT}&text=${encodeURIComponent(chars.join(''))}`; // 字太多網址會太長
}

// small 最長邊是 760。給了 sizes 就讓瀏覽器自己挑大小
const srcset = (root, p, sizes) => (sizes ? ` srcset="${root}${esc(p.small)} ${Math.round(p.w * Math.min(1, 760 / Math.max(p.w, p.h)))}w, ${root}${esc(p.large)} ${p.w}w" sizes="${sizes}"` : '');

function img(root, p, { alt, large = false, lazy = true, sizes = '' } = {}) {
  return `<img src="${root}${esc(large ? p.large : p.small)}" width="${p.w}" height="${p.h}" alt="${esc(alt || p.caption)}"${srcset(root, p, sizes)}${lazy ? ' loading="lazy"' : ' fetchpriority="high"'}>`;
}

function page({ path, title, description, current, body, settings, ogPhoto, root, head = '' }) {
  root = root == null ? '../'.repeat(path.split('/').length - 1) : root;
  const full = title ? `${title}｜${NAME}` : `${NAME}｜台語班、讀冊會、出遊`;
  const base = settings.siteUrl ? settings.siteUrl.replace(/\/?$/, '/') : '';
  const nav = NAV.map(([href, label]) =>
    `<a href="${root}${href}index.html"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const main = body(root);
  return `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SAFE}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(title || NAME)}">
<meta property="og:description" content="${esc(description)}">
${base ? `<meta property="og:url" content="${esc(base + path.replace(/index\.html$/, ''))}">
<meta property="og:image" content="${esc(base + (ogPhoto || settings.heroPhoto).large)}">
` : ''}${base && path !== '404.html' ? `<link rel="canonical" href="${esc(base + path.replace(/index\.html$/, ''))}">\n` : ''}${head}<link rel="icon" type="image/png" sizes="96x96" href="${root}assets/favicon.png">
<link rel="apple-touch-icon" href="${root}assets/touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${esc(fontLink(`${main}${nav}${NAME}跳到主要內容2003 年成立，推廣台灣語文的非營利團體Facebook 社團`))}">
<link rel="stylesheet" href="${root}assets/style.css">
</head>
<body>
<a class="skip" href="#main">跳到主要內容</a>
<header class="bar"><div class="wrap"><a class="brand" href="${root}index.html"><img src="${root}assets/emblem.png" width="60" height="60" alt=""><b>${NAME}</b></a>
<nav aria-label="主選單">${nav}</nav></div></header>
<main id="main">
${main}
</main>
<footer><div class="wrap"><p><b>${NAME}</b>2003 年成立，推廣台灣語文的非營利團體</p><a href="${esc(settings.facebook)}">Facebook 社團</a></div></footer>
<script src="${root}assets/site.js" defer></script>
</body>
</html>
`;
}

// 沒有照片的活動，把活動名稱寫在紅布條上
function card(root, e) {
  const top = e.photos.length
    ? `<div class="ph">${img(root, e.photos[0], { alt: e.photos[0].caption || e.title })}</div><h3>${esc(e.title)}</h3>`
    : `<div class="ph flag"><h3>${esc(e.title)}</h3></div>`;
  return `<li><a class="card" href="${root}events/${esc(e.id)}/index.html">${top}<p>${showDate(e.date)}${e.place ? `<br>${esc(e.place)}` : ''}</p></a></li>`;
}

function gallery(root, photos, fallback) {
  return `<ul class="gallery">${photos.map((p, i) => {
    const alt = p.caption || `${fallback}，第 ${i + 1} 張照片`;
    return `<li style="--r:${(p.w / p.h).toFixed(3)}"><a class="zoom" href="${root}${esc(p.large)}">${img(root, p, { alt })}</a>${p.caption ? `<p>${esc(p.caption)}</p>` : ''}</li>`;
  }).join('')}</ul>`;
}

function joinBand(root, s) {
  return `<section class="band"><div class="wrap"><img src="${root}assets/emblem.png" width="130" height="130" alt=""><div><h2>歡迎來做伙</h2><p>設籍或在台北市工作，滿 20 歲就能加入。入會費 ${esc(s.feeJoin)}，年費 ${esc(s.feeYear)}。</p></div><a class="btn light" href="${root}join/index.html">加入協會</a></div></section>`;
}

function meetings(root, s) {
  return `<ul class="fix">
<li><strong>${esc(s.classTime)}</strong><div><h3>台語初級研習班</h3><p>在${esc(s.classPlace)}，${esc(s.classFee)}。從台羅拼音開始教。</p></div></li>
<li><strong>${esc(s.readingTime)}</strong><div><h3>讀冊會</h3><p>請學者和老師來演講，講歷史、詩歌、諺語和南管。</p></div></li>
<li><strong>${esc(s.workshopTime)}</strong><div><h3>教師教學研討會</h3><p>台語老師在${esc(s.workshopPlace)}交換教學經驗。</p></div></li>
</ul>`;
}

function homePage(c, events) {
  const s = c.settings;
  const trips = events.filter((e) => e.type === '出遊' && e.photos.length && e.photos[0].from !== s.heroPhoto.from).slice(0, 3);
  return (root) => `<div class="hero">${img(root, s.heroPhoto, { large: true, lazy: false })}<div class="rope"></div><div class="cloth"><h1>${NAME}</h1></div></div>
<div class="say"><div class="wrap"><p>咱來講台語、讀台文，有閒就相約來去踏青。</p><div class="btns"><a class="btn" href="${root}classes/index.html">來上台語班</a><a class="btn alt" href="${root}events/trips/index.html">看出遊照片</a></div></div></div>
<section class="s wrap"><h2>最近活動</h2><ul class="cards">${events.slice(0, 3).map((e) => card(root, e)).join('')}</ul><p class="more"><a href="${root}events/index.html">看全部活動</a></p></section>
<section class="s wrap"><h2>上課和讀冊會</h2>${meetings(root, s)}<p class="more"><a href="${root}classes/index.html">看上課地點和內容</a></p></section>
${trips.length ? `<section class="s wrap"><h2>出遊照片</h2><ul class="trip n${trips.length}">${trips.map((e) =>
    `<li><a href="${root}events/${esc(e.id)}/index.html">${img(root, e.photos[0], { large: true, sizes: '(max-width:820px) 250px, 740px', alt: e.photos[0].caption || e.title })}<span>${esc(e.date.slice(0, 4))} ${esc(e.title)}</span></a></li>`).join('')}</ul></section>` : ''}
${joinBand(root, s)}`;
}

function listPage(events, type) {
  const shown = type ? events.filter((e) => e.type === type.name) : events;
  const years = [...new Set(shown.map((e) => e.date.slice(0, 4)))];
  return (root) => `<div class="wrap"><h1>活動</h1>
<nav class="tabs" aria-label="活動種類">${[{ name: '全部', slug: '' }, ...TYPES].map((t) => {
    const on = t.slug === (type ? type.slug : '');
    return `<a href="${root}events/${t.slug ? `${t.slug}/` : ''}index.html"${on ? ' aria-current="page"' : ''}>${t.name}</a>`;
  }).join('')}</nav>
${years.map((y) => `<section class="year"><h2>${y} 年</h2><ul class="cards">${shown.filter((e) => e.date.startsWith(y)).map((e) => card(root, e)).join('')}</ul></section>`).join('\n')
    || '<p class="empty">這一類還沒有活動，先看看<a href="../index.html">全部活動</a>。</p>'}</div>`;
}

function eventPage(e, newer, older) {
  const [lead, ...rest] = e.photos;
  const type = TYPES.find((t) => t.name === e.type) || TYPES[TYPES.length - 1];
  const step = (root, x, label) => (x ? `<a href="${root}events/${esc(x.id)}/index.html"><small>${label}</small>${esc(x.title)}</a>` : '<span></span>');
  return (root) => `<article class="wrap event"><h1>${esc(e.title)}</h1>
<div class="lead${lead ? '' : ' plain'}">${lead ? `<div><a class="zoom" href="${root}${esc(lead.large)}">${img(root, lead, { large: true, lazy: false, alt: lead.caption || e.title })}</a></div>` : ''}
<div class="about"><dl><div><dt>日期</dt><dd>${showDate(e.date)}</dd></div>${e.place ? `<div><dt>地點</dt><dd>${esc(e.place)}</dd></div>` : ''}<div><dt>種類</dt><dd><a href="${root}events/${type.slug}/index.html">${type.name}</a></dd></div></dl>${paras(e.text)}</div></div>
${rest.length ? `<h2>更多照片</h2>${gallery(root, rest, e.title)}` : ''}
<nav class="steps" aria-label="其他活動">${step(root, newer, '較新的活動')}${step(root, older, '較早的活動')}</nav>
<p class="more"><a href="${root}events/index.html">看全部活動</a></p></article>`;
}

function classesPage(c) {
  const s = c.settings;
  const p = c.pagePhotos;
  const map = (q) => `https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(q)}`;
  const block = (root, photo, title, rows, more) => `<section class="meet"><div class="ph">${img(root, photo)}</div><div><h2>${title}</h2><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${more}</div></section>`;
  const mapLink = (place) => `<br><a href="${map(String(place || '').replace(/\s*\d+\s*樓$/, ''))}">看地圖</a>`;
  const talks = String(s.talks || '').split('\n').map((l) => l.split('／').map((x) => x.trim())).filter(([t]) => t);
  return (root) => `<div class="wrap"><h1>上課和讀冊會</h1>
${block(root, p.class, '台語初級研習班', [
    ['時間', `${esc(s.classTime)}<br>每年兩期，一期四個月`],
    ['地點', `${esc(s.classPlace)}${s.classAddress ? `<br>${esc(s.classAddress)}` : ''}${mapLink(s.classPlace)}`],
    ['費用', esc(s.classFee)],
    ['對象', '社區民眾都可以參加'],
  ], '<p>前六週學台羅拼音，再學常用字詞。後面讀繪本故事、俗諺語、激骨話和囡仔古，也認識台灣戲曲。</p>')}
${block(root, p.reading, '讀冊會', [
    ['時間', esc(s.readingTime)],
    ['地點', `${esc(s.readingPlace)}${mapLink(s.readingPlace)}`],
  ], `<p>請學者和老師來演講，也請會員老師分享經驗。</p>${talks.length ? `<h3>講過的題目</h3><ul class="talks">${talks.map(([t, who]) => `<li><b>${esc(t)}</b>${esc(who)}</li>`).join('')}</ul>` : ''}`)}
${block(root, p.workshop, '教師教學研討會', [
    ['時間', esc(s.workshopTime)],
    ['地點', `${esc(s.workshopPlace)}${mapLink(s.workshopPlace)}`],
  ], '<p>請有經驗的台語老師分享教學方法，大家互相鼓勵、彼此切磋。</p>')}
<div class="ask"><h2>想參加？</h2><p>先到協會的 Facebook 社團確認時間和地點，再出門。</p><a class="btn" href="${esc(s.facebook)}">到 Facebook 社團</a></div></div>`;
}

function aboutPage(c) {
  return (root) => `<div class="wrap"><h1>關於協會</h1>
<p class="aim">以振興台灣本土語文，推廣台灣本土文化為宗旨。</p>
<div class="two"><section><h2>阮咧做啥物</h2><ul class="tasks"><li>推廣台灣語文</li><li>辦理台灣母語的教學研習</li><li>協調爭取母語教學機會</li><li>成立讀書會，辦活動讓會員交流聯誼</li><li>出版書籍、雜誌和影音</li><li>研究台灣語文</li></ul></section>
<section><h2>一路行來</h2><dl class="line"><div><dt>2003 年</dt><dd>協會成立</dd></div><div><dt>2024 年</dt><dd>獲得「本土語言傑出貢獻獎」團體組</dd></div><div><dt>2024 年 12 月</dt><dd>和其他團體合辦第一屆「全國台語政策民間會議」</dd></div></dl></section></div>
</div>
<blockquote class="quote"><div class="wrap"><p>阮的向望就是曾經予人禁止的台語，會當佇咱生活的這塊土地普遍化，實實在在活活潑潑佇咱的生活中開喙講出來。</p><footer>第十一屆會長致詞</footer></div></blockquote>
<div class="wrap"><h2>協會剪影</h2>${gallery(root, c.pagePhotos.about, '協會剪影')}</div>
${joinBand(root, c.settings)}`;
}

function joinPage(c) {
  const s = c.settings;
  return (root) => `<div class="wrap"><h1>加入協會</h1>
<div class="lead"><div>${img(root, c.pagePhotos.join, { large: true, lazy: false })}</div>
<div class="about"><h2>誰可以加入</h2><p>設籍台北市，或在台北市工作，年滿 20 歲，認同協會宗旨的人。</p><h2>怎麼加入</h2><p>到 Facebook 社團留言，說你想加入。填好入會申請書，經理事通過，再繳入會費就完成了。</p><a class="btn" href="${esc(s.facebook)}">到 Facebook 社團</a></div></div>
<h2>會費</h2><dl class="fees"><div><dt>入會費</dt><dd>${esc(s.feeJoin)}</dd></div><div><dt>每年會費</dt><dd>${esc(s.feeYear)}</dd></div><div><dt>永久會員</dt><dd>${esc(s.feeLifetime)}以上<small>基本會員一次繳交</small></dd></div></dl>
<h2>其他會員</h2><p class="read"><b>贊助會員：</b>設籍台北市，願意贊助協會發展的人。</p><p class="read"><b>榮譽會員：</b>協助協會發展有貢獻，經理事會通過的人。</p></div>`;
}

function renderSite(content) {
  const s = content.settings;
  const events = content.events.slice().sort(byNewest);
  const out = {};
  const base = s.siteUrl ? s.siteUrl.replace(/\/?$/, '/') : '';
  // 給搜尋引擎看的協會資料，畫面上看不到
  // WebSite 的名稱是 Google 搜尋結果上顯示的網站名稱
  const site = { '@type': 'WebSite', name: NAME, alternateName: '台北市台語協會', url: base };
  const org = { '@type': 'Organization', name: NAME, alternateName: '台北市台語協會', url: base, logo: `${base}assets/emblem.png`, foundingDate: '2003', sameAs: [s.facebook] };
  const about = { '@context': 'https://schema.org', '@graph': [site, org] };
  // Google 驗證有兩種給法：一段碼放在首頁，或一個 googleXXXX.html 檔
  const verifyFile = /^google[0-9a-f]+\.html$/.test(s.googleVerify || '');
  const add = (path, o) => { out[path] = page({ path, settings: s, ...o }); };

  add('index.html', { title: '', current: '', head: base ? `${s.googleVerify && !verifyFile ? `<meta name="google-site-verification" content="${esc(s.googleVerify)}">\n` : ''}<script type="application/ld+json">${JSON.stringify(about).replace(/</g, '\\u003c')}</script>\n` : '', description: '咱來講台語、讀台文，有閒就相約來去踏青。看協會的活動、台語班、讀冊會和出遊照片。', body: homePage(content, events) });
  add('events/index.html', { title: '活動', current: 'events/', description: '協會的出遊、讀冊會、台語班和其他活動。', body: listPage(events) });
  TYPES.forEach((t) => add(`events/${t.slug}/index.html`, { title: `活動：${t.name}`, current: 'events/', description: `協會的活動：${t.name}`, body: listPage(events, t) }));
  events.forEach((e, i) => add(`events/${e.id}/index.html`, {
    title: e.title, current: 'events/', ogPhoto: e.photos[0],
    description: `${showDate(e.date)}。${String(e.text || '').replace(/\s+/g, ' ').slice(0, 80)}`,
    body: eventPage(e, events[i - 1], events[i + 1]),
  }));
  add('classes/index.html', { title: '上課和讀冊會', current: 'classes/', ogPhoto: content.pagePhotos.class, description: `台語初級研習班${s.classTime}，${s.classFee}。讀冊會${s.readingTime}。`, body: classesPage(content) });
  add('about/index.html', { title: '關於協會', current: 'about/', description: '以振興台灣本土語文，推廣台灣本土文化為宗旨，2003 年成立。', body: aboutPage(content) });
  add('join/index.html', { title: '加入協會', current: 'join/', ogPhoto: content.pagePhotos.join, description: `入會費 ${s.feeJoin}，每年會費 ${s.feeYear}。`, body: joinPage(content) });
  // 找不到頁面時，網址可能在任何一層，所以從網站根目錄連
  add('404.html', { title: '找不到這一頁', root: '/', description: '找不到這一頁', body: (root) => `<div class="wrap"><h1>找不到這一頁</h1><p>這一頁可能已經移走了。</p><p class="more"><a href="${root}index.html">回首頁</a></p></div>` });
  if (base) {
    const pages = Object.keys(out).filter((p) => p !== '404.html').map((p) => `<url><loc>${esc(encodeURI(base + p.replace(/index\.html$/, '')))}</loc></url>`);
    out['sitemap.xml'] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.join('\n')}\n</urlset>\n`;
    if (verifyFile) out[s.googleVerify] = `google-site-verification: ${s.googleVerify}`;
    out['robots.txt'] = `User-agent: *\nAllow: /\n\nSitemap: ${base}sitemap.xml\n`;
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = { renderSite, showDate };
