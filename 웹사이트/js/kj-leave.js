/*
 * 큰장이음 — 회원 탈퇴 (전역 KJLeave, 2026-12-17 사용자 요청). 서버 규칙은 api/_leave.mjs.
 *   KJLeave.mount(host, kj, user)  마이페이지 맨 아래 · 상인 페이지 '가게 정보' 맨 아래
 * 되돌릴 수 없는 일이라 '탈퇴'라고 직접 적어야 단추가 켜져요.
 */
(function (root) {
  'use strict';
  var API = '/api/hit?view=leave', WORD = '탈퇴';
  var LOSE = {
    customer: ['찜·장바구니, 견적 대화, 올린 작품과 하트·댓글, 가게에 한 문의가 모두 지워져요.', '결제한 적이 있으면 주문·결제 기록만 이름 없이 남아요.'],
    merchant: ['우리 가게 상품이 모두 숨겨지고, 가게 이름·연락처·사진이 지워져요.', '기다리는 견적은 취소되고, 나가고 있는 광고도 끝나요.', '지난 주문 기록은 손님을 위해 남아요.'],
  };
  function el(tag, props, kids) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) { e.setAttribute(k, props[k]); });
    [].concat(kids || []).forEach(function (c) { e.append(c); });
    return e;
  }
  root.KJLeave = {
    WORD: WORD, LOSE: LOSE,
    mount: function (host, kj, user) {
      if (!host || !user || user.role === 'admin') return;
      var id = 'kj-leave-word';
      var input = el('input', { id: id, autocomplete: 'off', placeholder: WORD });
      var go = el('button', { type: 'submit', 'class': 'kl-go', disabled: '' }, '탈퇴하기');
      var say = el('p', { 'class': 'kl-say', role: 'alert' });
      var form = el('form', { novalidate: '' }, [
        el('p', {}, el('b', {}, '탈퇴하면 되돌릴 수 없어요.')),
        el('ul', {}, LOSE[user.role === 'merchant' ? 'merchant' : 'customer'].map(function (t) { return el('li', {}, t); })),
        el('label', { 'for': id }, "정말 탈퇴하려면 아래에 '" + WORD + "'라고 적어 주세요."), el('div', { 'class': 'kl-row' }, [input, go]), say]);
      var box = el('details', { 'class': 'kl' + (user.role === 'merchant' ? ' kl-big' : '') }, [el('summary', {}, '회원 탈퇴'), form]);
      var stop = '', busy = false;
      var sync = function () { go.disabled = busy || Boolean(stop) || input.value.trim() !== WORD; };
      input.addEventListener('input', sync);
      box.addEventListener('toggle', function () { // 열면 지금 탈퇴할 수 있는지 먼저 알려 줘요
        if (!box.open) return;
        kj.api(API, null, 'GET', { quiet: true }).then(function (d) { stop = d.can ? '' : d.why; say.textContent = stop; input.disabled = Boolean(stop); sync(); }, function () {});
      });
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (go.disabled) return;
        busy = true; sync(); go.textContent = '탈퇴하는 중…'; say.textContent = '';
        try {
          await kj.api(API, { confirm: WORD });
        } catch (err) {
          busy = false; go.textContent = '탈퇴하기'; sync();
          say.textContent = (err && err.message) || '탈퇴하지 못했어요. 잠시 뒤 다시 눌러 주세요';
          return;
        }
        await kj.signOut();
        form.replaceChildren(el('p', { role: 'status' }, '탈퇴했어요. 그동안 큰장이음을 이용해 주셔서 고마워요.'));
        setTimeout(function () { root.location.href = '/'; }, 2500);
      });
      host.replaceChildren(box);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
