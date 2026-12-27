// 第一次使用時執行一次 setup()：建立試算表各頁、匯入現有活動、建立表單、設定自動更新。
// 重複執行不會重複建立。

const TAB = { events: '活動', fixed: '固定資料', layout: '版面照片', log: '照片紀錄', admins: '管理員' };
const COL = ['公開', '種類', '活動名稱', '日期', '地點', '說明', '照片', '照片說明', '狀態', '代號'];
const FIXED = [
  ['台語班時間', 'classTime'], ['台語班地點', 'classPlace'], ['台語班地址', 'classAddress'], ['台語班費用', 'classFee'],
  ['讀冊會時間', 'readingTime'], ['讀冊會地點', 'readingPlace'], ['讀冊會講過的題目', 'talks'],
  ['教學研討會時間', 'workshopTime'], ['教學研討會地點', 'workshopPlace'],
  ['入會費', 'feeJoin'], ['每年會費', 'feeYear'], ['永久會員', 'feeLifetime'],
  ['Facebook 社團網址', 'facebook'],
];
const MAY_BE_EMPTY = ['classAddress', 'talks'];
const AUTO = ['網站網址（自動填）', '網站狀態（自動填）'];
const WAITING = '等幹部看過打勾';
const LAYOUT = [['首頁大照片', 'hero'], ['台語班', 'class'], ['讀冊會', 'reading'], ['教學研討會', 'workshop'], ['加入協會', 'join'], ['協會剪影', 'about']];

function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetLocale('zh_TW');
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  const seed = typeof SEED === 'undefined' ? null : SEED;
  const link = seed ? seedPhotoLinks(seed) : null;
  setupEvents(ss, seed, link);
  setupFixed(ss, seed);
  setupLayout(ss, seed, link);
  if (!ss.getSheetByName(TAB.log)) {
    const log = ss.insertSheet(TAB.log);
    log.getRange(1, 1, 1, 5).setValues([['照片', '寬', '高', '大張', '小張']]);
    log.hideSheet();
  }
  setupAdmins(ss);
  const blank = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0) ss.deleteSheet(blank);
  const form = setupForm(ss);
  setupTriggers(ss);
  console.log(`表單（給會員填）：${form.getPublishedUrl()}\n表單（管理員編輯，要在這裡加照片題）：${form.getEditUrl()}\n試算表：${ss.getUrl()}`);
}

// 匯入用的照片先放在雲端硬碟的「網站照片」資料夾，用檔名對應
function seedPhotoLinks(seed) {
  const folders = DriveApp.getFoldersByName('網站照片');
  if (!folders.hasNext()) throw new Error('雲端硬碟裡找不到「網站照片」資料夾');
  const files = folders.next().getFiles();
  const link = {};
  while (files.hasNext()) {
    const f = files.next();
    link[f.getName()] = `https://drive.google.com/open?id=${f.getId()}`;
  }
  const lost = seed.photos.filter((name) => !link[name]);
  if (lost.length) throw new Error(`「網站照片」資料夾少了 ${lost.length} 張：${lost.slice(0, 5).join('、')}`);
  return link;
}

function setupEvents(ss, seed, link) {
  if (ss.getSheetByName(TAB.events)) return;
  const sheet = ss.insertSheet(TAB.events, 0);
  sheet.getRange(1, 1, 1, COL.length).setValues([COL]);
  const events = seed ? seed.events : [];
  if (events.length) {
    formatRows(sheet, 2, events.length);
    sheet.getRange(2, 1, events.length, COL.length).setValues(events.map((e) => [
      true, e.type, e.title, e.date, e.place || '', e.text,
      e.photos.map((p) => link[p.file]).join('\n'), captionCell(e.photos.map((p) => p.caption)), '', e.id,
    ]));
  }
  headerStyle(sheet, COL.length);
  const note = (name, text) => sheet.getRange(1, COL.indexOf(name) + 1).setNote(text);
  note('公開', '打勾就會放上網站，取消打勾就拿下來。打勾前請先看照片，有小朋友正臉的那一張先拿掉。');
  note('日期', '可以寫 2026/12/26、2026/12，或只寫 2026。');
  note('照片', '一行一張，第一張當封面。不要的照片，把那一行刪掉就好。');
  note('照片說明', '不寫也可以。一行一句，順序和左邊的照片一樣。');
  [60, 100, 220, 110, 180, 360, 220, 220, 220, 160].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.setFrozenColumns(3);
  // 狀態和代號由程式寫，手動改會先跳提醒
  sheet.getRange(1, COL.indexOf('狀態') + 1, sheet.getMaxRows(), 2).protect().setDescription('程式自動填').setWarningOnly(true);
}

function setupFixed(ss, seed) {
  if (ss.getSheetByName(TAB.fixed)) return;
  const sheet = ss.insertSheet(TAB.fixed);
  sheet.getRange(1, 1, 1, 2).setValues([['項目（不要改）', '內容（改這一欄）']]);
  sheet.getRange(2, 2, FIXED.length + AUTO.length, 1).setNumberFormat('@');
  sheet.getRange(2, 1, FIXED.length, 2).setValues(FIXED.map(([label, key]) => [label, (seed && seed.settings[key]) || '']));
  sheet.getRange(2 + FIXED.findIndex(([, key]) => key === 'talks'), 2).setNote('一行一場：題目／講者');
  sheet.getRange(2 + FIXED.length, 1, AUTO.length, 1).setValues(AUTO.map((label) => [label])).setFontColor('#777777');
  headerStyle(sheet, 2);
  sheet.setColumnWidth(1, 220).setColumnWidth(2, 460);
  sheet.getRange(1, 1, sheet.getMaxRows(), 1).protect().setDescription('項目名稱').setWarningOnly(true);
}

function setupLayout(ss, seed, link) {
  if (ss.getSheetByName(TAB.layout)) return;
  const sheet = ss.insertSheet(TAB.layout);
  const rows = seed ? LAYOUT.flatMap(([label, key]) => seed.layout[key].map((p) => [label, link[p.file], p.caption || ''])) : LAYOUT.map(([label]) => [label, '', '']);
  sheet.getRange(1, 1, 1, 3).setValues([['放在哪裡（不要改）', '照片連結', '照片說明']]);
  sheet.getRange(2, 1, rows.length, 3).setValues(rows);
  headerStyle(sheet, 3);
  sheet.setColumnWidth(1, 200).setColumnWidth(2, 420).setColumnWidth(3, 360);
}

// 名單上的 Google 帳號可以用管理頁
function setupAdmins(ss) {
  if (ss.getSheetByName(TAB.admins)) return;
  const sheet = ss.insertSheet(TAB.admins);
  sheet.getRange(1, 1, 2, 2).setValues([['Google 信箱', '名字（可以不寫）'], [OWNER, '協會帳號']]);
  sheet.getRange(1, 1).setNote('一行一個信箱。要讓人用管理頁就加在下面，不要了就把那一行刪掉。');
  headerStyle(sheet, 2);
  sheet.setColumnWidth(1, 360).setColumnWidth(2, 220);
}

function headerStyle(sheet, width) {
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, width).setBackground('#175338').setFontColor('#ffffff').setFontWeight('bold');
  sheet.getRange(1, 1, sheet.getMaxRows(), width).setFontSize(13).setWrap(true).setVerticalAlignment('top');
}

function formatRows(sheet, row, count) {
  const at = (name) => sheet.getRange(row, COL.indexOf(name) + 1, count, 1);
  at('公開').insertCheckboxes();
  at('種類').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TYPES.map((t) => t.name), true).setAllowInvalid(false).build());
  // 當文字存：日期才能只寫年或年月，活動名稱寫「3/4」也不會變成日期
  ['活動名稱', '日期', '地點', '說明', '照片說明', '代號'].forEach((name) => at(name).setNumberFormat('@'));
}

function rowStyle(sheet, row, waiting) {
  sheet.getRange(row, 1, 1, COL.length).setBackground(waiting ? '#fff6d6' : null).setFontColor('#1d2a24').setFontWeight('normal').setFontSize(13).setWrap(true).setVerticalAlignment('top');
}

function setupForm(ss) {
  const old = ss.getFormUrl();
  if (old) return FormApp.openByUrl(old);
  const form = FormApp.create('台語協會活動投稿', true);
  form.setTitle('台語協會活動投稿').setDescription('把活動的照片和幾句話傳上來。幹部看過以後，就會放到協會網站。')
    .setConfirmationMessage('收到了，多謝！幹部看過以後，就會放到網站上。')
    .setAllowResponseEdits(false);
  form.addMultipleChoiceItem().setTitle('這是什麼活動？').setChoiceValues(TYPES.map((t) => t.name)).setRequired(true);
  form.addTextItem().setTitle('活動名稱').setHelpText('例如：內湖大溝溪、圓覺瀑布').setRequired(true);
  form.addDateItem().setTitle('活動日期').setRequired(true);
  form.addParagraphTextItem().setTitle('說幾句話').setHelpText('去了哪裡、做了什麼。不寫也可以。');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  return form;
}

function setupTriggers(ss) {
  const has = ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction());
  if (!has.includes('formSubmitted')) ScriptApp.newTrigger('formSubmitted').forSpreadsheet(ss).onFormSubmit().create();
  if (!has.includes('sheetEdited')) ScriptApp.newTrigger('sheetEdited').forSpreadsheet(ss).onEdit().create();
  if (!has.includes('sheetChanged')) ScriptApp.newTrigger('sheetChanged').forSpreadsheet(ss).onChange().create();
  if (!has.includes('catchUp')) ScriptApp.newTrigger('catchUp').timeBased().everyMinutes(10).create();
}
