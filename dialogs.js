// 확인·안내창. 브라우저 기본 팝업(confirm/alert)은 앱 안 브라우저 등에서 막힐 수 있어 화면 안 창을 씁니다.
// 사용: if (!(await askBox('삭제할까요?', '삭제'))) return;   await sayBox('안내 문구');
(function () {
  function askBox(msg, okText, noText) {
    return new Promise(function (done) {
      var dlg = document.createElement('dialog');
      dlg.style.cssText = 'margin:auto;border:0;border-radius:14px;padding:20px;width:min(420px,calc(100vw - 24px));color:#1c2333;font:16px/1.6 -apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;word-break:keep-all;overscroll-behavior:contain;box-shadow:0 16px 48px rgba(20,48,92,.28)';
      var p = document.createElement('div');
      p.textContent = msg; p.style.cssText = 'white-space:pre-wrap;margin-bottom:16px';
      var bar = document.createElement('div');
      bar.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
      var answered = false;
      function finish(v) { if (answered) return; answered = true; dlg.close(); setTimeout(function () { dlg.remove(); }, 200); done(v); }   // 사라지는 움직임이 끝난 뒤 치워요
      function mk(text, primary, v) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = text;
        b.style.cssText = 'font:inherit;cursor:pointer;border-radius:8px;padding:10px 18px;min-height:44px;' +
          (primary ? 'background:#1f4b8f;color:#fff;border:0;font-weight:700' : 'background:#fff;color:#201f1d;border:1px solid #dde3ec');
        b.onclick = function () { finish(v); };
        return b;
      }
      if (noText !== null) bar.appendChild(mk(noText || '취소', false, false));
      bar.appendChild(mk(okText || '확인', true, true));
      dlg.appendChild(p); dlg.appendChild(bar);
      dlg.addEventListener('cancel', function (e) { e.preventDefault(); finish(false); });
      document.body.appendChild(dlg); dlg.showModal();
    });
  }
  window.askBox = askBox;
  window.sayBox = function (msg) { return askBox(msg, '확인', null); };
})();

// ---- 입력 팝업: 적은 내용이 있는데 "취소"·Esc·휴대폰 뒤로 가기로 닫으려 하면 한 번 물어봐요 ----
// 사용: guardDialog(팝업, 취소버튼, 추가상태함수?)  — 팝업의 칸을 모두 채운 뒤 showModal() 하면 그때 값이 기준이에요.
//       저장에 성공해서 코드가 dialog.close() 를 부를 때는 묻지 않아요.
window.guardDialog = function (dlg, cancelBtn, extra) {
  function snap() {
    var v = Array.prototype.map.call(dlg.querySelectorAll('input,select,textarea'), function (e) {
      return e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.type === 'file' ? e.files.length : e.value;
    });
    return JSON.stringify([v, extra ? extra() : null]);
  }
  var before = null, asking = false, show = dlg.showModal;
  dlg.showModal = function () { show.call(dlg); before = snap(); };
  function dirty() { return dlg.open && before !== null && snap() !== before; }
  async function tryClose() {
    if (asking) return;
    if (dirty()) {
      asking = true;
      var ok = await window.askBox('적은 내용이 저장되지 않았어요. 닫으면 사라져요. 닫을까요?', '닫기', '계속 작성');
      asking = false;
      if (!ok) return;
    }
    dlg.close();
  }
  cancelBtn.onclick = tryClose;
  dlg.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dirty()) { e.preventDefault(); tryClose(); } });
  dlg.addEventListener('cancel', function (e) { if (dirty()) { e.preventDefault(); tryClose(); } });
  window.addEventListener('beforeunload', function (e) { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
};

// ---- 오류를 쉬운 우리말로: 서버가 영어로 알려 주는 오류에 "다음에 할 일"을 붙여요. 우리말 오류는 그대로 보여 줘요 ----
window.plainError = function (e) {
  var m = (e && e.message) || String(e || '');
  if (/Failed to fetch|NetworkError|Load failed|network request failed|fetch failed/i.test(m)) return '인터넷 연결이 불안정해요. 연결을 확인하고 다시 시도해 주세요.';
  if (/JWT|token.*expired|refresh token|not authenticated|Auth session missing/i.test(m)) return '로그인이 만료됐어요. 새로고침한 뒤 다시 로그인해 주세요.';
  if (/row-level security|permission denied|not authorized|unauthorized/i.test(m)) return '권한이 없어요. 관리자에게 문의해 주세요.';
  if (/duplicate key|unique constraint|already exists/i.test(m)) return '이미 있는 항목이에요.';
  if (/violates check constraint|invalid input syntax|value too long|out of range/i.test(m)) return '입력한 값이 허용 범위를 벗어났어요. 내용을 다시 확인해 주세요.';
  if (/foreign key/i.test(m)) return '다른 기록과 연결돼 있어서 처리할 수 없어요.';
  if (/exceeded the maximum|too large/i.test(m)) return '파일이 너무 커요. 더 작은 파일로 올려 주세요.';
  if (/rate limit|too many requests/i.test(m)) return '요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.';
  if (!/[가-힣]/.test(m)) return '처리하지 못했어요. 잠시 후 다시 시도해 주세요. 계속되면 관리자에게 이 글을 보여 주세요. (' + m + ')';
  return m;
};

// ---- 모든 보호 화면이 함께 쓰는 작은 도우미 ----
// 1) actOnce(fn): 버튼을 눌러 처리하는 동안 버튼을 잠가서 두 번 눌러도 한 번만 처리해요(승인·응답·검토 등).
//    사용: onclick: actOnce(async function () { ... })
window.actOnce = function (fn) {
  return async function (ev) {
    var b = ev && ev.currentTarget;
    if (b && b.dataset && b.dataset.busy) return;
    if (b && b.dataset) { b.dataset.busy = '1'; b.disabled = true; }
    try { return await fn.apply(this, arguments); }
    finally { if (b && b.dataset) { delete b.dataset.busy; b.disabled = false; } }
  };
};
// 2) loadingBox(): 화면 자료를 불러오는 동안 보여 주는 "불러오는 중…" 표시(화면이 새로 그려지면 자동으로 사라져요)
window.loadingBox = function (text) {
  var d = document.createElement('div');
  d.className = 'loadingbox'; d.setAttribute('role', 'status'); d.setAttribute('data-state', 'loading');
  d.style.cssText = 'padding:40px 0;text-align:center;color:#6c6b69;font-size:16px';
  d.textContent = text || '불러오는 중…';
  return d;
};
// 3) Unsaved: 작성 화면에서 저장하지 않은 내용이 있으면 닫기·새로고침·"← 목록" 때 한 번 물어봐요.
//    watch(영역) 은 화면 시작 때 한 번만, start() 는 작성 화면을 그린 직후, clear() 는 저장·이동 뒤에 불러요.
window.Unsaved = (function () {
  var s = { dirty: false, armed: false }, bound = false;
  function onUnload(e) { if (s.dirty) { e.preventDefault(); e.returnValue = ''; return ''; } }
  s.watch = function (el) {
    if (bound) return; bound = true;
    window.addEventListener('beforeunload', onUnload);
    var mark = function (ev) { if (s.armed && !(ev && ev.target && ev.target.type === 'file')) s.dirty = true; };   // 사진 올리기는 바로 저장되니 제외
    el.addEventListener('input', mark); el.addEventListener('change', mark);
  };
  s.start = function () { s.armed = true; s.dirty = false; };
  s.clear = function () { s.armed = false; s.dirty = false; };
  s.confirmLeave = async function () {
    if (!s.dirty) return true;
    var ok = await window.askBox('저장하지 않은 내용이 있어요. 나가면 사라져요. 나갈까요?', '나가기', '계속 작성');
    if (ok) s.clear();
    return ok;
  };
  return s;
})();
