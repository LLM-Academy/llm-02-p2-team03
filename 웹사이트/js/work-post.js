/* 큰장이음 — 작품 올리기 창 (2026-12-17 사용자 요청: 손님 작품 칸의 [작품 올리기])
 *   사진·작품 이름·쓴 원단·한마디 네 칸. 올리면 관리자가 확인한 뒤 손님 작품에 보인다 (서버 규칙은 api/_works_posts.mjs).
 *   여는 곳: 첫 화면 [작품 올리기], 마이페이지 주문 내역(/?page=works&make=원단번호), 마이페이지 고치기(/?page=works&edit=작품번호)
 *   works.js 가 KJWorkPost.open({ kj, me, fabrics, work, pick }) 로 연다.
 */
(function (root) {
  'use strict';
  const API = '/api/hit?view=works';
  const MAX = { title: 30, body: 300, fabrics: 5 }; // api/_works_posts.mjs 와 같게
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** 긴 쪽을 1400 으로 줄인 크기 (모양은 그대로) */
  function fit(w, h, max = 1400) {
    const k = Math.min(1, max / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }
  /** 사진 파일 → 줄인 JPEG. 다시 그리므로 사진에 들어 있던 찍은 곳 같은 정보는 빠진다 */
  async function shrink(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('이 사진은 열 수 없어요. JPG 나 PNG 사진으로 골라 주세요'); }
    const s = fit(bmp.width, bmp.height);
    const c = document.createElement('canvas');
    c.width = s.w; c.height = s.h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, s.w, s.h);
    g.drawImage(bmp, 0, 0, s.w, s.h);
    return new Promise((done, no) => c.toBlob((b) => (b ? done(b) : no(new Error('사진을 줄이지 못했어요. 다른 사진으로 해 주세요'))), 'image/jpeg', 0.86));
  }
  async function upload(kj, blob) {
    const slot = await kj.api(API, { action: 'photo' });
    const r = await kj.sb.storage.from('thumbs').uploadToSignedUrl(slot.path, slot.token, blob, { contentType: 'image/jpeg' });
    if (r && r.error) throw new Error('사진을 올리지 못했어요. 잠시 뒤 다시 해 주세요');
    return slot.photo;
  }

  let dlg = null;
  /** o = { kj, me, fabrics: 고를 수 있는 원단들, work: 고칠 작품(없으면 새로), pick: 미리 골라 둘 원단 번호, done(작품) } */
  function open(o) {
    if (dlg) dlg.remove();
    const $ = (s) => dlg.querySelector(s);
    const byId = new Map(o.fabrics.map((f) => [f.id, f]));
    const editing = o.work || null;
    let picked = editing ? editing.fabrics.slice() : [o.pick].filter((id) => byId.has(id));
    let blob = null, preview = '', busy = false, changed = false;

    dlg = document.createElement('dialog');
    dlg.className = 'fabric-dialog post-dialog';
    dlg.setAttribute('aria-labelledby', 'wp-title');
    dlg.innerHTML = `<form class="wp" novalidate>
      <button class="fd-close" type="button" data-wp-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <h2 class="wp-title" id="wp-title">${editing ? '작품 고치기' : '작품 올리기'}</h2>
      <p class="wp-lead">${editing ? '고치면 다시 확인한 뒤에 보여 드려요.' : `<b>${esc(o.me.name || '손님')}</b> 이름으로 올라가요. 확인한 뒤에 손님 작품에 보여 드려요.`}</p>
      <div class="wp-field"><span class="wp-label" id="wp-photo-l">사진</span>
        <button type="button" class="wp-photo" data-wp-pick aria-describedby="wp-photo-l"><img alt="고른 사진" hidden><span>사진 고르기</span></button>
        <input type="file" accept="image/*" hidden></div>
      <div class="wp-field"><label class="wp-label" for="wp-name">작품 이름</label>
        <input id="wp-name" maxlength="${MAX.title}" autocomplete="off" placeholder="예: 린넨 앞치마"></div>
      <div class="wp-field"><label class="wp-label" for="wp-find">쓴 원단 <small>없으면 비워도 돼요 · ${MAX.fabrics}개까지</small></label>
        <ul class="wp-picked" aria-label="고른 원단"></ul>
        <input id="wp-find" type="search" autocomplete="off" placeholder="원단 이름으로 찾기 (예: 린넨)">
        <ul class="wp-found" aria-label="찾은 원단"></ul></div>
      <div class="wp-field"><label class="wp-label" for="wp-body">한마디 <small>없으면 비워도 돼요</small></label>
        <textarea id="wp-body" rows="3" maxlength="${MAX.body}" placeholder="예: 주말 이틀 동안 만들었어요. 부드러워서 바느질하기 쉬웠어요!"></textarea></div>
      <p class="wp-msg" role="alert"></p>
      <button class="btn btn-accent wp-send" type="submit">${editing ? '고친 작품 올리기' : '작품 올리기'}</button>
    </form>`;
    document.body.append(dlg);

    const say = (t) => { $('.wp-msg').textContent = t || ''; };
    const thumb = (f) => (f && f.image ? `<img src="${esc(f.image)}" alt="" width="44" height="44" loading="lazy">` : '<i></i>');
    function drawPhoto(src) {
      const img = $('.wp-photo img');
      img.hidden = !src;
      if (src) img.src = src;
      $('.wp-photo span').textContent = src ? '다른 사진으로 바꾸기' : '사진 고르기';
      $('.wp-photo').classList.toggle('has', Boolean(src));
    }
    function drawPicked() {
      $('.wp-picked').innerHTML = picked.map((id) => { const f = byId.get(id); return `<li>${thumb(f)}<span>${esc(f ? f.name : id)}</span><button type="button" data-wp-drop="${esc(id)}" aria-label="${esc(f ? f.name : id)} 빼기">빼기</button></li>`; }).join('');
      $('#wp-find').hidden = picked.length >= MAX.fabrics;
    }
    function drawFound() {
      const q = $('#wp-find').value.trim(), box = $('.wp-found');
      if (!q || picked.length >= MAX.fabrics) { box.innerHTML = ''; return; }
      const heard = root.KJSearch ? root.KJSearch.understand(q, o.fabrics).query : q;
      const hit = o.fabrics.filter((f) => !picked.includes(f.id) && (root.KJSearch ? root.KJSearch.matches(f, heard) : f.name.includes(q)));
      const list = (root.KJSearch ? root.KJSearch.nameFirst(hit, heard) : hit).slice(0, 6);
      box.innerHTML = list.length ? list.map((f) => `<li><button type="button" data-wp-add="${esc(f.id)}">${thumb(f)}<span>${esc(f.name)}</span><b>고르기</b></button></li>`).join('') : '<li class="wp-none">맞는 원단이 없어요. 다른 말로 찾아 주세요.</li>';
    }
    function lock(on, text) {
      busy = on;
      dlg.querySelectorAll('button, input, textarea').forEach((x) => { x.disabled = on; });
      $('.wp-send').textContent = on ? text : editing ? '고친 작품 올리기' : '작품 올리기';
    }
    const close = () => { if (!busy && (!changed || root.confirm('쓰던 글을 버리고 닫을까요?'))) dlg.close(); };
    const free = () => { if (preview) URL.revokeObjectURL(preview); preview = ''; };

    if (editing) { $('#wp-name').value = editing.title; $('#wp-body').value = editing.body; drawPhoto(editing.photo); }
    drawPicked();

    const mine = dlg;
    dlg.addEventListener('cancel', (e) => { if (e.target === mine) { e.preventDefault(); close(); } });
    dlg.addEventListener('close', () => { free(); mine.remove(); if (dlg === mine) dlg = null; });
    dlg.addEventListener('input', (e) => { if (e.target.id === 'wp-find') drawFound(); else changed = true; });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'wp-find') e.preventDefault(); }); // 찾다가 Enter 를 눌러도 올라가지 않게
    dlg.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('[data-wp-close]')) { close(); return; }
      if (t.closest('[data-wp-pick]')) { $('input[type=file]').click(); return; }
      const add = t.closest('[data-wp-add]'), out = t.closest('[data-wp-drop]');
      if (add) { picked.push(add.dataset.wpAdd); changed = true; $('#wp-find').value = ''; drawPicked(); drawFound(); if (!$('#wp-find').hidden) $('#wp-find').focus(); }
      if (out) { picked = picked.filter((id) => id !== out.dataset.wpDrop); changed = true; drawPicked(); drawFound(); $('#wp-find').focus(); }
    });
    $('input[type=file]').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      say('');
      try {
        const b = await shrink(file);
        if (dlg !== mine) return;
        free(); blob = b; preview = URL.createObjectURL(b); changed = true; drawPhoto(preview);
      } catch (err) { if (dlg === mine) say(err.message); }
    });
    $('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const title = $('#wp-name').value.trim();
      if (!blob && !editing) { say('작품 사진을 골라 주세요.'); $('.wp-photo').focus(); return; }
      if (!title) { say('작품 이름을 적어 주세요.'); $('#wp-name').focus(); return; }
      const form = { title, body: $('#wp-body').value.trim(), fabrics: picked };
      say('');
      lock(true, '올리는 중이에요…');
      try {
        const photo = blob ? await upload(o.kj, blob) : undefined;
        const d = await o.kj.api(API, editing ? { action: 'edit', work: editing.id, photo, ...form } : { action: 'post', photo, ...form });
        lock(false);
        changed = false;
        done();
        if (o.done) o.done(d.work);
      } catch (err) { lock(false); say(err.message || '올리지 못했어요. 잠시 뒤 다시 해 주세요.'); }
    });
    function done() {
      $('form').innerHTML = `<button class="fd-close" type="button" data-wp-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        <div class="wp-done"><img src="/images/kwon/kwon-thanks.webp" alt="기뻐하는 디자이너 권" height="150">
        <h2 class="wp-title" id="wp-title" tabindex="-1">작품을 잘 받았어요!</h2>
        <p>지금은 <b>확인 중</b>이에요. 확인이 끝나면 손님 작품에 보여요.</p>
        <div class="wp-done-go"><a class="btn btn-accent" href="/cart/#works">내가 올린 작품 보기</a><button class="btn btn-line" type="button" data-wp-close>닫기</button></div></div>`;
      $('#wp-title').focus();
    }
    dlg.showModal();
  }

  const KJWorkPost = { open, fit };
  root.KJWorkPost = KJWorkPost;
  if (typeof module !== 'undefined' && module.exports) module.exports = KJWorkPost;
})(typeof window !== 'undefined' ? window : globalThis);
