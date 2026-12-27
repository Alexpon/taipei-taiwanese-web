// 假的試算表、雲端硬碟、Firebase，給測試用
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

function world(seedContent = content(), config = {}) {
  const { seed } = makeSeed(seedContent);
  const g = { sheets: [], props: {}, triggers: [], drive: {}, files: new Set(), versions: {}, channels: {}, fetched: [], fail: null, people: {}, asked: 0, cache: {} };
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
      deleteRow: (at) => sheet.cells.splice(at - 1, 1),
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
    if (u.host === 'identitytoolkit.googleapis.com') { // 假登入：簽名是 ok 才算真的
      g.asked += 1;
      const [, mid, sig] = body.idToken.split('.');
      const who = sig === 'ok' && g.people[JSON.parse(Buffer.from(mid, 'base64url')).email];
      return who ? reply(200, { users: [who] }) : reply(400, {});
    }
    if (u.host === 'www.googleapis.com' && o.method === 'post') {
      const id = `up-${Object.keys(g.drive).length}`.padEnd(30, 'u');
      if (body) { g.drive[id] = body; return reply(200, { id }); }
      const raw = Buffer.from(Int8Array.from(o.payload));
      const cut = raw.indexOf('image/jpeg\r\n\r\n') + 14;
      g.drive[id] = { ...JSON.parse(raw.toString().match(/\{.*?\}/)[0]), mimeType: 'image/jpeg', bytes: raw.subarray(cut, raw.lastIndexOf('\r\n--')) };
      return reply(200, { id });
    }
    if (u.host === 'www.googleapis.com') {
      const f = g.drive[u.pathname.split('/').pop()];
      if (!f) return reply(404, {});
      const id = u.pathname.split('/').pop();
      return reply(200, { mimeType: f.mimeType, trashed: !!f.trashed, createdTime: f.createdTime || '2026-01-01T00:00:00Z', ...(f.noThumb ? {} : { thumbnailLink: `https://lh3.googleusercontent.com/drive-storage/${id}=s220` }) });
    }
    if (u.host === 'lh3.googleusercontent.com') {
      const [, id, px] = u.pathname.match(/drive-storage\/(.+)=s(\d+)-rj$/);
      g.fetched.push(id);
      return reply(200, (g.drive[id] && g.drive[id].real) || jpeg(id, Number(px)));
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
    CacheService: { getScriptCache: () => ({ get: (k) => g.cache[k] ?? null, put: (k, v) => { g.cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => !g.locked, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => ({ text: t }) }), MimeType: { JSON: 1 } },
    UrlFetchApp: { fetch, fetchAll: (l) => l.map((r) => fetch(r.url, r)) },
    Utilities: {
      newBlob: (d) => ({ getDataAsString: () => Buffer.from(Int8Array.from(d)).toString(), getBytes: () => (typeof d === 'string' ? [...new Int8Array(Buffer.from(d))] : d) }),
      gzip: (b) => ({ getBytes: () => [...new Int8Array(zlib.gzipSync(Buffer.from(Int8Array.from(b.getBytes()))))] }),
      computeDigest: (_, b) => [...new Int8Array(crypto.createHash('sha256').update(Buffer.from(Int8Array.from(b))).digest())],
      DigestAlgorithm: { SHA_256: 1 }, base64Decode: (s) => [...new Int8Array(Buffer.from(s, 'base64'))], base64DecodeWebSafe: (s) => { assert.equal(s.length % 4, 0); return [...new Int8Array(Buffer.from(s, 'base64url'))]; }, base64Encode: (b) => Buffer.from(Int8Array.from(b)).toString('base64'), getUuid: () => crypto.randomUUID(),
      formatDate: (d, _, f) => (f === 'yyyy-MM-dd' ? new Date(d.getTime() + 288e5).toISOString().slice(0, 10) : '1/2 03:04'),
    },
  });
  vm.runInContext(Object.entries(bundle({ siteId: 'demo', apiKey: 'KEY', owner: 'owner@gmail.com', ...config }, seed)).filter(([f]) => f.endsWith('.js')).map(([, s]) => s).join('\n'), ctx);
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
  // 管理頁：as 是登入的信箱
  g.person = (email, extra = {}) => { g.people[email] = { email, emailVerified: true, ...extra }; return email; };
  g.token = (email, more = {}, sig = 'ok') => `h.${Buffer.from(JSON.stringify({ aud: 'demo', exp: Date.now() / 1000 + 3600, email, firebase: { sign_in_provider: 'google.com' }, ...more })).toString('base64url')}.${sig}`;
  g.admin = (as, action, more = {}) => JSON.parse(g.call('doPost', { postData: { contents: JSON.stringify({ ...more, token: /@/.test(as) ? g.token(as) : as, action }) } }).text);
  g.person('owner@gmail.com');
  g.run('setup()');
  return g;
}

module.exports = { world, content, jpeg };
