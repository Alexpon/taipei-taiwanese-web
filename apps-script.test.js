// node --test：用假的試算表、雲端硬碟、Firebase，把「填表 → 打勾 → 網站更新」跑一遍
const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');
const zlib = require('zlib');
const crypto = require('crypto');
const { makeSeed, bundle } = require('./build-apps-script.js');

const pic = (n) => ({ from: `src/${n}.jpg`, caption: `圖${n}` });
const content = () => ({
  settings: { siteUrl: '', heroPhoto: pic(1), facebook: 'https://example.com/fb', classTime: '週三', classPlace: '甲館', classAddress: '甲路 1 號', classFee: '免費', readingTime: '月底', readingPlace: '乙館 4 樓', talks: '題目甲／講者甲\n題目乙／講者乙', workshopTime: '兩個月一次', workshopPlace: '丙館', feeJoin: '100 元', feeYear: '1,000 元', feeLifetime: '5,000 元' },
  events: [
    { id: '20261226-a', type: '讀冊會', title: '讀冊會甲', date: '2026-12-26', place: '乙館', text: '說明', photos: [pic(2), pic(3)] },
    { id: '2023-b', type: '出遊', title: '宜蘭', date: '2023', text: '', photos: [] },
  ],
  pagePhotos: { class: pic(4), reading: pic(3), workshop: pic(5), about: [pic(6), pic(7)], join: pic(8) },
});

// SOI、APP1（假裝是拍攝地點）、SOF0（寬高）、SOS、內容
function jpeg(id, px) {
  const app1 = Buffer.from('Exif\0\0GPS 25.03,121.56');
  const seg = (mark, body) => Buffer.concat([Buffer.from([0xff, mark, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  const w = px, h = px * 0.75;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe1, app1), seg(0xc0, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 3])), seg(0xda, Buffer.from([1])), Buffer.from(`${id}@${px}`), Buffer.from([0xff, 0xd9])]);
}

function world(seedContent = content()) {
  const { seed } = makeSeed(seedContent);
  const g = { sheets: [], props: {}, triggers: [], drive: {}, files: new Set(), versions: {}, channels: {}, fetched: [], fail: null };
  seed.photos.forEach((name) => { g.drive[`drv${name.replace(/\W/g, '_')}`.padEnd(30, 'x')] = { name, mimeType: 'image/jpeg' }; });

  const range = (sheet, r, c, nr = 1, nc = 1) => {
    const self = {
      getSheet: () => sheet, getRow: () => r, getColumn: () => c, getLastRow: () => r + nr - 1, getLastColumn: () => c + nc - 1,
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (sheet.cells[r - 1 + i] || [])[c - 1 + j] ?? '')),
      setValues: (v) => {
        assert.equal(v.length, nr); v.forEach((row) => assert.equal(row.length, nc));
        v.forEach((row, i) => row.forEach((x, j) => { (sheet.cells[r - 1 + i] = sheet.cells[r - 1 + i] || [])[c - 1 + j] = x; }));
        return proxy;
      },
      setValue: (v) => self.setValues([[v]]),
      clearContent: () => self.setValues(Array.from({ length: nr }, () => Array(nc).fill(''))),
    };
    const proxy = new Proxy(self, { get: (t, k) => t[k] || (() => proxy) }); // 格式類的呼叫都當作成功
    return proxy;
  };
  const makeSheet = (name) => {
    const sheet = {
      name, cells: [], getName: () => name, getMaxRows: () => 1000,
      getLastRow: () => sheet.cells.reduce((last, row, i) => ((row || []).some((v) => v !== '' && v !== undefined) ? i + 1 : last), 0),
      getLastColumn: () => Math.max(0, ...sheet.cells.map((row) => (row || []).length)),
      getRange: (...a) => range(sheet, ...a),
      getDataRange: () => range(sheet, 1, 1, Math.max(1, sheet.getLastRow()), Math.max(1, sheet.getLastColumn())),
      insertRowsBefore: (at, n) => sheet.cells.splice(at - 1, 0, ...Array.from({ length: n }, () => [])),
    };
    const proxy = new Proxy(sheet, { get: (t, k) => t[k] || (() => proxy) });
    return proxy;
  };
  const ss = {
    getSheetByName: (n) => g.sheets.find((s) => s.getName() === n) || null,
    insertSheet: (n, at = g.sheets.length) => { const s = makeSheet(n); g.sheets.splice(at, 0, s); return s; },
    deleteSheet: (s) => { g.sheets = g.sheets.filter((x) => x !== s); },
    getFormUrl: () => g.form || null, getId: () => 'SS', getUrl: () => 'https://sheet', setSpreadsheetLocale() {}, setSpreadsheetTimeZone() {},
  };
  ss.insertSheet('工作表1');

  const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)), getContent: () => [...new Int8Array(body)] });
  const site = 'https://firebasehosting.googleapis.com/v1beta1/sites/demo';
  const fetch = (url, o = {}) => {
    const u = new URL(url);
    const body = o.contentType === 'application/json' ? JSON.parse(o.payload) : null;
    if (g.fail && g.fail(url, o)) return reply(500, '壞了');
    if (u.host === 'www.googleapis.com') {
      const f = g.drive[u.pathname.split('/').pop()];
      if (!f) return reply(404, {});
      const id = u.pathname.split('/').pop();
      return reply(200, { mimeType: f.mimeType, trashed: !!f.trashed, createdTime: f.createdTime || '2026-01-01T00:00:00Z', ...(f.noThumb ? {} : { thumbnailLink: `https://lh3.googleusercontent.com/drive-storage/${id}=s220` }) });
    }
    if (u.host === 'lh3.googleusercontent.com') {
      const [, id, px] = u.pathname.match(/drive-storage\/(.+)=s(\d+)-rj$/);
      g.fetched.push(id);
      return reply(200, jpeg(id, Number(px)));
    }
    if (u.host === 'upload-firebasehosting.googleapis.com') {
      const hash = u.pathname.split('/').pop();
      const bytes = Buffer.from(Int8Array.from(o.payload));
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), hash);
      g.files.add(hash); (g.store = g.store || {})[hash] = zlib.gunzipSync(bytes);
      return reply(200, '');
    }
    assert.ok(url.startsWith(site), url);
    const p = u.pathname.replace('/v1beta1/sites/demo', '');
    const m = o.method;
    if (m === 'post' && p === '/versions') { const name = `sites/demo/versions/v${Object.keys(g.versions).length + 1}`; g.versions[name] = { files: {}, config: body.config, status: 'CREATED' }; return reply(200, { name }); }
    if (m === 'post' && p.endsWith(':populateFiles')) {
      const v = g.versions[`sites/demo${p.replace(':populateFiles', '')}`];
      Object.entries(body.files).forEach(([k, h]) => { if (h) v.files[k] = h; else delete v.files[k]; });
      return reply(200, { uploadRequiredHashes: [...new Set(Object.values(body.files))].filter((h) => h && !g.files.has(h)) });
    }
    if (m === 'patch' && p.startsWith('/versions/')) {
      const v = g.versions[`sites/demo${p}`];
      if (Object.values(v.files).some((h) => !g.files.has(h))) return reply(400, '還有檔案沒上傳');
      v.status = body.status; return reply(200, {});
    }
    if (p === '/channels/draft' && m === 'patch') return g.channels.draft ? reply(200, { url: 'https://demo--draft-abc.web.app' }) : reply(404, {});
    if (p === '/channels' && m === 'post') { g.channels.draft = {}; return reply(200, { url: 'https://demo--draft-abc.web.app' }); }
    if (p === '/channels/live' && m === 'patch') return reply(200, {});
    if (p.endsWith('releases') && m === 'post') {
      const v = g.versions[u.searchParams.get('versionName')];
      assert.equal(v.status, 'FINALIZED');
      g.channels[p.includes('draft') ? 'draft' : 'live'] = v; return reply(200, {});
    }
    throw new Error(`沒有預期的呼叫：${m} ${url}`);
  };

  const item = new Proxy({}, { get: () => () => item });
  const form = new Proxy({ setDestination: () => { g.form = 'https://form'; ss.insertSheet('表單回應 1', 0); }, getPublishedUrl: () => 'https://form', getEditUrl: () => 'https://form/edit' }, { get: (t, k) => t[k] || (() => (k.startsWith('add') ? item : form)) });
  const trigger = (fn) => { const t = new Proxy({ create: () => g.triggers.push(fn) }, { get: (x, k) => x[k] || (() => t) }); return t; };
  const chain = new Proxy({}, { get: () => () => chain });
  const ctx = vm.createContext({
    console: { log() {} },
    SpreadsheetApp: { getActive: () => ss, newDataValidation: () => chain },
    DriveApp: { getFoldersByName: () => ({ hasNext: () => true, next: () => ({ getFiles: () => { const l = Object.entries(g.drive); return { hasNext: () => l.length > 0, next: () => { const [id, f] = l.shift(); return { getName: () => f.name, getId: () => id }; } }; } }) }) },
    FormApp: { create: () => form, openByUrl: () => form, DestinationType: { SPREADSHEET: 1 } },
    ScriptApp: { getOAuthToken: () => 'T', getProjectTriggers: () => g.triggers.map((f) => ({ getHandlerFunction: () => f })), newTrigger: trigger },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => g.props[k] ?? null, setProperty: (k, v) => { g.props[k] = v; }, deleteProperty: (k) => { delete g.props[k]; }, getProperties: () => ({ ...g.props }) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => !g.locked, releaseLock() {} }), getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) },
    UrlFetchApp: { fetch, fetchAll: (l) => l.map((r) => fetch(r.url, r)) },
    Utilities: {
      newBlob: (d) => ({ getBytes: () => (typeof d === 'string' ? [...new Int8Array(Buffer.from(d))] : d) }),
      gzip: (b) => ({ getBytes: () => [...new Int8Array(zlib.gzipSync(Buffer.from(Int8Array.from(b.getBytes()))))] }),
      computeDigest: (_, b) => [...new Int8Array(crypto.createHash('sha256').update(Buffer.from(Int8Array.from(b))).digest())],
      DigestAlgorithm: { SHA_256: 1 }, base64Decode: (s) => [...new Int8Array(Buffer.from(s, 'base64'))], getUuid: () => crypto.randomUUID(),
      formatDate: (d, _, f) => (f === 'yyyy-MM-dd' ? new Date(d.getTime() + 288e5).toISOString().slice(0, 10) : '1/2 03:04'),
    },
  });
  vm.runInContext(Object.entries(bundle('demo', seed)).filter(([f]) => f.endsWith('.js')).map(([, s]) => s).join('\n'), ctx);
  g.run = (code) => vm.runInContext(code, ctx);
  g.call = (fn, e) => { ctx.__e = e; return g.run(`${fn}(__e)`); };
  g.tab = (n) => ss.getSheetByName(n);
  g.rows = () => g.run('rowsOf(SpreadsheetApp.getActive().getSheetByName("活動"))');
  g.edit = (tab, row, col, v) => { const r = g.tab(tab).getRange(row, col); r.setValue(v); g.call('sheetEdited', { range: r }); };
  g.page = (path, ch = 'draft') => { const h = g.channels[ch].files[`/${path}`]; return h && g.store[h].toString(); };
  // 會員送出表單
  g.submit = (row) => {
    const s = g.tab('表單回應 1');
    if (!s.getLastRow()) s.getRange(1, 1, 1, 6).setValues([['時間戳記', '這是什麼活動？', '活動名稱', '活動日期', '說幾句話', '活動照片']]);
    const at = s.getLastRow() + 1;
    s.getRange(at, 1, 1, 6).setValues([['now', ...row]]);
    g.call('formSubmitted', { range: s.getRange(at, 1, 1, 6) });
    return at;
  };
  g.addPhoto = (key, extra = {}) => { const id = `new-${key}`.padEnd(30, 'z'); g.drive[id] = { name: key, mimeType: 'image/jpeg', ...extra }; return id; };
  g.run('setup()');
  return g;
}
const C = { 公開: 1, 活動名稱: 3, 日期: 4, 說明: 6, 照片: 7, 狀態: 9 };

test('setup 匯入現有內容，重複執行不會多出東西', () => {
  const g = world();
  g.run('setup()');
  assert.deepEqual(g.sheets.map((s) => s.getName()).sort(), ['固定資料', '活動', '照片紀錄', '版面照片', '表單回應 1'].sort());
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
