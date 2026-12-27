// 管理頁。資料都在協會的試算表，這裡只負責畫面；能不能改由後端（apps-script/Admin.js）決定。
(() => {
  const { apiKey, authDomain, api: API } = window.ADMIN;
  const app = document.getElementById('app');
  const who = document.getElementById('who');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const $ = (s, root = app) => root.querySelector(s);
  const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let auth, at = 'home', guard = false, site = null, draft = null, step = 1, dirty = false, uploading = Promise.resolve();

  // LINE、Facebook 裡面打開的網頁不能用 Google 登入，要換到手機的瀏覽器
  const ua = navigator.userAgent;
  if (/Line\//i.test(ua) && !/openExternalBrowser/.test(location.search)) { location.replace(`${location.pathname}?openExternalBrowser=1`); return; }
  if (/FBAN|FBAV|Instagram|Line\//i.test(ua)) {
    app.innerHTML = '<div class="pad"><h1>請換一個地方打開</h1><p>這裡不能登入 Google。請按右上角或右下角的選單，選「用瀏覽器開啟」，用 Safari 或 Chrome 打開。</p></div>';
    return;
  }

  async function api(action, data = {}) {
    const user = auth.currentUser;
    if (!user) throw Object.assign(new Error('請先登入'), { code: 'login' });
    const token = await user.getIdToken();
    let out;
    try {
      out = await (await fetch(API, { method: 'POST', body: JSON.stringify({ token, action, ...data }) })).json();
    } catch (e) {
      throw new Error('連不上網路，請看一下手機有沒有訊號，再試一次');
    }
    if (out.error) throw Object.assign(new Error(out.error), { code: out.code });
    return out;
  }

  /* ---------- 共用畫面 ---------- */

  function show(html) {
    app.innerHTML = html;
    window.scrollTo(0, 0);
    const h = $('h1');
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }
  const back = (label = '回首頁', to = 'home') => `<button type="button" class="back" data-go="${to}">‹ ${label}</button>`;
  const failed = (message) => {
    const old = $('.err'); if (old) old.remove();
    $('.pad').insertAdjacentHTML('afterbegin', `<p class="err" role="alert">${esc(message)}</p>`);
    $('.err').scrollIntoView({ block: 'center' });
  };

  function ask(title, body, buttons) {
    return new Promise((done) => {
      const box = document.createElement('dialog');
      box.innerHTML = `<h2>${esc(title)}</h2>${body}${buttons.map(([label, value, look = '']) => `<button type="button" class="btn ${look}" value="${value}">${esc(label)}</button>`).join('')}`;
      box.addEventListener('click', (e) => { if (e.target.value) { box.returnValue = e.target.value; box.close(); } });
      box.addEventListener('close', () => { box.remove(); done(box.returnValue); });
      document.body.append(box);
      box.showModal();
    });
  }

  const cut = (d) => String(d || '').split('-').map(Number);
  function sayDate(d) {
    const [y, m, day] = cut(d);
    if (!y) return '沒有寫日期';
    if (!m) return `${y} 年`;
    if (!day) return `${y} 年 ${m} 月`;
    return `${y} 年 ${m} 月 ${day} 日（星期${'日一二三四五六'[new Date(y, m - 1, day).getDay()]}）`;
  }

  /* ---------- 登入 ---------- */

  function loginPage(message = '') {
    who.innerHTML = '';
    show(`<div class="pad">${message ? `<p class="err" role="alert">${esc(message)}</p>` : ''}<h1>協會幹部請先登入</h1><p>用你的 Google 帳號登入。名單上的人才進得去。</p><button type="button" class="btn" data-do="login">用 Google 帳號登入</button><p><a href="../index.html">回協會網站</a></p></div>`);
  }

  async function login() {
    const google = new firebase.auth.GoogleAuthProvider();
    google.setCustomParameters({ prompt: 'select_account' });
    try {
      await auth.signInWithPopup(google);
    } catch (e) {
      if (/popup-closed|cancelled-popup/.test(e.code)) return;
      const why = e.code === 'auth/popup-blocked' ? '登入視窗被擋住了，請按「允許」，再按一次登入。' : '沒有登入成功，請再試一次。';
      if (site) failed(why); else loginPage(why);
    }
  }

  async function open() {
    show('<div class="pad"><h1>正在打開</h1><p>請等一下，大約幾秒鐘。</p><progress class="busy"></progress></div>');
    who.innerHTML = '<button type="button" data-do="logout">登出</button>';
    try {
      site = await api('list');
      home();
    } catch (e) {
      if (e.code === 'login') { await auth.signOut(); loginPage(e.message); return; }
      if (e.code === 'denied') {
        show(`<div class="pad"><h1>這個帳號還不能用</h1><p>${esc(e.message)}。</p><p>請管理試算表的人，把這個信箱加到「管理員」那一頁。</p><button type="button" class="btn line" data-do="logout">換一個帳號</button></div>`);
        return;
      }
      show(`<div class="pad"><h1>打不開</h1><p>${esc(e.message)}</p><button type="button" class="btn" data-do="open">再試一次</button></div>`);
    }
  }

  /* ---------- 首頁和清單 ---------- */

  function home() {
    at = 'home';
    draft = null; dirty = false;
    const waiting = site.events.filter((e) => e.waiting).length;
    show(`<div class="pad"><h1>今天要做什麼？</h1>
${waiting ? `<button type="button" class="note" data-go="list">有 <b>${waiting} 場</b>會員投稿，等你看</button>` : ''}
<button type="button" class="tile red" data-go="new"><b>新增一場活動</b>放照片、寫幾句話</button>
<button type="button" class="tile" data-go="list"><b>改以前的活動</b>改字、換照片、拿下來</button>
<button type="button" class="tile" data-go="fixed"><b>改上課和會費</b>時間、地點、費用</button>
<p><a href="../index.html">看協會網站</a></p></div>`);
  }

  const tag = (e) => (e.waiting ? '<span class="tag wait">等你看</span>' : e.open ? '<span class="tag on">網站上看得到</span>' : '<span class="tag">沒有公開</span>');
  // 試算表裡寫錯、或照片有問題的，把原因帶過來
  const trouble = (e) => (e.open && /還沒公開|沒有更新成功|照片/.test(e.status) ? `<span class="why">${esc(e.status.replace(/^已[^。]*。/, ''))}</span>` : '');
  const thumb = (p) => (p ? p.local || (p.src ? `../${p.src}` : p.thumb || '') : '');

  function list() {
    enter('list');
    draft = null; dirty = false;
    const order = [...site.events].sort((a, b) => (b.waiting - a.waiting) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    show(`${back()}<div class="pad"><h1>改以前的活動</h1><p class="find"><label for="find">找活動</label><input id="find" type="text" autocomplete="off" placeholder="打幾個字，例如：宜蘭"></p>
<div id="rows">${order.map((e) => `<button type="button" class="row" data-edit="${esc(e.id)}" data-text="${esc(`${e.title} ${e.place} ${e.type} ${e.date}`)}"><span class="pic">${e.photos.length ? `<img data-pic="${esc(e.photos[0].id)}" src="${esc(thumb(e.photos[0]))}" alt="" loading="lazy">` : ''}</span><span><b>${esc(e.title)}</b><small>${sayDate(e.date)}</small>${tag(e)}${trouble(e)}</span></button>`).join('')}</div><p id="none" hidden>找不到。換幾個字再試試看。</p></div>`);
    $('#find').addEventListener('input', (ev) => {
      const words = ev.target.value.trim().split(/\s+/);
      let n = 0;
      app.querySelectorAll('.row').forEach((r) => { r.hidden = !words.every((w) => r.dataset.text.includes(w)); n += !r.hidden; });
      $('#none').hidden = n > 0;
    });
    fillThumbs(order.map((e) => e.photos[0]).filter(Boolean));
  }

  // 沒放上網站的照片沒有網址，另外跟後端要縮圖
  async function fillThumbs(photos) {
    const lack = photos.filter((p) => !p.local && !p.src && !p.thumb && p.id);
    for (let i = 0; i < lack.length; i += 12) {
      const part = lack.slice(i, i + 12);
      try {
        const { thumbs } = await api('thumbs', { ids: part.map((p) => p.id) });
        part.forEach((p) => {
          if (!thumbs[p.id]) return;
          p.thumb = thumbs[p.id];
          app.querySelectorAll(`[data-pic="${CSS.escape(p.id)}"]`).forEach((el) => { el.src = p.thumb; });
        });
      } catch (e) { return; }
    }
  }

  /* ---------- 欄位 ---------- */

  const kinds = () => `<fieldset><legend>是哪一種活動？</legend><div class="kinds">${site.types.map((t) => `<label><input type="radio" name="type" value="${esc(t)}"${draft.type === t ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div></fieldset>`;
  const field = (key, label, more = '') => `<label for="f-${key}">${label}</label><input id="f-${key}" type="text" data-key="${key}" autocomplete="off" maxlength="100" value="${esc(draft[key])}"${more}>`;
  const words = () => `<label for="f-text">說幾句話 <small>不寫也可以</small></label><textarea id="f-text" data-key="text" maxlength="5000">${esc(draft.text)}</textarea>`;

  function dates() {
    const [y, m, d] = cut(draft.date);
    const now = new Date().getFullYear();
    const pick = (name, label, values, on, unit, none) => `<label>${label}<select data-date="${name}">${none ? '<option value="">不寫</option>' : ''}${values.map((v) => `<option value="${v}"${v === on ? ' selected' : ''}>${v}${unit}</option>`).join('')}</select></label>`;
    const upto = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    return `<div class="date">${pick('y', '年', upto(2003, now + 1).reverse(), y, '')}${pick('m', '月', upto(1, 12), m, '', true)}${pick('d', '日', upto(1, 31), d, '', true)}</div><p class="week" aria-live="polite">${sayDate(draft.date)}</p>`;
  }

  function readDate() {
    const v = Object.fromEntries([...app.querySelectorAll('[data-date]')].map((s) => [s.dataset.date, Number(s.value)]));
    const two = (n) => String(n).padStart(2, '0');
    const real = !v.d || !v.m || new Date(v.y, v.m - 1, v.d).getDate() === v.d;
    draft.date = real ? [v.y, v.m && two(v.m), v.m && v.d && two(v.d)].filter(Boolean).join('-') : '';
    $('.week').textContent = real ? sayDate(draft.date) : `${v.m} 月沒有 ${v.d} 日，請再選一次`;
  }

  const pictures = () => `<div class="pics" id="pics">${draft.photos.map((p, i) => `<button type="button" data-photo="${i}" aria-label="第 ${i + 1} 張照片${p.caption ? `：${esc(p.caption)}` : ''}，點一下可以改"><img data-pic="${esc(p.id || '')}" src="${esc(thumb(p))}" alt="">${p.state === 'bad' ? '<i class="bad">沒傳好，點一下重傳</i>' : p.state ? '<i>傳送中</i>' : i === 0 ? '<i>封面</i>' : ''}</button>`).join('')}<label class="add"><span>＋<br>加照片</span><input type="file" accept="image/*" multiple aria-label="加照片"></label></div>${draft.photos.length ? '<p class="hint">點一張照片，可以寫說明、當封面，或拿掉。</p>' : ''}`;
  const redraw = () => { const old = $('#pics'); if (!old) return; const hint = old.nextElementSibling; if (hint && hint.className === 'hint') hint.remove(); old.outerHTML = pictures(); };

  /* ---------- 照片 ---------- */

  // 縮到 2400 以內再傳。重畫一次以後，拍攝地點等資訊就不在了
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.88);
    } finally { URL.revokeObjectURL(url); }
  }

  function upload(p) {
    p.state = 'wait';
    uploading = uploading.then(async () => {
      try {
        p.id = (await api('photo', { data: p.local.split(',')[1] })).id;
        p.state = '';
      } catch (e) { p.state = 'bad'; }
      redraw();
    });
  }

  async function addPhotos(files) {
    const into = draft;
    dirty = true;
    let bad = 0;
    for (const file of files) {
      try {
        const p = { id: '', caption: '', fresh: true, local: await shrink(file) };
        if (draft !== into) return;
        into.photos.push(p);
        upload(p);
        redraw();
      } catch (e) { bad += 1; }
    }
    if (bad) failed(`有 ${bad} 個檔案打不開，不是照片的不能放。`);
  }

  async function photoBox(i) {
    const p = draft.photos[i];
    if (p.state === 'bad') { upload(p); redraw(); return; }
    const last = draft.photos.length - 1;
    const answer = ask(`第 ${i + 1} 張照片`, `<img src="${esc(thumb(p))}" alt=""><label for="cap">照片說明 <small>不寫也可以</small></label><input id="cap" type="text" maxlength="200" autocomplete="off" value="${esc(p.caption)}"><div class="two"><button type="button" class="btn line" value="front"${i === 0 ? ' disabled' : ''}>往前移</button><button type="button" class="btn line" value="after"${i === last ? ' disabled' : ''}>往後移</button><button type="button" class="btn line" value="cover"${i === 0 ? ' disabled' : ''}>當封面</button><button type="button" class="btn line" value="off">拿掉</button></div>`, [['好了', 'ok']]);
    const cap = document.getElementById('cap');
    cap.addEventListener('input', () => { p.caption = cap.value; dirty = true; });
    const v = await answer;
    const to = { front: i - 1, after: i + 1, cover: 0 }[v];
    if (v === 'off') draft.photos.splice(i, 1);
    else if (to !== undefined) { draft.photos.splice(i, 1); draft.photos.splice(to, 0, p); }
    if (v && v !== 'ok') dirty = true;
    redraw();
  }

  /* ---------- 新增：一步一步 ---------- */

  const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
  const STEPS = 5;
  function wizard() {
    enter('new');
    const body = [
      () => `<h1>什麼活動？</h1>${kinds()}${field('title', '活動名稱', ' placeholder="例如：內湖大溝溪、圓覺瀑布"')}`,
      () => `<h1>活動是哪一天？</h1>${dates()}`,
      () => `<h1>放照片</h1>${pictures()}<p class="hint">可以一次選很多張。有小朋友正臉的照片，請不要放。</p>`,
      () => `<h1>在哪裡？做了什麼？</h1>${field('place', '地點 <small>不寫也可以</small>')}${words()}`,
      () => `<h1>這樣可以嗎？</h1><div class="look">${draft.photos.length ? `<img src="${esc(thumb(draft.photos[0]))}" alt="封面照片">` : ''}<div><h2>${esc(draft.title)}</h2><p><b>${sayDate(draft.date)}</b>${draft.place ? `<br>${esc(draft.place)}` : ''}</p>${draft.text ? `<p>${esc(draft.text)}</p>` : ''}<p>${draft.photos.length ? `照片 ${draft.photos.length} 張` : '沒有照片'}</p></div></div>`,
    ][step - 1]();
    show(`<div class="walk"><button type="button" class="back" data-do="prev">‹ ${step === 1 ? '不做了' : '上一步'}</button><b>第 ${step} 步，共 ${STEPS} 步</b></div><progress value="${step}" max="${STEPS}" aria-label="進度"></progress><div class="pad">${body}</div><div class="foot">${step < STEPS ? '<button type="button" class="btn" data-do="next">下一步</button>' : '<button type="button" class="btn line" data-do="keep">先存著</button><button type="button" class="btn red" data-do="publish">放上網站</button>'}</div>`);
  }

  function check() {
    if (!draft.type) return '請選是哪一種活動。';
    if (!draft.title.trim()) return '請寫活動名稱。';
    if (!draft.date) return '日期不對，請再選一次。';
    return '';
  }

  async function next() {
    if (step === 1) { const bad = check(); if (bad) { failed(bad); return; } }
    if (step === 2 && !draft.date) { failed('日期不對，請再選一次。'); return; }
    step += 1; wizard();
  }

  async function prev() {
    if (step === 1) { await leave('home'); return; }
    step -= 1; wizard();
  }

  /* ---------- 修改：一頁改完 ---------- */

  function edit(id) {
    enter('edit');
    const e = site.events.find((x) => x.id === id);
    draft = { ...e, date: e.date || today(), photos: e.photos.map((p) => ({ ...p })) };
    dirty = false;
    show(`${back('回活動清單', 'list')}<div class="pad"><h1>${e.waiting ? '看會員的投稿' : '修改活動'}</h1>${trouble(e) ? `<p class="err">${esc(e.status.replace(/^已[^。]*。/, ''))}</p>` : ''}
${field('title', '活動名稱')}<fieldset><legend>日期</legend>${dates()}</fieldset>${field('place', '地點 <small>不寫也可以</small>')}${words()}
<fieldset><legend>照片</legend>${pictures()}</fieldset>${kinds()}
${e.waiting ? '' : `<label class="switch"><input type="checkbox" role="switch" data-key="open"${e.open ? ' checked' : ''}><span><b>放在網站上</b>關掉就會從網站拿下來</span></label>`}</div>
<div class="foot">${e.waiting ? '<button type="button" class="btn line" data-do="keep">先存著</button><button type="button" class="btn red" data-do="publish">放上網站</button>' : '<button type="button" class="btn" data-do="save">儲存</button>'}</div>`);
    fillThumbs(draft.photos);
  }

  /* ---------- 上課和會費 ---------- */

  function fixed() {
    enter('fixed');
    draft = null; dirty = false;
    show(`${back()}<div class="pad"><h1>改上課和會費</h1>${site.fixed.map((f, i) => {
      const label = `<label for="x${i}">${esc(f.label)}${f.optional ? ' <small>不寫也可以</small>' : ''}</label>`;
      return f.label.includes('題目')
        ? `${label}<textarea id="x${i}" data-fixed="${i}">${esc(f.value)}</textarea><p class="hint">一行寫一場：題目／講者</p>`
        : `${label}<input id="x${i}" type="text" data-fixed="${i}" autocomplete="off" value="${esc(f.value)}">`;
    }).join('')}</div><div class="foot"><button type="button" class="btn" data-do="savefixed">儲存並更新網站</button></div>`);
  }

  async function saveFixed() {
    const values = {};
    app.querySelectorAll('[data-fixed]').forEach((el) => { const f = site.fixed[el.dataset.fixed]; if (el.value.trim() !== f.value.trim()) values[f.label] = el.value; });
    if (!Object.keys(values).length) { failed('沒有改到東西。'); return; }
    await send(() => api('fixed', { values }), true, '');
  }

  /* ---------- 存檔和更新網站 ---------- */

  async function save(open) {
    const bad = check();
    if (bad) { failed(bad); return; }
    const old = site.events.find((e) => e.id === draft.id);
    const fresh = draft.photos.some((p) => p.fresh) || (old && old.waiting) || !old || !old.open;
    if (open && fresh && draft.photos.length) {
      const v = await ask('照片裡有小朋友的正臉嗎？', '<p>有的話，請先把那一張拿掉。</p>', [['沒有，放上網站', 'go', 'red'], ['有，我再看一下', 'no', 'line']]);
      if (v !== 'go') return;
    }
    const mine = draft;
    await send(async () => {
      await uploading;
      if (mine.photos.some((p) => p.state || !p.id)) throw new Error('有照片沒有傳好。請回去點那一張照片，再傳一次');
      return api('save', { event: { id: mine.id || '', rev: mine.rev || '', type: mine.type, title: mine.title, date: mine.date, place: mine.place, text: mine.text, open, photos: mine.photos.map(({ id, caption }) => ({ id, caption })) } });
    }, open || !!(old && old.open), open);
  }

  // work 存檔 → 需要的話更新網站 → 說結果。存檔失敗就回到原本的畫面，打的字都還在
  async function send(work, site_, open) {
    const buttons = [...app.querySelectorAll('button,input,textarea,select')];
    const on = buttons.filter((b) => !b.disabled);
    const wait = document.createElement('dialog');
    wait.innerHTML = '<h2>正在儲存</h2><p>請不要關掉這一頁。</p><progress class="busy"></progress>';
    wait.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(wait);
    wait.showModal();
    on.forEach((b) => { b.disabled = true; });
    const close = () => { wait.close(); wait.remove(); on.forEach((b) => { b.disabled = false; }); };
    let saved;
    try { saved = await work(); } catch (e) {
      close();
      if (e.code === 'login') { await ask('要重新登入', '<p>太久沒有用，要再登入一次。登入以後再按一次儲存，剛才打的字還在。</p>', [['重新登入', 'ok']]); await login(); return; }
      redraw();
      failed(e.message);
      return;
    }
    dirty = false;
    let problem = '', slow = false;
    if (site_) {
      wait.querySelector('h2').textContent = '存好了，正在更新網站';
      wait.querySelector('p').textContent = '大約一分鐘，請不要關掉這一頁。';
      try {
        for (let i = 0; ; i++) {
          const s = await api('publish');
          slow = s.busy || s.waiting;
          if (!slow || i === 4) break;
          await later(s.busy ? 6000 : 12000);
        }
      } catch (e) { problem = e.message; }
    }
    try { site = await api('list'); } catch (e) { /* 下次回首頁再拿 */ }
    close();
    at = 'list';
    const e = saved.id && site.events.find((x) => x.id === saved.id);
    show(`<div class="pad"><h1>${problem ? '存好了，但是網站還沒更新' : site_ ? '好了！網站更新了' : '存好了'}</h1>
${problem ? `<p class="err">${esc(problem)}</p><p>不用重打。過 10 分鐘會自動再試一次。</p>` : slow ? '<p>有些照片還在處理，10 分鐘內會自動出現。</p>' : open === false ? `<p>${site_ ? '這場活動已經從網站拿下來了。' : '還沒有放上網站。之後到「改以前的活動」找得到。'}</p>` : e && trouble(e) ? `<p class="err">${esc(e.status.replace(/^已[^。]*。/, ''))}</p>` : '<p>網站上如果還是舊的，等幾分鐘再打開就會變。</p>'}
${open && !problem ? `<a class="btn" href="../events/${esc(saved.id)}/index.html">看這一場</a>` : ''}<button type="button" class="btn line" data-go="home">回首頁</button></div>`);
  }

  /* ---------- 按鈕 ---------- */

  const PAGES = { home, list, fixed, new: () => { draft = { type: '', title: '', date: today(), place: '', text: '', photos: [] }; step = 1; dirty = false; wizard(); } };
  const stay = async () => dirty && (await ask('還沒有儲存', '<p>現在離開，剛才改的就不見了。</p>', [['留下來繼續改', 'stay'], ['不要了，離開', 'go', 'line']])) !== 'go';
  async function leave(to) {
    if (!(await stay())) PAGES[to]();
  }
  // 手機的「返回」鍵：回上一個畫面，不會整頁關掉
  function enter(name) {
    at = name;
    if (!guard) { history.pushState({ admin: 1 }, ''); guard = true; }
  }
  window.addEventListener('popstate', async () => {
    guard = false;
    const box = document.querySelector('dialog[open]');
    if (box) { if (!box.querySelector('progress')) box.close(); } else if (at === 'new') await prev();
    else if (at === 'edit') await leave('list');
    else if (at !== 'home') await leave('home');
    if (at !== 'home') enter(at);
  });
  const DO = { login, open, next, prev, savefixed: saveFixed, logout: async () => { if (await stay()) return; dirty = false; await auth.signOut(); }, publish: () => save(true), keep: () => save(false), save: () => save(draft.open) };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go],[data-do],[data-edit],[data-photo]');
    if (!b || b.disabled) return;
    if (b.dataset.go) leave(b.dataset.go);
    else if (b.dataset.do) DO[b.dataset.do]();
    else if (b.dataset.edit) edit(b.dataset.edit);
    else photoBox(Number(b.dataset.photo));
  });
  app.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'find' || t.type === 'file') return;
    dirty = true;
    const old = $('.err'); if (old) old.remove();
    if (!draft) return;
    if (t.dataset.key) draft[t.dataset.key] = t.type === 'checkbox' ? t.checked : t.value;
    else if (t.name === 'type') draft.type = t.value;
    else if (t.dataset.date) readDate();
  });
  app.addEventListener('change', (e) => {
    if (e.target.type !== 'file') return;
    const files = [...e.target.files];
    e.target.value = '';
    addPhotos(files);
  });
  window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

  if (!window.firebase || !apiKey || !API) {
    show('<div class="pad"><h1>打不開</h1><p>請重新整理這一頁。還是不行的話，可以直接改協會的試算表。</p></div>');
    return;
  }
  firebase.initializeApp({ apiKey, authDomain });
  auth = firebase.auth();
  auth.useDeviceLanguage();
  let first = true;
  auth.onAuthStateChanged((user) => {
    if (!user) { site = null; dirty = false; loginPage(); } else if (first || !site) open();
    first = false;
  });
})();
