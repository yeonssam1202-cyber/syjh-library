// 구입 희망 도서: 위원이 책을 올리고, 다른 위원이 "추천"하면 추천 많은 순으로 보여요. 임원이 구입 결정·구입 완료로 바꿔요.
window.whenAuthed.then(function (me) {
  'use strict';
  var db = Auth.client, U = UI, h = U.h, $ = U.$, app = $('app');
  var isAdmin = me.role === 'admin';
  var isManager = isAdmin || ['위원장', '부위원장', '총무'].indexOf(me.position) >= 0;   // 상태 바꾸기 (실제로 막는 것은 DB 규칙)
  var canPost = !me.isVolunteer;
  var CATS = ['어린이', '청소년', '소설·에세이', '인문·역사', '경제·자기계발', '만화', '생활·취미', '기타'];
  var TABS = [['open', '추천 중'], ['selected', '구입 결정'], ['bought', '구입 완료'], ['hold', '보류']];
  var wishes = [], votes = [], editing = null;
  var st = { tab: 'open', cat: '', q: '', sort: 'votes', budget: '' };
  try { st.budget = localStorage.getItem('wishBudget') || ''; } catch (e) {}

  function votesOf(w) { return votes.filter(function (v) { return v.wish_id === w.id; }); }
  function iVoted(w) { return votes.some(function (v) { return v.wish_id === w.id && v.user_id === me.id; }); }
  function canEdit(w) { return isManager || (w.created_by === me.id && w.status === 'open' && canPost); }
  function canDelete(w) { return isManager || (w.created_by === me.id && w.status === 'open'); }
  function norm(s) { return String(s || '').toLowerCase().replace(/[\s\-·.,!?~:;'"()\[\]]/g, ''); }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : null; }
  function enc(s) { return encodeURIComponent(s); }

  // 가격 비교 링크: 새 창으로 각 서점·가격비교 사이트의 검색 결과가 열려요
  function searchLinks(w) {
    var key = w.isbn ? w.isbn.replace(/[^0-9Xx]/g, '') : (w.title + (w.author ? ' ' + w.author : ''));
    return [
      ['네이버 도서', 'https://search.shopping.naver.com/book/search?query=' + enc(key)],
      ['알라딘', 'https://www.aladin.co.kr/search/wsearchresult.aspx?SearchWord=' + enc(key)],
      ['예스24', 'https://www.yes24.com/Product/Search?query=' + enc(key)],
      ['교보문고', 'https://search.kyobobook.co.kr/search?keyword=' + enc(key)]
    ];
  }

  async function load() {
    var res = await Promise.all([
      db.from('book_wishes').select('*').order('created_at', { ascending: false }).limit(1000),
      db.from('book_wish_votes').select('wish_id,user_id,user_name').limit(10000)
    ]);
    if (res[0].error) throw res[0].error;
    if (res[1].error) throw res[1].error;
    wishes = res[0].data; votes = res[1].data;
  }
  async function reload() { try { await load(); render(); } catch (x) { U.fail(x); } }

  function visible() {
    var q = norm(st.q);
    var list = wishes.filter(function (w) {
      if (w.status !== st.tab) return false;
      if (st.cat && w.category !== st.cat) return false;
      if (q && norm(w.title + w.author + w.publisher + w.isbn).indexOf(q) < 0) return false;
      return true;
    });
    list.sort(function (a, b) {
      if (st.sort === 'votes') { var d = votesOf(b).length - votesOf(a).length; if (d) return d; }
      return a.created_at < b.created_at ? 1 : -1;   // 같으면 최근에 올린 순
    });
    return list;
  }

  function render() {
    var keepFocus = document.activeElement && document.activeElement.id;
    app.textContent = '';
    app.appendChild(h('div', { class: 'top noprint' },
      h('div', null, h('div', { class: 'mark', text: '작은도서관 운영위원회' }), h('h1', { text: '구입 희망 도서' })),
      canPost ? h('button', { class: 'primary', text: '+ 책 올리기', onclick: function () { openDlg(null); } }) : null));
    if (!canPost) app.appendChild(h('div', { class: 'hint noprint', style: 'margin:-8px 0 12px', text: '자원봉사 위원은 목록만 볼 수 있어요. 책 올리기와 추천은 운영위원이 해요.' }));

    var tabs = h('div', { class: 'tabs noprint', role: 'tablist' });
    TABS.forEach(function (t) {
      var n = wishes.filter(function (w) { return w.status === t[0]; }).length;
      tabs.appendChild(h('button', { class: 'chip', type: 'button', role: 'tab', 'aria-pressed': st.tab === t[0] ? 'true' : 'false', text: t[1] + ' ' + n,
        onclick: function () { st.tab = t[0]; render(); } }));
    });
    app.appendChild(tabs);

    var search = h('input', { type: 'search', id: 'w-q', placeholder: '제목·저자·출판사 찾기', 'aria-label': '찾기' }); search.value = st.q;
    search.oninput = function () { st.q = search.value; renderList(); };
    var cat = h('select', { id: 'w-cat', 'aria-label': '분류' }, h('option', { value: '', text: '모든 분류' }), CATS.map(function (c) { return h('option', { value: c, text: c }); })); cat.value = st.cat;
    cat.onchange = function () { st.cat = cat.value; renderList(); };
    var sort = h('select', { id: 'w-sort', 'aria-label': '정렬' }, h('option', { value: 'votes', text: '추천 많은 순' }), h('option', { value: 'new', text: '최근 올린 순' })); sort.value = st.sort;
    sort.onchange = function () { st.sort = sort.value; renderList(); };
    app.appendChild(h('div', { class: 'filters noprint' }, search, cat, sort));

    app.appendChild(h('div', { id: 'w-sum' }));
    app.appendChild(h('div', { id: 'w-list' }));
    renderList();
    if (keepFocus === 'w-q') { search.focus(); }
  }

  function renderList() {
    var list = visible(), box = $('w-list'), sum = $('w-sum');
    box.textContent = ''; sum.textContent = '';
    var priced = list.filter(function (w) { return w.price != null; });
    var total = priced.reduce(function (s, w) { return s + w.price; }, 0);
    var unknown = list.length - priced.length;

    // 요약 줄: 구입 결정·완료 탭은 합계 + 엑셀 내보내기, 추천 중 탭은 예산 계산
    if (list.length && (st.tab === 'selected' || st.tab === 'bought')) {
      sum.appendChild(h('div', { class: 'sumbar' },
        h('span', null, '합계 ', h('b', { text: U.won(total) }), ' · ' + list.length + '권' + (unknown ? ' (가격 안 적은 ' + unknown + '권 제외)' : '')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'ghost noprint', type: 'button', text: '엑셀(CSV)로 받기', onclick: function () { exportCsv(list); } })));
    }
    var budget = parseInt(String(st.budget).replace(/[^0-9]/g, ''), 10) || 0;
    var within = {};
    if (st.tab === 'open' && list.length) {
      var bi = h('input', { type: 'text', inputmode: 'numeric', id: 'w-budget', placeholder: '예: 500000', 'aria-label': '구입 예산(원)' });
      bi.value = st.budget;
      bi.onchange = function () { st.budget = bi.value; try { localStorage.setItem('wishBudget', st.budget); } catch (e) {} renderList(); };
      var info = h('span', { class: 'hint', style: 'margin:0' });
      if (budget) {
        var run = 0, n = 0, stop = false;
        list.forEach(function (w) { if (stop) return; var p = w.price || 0; if (run + p <= budget) { run += p; within[w.id] = true; n++; } else stop = true; });
        info.textContent = '지금 순서로 ' + n + '권 · ' + U.won(run) + ' (초록 줄 표시)' + (unknown ? ' · 가격 안 적은 ' + unknown + '권은 0원으로 계산' : '');
      } else info.textContent = '예산을 적으면 추천 많은 순으로 몇 권까지 살 수 있는지 계산해요.';
      sum.appendChild(h('div', { class: 'sumbar noprint' }, h('label', { for: 'w-budget', text: '구입 예산(원)' }), bi, info));
    }

    if (!list.length) {
      box.appendChild(h('div', { class: 'empty', text: wishes.length ? '조건에 맞는 책이 없어요.' : '아직 올라온 책이 없어요. 위의 "+ 책 올리기"로 첫 책을 올려 보세요.' }));
      return;
    }
    list.forEach(function (w) { box.appendChild(card(w, !!within[w.id])); });
  }

  function card(w, inBudget) {
    var vs = votesOf(w), my = iVoted(w);
    var vt = h('div', { class: 'vt' }, h('div', { class: 'n', text: String(vs.length) }), h('div', { class: 'hint', style: 'margin:0', text: '추천' }));
    if (w.status === 'open' && canPost) {
      vt.appendChild(h('button', { class: 'ghost' + (my ? ' sel' : ''), type: 'button', 'aria-pressed': my ? 'true' : 'false', text: my ? '추천함 ✓' : '추천',
        onclick: actOnce(function () { return toggleVote(w, my); }) }));
    }
    var meta = [w.author, w.publisher].filter(Boolean).join(' · ');
    var c = h('div', { class: 'bk' + (inBudget ? ' in-budget' : '') }, vt,
      h('div', null, h('div', { class: 't' }, w.title, ' ', h('span', { class: 'badge gold', text: w.category })),
        h('div', { class: 's', text: (meta || '저자·출판사 미입력') + (w.isbn ? ' · ISBN ' + w.isbn : '') })));
    if (w.reason) c.appendChild(h('div', { class: 'why', text: w.reason }));

    var pr = h('div', { class: 'pr' });
    var url = safeUrl(w.price_url);
    if (w.price != null) {
      pr.appendChild(h('span', null, '확인한 가격 ', h('b', { text: U.won(w.price) })));
      if (w.price_checked_at) pr.appendChild(document.createTextNode(' (' + U.fmtDate(w.price_checked_at) + ' 확인)'));
      if (url) pr.appendChild(h('span', null, ' · ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: '확인한 곳' })));
    } else pr.appendChild(h('span', { class: 'hint', style: 'margin:0', text: '가격 아직 안 적음 — 아래 링크로 확인해서 "고치기"에 적어 주세요' }));
    c.appendChild(pr);

    var links = h('div', { class: 'links noprint' }, h('span', { class: 'hint', style: 'margin:0', text: '가격 비교 ▸' }));
    searchLinks(w).forEach(function (l) { links.appendChild(h('a', { href: l[1], target: '_blank', rel: 'noopener noreferrer', text: l[0] })); });
    c.appendChild(links);

    var foot = h('div', { class: 'acts noprint' }, h('span', { class: 'who', text: (w.created_by_name || '알 수 없음') + ' 님이 ' + String(w.created_at).slice(0, 10) + ' 올림' }));
    if (vs.length) {
      var det = h('details', { class: 'who' }, h('summary', { style: 'cursor:pointer', text: '추천한 위원 ' + vs.length + '명' }), vs.map(function (v) { return v.user_name; }).join(', '));
      c.appendChild(det);
    }
    if (isManager) {
      TABS.forEach(function (t) {
        if (t[0] === w.status) return;
        foot.appendChild(h('button', { class: 'ghost', type: 'button', text: { open: '추천 중으로', selected: '구입 결정', bought: '구입 완료', hold: '보류' }[t[0]], onclick: actOnce(function () { return setStatus(w, t[0]); }) }));
      });
    }
    if (canEdit(w)) foot.appendChild(h('button', { class: 'ghost', type: 'button', text: '고치기', onclick: function () { openDlg(w); } }));
    if (canDelete(w)) foot.appendChild(h('button', { class: 'ghost danger', type: 'button', text: '삭제', onclick: function () { remove(w); } }));
    c.appendChild(foot);
    return c;
  }

  async function toggleVote(w, my) {
    var r = my ? await db.from('book_wish_votes').delete().eq('wish_id', w.id).eq('user_id', me.id)
               : await db.from('book_wish_votes').insert({ wish_id: w.id });
    if (r.error) { U.fail(r.error); return; }
    await reload();
  }
  async function setStatus(w, s) {
    var msg = { selected: '"' + w.title + '"을(를) 구입하기로 결정할까요?', bought: '"' + w.title + '"을(를) 구입 완료로 바꿀까요?', hold: '"' + w.title + '"을(를) 보류할까요?', open: '"' + w.title + '"을(를) 다시 추천 중으로 돌릴까요? (위원들이 다시 추천할 수 있어요)' }[s];
    if (!(await askBox(msg, '확인'))) return;
    var r = await db.from('book_wishes').update({ status: s }).eq('id', w.id);
    if (r.error) { U.fail(r.error); return; }
    st.tab = s; await reload(); U.notice('ok', '"' + TABS.filter(function (t) { return t[0] === s; })[0][1] + '" 목록으로 옮겼어요.');
  }
  async function remove(w) {
    if (!(await askBox('"' + w.title + '"을(를) 삭제할까요? 추천 기록도 함께 지워져요.', '삭제'))) return;
    var r = await db.from('book_wishes').delete().eq('id', w.id);
    if (r.error) { U.fail(r.error); return; }
    await reload(); U.notice('ok', '삭제했어요.');
  }

  // 엑셀에서 바로 열리도록 UTF-8 BOM을 붙이고, 수식으로 읽힐 수 있는 글자(= + - @)는 앞에 ' 를 붙여요
  function exportCsv(list) {
    function cell(v) { var s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }
    var rows = [['순번', '제목', '저자', '출판사', 'ISBN', '분류', '추천수', '확인한 가격', '가격 확인일', '가격 확인 주소', '올린 사람', '추천 이유']];
    list.forEach(function (w, i) { rows.push([i + 1, w.title, w.author, w.publisher, w.isbn, w.category, votesOf(w).length, w.price == null ? '' : w.price, w.price_checked_at || '', w.price_url, w.created_by_name, w.reason]); });
    var csv = '﻿' + rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    var a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: '구입희망도서_' + U.today() + '.csv' });
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- 올리기 · 고치기 ----------
  var dlg = $('dlg');
  CATS.forEach(function (c) { $('f-cat').appendChild(h('option', { value: c, text: c })); });
  guardDialog(dlg, $('f-cancel'));
  function openDlg(w) {
    editing = w;
    $('f-head').textContent = w ? '책 정보 고치기' : '구입 희망 도서 올리기';
    $('f-title').value = w ? w.title : ''; $('f-author').value = w ? w.author : ''; $('f-pub').value = w ? w.publisher : '';
    $('f-cat').value = w ? w.category : '기타'; $('f-isbn').value = w ? w.isbn : ''; $('f-why').value = w ? w.reason : '';
    $('f-price').value = w && w.price != null ? w.price : ''; $('f-url').value = w ? w.price_url : '';
    dlg.showModal();
  }
  $('form').onsubmit = async function (ev) {
    ev.preventDefault();
    var title = $('f-title').value.trim(); if (!title) { await sayBox('책 제목을 적어 주세요.'); return; }
    var url = $('f-url').value.trim();
    if (url && !safeUrl(url)) { await sayBox('가격 확인 주소는 https:// 로 시작해야 해요.'); return; }
    var pv = $('f-price').value.trim(), price = pv === '' ? null : Number(pv);
    if (price != null && (!isFinite(price) || price < 0 || price > 10000000)) { await sayBox('가격을 다시 확인해 주세요.'); return; }
    var author = $('f-author').value.trim();
    // 같은 책이 이미 있으면 알려 줘요 (제목+저자가 같을 때)
    var dup = wishes.filter(function (x) { return (!editing || x.id !== editing.id) && norm(x.title) === norm(title) && (!author || !x.author || norm(x.author) === norm(author)); })[0];
    if (dup && !(await askBox('이미 비슷한 책이 있어요: "' + dup.title + '"' + (dup.author ? ' (' + dup.author + ')' : '') + ' — 지금 상태: ' + TABS.filter(function (t) { return t[0] === dup.status; })[0][1] + '.\n그래도 새로 올릴까요?', '그래도 저장', '돌아가기'))) return;
    var row = { title: title, author: author, publisher: $('f-pub').value.trim(), isbn: $('f-isbn').value.trim(), category: $('f-cat').value,
      reason: $('f-why').value.trim(), price: price, price_url: url };
    // 가격이 바뀌었거나 새로 적었다면 오늘 확인한 것으로 기록해요
    if (price == null) row.price_checked_at = null;
    else if (!editing || editing.price !== price || editing.price_url !== url) row.price_checked_at = U.today();
    var btn = $('f-save'); btn.disabled = true;
    var r = editing ? await db.from('book_wishes').update(row).eq('id', editing.id) : await db.from('book_wishes').insert(row);
    btn.disabled = false;
    if (r.error) { await sayBox(U.friendly(r.error)); return; }
    var wasNew = !editing;
    dlg.close(); await reload(); U.notice('ok', wasNew ? '올렸어요. 다른 위원들이 추천할 수 있어요.' : '고쳤어요.');
  };

  app.appendChild(h('div', { class: 'empty', text: '불러오는 중…' }));
  load().then(render).catch(U.fail);
});
