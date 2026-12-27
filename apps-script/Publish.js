// 產生網頁並放上 Firebase Hosting。
// 還沒正式公開前都放在預覽網址；執行一次 goLive() 之後才會更新正式網址。

const HOSTING = 'https://firebasehosting.googleapis.com/v1beta1/';
const UPLOAD = 'https://upload-firebasehosting.googleapis.com/upload/';

function requestPublish() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('dirty', '1');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(500)) return; // 正在跑的那一次做完會再看一次 dirty；漏掉的由 catchUp 補
  try {
    for (let i = 0; i < 3 && props.getProperty('dirty'); i++) {
      props.deleteProperty('dirty');
      publish();
    }
  } catch (err) {
    props.setProperty('dirty', '1');
    const text = `沒有更新成功，原本的網站沒有變：${err.message}`;
    writeStatus((r) => (r.狀態 === BUSY ? text : ''), ['', text]);
    throw err; // 讓 Google 寄失敗通知信給協會帳號
  } finally {
    lock.releaseLock();
  }
}

// 協會確認過內容後，在編輯器執行一次
function goLive() {
  hosting('patch', `sites/${SITE_ID}/channels/live?updateMask=retainedReleaseCount`, { retainedReleaseCount: 10 }); // 舊版只留 10 份，不占空間
  PropertiesService.getScriptProperties().setProperty('live', 'yes');
  requestPublish();
}

function publish() {
  const props = PropertiesService.getScriptProperties();
  const live = props.getProperty('live') === 'yes';
  const site = readSite();
  const url = live ? `https://${SITE_ID}.web.app` : draftUrl();
  const version = openVersion(live);

  const { photos, problems, waiting } = putPhotos(version, [...new Set([...Object.values(site.layout).flat(), ...site.events.flatMap((e) => e.photos)].map((p) => p.from))]);
  for (const [label, key] of LAYOUT) {
    const bad = site.layout[key].find((p) => !photos[p.from]);
    if (bad) throw new Error(`「${TAB.layout}」的「${label}」照片${problems[bad.from]}`);
  }
  const lost = putFiles(version, buildFiles(site, photos, url));
  if (lost.length) throw new Error('Firebase 少收到檔案');
  hosting('patch', `${version}?updateMask=status`, { status: 'FINALIZED' });
  hosting('post', `sites/${SITE_ID}/${live ? '' : 'channels/draft/'}releases?versionName=${version}`);

  props.setProperty('build', BUILD);
  writeLog(photos);
  if (waiting) props.setProperty('waiting', '1'); else props.deleteProperty('waiting');
  const time = Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d HH:mm');
  const done = live ? '已公開' : '已放上預覽網址';
  for (const e of site.events) {
    const bad = e.photos.map((p, i) => (problems[p.from] ? `第 ${i + 1} 張照片${problems[p.from]}` : '')).filter(Boolean);
    site.status[e.id] = [`${done} ${time}`, ...bad].join('。');
  }
  writeStatus(site.status, [url, `${done} ${time}`]);
}

// 處理過的照片只報代號；新的、或 Firebase 已經沒有留的，才從雲端硬碟拿
function putPhotos(version, ids) {
  const log = readLog();
  const photos = Object.fromEntries(ids.filter((id) => log[id]).map((id) => [id, log[id]]));
  const files = (id) => SIZES.map(([size]) => ({ path: photoPath(photos[id][size]), hash: photos[id][size] }));
  const lost = putFiles(version, Object.keys(photos).flatMap(files));
  const again = Object.keys(photos).filter((id) => files(id).some((f) => lost.includes(f.hash)));
  if (again.length) hosting('post', `${version}:populateFiles`, { files: Object.fromEntries(again.flatMap(files).map((f) => [`/${f.path}`, ''])) });
  again.forEach((id) => delete photos[id]);

  const out = { photos, problems: {}, waiting: false };
  inBatches(ids.filter((id) => !photos[id]), 10, (part) => {
    const got = fetchPhotos(part);
    putFiles(version, got.files);
    Object.assign(photos, got.photos);
    Object.assign(out.problems, got.problems);
    out.waiting = out.waiting || got.waiting;
  });
  return out;
}

function buildFiles(site, photos, url) {
  const photo = ({ from, caption }) => {
    const { w, h, large, small } = photos[from];
    return { from, caption, w, h, large: photoPath(large), small: photoPath(small) };
  };
  const one = (key) => photo(site.layout[key][0]);
  const pages = renderSite({
    settings: { ...site.settings, siteUrl: url, googleVerify: GOOGLE_VERIFY, heroPhoto: one('hero') },
    events: site.events.map((e) => ({ ...e, photos: e.photos.filter((p) => photos[p.from]).map(photo) })),
    pagePhotos: { class: one('class'), reading: one('reading'), workshop: one('workshop'), join: one('join'), about: site.layout.about.map(photo) },
  });
  return [
    ...Object.entries(pages).map(([path, html]) => ({ path, ...pack(Utilities.newBlob(html, 'text/html', 'f')) })),
    ...Object.entries(ASSETS).map(([path, base64]) => ({ path, ...pack(Utilities.newBlob(Utilities.base64Decode(base64), 'application/octet-stream', 'f')) })),
  ];
}

function hosting(method, path, body) {
  const r = UrlFetchApp.fetch(HOSTING + path, { method, contentType: 'application/json', headers: apiAuth(), payload: JSON.stringify(body || {}), muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) {
    const err = new Error(`Firebase 沒有接受（${r.getResponseCode()}）：${r.getContentText().slice(0, 300)}`);
    err.code = r.getResponseCode();
    throw err;
  }
  return JSON.parse(r.getContentText());
}

// 預覽網址最多留 30 天，每次更新都延長
function draftUrl() {
  const ttl = { ttl: '2592000s' };
  try {
    return hosting('patch', `sites/${SITE_ID}/channels/draft?updateMask=ttl`, ttl).url;
  } catch (err) {
    if (err.code !== 404) throw err;
    return hosting('post', `sites/${SITE_ID}/channels?channelId=draft`, ttl).url;
  }
}

function openVersion(live) {
  const headers = [
    { glob: '**', headers: { 'Cache-Control': 'max-age=300', ...(live ? {} : { 'X-Robots-Tag': 'noindex' }) } },
    { glob: '**', headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' } },
    // 別的網站不能把管理頁包在裡面騙人按
    { glob: '/admin/**', headers: { 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" } },
    { glob: '/photos/**', headers: { 'Cache-Control': 'max-age=604800' } },
  ];
  return hosting('post', `sites/${SITE_ID}/versions`, { config: { headers } }).name;
}

// 登記檔案、上傳 Firebase 還沒有的；回傳它要、但我們手上沒有內容的代號
function putFiles(version, files) {
  const required = new Set();
  inBatches(files, 1000, (part) => {
    (hosting('post', `${version}:populateFiles`, { files: Object.fromEntries(part.map((f) => [`/${f.path}`, f.hash])) }).uploadRequiredHashes || []).forEach((h) => required.add(h));
  });
  const bytes = Object.fromEntries(files.filter((f) => f.bytes).map((f) => [f.hash, f.bytes]));
  inBatches([...required].filter((h) => bytes[h]), 10, (part) => {
    UrlFetchApp.fetchAll(part.map((hash) => ({
      url: `${UPLOAD}${version}/files/${hash}`, method: 'post', contentType: 'application/octet-stream', headers: apiAuth(), payload: bytes[hash], muteHttpExceptions: true,
    }))).forEach((r) => {
      if (r.getResponseCode() !== 200) throw new Error(`上傳失敗（${r.getResponseCode()}）：${r.getContentText().slice(0, 200)}`);
    });
  });
  return [...required].filter((h) => !bytes[h]);
}
