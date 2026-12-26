// 從雲端硬碟拿縮好的照片，去掉拍攝地點等資訊

const SIZES = [['large', 1600], ['small', 760]];
const DRIVE = 'https://www.googleapis.com/drive/v3/files/';

const auth = () => ({ Authorization: `Bearer ${ScriptApp.getOAuthToken()}` });
// 呼叫 Drive、Firebase 時指定用協會的 Google Cloud 專案，Apps Script 就不用另外改專案設定
const apiAuth = () => ({ ...auth(), 'x-goog-user-project': PROJECT_ID });
const hex = (bytes) => bytes.map((b) => (b & 255).toString(16).padStart(2, '0')).join('');
const inBatches = (list, n, fn) => { for (let i = 0; i < list.length; i += n) fn(list.slice(i, i + n)); };

// 讀寬高，並拿掉 JPEG 裡的 EXIF／XMP／IPTC（拍攝地點、時間、手機型號）和註解；色彩資訊留著
function cleanJpeg(bytes) {
  const at = (i) => bytes[i] & 255;
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  const keep = [bytes.slice(0, 2)];
  let w = 0, h = 0, i = 2;
  while (i < bytes.length && at(i) === 0xff) {
    const mark = at(i + 1);
    if (mark === 0xff) { i += 1; continue; }
    if (mark === 0xda) break;
    const size = 2 + at(i + 2) * 256 + at(i + 3);
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) { h = at(i + 5) * 256 + at(i + 6); w = at(i + 7) * 256 + at(i + 8); }
    const isInfo = mark === 0xfe || (mark >= 0xe1 && mark <= 0xef && mark !== 0xe2 && mark !== 0xee);
    if (!isInfo) keep.push(bytes.slice(i, i + size));
    i += size;
  }
  keep.push(bytes.slice(i));
  return w && h ? { bytes: [].concat(...keep), w, h } : null;
}

function readLog() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.log);
  return Object.fromEntries(sheet.getDataRange().getValues().slice(1).filter((r) => r[0]).map(([id, w, h, large, small]) => [id, { w, h, large, small }]));
}

function writeLog(log) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.log);
  const rows = Object.entries(log).map(([id, p]) => [id, p.w, p.h, p.large, p.small]);
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, 5).setNumberFormat('@').setValues(rows);
}

// 拿一批照片（最多 10 張），回傳 { photos: {id: {w,h,large,small}}, files: 要上傳的檔案, problems: {id: 原因}, waiting }
// large／small 是壓縮後內容的 SHA-256，也是 Firebase 用來認檔案的代號
function fetchPhotos(ids) {
  const got = { photos: {}, files: [], problems: {}, waiting: false };
  const want = [];
  const infos = UrlFetchApp.fetchAll(ids.map((id) => ({ url: `${DRIVE}${id}?fields=mimeType,thumbnailLink,createdTime,trashed`, headers: apiAuth(), muteHttpExceptions: true })));
  infos.forEach((r, i) => {
    const id = ids[i];
    if (r.getResponseCode() === 404) { got.problems[id] = '已經不在雲端硬碟'; return; }
    if (r.getResponseCode() !== 200) throw new Error(`讀取照片失敗（${r.getResponseCode()}）：${r.getContentText().slice(0, 200)}`);
    const f = JSON.parse(r.getContentText());
    if (f.trashed) got.problems[id] = '在垃圾桶裡';
    else if (!/^image\//.test(f.mimeType)) got.problems[id] = '不是照片';
    else if (f.thumbnailLink) SIZES.forEach(([size, px]) => want.push({ id, size, url: `${f.thumbnailLink.replace(/=[^=/]*$/, '')}=s${px}-rj` }));
    else if (Date.now() - new Date(f.createdTime).getTime() < 3600000) { got.waiting = true; got.problems[id] = '還在處理，10 分鐘內會自動補上'; }
    else got.problems[id] = '打不開';
  });
  if (!want.length) return got;
  UrlFetchApp.fetchAll(want.map(({ url }) => ({ url, headers: auth(), muteHttpExceptions: true }))).forEach((r, i) => {
    const { id, size } = want[i];
    const jpeg = r.getResponseCode() === 200 && cleanJpeg(r.getContent());
    if (!jpeg) { got.problems[id] = '打不開'; return; }
    const packed = pack(Utilities.newBlob(jpeg.bytes, 'image/jpeg', 'p.jpg'));
    got.files.push({ id, path: photoPath(packed.hash), ...packed });
    got.photos[id] = { ...got.photos[id], [size]: packed.hash, ...(size === 'large' ? { w: jpeg.w, h: jpeg.h } : {}) };
  });
  Object.keys(got.problems).forEach((id) => delete got.photos[id]);
  got.files = got.files.filter((f) => got.photos[f.id]);
  return got;
}

// 檔名用內容代號，換照片就換檔名，瀏覽器不會一直看到舊的
const photoPath = (hash) => `photos/${hash.slice(0, 16)}.jpg`;

function pack(blob) {
  const bytes = Utilities.gzip(blob, 'f.gz').getBytes();
  return { bytes, hash: hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) };
}
