// 개관 준비: 모두가 함께 쓰는 체크리스트. 완료·담당자는 재적 위원 누구나, 항목 추가·삭제·내용 수정은 임원·관리자.
window.whenAuthed.then(function (me) {
  'use strict';
  var db = Auth.client, U = UI, h = U.h, $ = U.$, app = $('app');
  var OPEN = OpeningPlan.date, PHASES = OpeningPlan.phases;   // 개관 목표일과 단계 이름은 states.js 한 곳에서 관리해요
  var canEdit = me.can('checklist_edit') && !me.isVolunteer;   // 항목 추가·삭제·내용 수정
  var canCheck = !me.isVolunteer;                              // 완료 체크·담당자
  var items = [], members = [], phase = '', mineOnly = false, openOnly = false, editing = null;
  // 고른 단계·보기 방식은 주소에 남겨서 새로고침하거나 링크로 보내도 그대로 보여요
  var q = new URLSearchParams(location.search);
  if (PHASES.some(function (p) { return p[0] === q.get('phase'); })) phase = q.get('phase');
  mineOnly = q.get('mine') === '1'; openOnly = q.get('open') === '1';
  function keepFilters() {
    var u = new URL(location.href);
    [['phase', phase], ['mine', mineOnly ? '1' : ''], ['open', openOnly ? '1' : '']].forEach(function (x) { if (x[1]) u.searchParams.set(x[0], x[1]); else u.searchParams.delete(x[0]); });
    if (u.href !== location.href) history.replaceState(null, '', u);
  }

  function days(a, b) { return Math.round((U.parseYmd(b) - U.parseYmd(a)) / 86400000); }
  function md(s) { var d = U.parseYmd(s); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function nameOf(id) { var m = members.filter(function (x) { return x.id === id; })[0]; return m ? m.name : ''; }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }

  async function load() {
    var r = await Promise.all([
      db.from('checklist_items').select('*').order('due').order('sort'),
      db.from('profiles').select('id,name,position').eq('status', 'approved').order('name')
    ]);
    if (r[0].error) throw r[0].error;
    items = r[0].data;
    members = r[1].error ? [] : r[1].data.filter(function (m) { return m.position !== '자원봉사'; });
  }
  async function reload() { try { await load(); render(); } catch (x) { U.fail(x); } }

  function bar(done, total) { return h('div', { class: 'prog', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct(done, total)) }, h('i', { style: 'width:' + pct(done, total) + '%' })); }
  function chip(label, on, fn) { return h('button', { class: 'chip', type: 'button', 'aria-pressed': on ? 'true' : 'false', text: label, onclick: fn }); }

  function render() {
    var today = U.today(), done = items.filter(function (i) { return i.done; }).length;
    var late = items.filter(function (i) { return !i.done && i.due < today; }).length;
    var mine = items.filter(function (i) { return !i.done && i.assignee === me.id; }).length;
    var left = days(today, OPEN), y = window.scrollY;
    keepFilters();
    app.textContent = '';
    app.appendChild(h('div', { class: 'top noprint' }, h('div', null, h('h1', { text: '개관 준비' })),
      canEdit ? h('button', { class: 'primary', type: 'button', text: '+ 할 일 추가', onclick: function () { openDlg(null); } }) : null));

    app.appendChild(h('div', { class: 'panel sum' },
      h('div', { class: 'sumtop' }, h('b', { class: 'big', text: pct(done, items.length) + '%' }),
        h('span', { text: items.length + '개 중 ' + done + '개 완료' }),
        h('span', { class: 'dday', text: left > 0 ? '개관 목표 ' + md(OPEN) + '까지 ' + left + '일' : left === 0 ? '오늘이 개관 목표일이에요' : '개관 목표일이 ' + (-left) + '일 지났어요' })),
      bar(done, items.length),
      h('div', { class: 'sumsub' }, late ? h('span', { class: 'late', text: '기한 지난 일 ' + late + '개' }) : h('span', { text: '기한 지난 일이 없어요' }), h('span', { text: '내 담당 ' + mine + '개 남음' }))));

    var chips = h('div', { class: 'tabs noprint' }, chip('전체', !phase, function () { phase = ''; render(); }));
    PHASES.forEach(function (p) {
      var all = items.filter(function (i) { return i.phase === p[0]; }), d = all.filter(function (i) { return i.done; }).length;
      chips.appendChild(chip(p[1] + ' ' + d + '/' + all.length, phase === p[0], function () { phase = phase === p[0] ? '' : p[0]; render(); }));
    });
    app.appendChild(chips);
    app.appendChild(h('div', { class: 'tabs noprint' },
      chip('내 담당만', mineOnly, function () { mineOnly = !mineOnly; render(); }),
      chip('남은 일만', openOnly, function () { openOnly = !openOnly; render(); })));
    if (!canCheck) app.appendChild(h('div', { class: 'hint', style: 'margin-bottom:10px', text: '자원봉사 위원은 진행 상황을 볼 수만 있어요.' }));

    var shown = 0;
    PHASES.forEach(function (p) {
      if (phase && phase !== p[0]) return;
      var all = items.filter(function (i) { return i.phase === p[0]; });
      var rows = all.filter(function (i) { return (!mineOnly || i.assignee === me.id) && (!openOnly || !i.done); });
      if (!rows.length) return;
      shown += rows.length;
      var d = all.filter(function (i) { return i.done; }).length;
      var card = h('section', { class: 'panel grp' }, h('div', { class: 'grph' }, h('h2', { text: p[1] }), h('span', { class: 'cnt', text: d + '/' + all.length })), bar(d, all.length));
      rows.forEach(function (i) { card.appendChild(row(i, today)); });
      app.appendChild(card);
    });
    if (!shown) app.appendChild(h('div', { class: 'empty', text: items.length ? '조건에 맞는 일이 없어요. 위의 선택을 풀어 보세요.' : '아직 등록된 할 일이 없어요.' }));
    window.scrollTo(0, y);
  }

  function row(i, today) {
    var over = !i.done && i.due < today, left = days(today, i.due);
    var cb = h('input', { type: 'checkbox', 'aria-label': i.title + ' 완료' }); cb.checked = i.done; cb.disabled = !canCheck;
    cb.onchange = function () { toggle(i, cb.checked); };
    var meta = h('div', { class: 'meta' },
      h('span', { class: 'due' + (over ? ' late' : ''), text: i.done ? '완료' + (i.done_at ? ' · ' + (i.done_by_name || '') + ' ' + md(String(i.done_at).slice(0, 10)) : '') : over ? '기한 지남 · ' + md(i.due) : left === 0 ? '오늘까지' : md(i.due) + '까지 · ' + left + '일 남음' }),
      h('span', { class: 'who' + (i.assignee === me.id ? ' me' : ''), text: nameOf(i.assignee) || '담당 없음' }),
      i.from_minutes ? h('span', { class: 'badge', text: '회의록에서' }) : null);
    return h('div', { class: 'item' + (i.done ? ' done' : '') },
      h('label', { class: 'ck' }, cb),
      h('div', { class: 'body' }, h('div', { class: 't', text: i.title }), meta, i.note ? h('div', { class: 'note', text: i.note }) : null),
      canCheck ? h('button', { class: 'ghost edit', type: 'button', text: canEdit ? '고치기' : '담당', 'aria-label': i.title + (canEdit ? ' 고치기' : ' 담당자 정하기'), onclick: function () { openDlg(i); } }) : null);
  }

  // 누르면 바로 화면에 반영하고, 저장에 실패하면 되돌려요
  async function toggle(i, val) {
    var before = { done: i.done, done_at: i.done_at, done_by_name: i.done_by_name };
    i.done = val; i.done_at = val ? new Date().toISOString() : null; i.done_by_name = val ? (me.name || '') : ''; render();
    var r = await db.from('checklist_items').update({ done: val }).eq('id', i.id).select('*').maybeSingle();
    if (r.error || !r.data) { Object.assign(i, before); render(); if (r.error) U.fail(r.error); else U.notice('err', '저장하지 못했어요. 새로고침한 뒤 다시 눌러 주세요.'); return; }
    Object.assign(i, r.data); render();
  }

  // ---------- 추가 · 고치기 ----------
  var dlg = $('dlg');
  function openDlg(i) {
    editing = i;
    $('d-head').textContent = i ? (canEdit ? '할 일 고치기' : '담당자 정하기') : '할 일 추가';
    $('c-title').value = i ? i.title : '';
    $('c-phase').value = i ? i.phase : (phase || 'p1');
    $('c-due').value = i ? i.due : U.today();
    $('c-note').value = i ? i.note : '';
    var sel = $('c-who'); sel.textContent = '';
    sel.appendChild(h('option', { value: '', text: '담당 없음' }));
    members.forEach(function (m) { sel.appendChild(h('option', { value: m.id, text: m.name })); });
    sel.value = i ? (i.assignee || '') : me.id;
    ['c-title', 'c-phase', 'c-due', 'c-note'].forEach(function (id) { $(id).disabled = !canEdit; });
    $('c-del').style.display = i && canEdit ? '' : 'none';
    dlg.showModal();
  }
  $('c-cancel').onclick = function () { dlg.close(); };
  $('form').onsubmit = async function (ev) {
    ev.preventDefault();
    var f = { assignee: $('c-who').value || null };
    if (canEdit) {
      f.title = $('c-title').value.trim(); f.phase = $('c-phase').value; f.due = $('c-due').value; f.note = $('c-note').value.trim();
      if (!f.title || !f.due) { await sayBox('할 일 이름과 기한을 적어 주세요.'); return; }
    }
    var btn = $('c-save'); btn.disabled = true;
    var r = editing ? await db.from('checklist_items').update(f).eq('id', editing.id) : await db.from('checklist_items').insert(f);
    btn.disabled = false;
    if (r.error) { await sayBox(U.friendly(r.error)); return; }
    dlg.close(); var was = editing; editing = null;
    await reload(); U.notice('ok', was ? '저장했어요.' : '할 일을 추가했어요.');
  };
  $('c-del').onclick = async function () {
    if (!editing || !(await askBox('"' + editing.title + '" 할 일을 삭제할까요? 되돌릴 수 없어요.', '삭제'))) return;
    var r = await db.from('checklist_items').delete().eq('id', editing.id);
    if (r.error) { await sayBox(U.friendly(r.error)); return; }
    dlg.close(); editing = null; await reload(); U.notice('ok', '삭제했어요.');
  };
  PHASES.forEach(function (p) { $('c-phase').appendChild(h('option', { value: p[0], text: p[1] })); });

  app.appendChild(loadingBox());
  load().then(render).catch(U.fail);
});
