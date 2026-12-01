// 근무표(자원봉사): 주간 표 / 칸 눌러 근무 넣기·빼기 / 4주 반복 / 설정
window.whenAuthed.then(function (me) {
  'use strict';
  var db = Auth.client, U = UI, h = U.h, $ = U.$, app = $('app');
  var isAdmin = me.role === 'admin';
  var DAYS = ['월', '화', '수', '목', '금', '토', '일'];            // 열 순서(월~일)
  var DEFAULTS = { slots: ['10:00-13:00', '13:00-16:00', '16:00-19:00'], closed_days: [0], required: 2 };
  var settings = Object.assign({}, DEFAULTS), members = [], shifts = [];
  var weekStart = mondayOf(new Date());
  var openCellKey = null;                                          // 열려 있는 칸 { date, slot }

  function mondayOf(d) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  function addDays(d, n) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
  function weekDates() { return DAYS.map(function (_, i) { return addDays(weekStart, i); }); }
  function isClosed(date) { return settings.closed_days.indexOf(date.getDay()) >= 0; }   // getDay: 0=일
  function md(d) { return (d.getMonth() + 1) + '.' + U.pad(d.getDate()); }
  // 주 이름: 그 주의 목요일이 속한 달로 세요 (예: 11.30~12.06 → 12월 1주)
  function weekLabel(ws) {
    var we = addDays(ws, 6), thu = addDays(ws, 3);
    var nth = Math.floor((thu.getDate() - 1) / 7) + 1;
    return (thu.getMonth() + 1) + '월 ' + nth + '주 · ' + md(ws) + '~' + md(we);
  }
  function at(date, slot) { var k = U.ymd(date); return shifts.filter(function (s) { return s.shift_date === k && s.slot === slot; }); }
  var isVol = !!me.isVolunteer, canApprove = me.can('shifts_approve'), requests = [], history = [], histLimit = 30;
  function canRemove(s) { return canApprove || (!isVol && s.user_id === me.id); }   // 임원·관리자·담당자는 모두, 일반 위원은 본인 근무만
  function pendingFor(s) { return requests.filter(function (r) { return r.shift_id === s.id && r.status === 'pending'; })[0]; }

  // ---------- 데이터 ----------
  async function loadAll() {
    // 설정·위원 명단·이번 주 근무를 동시에 불러와요(근무 조회는 설정에 의존하지 않아요)
    var res = await Promise.all([
      db.from('shift_settings').select('*').eq('id', 1).maybeSingle(),
      members.length ? Promise.resolve(null) : db.from('profiles').select('id,name').eq('status', 'approved').order('name'),
      loadWeek()
    ]);
    var a = res[0], m = res[1];
    if (a.error) throw a.error;
    if (a.data) settings = { slots: a.data.slots, closed_days: a.data.closed_days, required: a.data.required };
    if (m) {
      if (m.error) throw m.error;
      members = m.data.map(function (x) { return { id: x.id, name: x.name || '이름 없음' }; });
    }
  }
  async function loadWeek() {
    var res = await Promise.all([
      db.from('shifts').select('*').gte('shift_date', U.ymd(weekStart)).lte('shift_date', U.ymd(addDays(weekStart, 6))).order('created_at'),
      db.from('shift_change_requests').select('*').order('created_at', { ascending: false }).limit(80),
      db.from('shift_history').select('*').order('happened_at', { ascending: false }).limit(histLimit + 1)
    ]);
    var s = res[0], q = res[1], hq = res[2];
    if (s.error) throw s.error;
    shifts = s.data;
    requests = q.error ? [] : q.data;     // 표가 아직 없으면(SQL 미적용) 변경 요청 기능만 빠진 채 계속 동작
    history = hq.error ? [] : hq.data;
  }
  async function refresh() { try { await loadWeek(); render(); if (openCellKey && $('cell-dlg').open) fillCell(); } catch (e) { U.fail(e); } }

  // ---------- 화면 ----------
  function names(list) {
    return list.map(function (s) { return h('div', { class: s.user_id === me.id ? 'me' : '', text: s.name + (pendingFor(s) ? ' (변경 요청 중)' : ''), title: s.note || '' }); });
  }
  function status(n) { return n < settings.required ? 'short' : 'ok'; }

  // "10:00-13:00" → "10~13시" (폰에서 한 줄에 들어가게 줄여요)
  function shortSlot(slot) {
    var m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(slot || '');
    return m && m[2] === '00' && m[4] === '00' ? (+m[1]) + '~' + (+m[3]) + '시' : slot;
  }
  function render() {
    app.textContent = '';
    var dates = weekDates(), todayKey = U.today();
    app.appendChild(h('div', { class: 'top noprint' },
      h('div', null, h('div', { class: 'mark', text: '작은도서관 운영위원회' }), h('h1', { text: '근무표' })),
      h('div', { class: 'bar', style: 'margin:0' },
        h('div', { class: 'weekbar' },
          h('button', { class: 'ghost', 'aria-label': '이전 주', text: '‹', onclick: function () { weekStart = addDays(weekStart, -7); refresh(); } }),
          h('span', { class: 'w', text: weekLabel(weekStart) }),
          h('button', { class: 'ghost', 'aria-label': '다음 주', text: '›', onclick: function () { weekStart = addDays(weekStart, 7); refresh(); } }),
          h('button', { class: 'ghost', text: '오늘', onclick: function () { weekStart = mondayOf(new Date()); refresh(); } })),
        me.can('shifts_settings') ? h('button', { class: 'ghost', text: '설정', onclick: openSettings }) : null)));

    renderRequests();   // 변경 요청·승인 현황은 맨 위에 둬서 바로 보이게
    app.appendChild(h('div', { class: 'legend noprint', text: (isVol
      ? '칸을 눌러 근무를 신청하세요. 신청한 근무를 바꾸거나 취소하려면 "변경 요청"을 올리고, 임원·담당자·관리자의 승인을 기다려 주세요. '
      : (canApprove ? '칸을 누르면 근무자를 보고 넣고 뺄 수 있어요. ' : '칸을 누르면 근무를 신청하거나 내 근무를 뺄 수 있어요. 다른 위원이 이미 들어간 근무를 바꾸는 건 임원·관리자가 해요. ')) + '빨간 표시는 필요 인원(' + settings.required + '명)보다 적은 시간이에요. 굵은 이름이 나예요.' }));

    // 데스크톱 표
    var head = h('tr', null, h('th', { class: 'slot', text: '' }), dates.map(function (d, i) {
      return h('th', { class: U.ymd(d) === todayKey ? 'today' : '', text: DAYS[i] + ' ' + md(d) });
    }));
    var body = settings.slots.map(function (slot) {
      return h('tr', null, h('th', { class: 'slot', text: slot }), dates.map(function (d) {
        var td = h('td');
        if (isClosed(d)) { td.appendChild(h('div', { class: 'cell closed', text: '휴관' })); return td; }
        var list = at(d, slot);
        var btn = h('button', { class: 'cell ' + status(list.length) + (U.ymd(d) === todayKey ? ' today-col' : ''), type: 'button', 'aria-label': md(d) + ' ' + slot + ' 근무자 ' + list.length + '명',
          onclick: function () { openCell(d, slot); } },
          h('span', { class: 'cnt', text: list.length + '/' + settings.required + '명' }), names(list));
        td.appendChild(btn); return td;
      }));
    });
    app.appendChild(h('table', { class: 'grid' }, h('thead', null, head), h('tbody', null, body)));

    // 폰: 요일별 카드
    var days = h('div', { class: 'days-m' });
    dates.forEach(function (d, i) {
      var card = h('div', { class: 'dcard' + (U.ymd(d) === todayKey ? ' today' : '') }, h('div', { class: 'dh' }, h('span', { text: DAYS[i] + ' ' + md(d) }), U.ymd(d) === todayKey ? h('span', { class: 'badge gold', text: '오늘' }) : null));
      if (isClosed(d)) card.appendChild(h('div', { class: 'closedrow', text: '휴관' }));
      else settings.slots.forEach(function (slot) {
        var list = at(d, slot);
        // 한 줄에: 시간대 · 인원 표시 · 이름들 (비어 있으면 "신청하기")
        card.appendChild(h('button', { class: 'srow ' + status(list.length), type: 'button', 'aria-label': md(d) + ' ' + slot + ' 근무자 ' + list.length + '명', onclick: function () { openCell(d, slot); } },
          h('span', { class: 'sl', text: shortSlot(slot) }),
          h('span', { class: 'cn ' + status(list.length), text: list.length + '/' + settings.required }),
          h('span', { class: 'nm' }, list.length ? list.map(function (s) { return h('span', { class: s.user_id === me.id ? 'me' : '', text: s.name }); }) : h('span', { class: 'none', text: '+ 신청하기' }))));
      });
      days.appendChild(card);
    });
    app.appendChild(days);

    // 위원별 이번 주 횟수
    var tally = {};
    shifts.forEach(function (s) { tally[s.name] = (tally[s.name] || 0) + 1; });
    var keys = Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a] || a.localeCompare(b, 'ko'); });
    app.appendChild(h('div', { class: 'panel', style: 'margin-top:14px' }, h('h2', { text: '이번 주 위원별 근무 횟수' }),
      keys.length ? h('div', { class: 'counts' }, keys.map(function (k) { return h('span', { class: 'badge gold', text: k + ' ' + tally[k] + '회' }); })) : h('div', { class: 'hint', text: '아직 근무가 정해지지 않았어요.' })));

    renderHistory();
  }

  // ---------- 근무 변경 요청 ----------
  function reqText(r) {
    var from = fmtShort(r.shift_date) + ' ' + r.slot;
    return r.kind === 'cancel' ? from + ' 근무 취소' : from + ' → ' + fmtShort(r.new_date) + ' ' + r.new_slot + ' 로 변경';
  }
  function fmtShort(s) { var d = U.parseYmd(s); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일(' + DAYS[(d.getDay() + 6) % 7] + ')'; }
  var RSTAT = States.labels('shiftRequest');
  async function decide(r, decision, okMsg) {
    var x = await db.rpc('decide_shift_change', { rid: r.id, decision: decision });
    if (x.error) { U.fail(x.error); return; }
    await refresh(); U.notice('ok', okMsg);
  }
  function renderRequests() {
    var DAY14 = 14 * 86400000;
    var pend = requests.filter(function (r) { return r.status === 'pending'; });
    var recent = requests.filter(function (r) { return r.status !== 'pending' && (Date.now() - new Date(r.decided_at || r.created_at).getTime()) < DAY14; });
    var mine = requests.filter(function (r) { return r.requested_by === me.id; })
      .filter(function (r) { return r.status === 'pending' || recent.indexOf(r) >= 0; });

    function resultLine(r) {
      return RSTAT[r.status] + (r.decided_by_name ? ' · ' + r.decided_by_name : '') + (r.decided_at ? ' · ' + fmtDT2(r.decided_at) : '');
    }

    if (canApprove) {
      // 승인권자(관리자·임원·근무 담당자): 대기 중인 요청을 맨 위에 크게 보여 줘요.
      var p = h('div', { class: 'panel noprint', style: pend.length ? 'background:#fff8ec;border-color:#e8c98a' : '' },
        h('h2', { text: '근무 변경 요청 ' + (pend.length ? pend.length + '건 · 승인 대기' : '· 대기 중인 요청이 없어요') }));
      if (pend.length) p.appendChild(h('div', { class: 'hint', text: '승인하면 바로 근무표가 바뀌고, 누가 승인했는지 이력에 남아요.' }));
      pend.forEach(function (r) {
        p.appendChild(h('div', { class: 'shiftrow', style: 'flex-wrap:wrap' },
          h('div', null, h('div', { style: 'font-weight:600', text: r.requested_by_name + ' · ' + reqText(r) }),
            h('div', { class: 'nt', text: '요청 ' + fmtDT2(r.created_at) + (r.reason ? ' · 이유: ' + r.reason : '') })),
          h('div', { class: 'bar', style: 'margin:0' },
            h('button', { class: 'primary', type: 'button', text: '승인', onclick: actOnce(function () { return decide(r, 'approve', '승인했어요. 근무표를 바꿨어요.'); }) }),
            h('button', { class: 'ghost', type: 'button', text: '거절', onclick: actOnce(async function () { if (await askBox(r.requested_by_name + ' 님의 변경 요청을 거절할까요?', '거절')) await decide(r, 'reject', '거절했어요.'); }) }))));
      });
      if (recent.length) {
        var det = h('details', { style: 'margin-top:8px' }, h('summary', { style: 'cursor:pointer;color:var(--muted)', text: '최근 2주 처리 결과 ' + recent.length + '건' }));
        recent.forEach(function (r) {
          det.appendChild(h('div', { class: 'shiftrow', style: 'flex-direction:column;align-items:flex-start;gap:2px' },
            h('div', { text: r.requested_by_name + ' · ' + reqText(r) }),
            h('div', { class: 'nt', text: resultLine(r) + (r.reason ? ' · 이유: ' + r.reason : '') })));
        });
        p.appendChild(det);
      }
      if (pend.length || recent.length) app.appendChild(p);      // 요청이 하나도 없으면 빈 칸을 보여 주지 않아요
    }

    // 내가 올린 요청(자원봉사·일반 위원): 처리 상태를 바로 확인
    if (mine.length) {
      var q = h('div', { class: 'panel noprint', style: mine.some(function (r) { return r.status === 'pending'; }) ? 'background:#fff8ec;border-color:#e8c98a' : '' },
        h('h2', { text: '내 변경 요청' }));
      mine.forEach(function (r) {
        q.appendChild(h('div', { class: 'shiftrow', style: 'flex-wrap:wrap' },
          h('div', null, h('div', { text: reqText(r) }), h('div', { class: 'nt', text: resultLine(r) + (r.reason ? ' · 이유: ' + r.reason : '') })),
          r.status === 'pending' ? h('button', { class: 'ghost', type: 'button', text: '요청 취소', onclick: actOnce(function () { return decide(r, 'withdraw', '요청을 취소했어요.'); }) }) : null));
      });
      app.appendChild(q);
    }
  }
  function fmtDT2(s) {
    var d = new Date(s);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  // ---------- 근무 이력 ----------
  function histLine(e) {
    var when = fmtShort(e.shift_date) + ' ' + e.slot, who = e.actor_name || '알 수 없음', subj = e.subject_name;
    switch (e.action) {
      case 'apply': return who === subj ? subj + ' 님이 ' + when + ' 근무를 신청' : who + ' 님이 ' + subj + ' 님을 ' + when + ' 근무에 넣음';
      case 'remove': return e.request_id
        ? subj + ' 님의 ' + when + ' 근무 취소 (요청 승인: ' + who + ', 요청자 ' + e.requested_by_name + ')'
        : (who === subj ? subj + ' 님이 ' + when + ' 근무를 뺌' : who + ' 님이 ' + subj + ' 님의 ' + when + ' 근무를 뺌');
      case 'move': return e.request_id
        ? subj + ' 님의 근무 ' + when + ' → ' + fmtShort(e.new_date) + ' ' + e.new_slot + ' (요청 승인: ' + who + ')'
        : who + ' 님이 ' + subj + ' 님의 근무를 ' + when + ' → ' + fmtShort(e.new_date) + ' ' + e.new_slot + ' 로 옮김';
      case 'request': return subj + ' 님이 변경 요청: ' + when + (e.new_date ? ' → ' + fmtShort(e.new_date) + ' ' + e.new_slot + ' 로 변경' : ' 근무 취소');
      case 'reject': return who + ' 님이 ' + subj + ' 님의 변경 요청을 거절 (' + when + (e.new_date ? ' → ' + fmtShort(e.new_date) + ' ' + e.new_slot : ' 취소') + ')';
      case 'withdraw': return subj + ' 님이 변경 요청을 취소 (' + when + ')';
      default: return e.action;
    }
  }
  function histTime(s) {
    var d = new Date(s);
    return d.getFullYear() + '.' + (d.getMonth() + 1) + '.' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function renderHistory() {
    var more = history.length > histLimit, list = history.slice(0, histLimit);
    var p = h('details', { class: 'panel noprint', style: 'margin-top:14px' }, h('summary', { style: 'cursor:pointer;font-weight:600;color:var(--navy)', text: '근무 이력 (신청 · 변경 · 승인 기록)' }));
    if (!list.length) p.appendChild(h('div', { class: 'hint', style: 'margin-top:8px', text: '아직 기록이 없어요. 근무를 신청하거나 바꾸면 자동으로 남아요.' }));
    list.forEach(function (e) {
      p.appendChild(h('div', { class: 'shiftrow', style: 'flex-direction:column;align-items:flex-start;gap:2px' },
        h('div', { text: histLine(e) }),
        h('div', { class: 'nt', text: histTime(e.happened_at) + (e.reason && (e.action === 'request' || e.request_id) ? ' · 이유: ' + e.reason : '') })));
    });
    if (more) p.appendChild(h('div', { class: 'bar', style: 'margin:10px 0 0' }, h('button', { class: 'ghost', type: 'button', text: '더 보기', onclick: function () { histLimit += 30; refresh().then(function () { var d = document.querySelector('details.panel:last-of-type'); if (d) d.open = true; }); } })));
    app.appendChild(p);
  }
  function openChangeRequest(s) {
    var dlg = h('dialog', { style: 'margin:auto' }), box = h('div', { class: 'dlg' }), close = function () { dlg.close(); dlg.remove(); };
    var kind = 'cancel';
    var rc = h('input', { type: 'radio', name: 'kind', value: 'cancel', checked: true }), rm = h('input', { type: 'radio', name: 'kind', value: 'move' });
    var date = h('input', { type: 'date' }), slotSel = h('select', null, settings.slots.map(function (x) { return h('option', { value: x, text: x }); }));
    date.value = s.shift_date;
    date.setAttribute('aria-label', '옮길 날짜'); slotSel.setAttribute('aria-label', '옮길 시간');
    var moveBox = h('div', { class: 'grid2', style: 'display:none' }, date, slotSel);
    function sync() { kind = rm.checked ? 'move' : 'cancel'; moveBox.style.display = kind === 'move' ? '' : 'none'; }
    rc.onchange = rm.onchange = sync;
    var reason = h('input', { type: 'text', maxlength: '300', placeholder: '이유 (선택)' });
    box.appendChild(h('h3', { text: '근무 변경 요청' }));
    box.appendChild(h('div', { class: 'hint', text: fmtShort(s.shift_date) + ' ' + s.slot + ' 근무 · 임원, 근무 담당자, 관리자가 승인하면 바뀌어요.' }));
    box.appendChild(h('label', { style: 'display:flex;gap:8px;align-items:center;margin:10px 0 4px', for: '' }, rc, '이 근무를 취소할게요'));
    box.appendChild(h('label', { style: 'display:flex;gap:8px;align-items:center;margin:4px 0' }, rm, '다른 날짜·시간으로 옮길게요'));
    box.appendChild(moveBox);
    reason.id = 'cr-reason';
    box.appendChild(h('label', { class: 'l', for: 'cr-reason', text: '이유' })); box.appendChild(reason);
    var send = h('button', { class: 'primary', type: 'button', text: '요청 보내기', onclick: async function () {
      if (kind === 'move' && (!date.value || (date.value === s.shift_date && slotSel.value === s.slot))) { await sayBox('옮길 날짜나 시간을 다르게 골라 주세요.'); return; }
      if (kind === 'move' && isClosed(U.parseYmd(date.value))) { await sayBox('휴관일로는 옮길 수 없어요.'); return; }
      send.disabled = true;
      var row = { shift_id: s.id, kind: kind, reason: reason.value.trim() };
      if (kind === 'move') { row.new_date = date.value; row.new_slot = slotSel.value; }
      var x = await db.from('shift_change_requests').insert(row);
      send.disabled = false;
      if (x.error) { await sayBox(/duplicate|unique/i.test(x.error.message) ? '이미 승인을 기다리는 요청이 있어요.' : U.friendly(x.error)); return; }
      close(); cdlg.close(); await refresh(); U.notice('ok', '요청했어요. 승인되면 근무표가 바뀌어요.');
    } });
    var shut = h('button', { class: 'ghost', type: 'button', text: '닫기' });
    box.appendChild(h('div', { class: 'bar', style: 'margin:14px 0 0' }, h('span', { class: 'sp' }), shut, send));
    dlg.appendChild(box); document.body.appendChild(dlg);
    guardDialog(dlg, shut); dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.showModal();
  }

  // ---------- 칸 대화창 ----------
  var cdlg = $('cell-dlg');
  function openCell(date, slot) { openCellKey = { date: date, slot: slot }; fillCell(); if (!cdlg.open) cdlg.showModal(); }
  function fillCell() {
    var d = openCellKey.date, slot = openCellKey.slot, list = at(d, slot);
    $('c-title').textContent = md(d) + '(' + DAYS[(d.getDay() + 6) % 7] + ') ' + slot;
    $('c-sub').textContent = '필요 ' + settings.required + '명 · 지금 ' + list.length + '명';
    var box = $('c-list'); box.textContent = '';
    if (!list.length) box.appendChild(h('div', { class: 'hint', text: '아직 아무도 없어요.' }));
    list.forEach(function (s) {
      box.appendChild(h('div', { class: 'shiftrow' },
        h('div', null, h('span', { class: s.user_id === me.id ? 'me' : '', style: s.user_id === me.id ? 'font-weight:700;color:var(--accent-700)' : '', text: s.name }), s.note ? h('div', { class: 'nt', text: s.note }) : null),
        canRemove(s) ? h('button', { class: 'ghost danger', type: 'button', text: '빼기', onclick: actOnce(function () { return removeShift(s); }) })
          : (s.user_id === me.id && isVol
              ? (pendingFor(s) ? h('span', { class: 'nt', text: '변경 요청 중' }) : s.shift_date < U.today() ? h('span', { class: 'nt', text: '지난 근무예요' }) : h('button', { class: 'ghost', type: 'button', text: '변경 요청', onclick: function () { openChangeRequest(s); } }))
              : null)));
    });
    $('c-others').style.display = isVol ? 'none' : '';
    var mine = list.some(function (s) { return s.user_id === me.id; });
    $('c-me').disabled = mine; $('c-me').textContent = mine ? '이미 근무에 들어 있어요' : '내가 근무할게요';
    var sel = $('c-who'); sel.textContent = '';
    members.forEach(function (m) { if (!list.some(function (s) { return s.user_id === m.id; })) sel.appendChild(h('option', { value: m.id, text: m.name })); });
    $('c-add').disabled = !sel.childNodes.length;
  }
  async function removeShift(s) {
    var when = fmtShort(s.shift_date) + ' ' + s.slot;
    if (!(await askBox((s.user_id === me.id ? '내 ' + when + ' 근무를 뺄까요?' : s.name + ' 님을 ' + when + ' 근무에서 뺄까요?'), '빼기'))) return;
    var r = await db.from('shifts').delete().eq('id', s.id);
    if (r.error) { U.fail(r.error); return; }
    await refresh(); U.notice('ok', s.name + ' 님을 ' + when + ' 근무에서 뺐어요.');
  }
  async function addShifts(userId, name, note) {
    var d = openCellKey.date, slot = openCellKey.slot, times = $('c-repeat').checked ? 4 : 1, added = 0, skipped = 0, err = null;
    for (var k = 0; k < times; k++) {
      var date = addDays(d, 7 * k);
      if (isClosed(date)) { skipped++; continue; }
      var r = await db.from('shifts').insert({ shift_date: U.ymd(date), slot: slot, user_id: userId, name: name, note: note || '' });
      if (r.error) { if (/duplicate|unique/i.test(r.error.message)) skipped++; else { err = r.error; break; } } else added++;
    }
    if (err) U.fail(err);
    else U.notice('ok', name + ' 위원을 ' + added + '번 넣었어요.' + (skipped ? ' (이미 있거나 휴관이라 ' + skipped + '번은 건너뛰었어요)' : ''));
    await refresh();
  }
  $('c-me').onclick = function () { addShifts(me.id, me.name || '이름 없음' || '나', ''); };
  $('c-add').onclick = function () {
    var id = $('c-who').value, m = members.filter(function (x) { return x.id === id; })[0];
    if (m) addShifts(m.id, m.name, $('c-note').value.trim());
    $('c-note').value = '';
  };
  $('c-close').onclick = function () { cdlg.close(); };
  cdlg.addEventListener('close', function () { openCellKey = null; $('c-repeat').checked = false; });

  // ---------- 설정(관리자) ----------
  var sdlg = $('set-dlg');
  function openSettings() {
    $('s-slots').value = settings.slots.join('\n'); $('s-req').value = settings.required;
    var box = $('s-days'); box.textContent = '';
    [1, 2, 3, 4, 5, 6, 0].forEach(function (n) {
      var cb = h('input', { type: 'checkbox', value: String(n) }); cb.checked = settings.closed_days.indexOf(n) >= 0;
      box.appendChild(h('label', null, cb, DAYS[(n + 6) % 7]));
    });
    sdlg.showModal();
  }
  guardDialog(sdlg, $('s-cancel'));
  $('set-form').onsubmit = async function (e) {
    e.preventDefault();
    var slots = $('s-slots').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    if (!slots.length) { await sayBox('시간대를 한 줄 이상 적어 주세요.'); return; }
    var closed = Array.prototype.filter.call($('s-days').querySelectorAll('input'), function (c) { return c.checked; }).map(function (c) { return parseInt(c.value, 10); });
    var btn = $('s-save'); btn.disabled = true;
    var r = await db.from('shift_settings').update({ slots: slots, closed_days: closed, required: parseInt($('s-req').value, 10) || 2, updated_at: new Date().toISOString() }).eq('id', 1);
    btn.disabled = false;
    if (r.error) { await sayBox('저장하지 못했어요. 적은 내용은 그대로 있어요.\n' + U.friendly(r.error)); return; }
    sdlg.close();
    await loadAll(); render(); U.notice('ok', '설정을 저장했어요.');
  };

  app.appendChild(loadingBox());
  loadAll().then(render).catch(U.fail);
});
