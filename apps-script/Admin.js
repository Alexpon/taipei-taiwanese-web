// 管理頁（網站的 /admin/）的後端。用協會帳號執行，每次都先確認登入的人在「管理員」名單上。
// 存檔只改試算表，更新網站走原本的 requestPublish()。

const IDENTITY = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
const ACTIONS = { list: adminList, thumbs: adminThumbs, photo: adminPhoto, save: adminSave, fixed: adminFixed, publish: adminPublish, admins: adminPeople };

function doGet() { return reply({ ok: true }); }

function doPost(e) {
  try {
    const q = JSON.parse(e.postData.contents);
    const who = checkAdmin(q.token);
    if (!Object.keys(ACTIONS).includes(q.action)) throw new Error('看不懂的要求');
    return reply({ ok: true, ...ACTIONS[q.action](q, who) });
  } catch (err) {
    return reply({ error: err.message, code: err.code || '' });
  }
}

const reply = (o) => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const stop = (message, code) => { throw Object.assign(new Error(message), { code }); };

// Gmail 的大小寫、點和 + 後面的字都不算數，名單上怎麼寫都認得
function sameMail(v) {
  const [name, host] = String(v).trim().toLowerCase().split('@');
  if (!name || !host) return '';
  return /^(gmail|googlemail)\.com$/.test(host) ? `${name.split('+')[0].replace(/\./g, '')}@gmail.com` : `${name}@${host}`;
}

// 先看登入憑證的內容像不像樣：是不是這個專案的、用 Google 登入的、還沒過期。真假由 Google 確認
function readToken(token) {
  if (typeof token !== 'string' || token.length > 5000) return null;
  const part = token.split('.');
  if (part.length !== 3) return null;
  try {
    const c = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(part[1] + '='.repeat((4 - (part[1].length % 4)) % 4))).getDataAsString());
    const good = c.aud === PROJECT_ID && c.exp * 1000 > Date.now() && typeof c.email === 'string' && c.firebase && c.firebase.sign_in_provider === 'google.com';
    return good ? c : null;
  } catch (err) { return null; }
}

function checkAdmin(token) {
  const claim = readToken(token);
  if (!claim) stop('請重新登入', 'login');
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.admins);
  const list = [OWNER, ...(sheet ? sheet.getDataRange().getValues().slice(1).map((row) => row[0]) : [])].map(sameMail).filter(Boolean);
  // 這時還沒驗證真假。不在名單上的人一直試，10 分鐘內只幫他問 Google 60 次，免得把每天的連線額度用光
  if (!list.includes(sameMail(claim.email))) {
    const cache = CacheService.getScriptCache();
    const tries = Number(cache.get('strangers')) || 0;
    if (tries >= 60) stop('現在太多人在試，請過 10 分鐘再來');
    cache.put('strangers', String(tries + 1), 600);
  }
  const r = UrlFetchApp.fetch(`${IDENTITY}?key=${API_KEY}`, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true });
  if (r.getResponseCode() >= 500) stop('Google 暫時沒有回應，請等一下再試');
  const user = r.getResponseCode() === 200 && (JSON.parse(r.getContentText()).users || [])[0];
  if (!user || !user.email || user.email !== claim.email || user.emailVerified !== true || user.disabled) stop('請重新登入', 'login');
  if (!list.includes(sameMail(user.email))) stop(`${user.email} 不在管理員名單上`, 'denied');
  return { owner: sameMail(user.email) === sameMail(OWNER) };
}

// 名單只有協會帳號能看、能改
function adminPeople({ add, name, remove }, who) {
  if (!who.owner) throw new Error('只有協會帳號可以改名單');
  const lock = sheetLock();
  lock.waitLock(30000);
  try {
    setupAdmins(SpreadsheetApp.getActive());
    const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.admins);
    const read = () => sheet.getDataRange().getValues().map((r, i) => ({ row: i + 1, email: String(r[0]).trim(), name: String(r[1] || '') })).slice(1).filter((p) => sameMail(p.email) && sameMail(p.email) !== sameMail(OWNER));
    if (add) {
      const email = String(add).trim().toLowerCase();
      if (!/^[^\s@=]+@[^\s@]+\.[a-z]{2,}$/.test(email) || email.length > 100) throw new Error('信箱好像打錯了，請再看一次');
      if (sameMail(email) === sameMail(OWNER) || read().some((p) => sameMail(p.email) === sameMail(email))) throw new Error('這個信箱已經在名單上了');
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, 2).setNumberFormat('@').setValues([[email, plain(name).slice(0, 40)]]);
    }
    if (remove) read().filter((p) => sameMail(p.email) === sameMail(remove)).reverse().forEach((p) => sheet.deleteRow(p.row));
    return { admins: read().map(({ email, name: n }) => ({ email, name: n })) };
  } finally {
    lock.releaseLock();
  }
}

// 用來發現「我打開以後，別人也改了」
const revision = (r) => hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.newBlob(JSON.stringify(COL.slice(0, 8).map((c) => r[c]))).getBytes())).slice(0, 16);

function adminEvent(r, log) {
  const captions = String(r.照片說明 || '').split('\n');
  return {
    id: String(r.代號), rev: revision(r), open: r.公開 === true, waiting: r.公開 !== true && r.狀態 === WAITING, status: String(r.狀態),
    type: matchType(r.種類), title: String(r.活動名稱), date: toDate(r.日期), place: String(r.地點), text: String(r.說明),
    photos: photoIds(r.照片).map((id, i) => ({ id, caption: (captions[i] || '').trim(), src: log[id] ? photoPath(log[id].small) : '' })),
  };
}

function adminList(q, who) {
  const ss = SpreadsheetApp.getActive();
  const log = readLog();
  const given = Object.fromEntries(ss.getSheetByName(TAB.fixed).getDataRange().getValues().map(([k, v]) => [String(k).trim(), String(v)]));
  const events = rowsOf(ss.getSheetByName(TAB.events)).filter((r) => String(r.活動名稱).trim() && r.代號).map((r) => adminEvent(r, log));
  return { owner: who.owner, events, types: TYPES.map((t) => t.name), fixed: FIXED.map(([label]) => ({ label, value: given[label] || '', optional: MAY_BE_EMPTY.includes(FIXED.find(([l]) => l === label)[1]) })) };
}

// 還沒放上網站的照片沒有網址，直接把縮圖傳回去。只給「活動」裡有寫到的照片
function adminThumbs({ ids }) {
  const known = new Set(rowsOf(SpreadsheetApp.getActive().getSheetByName(TAB.events)).flatMap((r) => photoIds(r.照片)));
  const ask = [].concat(ids || []).filter((id) => known.has(id)).slice(0, 12);
  const thumbs = {};
  if (!ask.length) return { thumbs };
  const links = UrlFetchApp.fetchAll(ask.map((id) => ({ url: `${DRIVE}${id}?fields=thumbnailLink`, headers: apiAuth(), muteHttpExceptions: true })))
    .map((r, i) => ({ id: ask[i], link: r.getResponseCode() === 200 && JSON.parse(r.getContentText()).thumbnailLink })).filter((x) => x.link);
  if (!links.length) return { thumbs };
  UrlFetchApp.fetchAll(links.map(({ link }) => ({ url: `${link.replace(/=[^=/]*$/, '')}=s500-rj`, headers: auth(), muteHttpExceptions: true }))).forEach((r, i) => {
    if (r.getResponseCode() === 200) thumbs[links[i].id] = `data:image/jpeg;base64,${Utilities.base64Encode(r.getContent())}`;
  });
  return { thumbs };
}

function driveCall(url, options) {
  const r = UrlFetchApp.fetch(url, { headers: apiAuth(), muteHttpExceptions: true, ...options });
  if (r.getResponseCode() >= 300) throw new Error(`照片沒有存成功（${r.getResponseCode()}），請再試一次`);
  return JSON.parse(r.getContentText());
}

function photoFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('photoFolder');
  if (id) {
    const r = UrlFetchApp.fetch(`${DRIVE}${id}?fields=trashed`, { headers: apiAuth(), muteHttpExceptions: true });
    if (r.getResponseCode() === 200 && !JSON.parse(r.getContentText()).trashed) return id;
  }
  const made = driveCall('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ name: '管理頁上傳的照片', mimeType: 'application/vnd.google-apps.folder' }) });
  props.setProperty('photoFolder', made.id);
  return made.id;
}

// 一次一張，瀏覽器已經先縮小過
function adminPhoto({ data }) {
  if (typeof data !== 'string' || data.length > 9e6) throw new Error('照片太大');
  const jpeg = cleanJpeg(Utilities.base64Decode(data));
  if (!jpeg) throw new Error('這個檔案不是照片');
  const name = `${Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd-HHmmss')}.jpg`;
  const bytes = (s) => Utilities.newBlob(s).getBytes();
  const mark = 'photo-part';
  const payload = [].concat(
    bytes(`--${mark}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [photoFolder()] })}\r\n--${mark}\r\nContent-Type: image/jpeg\r\n\r\n`),
    jpeg.bytes, bytes(`\r\n--${mark}--`),
  );
  return { id: driveCall(DRIVE_UPLOAD, { method: 'post', contentType: `multipart/related; boundary=${mark}`, payload }).id };
}

function adminSave({ event: ev }) {
  if (!ev || typeof ev !== 'object') throw new Error('看不懂的要求');
  const title = plain(ev.title).replace(/\s+/g, ' ').slice(0, 100);
  if (!title) throw new Error('請寫活動名稱');
  const date = toDate(ev.date);
  if (!date) throw new Error('日期不對，請再看一次');
  if (!TYPES.some((t) => t.name === ev.type)) throw new Error('請選是哪一種活動');
  const photos = [].concat(ev.photos || []);
  if (photos.length > 60) throw new Error('一場活動最多放 60 張照片');
  if (photos.some((p) => !/^[-\w]{25,}$/.test(p.id))) throw new Error('有照片還沒傳好，請再試一次');
  const open = ev.open === true;
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.events);
  const lock = sheetLock();
  lock.waitLock(30000);
  try {
    const old = ev.id ? rowsOf(sheet).find((r) => String(r.代號) === ev.id) : null;
    if (ev.id && !old) stop('這場活動已經不在了，請回首頁重新打開', 'changed');
    if (old && revision(old) !== ev.rev) stop('剛剛有人也改了這一場。請回首頁重新打開，再改一次', 'changed');
    const id = old ? ev.id : `${date.replace(/-/g, '')}-${Utilities.getUuid().slice(0, 6)}`;
    const wait = old && old.狀態 === WAITING;
    const row = old ? old.row : 2;
    if (!old) sheet.insertRowsBefore(2, 1);
    formatRows(sheet, row, 1);
    sheet.getRange(row, 1, 1, COL.length).setValues([[
      open, ev.type, title, date, plain(ev.place).slice(0, 100), plain(ev.text).slice(0, 5000),
      photos.map((p) => `https://drive.google.com/open?id=${p.id}`).join('\n'), captionCell(photos.map((p) => plain(p.caption).replace(/\s+/g, ' ').slice(0, 200))),
      open ? BUSY : wait ? WAITING : '沒有公開', id,
    ]]);
    rowStyle(sheet, row, !open && wait);
    if (open || (old && old.公開 === true)) PropertiesService.getScriptProperties().setProperty('dirty', '1');
    return { id, event: adminEvent(rowsOf(sheet).find((r) => String(r.代號) === id), readLog()) };
  } finally {
    lock.releaseLock();
  }
}

function adminFixed({ values }) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.fixed);
  const next = {};
  for (const [label, key] of FIXED) {
    if (!values || !(label in values)) continue;
    next[label] = plain(values[label]);
    if (!next[label] && !MAY_BE_EMPTY.includes(key)) throw new Error(`「${label}」不能空白`);
    if (key === 'facebook' && !/^https:\/\/\S+$/.test(next[label])) throw new Error(`「${label}」要用 https:// 開頭`);
  }
  const lock = sheetLock();
  lock.waitLock(30000);
  try {
    sheet.getDataRange().getValues().forEach(([label], i) => {
      if (String(label).trim() in next) sheet.getRange(i + 1, 2).setNumberFormat('@').setValue(next[String(label).trim()]);
    });
    PropertiesService.getScriptProperties().setProperty('dirty', '1');
  } finally {
    lock.releaseLock();
  }
  return {};
}

function adminPublish() {
  const props = PropertiesService.getScriptProperties();
  const before = props.getProperties();
  if (before.dirty || before.waiting) {
    try { requestPublish(); } catch (err) { throw new Error(`內容存好了，但網站沒有更新成功，原本的網站沒有變。${err.message}`); }
  }
  const { dirty, waiting } = props.getProperties();
  return { busy: !!dirty, waiting: !!waiting };
}
