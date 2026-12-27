// 試算表這一邊：收表單、看誰打勾、讀出網站內容、寫回狀態。
// 這些都由觸發器用協會帳號執行，幹部用自己的帳號改試算表也有效。

const BUSY = '網站更新中，約一分鐘';

// 觸發器和管理頁都是協會帳號在跑，所以用同一把使用者鎖（管理頁裡拿不到文件鎖）
const sheetLock = () => LockService.getUserLock();
// 開頭的「=」拿掉，別人填的字才不會變成試算表公式
const plain = (v) => String(v == null ? '' : v).trim().replace(/^[=\s]+/, '');

// 會員送出表單 → 在「活動」最上面加一列，等幹部打勾
function formSubmitted(e) {
  const from = e.range.getSheet();
  const width = from.getLastColumn();
  const heads = from.getRange(1, 1, 1, width).getValues()[0].map(String);
  const row = from.getRange(e.range.getRow(), 1, 1, width).getValues()[0];
  const get = (word) => { const i = heads.findIndex((h) => h.includes(word)); return i < 0 ? '' : row[i]; };
  const title = plain(get('名稱'));
  if (!title) return;
  const date = toDate(get('日期'));
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.events);
  const lock = sheetLock();
  lock.waitLock(30000);
  try {
    const id = `${date.replace(/-/g, '')}-${e.range.getRow()}`;
    const known = rowsOf(sheet);
    if (known.some((r) => r.代號 === id && r.活動名稱 === title)) return; // Google 偶爾會重複通知同一筆
    sheet.insertRowsBefore(2, 1);
    formatRows(sheet, 2, 1);
    sheet.getRange(2, 1, 1, COL.length).setValues([[
      false, matchType(get('什麼活動')), title, date, '', plain(get('幾句話')),
      photoIds(get('照片')).map((p) => `https://drive.google.com/open?id=${p}`).join('\n'), '', WAITING, id,
    ]]);
    rowStyle(sheet, 2, true);
  } finally {
    lock.releaseLock();
  }
}

// 改到會影響網站的格子才更新
function sheetEdited(e) {
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  if (name === TAB.events) {
    const first = Math.max(2, e.range.getRow());
    const count = e.range.getLastRow() - first + 1;
    if (count < 1) return;
    const openCol = COL.indexOf('公開') + 1;
    const isTick = e.range.getColumn() <= openCol && e.range.getLastColumn() >= openCol;
    const open = sheet.getRange(first, openCol, count, 1).getValues().map(([v]) => v === true);
    if (!isTick && !open.includes(true)) return;
    open.forEach((v, i) => { if (v) sheet.getRange(first + i, COL.indexOf('狀態') + 1).setValue(BUSY); });
  } else if (name !== TAB.fixed && name !== TAB.layout) return;
  requestPublish();
}

// 整列刪掉不算「編輯」，要另外接
function sheetChanged(e) {
  if (e.changeType === 'REMOVE_ROW') requestPublish();
}

// 每 10 分鐘看一次有沒有沒做完的，或程式剛換新版
function catchUp() {
  const { dirty, waiting, build, live } = PropertiesService.getScriptProperties().getProperties();
  if (LIVE && live !== 'yes') { goLive(); return; } // config.json 寫了 live，第一次輪到時正式公開
  if (dirty || waiting || build !== BUILD) requestPublish();
}

const matchType = (v) => (TYPES.find((t) => String(v).includes(t.name)) || TYPES[TYPES.length - 1]).name;
const photoIds = (v) => [...new Set(String(v || '').match(/[-\w]{25,}/g) || [])];
const captionCell = (list) => list.map((c) => c || '').join('\n').replace(/\n+$/, '');

// 看得懂 2026/12/26、2026-12、2026、115年12月26日；看不懂就回傳空字串
function toDate(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd');
  const m = String(v).trim().match(/^(?:民國)?\s*(\d{2,4})(?:\D+(\d{1,2})(?:\D+(\d{1,2}))?)?\D*$/);
  if (!m) return '';
  const y = Number(m[1]) < 1000 ? Number(m[1]) + 1911 : Number(m[1]);
  if (y < 2003 || y > new Date().getFullYear() + 2) return '';
  const month = Number(m[2] || 1), day = Number(m[3] || 1);
  const real = new Date(Date.UTC(y, month - 1, day));
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) return '';
  return [y, m[2], m[3]].filter(Boolean).map((n) => String(n).padStart(2, '0')).join('-');
}

function rowsOf(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, COL.length).getValues().map((v, i) => ({ row: i + 2, ...Object.fromEntries(COL.map((c, j) => [c, v[j]])) }));
}

// 讀出網站內容。單一活動有問題只跳過那一筆；固定資料缺了就整個不更新，舊網站留著
function readSite() {
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(TAB.events);
  const status = {};
  const seen = {};
  const events = [];
  for (const r of rowsOf(sheet)) {
    if (!String(r.活動名稱).trim() && !r.公開) continue;
    // 複製貼上整列會帶到同一個代號，第二筆換新的
    if (!/^[a-z0-9-]+$/.test(String(r.代號)) || seen[r.代號]) {
      r.代號 = `${toDate(r.日期).replace(/-/g, '') || 'x'}-${Utilities.getUuid().slice(0, 6)}`;
      sheet.getRange(r.row, COL.indexOf('代號') + 1).setValue(r.代號);
    }
    seen[r.代號] = true;
    if (r.公開 !== true) {
      if (r.狀態 !== WAITING && r.狀態 !== '') status[r.代號] = '沒有公開';
      continue;
    }
    const date = toDate(r.日期);
    if (!String(r.活動名稱).trim()) { status[r.代號] = '還沒公開：沒有寫活動名稱'; continue; }
    if (!date) { status[r.代號] = '還沒公開：日期看不懂，請寫成 2026/12/26'; continue; }
    const captions = String(r.照片說明 || '').split('\n');
    events.push({
      id: r.代號, type: matchType(r.種類), title: String(r.活動名稱).trim(), date, place: String(r.地點 || '').trim(), text: String(r.說明 || ''),
      photos: photoIds(r.照片).map((from, i) => ({ from, caption: (captions[i] || '').trim() })),
    });
  }

  const given = Object.fromEntries(ss.getSheetByName(TAB.fixed).getDataRange().getValues().map(([k, v]) => [String(k).trim(), String(v).trim()]));
  const settings = {};
  for (const [label, key] of FIXED) {
    if (!given[label] && !MAY_BE_EMPTY.includes(key)) throw new Error(`「${TAB.fixed}」的「${label}」是空的`);
    settings[key] = given[label] || '';
  }

  const layout = {};
  for (const [label, link, caption] of ss.getSheetByName(TAB.layout).getDataRange().getValues().slice(1)) {
    const key = (LAYOUT.find(([l]) => l === String(label).trim()) || [])[1];
    const [from] = photoIds(link);
    if (key && from) (layout[key] = layout[key] || []).push({ from, caption: String(caption).trim() });
  }
  for (const [label, key] of LAYOUT) if (!layout[key]) throw new Error(`「${TAB.layout}」的「${label}」沒有照片`);
  return { settings, events, layout, status };
}

// 更新途中可能有人加列或排序，所以寫回時用代號找列
function writeStatus(status, overall) {
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(TAB.events);
  const lock = sheetLock();
  lock.waitLock(30000);
  try {
    const rows = rowsOf(sheet);
    const text = typeof status === 'function' ? status : (r) => status[r.代號];
    if (rows.length) sheet.getRange(2, COL.indexOf('狀態') + 1, rows.length, 1).setValues(rows.map((r) => [text(r) || r.狀態]));
    const fixed = ss.getSheetByName(TAB.fixed);
    fixed.getDataRange().getValues().forEach(([label], i) => {
      if (AUTO.includes(label) && overall[AUTO.indexOf(label)]) fixed.getRange(i + 1, 2).setValue(overall[AUTO.indexOf(label)]);
    });
  } finally {
    lock.releaseLock();
  }
}
