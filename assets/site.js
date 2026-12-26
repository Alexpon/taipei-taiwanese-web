// 點照片看大圖；沒有這支程式時，連結會直接打開照片。
(() => {
  let photos = [], at = 0, opener;
  const box = document.createElement('dialog');
  box.className = 'view';
  box.setAttribute('aria-label', '看大圖');
  box.innerHTML = '<img alt=""><p></p><div><button type="button" value="prev">上一張</button><button type="button" value="close">關閉</button><button type="button" value="next">下一張</button></div>';
  const show = (i) => {
    at = (i + photos.length) % photos.length;
    const small = photos[at].querySelector('img');
    box.querySelector('img').src = photos[at].href;
    box.querySelector('img').alt = small.alt;
    box.querySelector('p').textContent = photos.length > 1 ? `${small.alt}（${at + 1}／${photos.length}）` : small.alt;
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a.zoom');
    if (!a || !box.showModal || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    if (!box.isConnected) document.body.append(box);
    opener = a;
    photos = [...a.closest('main').querySelectorAll('a.zoom')];
    box.classList.toggle('one', photos.length < 2);
    show(photos.indexOf(a));
    box.showModal();
    box.querySelector('[value=close]').focus();
  });
  box.addEventListener('click', (e) => {
    const v = e.target.value;
    if (v === 'prev') show(at - 1);
    else if (v === 'next') show(at + 1);
    else if (v === 'close' || e.target === box) box.close();
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(at - 1);
    if (e.key === 'ArrowRight') show(at + 1);
  });
  box.addEventListener('close', () => opener && opener.focus());
})();
