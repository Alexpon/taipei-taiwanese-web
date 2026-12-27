// node --test：用假的試算表、雲端硬碟、Firebase，把「填表 → 打勾 → 網站更新」和管理頁跑一遍
const test = require('node:test');
const assert = require('node:assert');
const { world, content, jpeg } = require('./fake-google.js');

const C = { 公開: 1, 活動名稱: 3, 日期: 4, 說明: 6, 照片: 7, 狀態: 9 };

test('setup 匯入現有內容，重複執行不會多出東西', () => {
  const g = world();
  g.run('setup()');
  assert.deepEqual(g.sheets.map((s) => s.getName()).sort(), ['固定資料', '活動', '照片紀錄', '版面照片', '管理員', '表單回應 1'].sort());
  assert.deepEqual([...g.triggers].sort(), ['catchUp', 'formSubmitted', 'sheetChanged', 'sheetEdited']);
  assert.equal(g.rows().length, 2);
  assert.equal(g.rows()[0].照片說明, '圖2\n圖3');
});

test('填表 → 等打勾 → 打勾上網站 → 取消就拿掉', () => {
  const g = world();
  g.run('requestPublish()');
  assert.ok(g.page('events/20261226-a/index.html').includes('讀冊會甲'));
  assert.equal(g.versions[Object.keys(g.versions)[0]].config.headers[0].headers['X-Robots-Tag'], 'noindex');

  const [a, b] = [g.addPhoto('a'), g.addPhoto('b')];
  g.submit(['出遊', '大溝溪', g.run('new Date("2027-01-16T00:00:00+08:00")'), '真歡喜', `https://drive.google.com/open?id=${a}, https://drive.google.com/open?id=${b}`]);
  let [row] = g.rows();
  assert.deepEqual([row.公開, row.種類, row.活動名稱, row.日期, row.狀態], [false, '出遊', '大溝溪', '2027-01-16', '等幹部看過打勾']);
  assert.ok(!g.page('events/index.html').includes('大溝溪'));

  const before = Object.keys(g.versions).length;
  g.edit('活動', 2, C.說明, '改說明'); // 還沒公開的改了不用更新
  assert.equal(Object.keys(g.versions).length, before);

  g.fetched = [];
  g.edit('活動', 2, C.公開, true);
  [row] = g.rows();
  const html = g.page(`events/${row.代號}/index.html`);
  assert.ok(html.includes('大溝溪') && html.includes('改說明'));
  assert.equal((html.match(/class="zoom"/g) || []).length, 2);
  assert.match(row.狀態, /^已放上預覽網址/);
  assert.equal(new Set(g.fetched).size, 2, '只處理新照片');

  g.edit('活動', 2, C.公開, false);
  assert.ok(!g.page('events/index.html').includes('大溝溪'));
  assert.equal(g.rows()[0].狀態, '沒有公開');
});

test('網站上的照片沒有拍攝地點，網頁裡的連結都找得到檔案', () => {
  const g = world();
  g.run('requestPublish()');
  const files = g.channels.draft.files;
  for (const [p, h] of Object.entries(files)) if (p.endsWith('.jpg')) assert.ok(!g.store[h].includes('GPS'), p);
  for (const p of Object.keys(files).filter((f) => f.endsWith('.html'))) {
    const html = g.store[files[p]].toString();
    assert.ok(!/undefined|NaN/.test(html), p);
    for (const [, to] of html.matchAll(/ (?:src|href)="((?!https?:|#)[^"]+)"/g)) assert.ok(files[new URL(to, `https://x${p}`).pathname.replace(/\/$/, '/index.html')], `${p} → ${to}`);
  }
});

test('日期寫法', () => {
  const g = world();
  const want = { '2026/12/26': '2026-12-26', '2026-12': '2026-12', 2024: '2024', '115/1/5': '2026-01-05', '民國115年12月26日': '2026-12-26', '2026/12/26（六）': '2026-12-26', '2026/2/30': '', '12/26': '', 下禮拜: '', '': '' };
  for (const [i, o] of Object.entries(want)) assert.equal(g.run(`toDate(${JSON.stringify(i)})`), o, i);
});

test('一筆寫錯只跳過那一筆，並在狀態欄說明', () => {
  const g = world();
  g.edit('活動', 2, C.日期, '下禮拜');
  assert.match(g.rows()[0].狀態, /日期看不懂/);
  assert.ok(g.page('events/index.html').includes('宜蘭') && !g.page('events/index.html').includes('讀冊會甲'));
});

test('照片不是圖、被刪、還在處理：其他照常公開，處理好會自動補', () => {
  const g = world();
  const wait = g.addPhoto('w', { noThumb: true, createdTime: new Date().toISOString() });
  const ids = [g.addPhoto('ok'), g.addPhoto('v', { mimeType: 'video/mp4' }), 'gone'.padEnd(30, 'q'), wait];
  g.edit('活動', 3, C.照片, ids.map((i) => `https://drive.google.com/open?id=${i}`).join('\n'));
  assert.match(g.rows()[1].狀態, /第 2 張照片不是照片。第 3 張照片已經不在雲端硬碟。第 4 張照片還在處理/);
  assert.equal(Object.keys(g.versions).length, 1, '不會馬上連續重試');
  delete g.drive[wait].noThumb;
  g.run('catchUp()');
  assert.equal((g.page('events/2023-b/index.html').match(/class="zoom"/g) || []).length, 2);
  assert.ok(!g.props.waiting);
});

test('更新失敗時舊網站不變、狀態欄說明、之後自動補', () => {
  const g = world();
  g.run('requestPublish()');
  const old = g.channels.draft;
  g.fail = (url) => url.includes('status');
  assert.throws(() => g.edit('活動', 3, C.活動名稱, '宜蘭兩日'), /Firebase 沒有接受/);
  assert.equal(g.channels.draft, old);
  assert.match(g.rows()[1].狀態, /沒有更新成功，原本的網站沒有變/);
  g.fail = null;
  g.run('catchUp()');
  assert.ok(g.page('events/2023-b/index.html').includes('宜蘭兩日'));
  assert.match(g.rows()[1].狀態, /^已放上/);
});

test('固定資料：改了會更新，清空會擋下來', () => {
  const g = world();
  const at = (label) => g.tab('固定資料').getDataRange().getValues().findIndex(([k]) => k === label) + 1;
  g.edit('固定資料', at('入會費'), 2, '200 元');
  assert.ok(g.page('join/index.html').includes('200 元'));
  assert.throws(() => g.edit('固定資料', at('入會費'), 2, ''), /「入會費」是空的/);
  assert.ok(g.page('join/index.html').includes('200 元'));
  assert.match(String(g.tab('固定資料').getRange(at('網站狀態（自動填）'), 2).getValues()[0][0]), /「入會費」是空的/);
  g.edit('固定資料', at('入會費'), 2, '200 元');
  assert.ok(g.page('classes/index.html').includes('<b>題目甲</b>講者甲'));
  g.edit('固定資料', at('讀冊會講過的題目'), 2, '');
  g.edit('固定資料', at('台語班地址'), 2, '乙路 2 號');
  const html = g.page('classes/index.html');
  assert.ok(html.includes('乙路 2 號') && !html.includes('甲路 1 號') && !html.includes('講過的題目'));
});

test('複製整列會換新代號，不會蓋掉原本那場', () => {
  const g = world();
  const s = g.tab('活動');
  s.getRange(4, 1, 1, 10).setValues(s.getRange(2, 1, 1, 10).getValues());
  g.edit('活動', 4, C.活動名稱, '讀冊會乙');
  const rows = g.rows();
  assert.notEqual(rows[0].代號, rows[2].代號);
  const list = g.page('events/index.html');
  assert.ok(list.includes('讀冊會甲') && list.includes('讀冊會乙'));
});

test('Firebase 沒留舊照片時會重新拿', () => {
  const g = world();
  g.run('requestPublish()');
  g.files.clear();
  g.fetched = [];
  g.edit('活動', 3, C.說明, '改');
  assert.ok(g.fetched.length > 0);
  assert.ok(g.page('events/2023-b/index.html').includes('改'));
});

test('goLive 之後才更新正式網址', () => {
  const g = world();
  g.run('requestPublish()');
  assert.ok(!g.channels.live);
  g.run('goLive()');
  assert.ok(g.page('index.html', 'live').includes('https://demo.web.app/'));
  assert.ok(!('X-Robots-Tag' in g.channels.live.config.headers[0].headers));
  assert.match(g.rows()[0].狀態, /^已公開/);
});

test('有人正在更新時不會同時跑兩個', () => {
  const g = world();
  g.locked = true;
  g.run('requestPublish()');
  assert.equal(Object.keys(g.versions).length, 0);
  g.locked = false;
  g.run('catchUp()');
  assert.ok(g.channels.draft);
});

/* ---------- 管理頁 ---------- */

const fresh = (more = {}) => ({ type: '出遊', title: '大溝溪', date: '2027-01-16', place: '內湖', text: '真歡喜', open: true, photos: [], ...more });
const jpegText = (id = 'x') => jpeg(id, 800).toString('base64');

test('管理頁：沒登入、信箱沒驗證、不在名單上都進不去，也改不到東西', () => {
  const g = world();
  g.person('a@example.com', { emailVerified: false });
  g.tab('管理員').getRange(3, 1).setValue('a@example.com');
  g.person('stranger@gmail.com');
  const before = JSON.stringify(g.tab('活動').cells);
  for (const action of ['list', 'thumbs', 'photo', 'save', 'fixed', 'publish', 'admins', 'goLive', 'constructor']) {
    assert.equal(g.admin(undefined, action, { event: fresh() }).code, 'login', action);
    assert.equal(g.admin('fake-token', action, { event: fresh() }).code, 'login', action);
    assert.equal(g.admin('a@example.com', action, { event: fresh() }).code, 'login', action);
    assert.equal(g.admin('stranger@gmail.com', action, { event: fresh() }).code, 'denied', action);
  }
  assert.equal(JSON.stringify(g.tab('活動').cells), before);
  assert.equal(Object.keys(g.versions).length, 0);
  assert.match(g.admin('owner@gmail.com', 'goLive').error, /看不懂/, '管理頁不能正式公開');
});

test('管理頁：名單加人就進得去，刪掉就進不去；協會帳號永遠可以', () => {
  const g = world();
  g.person('tan.a.hua@gmail.com');
  const cell = g.tab('管理員').getRange(3, 1);
  cell.setValue(' TanAHua@Gmail.com ');
  assert.ok(g.admin('tan.a.hua@gmail.com', 'list').ok);
  cell.setValue('');
  assert.equal(g.admin('tan.a.hua@gmail.com', 'list').code, 'denied');
  g.tab('管理員').getRange(2, 1).setValue('');
  assert.ok(g.admin('owner@gmail.com', 'list').ok);
});

test('管理頁：新增活動和照片 → 上網站 → 改 → 拿下來', () => {
  const g = world();
  const me = 'owner@gmail.com';
  const [a, b] = [g.admin(me, 'photo', { data: jpegText('a') }), g.admin(me, 'photo', { data: jpegText('b') })];
  assert.ok(a.id && b.id && a.id !== b.id);
  assert.ok(!g.drive[a.id].bytes.includes('GPS'), '拍攝地點不進雲端硬碟');
  assert.equal(g.drive[a.id].parents[0], g.drive[b.id].parents[0]);
  assert.equal(g.drive[g.drive[a.id].parents[0]].name, '管理頁上傳的照片');

  const { id } = g.admin(me, 'save', { event: fresh({ photos: [{ id: a.id, caption: '第一張' }, { id: b.id, caption: '' }] }) });
  assert.match(id, /^20270116-/);
  assert.deepEqual(g.admin(me, 'publish'), { ok: true, busy: false, waiting: false });
  let html = g.page(`events/${id}/index.html`);
  assert.ok(html.includes('大溝溪') && html.includes('第一張'));
  assert.equal((html.match(/class="zoom"/g) || []).length, 2);

  let e = g.admin(me, 'list').events.find((x) => x.id === id);
  assert.ok(e.open && !e.waiting && g.channels.draft.files[`/${e.photos[0].src}`]);
  assert.ok(g.admin(me, 'save', { event: { ...e, title: '大溝溪兩日', photos: [e.photos[1]] } }).ok);
  g.admin(me, 'publish');
  html = g.page(`events/${id}/index.html`);
  assert.ok(html.includes('大溝溪兩日') && !html.includes('第一張'));

  e = g.admin(me, 'list').events.find((x) => x.id === id);
  g.admin(me, 'save', { event: { ...e, open: false } });
  g.admin(me, 'publish');
  assert.ok(!g.page('events/index.html').includes('大溝溪'));
  assert.equal(g.rows().filter((r) => r.代號 === id).length, 1, '試算表裡還在');
});

test('管理頁：會員投稿看得到縮圖，先存著還是等幹部看，放上去才公開', () => {
  const g = world();
  const me = 'owner@gmail.com';
  const p = g.addPhoto('m');
  const secret = g.addPhoto('secret');
  g.submit(['出遊', '=IMPORTXML("x")', g.run('new Date("2027-01-16T00:00:00+08:00")'), '=1+1', `https://drive.google.com/open?id=${p}`]);
  let e = g.admin(me, 'list').events.find((x) => x.waiting);
  assert.equal(e.title, 'IMPORTXML("x")', '會員填的字不會變成公式');
  assert.equal(e.text, '1+1');
  const { thumbs } = g.admin(me, 'thumbs', { ids: [p, secret] });
  assert.deepEqual(Object.keys(thumbs), [p], '沒寫在活動裡的檔案拿不到');

  g.admin(me, 'save', { event: { ...e, title: '投稿', open: false } });
  e = g.admin(me, 'list').events.find((x) => x.id === e.id);
  assert.ok(e.waiting && e.title === '投稿');
  g.admin(me, 'save', { event: { ...e, open: true } });
  g.admin(me, 'publish');
  assert.ok(g.page('events/index.html').includes('投稿'));
});

test('管理頁：兩個人同時改，後面那個會被擋下來', () => {
  const g = world();
  const me = 'owner@gmail.com';
  const [e] = g.admin(me, 'list').events;
  assert.ok(g.admin(me, 'save', { event: { ...e, title: '先改的' } }).ok);
  assert.equal(g.admin(me, 'save', { event: { ...e, title: '後改的' } }).code, 'changed');
  assert.equal(g.rows()[0].活動名稱, '先改的');
  assert.equal(g.admin(me, 'save', { event: fresh({ id: 'gone' }) }).code, 'changed');
});

test('管理頁：填錯會說原因，不會存進去', () => {
  const g = world();
  const me = 'owner@gmail.com';
  const n = g.rows().length;
  for (const [bad, why] of [[{ title: '  ' }, /活動名稱/], [{ date: '2027-02-30' }, /日期/], [{ type: '別的' }, /哪一種/], [{ photos: [{ id: '../x' }] }, /還沒傳好/]]) {
    assert.match(g.admin(me, 'save', { event: fresh(bad) }).error, why);
  }
  assert.match(g.admin(me, 'photo', { data: Buffer.from('<html>').toString('base64') }).error, /不是照片/);
  assert.match(g.admin(me, 'fixed', { values: { 入會費: '' } }).error, /不能空白/);
  assert.match(g.admin(me, 'fixed', { values: { 'Facebook 社團網址': 'javascript:alert(1)' } }).error, /https/);
  assert.equal(g.rows().length, n);
});

test('管理頁：改會費會更新網站；更新失敗會說，內容不會不見', () => {
  const g = world();
  const me = 'owner@gmail.com';
  g.admin(me, 'fixed', { values: { 入會費: '300 元', 亂寫的: 'x' } });
  g.admin(me, 'publish');
  assert.ok(g.page('join/index.html').includes('300 元'));
  g.admin(me, 'fixed', { values: { 入會費: '400 元' } });
  g.fail = (url) => url.includes('status');
  assert.match(g.admin(me, 'publish').error, /內容存好了，但網站沒有更新成功/);
  g.fail = null;
  g.locked = true;
  assert.equal(g.admin(me, 'publish').busy, true);
  g.locked = false;
  g.run('catchUp()');
  assert.ok(g.page('join/index.html').includes('400 元'));
});

test('網站上有管理頁，設定檔不含協會信箱', () => {
  const g = world();
  g.run('requestPublish()');
  assert.ok(g.page('admin/index.html').includes('noindex'));
  assert.ok(g.page('admin/config.js').includes('"apiKey":"KEY"'));
  assert.ok(!Object.values(g.channels.draft.files).some((h) => g.store[h].includes('owner@gmail.com')));
});

test('誰可以管理：只有協會帳號能加人、拿掉人，馬上有效', () => {
  const g = world();
  const me = 'owner@gmail.com';
  g.person('hua@gmail.com');
  assert.equal(g.admin('hua@gmail.com', 'list').code, 'denied');
  assert.deepEqual(g.admin(me, 'admins', { add: ' Hua@Gmail.com ', name: '阿華' }).admins, [{ email: 'hua@gmail.com', name: '阿華' }]);
  assert.equal(g.admin('hua@gmail.com', 'list').owner, false);
  assert.equal(g.admin(me, 'list').owner, true);
  for (const more of [{}, { add: 'x@gmail.com' }, { remove: me }]) assert.match(g.admin('hua@gmail.com', 'admins', more).error, /只有協會帳號/);
  assert.match(g.admin(me, 'admins', { add: 'h.u.a@gmail.com' }).error, /已經在名單/);
  for (const bad of ['hua', '=A1@x.com', 'a b@gmail.com']) assert.match(g.admin(me, 'admins', { add: bad }).error, /打錯/);
  g.admin(me, 'admins', { add: 'b@example.com' });
  assert.deepEqual(g.admin(me, 'admins', { remove: 'hua@gmail.com' }).admins.map((p) => p.email), ['b@example.com']);
  assert.equal(g.admin('hua@gmail.com', 'list').code, 'denied');
  g.admin(me, 'admins', { remove: me });
  assert.ok(g.admin(me, 'list').ok);
});

test('程式換新版以後，不用人按，網站會自己更新一次', () => {
  const g = world();
  g.run('catchUp()');
  assert.equal(Object.keys(g.versions).length, 1);
  g.run('catchUp()');
  assert.equal(Object.keys(g.versions).length, 1, '沒換版就不重做');
  g.props.build = 'old';
  g.run('catchUp()');
  assert.equal(Object.keys(g.versions).length, 2);
  assert.ok(!g.channels.live, '還是只有預覽網址');
});

test('安全：假造、過期、別的專案、不是用 Google 登入的憑證都沒用', () => {
  const g = world();
  const me = 'owner@gmail.com';
  assert.ok(g.admin(g.token(me), 'list').ok);
  const asked = g.asked;
  for (const more of [{ aud: 'other' }, { exp: Date.now() / 1000 - 5 }, { firebase: { sign_in_provider: 'password' } }, { firebase: null }, { email: null }]) assert.equal(g.admin(g.token(me, more), 'list').code, 'login', JSON.stringify(more));
  for (const junk of ['', 'a.b.c', 'x'.repeat(9000), 'h.e30.ok']) assert.equal(g.admin(junk, 'list').code, 'login');
  assert.equal(g.asked, asked, '一看就不對的不用問 Google');
  assert.equal(g.admin(g.token(me, {}, 'forged'), 'list').code, 'login', '冒用協會信箱但簽名是假的');
});

test('安全：外人一直試，不會用光額度，幹部還是進得去', () => {
  const g = world();
  const asked = g.asked;
  for (let i = 0; i < 200; i++) g.admin(g.token(`bot${i}@example.com`, {}, 'forged'), 'list');
  assert.ok(g.asked - asked <= 60);
  assert.ok(g.admin('owner@gmail.com', 'list').ok);
});

test('安全：網頁帶著防護設定，管理頁不能被別的網站包起來', () => {
  const g = world();
  g.run('requestPublish()');
  const { headers } = g.channels.draft.config;
  assert.equal(headers.find((h) => h.glob === '/admin/**').headers['X-Frame-Options'], 'DENY');
  for (const p of Object.keys(g.channels.draft.files).filter((f) => f.endsWith('.html'))) assert.ok(/Content-Security-Policy" content="default-src 'none'; script-src 'self'/.test(g.page(p.slice(1))), p);
  assert.ok(g.page('admin/index.html').includes('frame-src https://demo.firebaseapp.com'));
  for (const p of ['index.html', 'events/index.html']) assert.ok(!/<script>|\son\w+=/.test(g.page(p)), '沒有寫在網頁裡的程式');
});

test('設定寫了 live 才會自動正式公開，沒寫就只到預覽網址', () => {
  const draft = world();
  draft.run('catchUp()');
  assert.ok(draft.channels.draft && !draft.channels.live);
  const g = world(content(), { live: true });
  g.run('catchUp()');
  assert.ok(g.page('index.html', 'live').includes('https://demo.web.app/'));
  assert.ok(!g.channels.live.config.headers.some((h) => 'X-Robots-Tag' in h.headers));
  const n = Object.keys(g.versions).length;
  g.run('catchUp()');
  assert.equal(Object.keys(g.versions).length, n, '只公開一次');
});

test('Google 驗證碼有寫才放在首頁', () => {
  const g = world(content(), { googleVerify: 'abc-123' });
  g.run('requestPublish()');
  assert.ok(g.page('index.html').includes('<meta name="google-site-verification" content="abc-123">'));
  assert.ok(g.page('sitemap.xml').includes('/events/20261226-a/') && g.page('robots.txt').includes('sitemap.xml'));
  const f = world(content(), { googleVerify: 'google12ab.html' });
  f.run('requestPublish()');
  assert.equal(f.page('google12ab.html'), 'google-site-verification: google12ab.html');
  assert.ok(!f.page('sitemap.xml').includes('google12ab') && !f.page('index.html').includes('google12ab'));
  const none = world();
  none.run('requestPublish()');
  assert.ok(!none.page('index.html').includes('google-site-verification'));
});
