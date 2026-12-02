// 자료실: 목록 / 여러 파일 올리기 / 링크 올리기 / 여러 자료를 골라 한 번에 받기·보내기
window.whenAuthed.then(function (me) {
  'use strict';
  var client = Auth.client;
  var BUCKET = 'committee-docs';
  var FILE_MAX = 20 * 1024 * 1024;          // 파일 하나 (저장소 설정과 같아요)
  var BUNDLE_MAX = 150 * 1024 * 1024;       // 한 번에 받기·보내기 (휴대폰 메모리를 생각한 값)
  var canUpload = me.can('docs_upload');
  var $ = function (id) { return document.getElementById(id); };
  var docs = [], picked = new Set();

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function show(text, kind) { $('msg').textContent = text; $('msg').className = 'msg ' + (kind || 'err'); }
  function clear() { $('msg').className = 'msg'; $('msg').textContent = ''; }
  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function fmtDate(s) { return s ? String(s).slice(0, 10) : ''; }
  function nameOf(d) { return d.title || d.orig_name || d.url; }
  function hostOf(u) { try { return new URL(u).host; } catch (e) { return ''; } }

  if (canUpload) { $('admin-box').classList.remove('hide'); $('link-box').classList.remove('hide'); }

  // ---------- 목록 ----------
  async function load() {
    var r = await client.from('documents').select('id,path,title,orig_name,size_bytes,created_at,url,uploaded_by').order('created_at', { ascending: false });
    if (r.error) { show('목록을 불러오지 못했어요. ' + plainError(r.error)); return; }
    docs = r.data;
    var alive = new Set(docs.map(function (d) { return d.id; }));
    picked.forEach(function (id) { if (!alive.has(id)) picked.delete(id); });
    render();
  }

  function render() {
    var rows = $('rows'); rows.textContent = '';
    $('empty').classList.toggle('hide', docs.length > 0);
    $('list').classList.toggle('hide', docs.length === 0);          // 자료가 없으면 빈 표 머리글은 숨겨요
    docs.forEach(function (d) {
      var tr = el('tr');
      var tdPick = el('td', 'pick'), lab = el('label'), cb = el('input');
      cb.type = 'checkbox'; cb.checked = picked.has(d.id); cb.dataset.id = d.id; cb.setAttribute('aria-label', nameOf(d) + ' 선택');
      cb.onchange = function () { if (cb.checked) picked.add(d.id); else picked.delete(d.id); renderPicked(); };
      lab.appendChild(cb); tdPick.appendChild(lab);
      var tdName = el('td', 'name', nameOf(d));
      if (d.url) tdName.appendChild(el('div', 'small', '링크 · ' + hostOf(d.url)));
      tdName.appendChild(el('div', 'small rowmeta', (d.url ? '' : fmtSize(d.size_bytes || 0) + ' · ') + fmtDate(d.created_at)));
      var tdSize = el('td', 'num hide-sm', d.url ? '링크' : fmtSize(d.size_bytes || 0));
      var tdDate = el('td', 'hide-sm', fmtDate(d.created_at));
      var tdAct = el('td', 'num act');
      var dl = el('button', '', d.url ? '열기' : '다운로드'); dl.type = 'button';
      dl.onclick = d.url ? function () { window.open(d.url, '_blank', 'noopener,noreferrer'); } : async function () {
        clear(); dl.disabled = true;
        var s = await client.storage.from(BUCKET).createSignedUrl(d.path, 60, { download: d.orig_name });
        dl.disabled = false;
        if (s.error || !s.data) { show('다운로드 주소를 만들지 못했어요. ' + (s.error ? plainError(s.error) : '잠시 후 다시 시도해 주세요.')); return; }
        location.href = s.data.signedUrl;
      };
      tdAct.appendChild(dl);
      if (me.role === 'admin' || (canUpload && d.uploaded_by === me.id)) {
        var del = el('button', 'ghost', '삭제'); del.type = 'button'; del.style.marginLeft = '6px';
        del.onclick = async function () {
          if (!(await askBox("'" + nameOf(d) + "' 자료를 삭제할까요? 되돌릴 수 없어요.", '삭제'))) return;
          clear();
          var rm = d.path ? await client.storage.from(BUCKET).remove([d.path]) : {};
          if (rm.error) { show('삭제하지 못했어요. ' + plainError(rm.error)); return; }
          var dr = await client.from('documents').delete().eq('id', d.id);
          if (dr.error) { show('목록에서 지우지 못했어요. ' + plainError(dr.error)); return; }
          show('삭제했어요.', 'ok'); load();
        };
        tdAct.appendChild(del);
      }
      [tdPick, tdName, tdSize, tdDate, tdAct].forEach(function (td) { tr.appendChild(td); });
      rows.appendChild(tr);
    });
    renderPicked();
  }

  // ---------- 선택 ----------
  function pickedDocs() { return docs.filter(function (d) { return picked.has(d.id); }); }
  function renderPicked() {
    var list = pickedDocs(), bytes = list.reduce(function (s, d) { return s + (d.url ? 0 : Number(d.size_bytes) || 0); }, 0);
    $('pickbar').classList.toggle('hide', !list.length);
    $('pick-count').textContent = list.length + '개 선택' + (bytes ? ' · ' + fmtSize(bytes) : '');
    var all = $('pick-all');
    all.checked = !!docs.length && list.length === docs.length;
    all.indeterminate = !!list.length && list.length < docs.length;
  }
  $('pick-all').onchange = function () {
    docs.forEach(function (d) { if ($('pick-all').checked) picked.add(d.id); else picked.delete(d.id); });
    render();
  };
  $('pick-clear').onclick = function () { picked.clear(); render(); };

  // ---------- 한 번에 받기 · 보내기 ----------
  // 보내기 창(navigator.share)은 버튼을 누른 순간에만 열 수 있어서, 먼저 파일을 불러온 뒤 버튼을 누르게 해요.
  var dlg = $('send'), job = 0, ready = null;
  // 아이폰이 아닌 기기(크롬 계열)가 바로 보낼 수 있다고 알려진 파일 종류
  var SHAREABLE = /\.(pdf|png|jpe?g|gif|webp|bmp|svg|txt|csv|html?|mp4|webm|mov|mp3|m4a|wav|ogg)$/i;
  var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // 휴대폰·태블릿에서는 압축파일 대신 카톡·메일로 보내기만 해요(압축파일은 컴퓨터에서만). 파일 하나는 목록의 [다운로드]로 받을 수 있어요.
  function mobile() { return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }

  function saveBlob(blob, name) {
    var a = el('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  function stamp() { var d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); }
  function status(text, kind) { $('s-status').textContent = text; $('s-status').className = 'msg ' + (kind || 'ok'); }

  async function openSend() {
    var list = pickedDocs(); if (!list.length) return;
    var files = list.filter(function (d) { return !d.url; }), links = list.filter(function (d) { return d.url; });
    var bytes = files.reduce(function (s, d) { return s + (Number(d.size_bytes) || 0); }, 0);
    if (bytes > BUNDLE_MAX) { await sayBox('한 번에 ' + fmtSize(BUNDLE_MAX) + '까지 받거나 보낼 수 있어요. 지금 ' + fmtSize(bytes) + '예요. 선택을 줄여 주세요.'); return; }
    var mine = ++job; ready = null;
    var ul = $('s-list'); ul.textContent = '';
    list.forEach(function (d) { ul.appendChild(el('li', '', (d.url ? '[링크] ' : '') + nameOf(d))); });
    $('s-hint').textContent = '';
    $('s-share').classList.toggle('hide', !navigator.share);
    $('s-share').disabled = $('s-save').disabled = true;
    $('s-save').textContent = '내 기기에 받기';
    $('s-save').classList.toggle('hide', mobile() && !!files.length);          // 휴대폰: 파일은 받기 버튼 없이 보내기만
    status('준비하는 중…');
    dlg.showModal();

    var names = Zip.safeNames(files.map(function (d) { return d.orig_name || d.title; })), got = [], failed = [];
    for (var i = 0; i < files.length; i++) {
      status('파일을 불러오는 중… (' + (i + 1) + '/' + files.length + ')');
      var r = await client.storage.from(BUCKET).download(files[i].path);
      if (mine !== job) return;                                  // 그 사이 닫았으면 그만둬요
      if (r.error || !r.data) { failed.push(nameOf(files[i]) + ' (' + (r.error ? plainError(r.error) : '내용이 없어요') + ')'); continue; }
      got.push(new File([r.data], names[i], { type: r.data.type || 'application/octet-stream' }));
    }
    var linkText = links.map(function (d) { return nameOf(d) + '\n' + d.url; }).join('\n\n');
    if (!got.length && !links.length) { status('파일을 불러오지 못했어요. ' + failed.join(', '), 'err'); return; }

    var out = null;      // 내 기기에 받을 때 쓸 것(컴퓨터만)
    if (mobile()) out = null;
    else if (got.length === 1 && !links.length) out = { blob: got[0], name: got[0].name };
    else if (got.length) {
      status('압축파일을 만드는 중…');
      var entries = [];
      for (var j = 0; j < got.length; j++) entries.push({ name: got[j].name, data: new Uint8Array(await got[j].arrayBuffer()) });
      if (links.length) entries.push({ name: Zip.safeNames(names.concat('링크 모음.txt')).pop(), data: new TextEncoder().encode('﻿' + linkText.replace(/\n/g, '\r\n') + '\r\n') });
      if (mine !== job) return;
      out = { blob: Zip.make(entries), name: '작은도서관_자료_' + stamp() + '.zip', zipped: true };
    }
    ready = { files: got, linkText: linkText, out: out };
    $('s-save').textContent = !out ? '주소 복사' : out.zipped ? '압축파일 하나로 받기' : '내 기기에 받기';
    $('s-share').disabled = $('s-save').disabled = false;
    if (!navigator.share) $('s-hint').textContent = mobile() && got.length ? '이 브라우저에서는 바로 보낼 수 없어요. 아이폰은 사파리, 안드로이드는 크롬으로 열어 주세요. 파일 하나는 목록의 [다운로드]로 받아 카톡·메일에 첨부할 수 있어요.'
      : '이 브라우저는 바로 보내기를 지원하지 않아요. ' + (out ? '받은 뒤 카톡·메일에 첨부해 주세요.' : '주소를 복사해 카톡·메일에 붙여 넣어 주세요.');
    else if (!isIOS && got.some(function (f) { return !SHAREABLE.test(f.name); })) $('s-hint').textContent = '한글·워드·엑셀·압축 파일은 이 기기에서 바로 보내기가 안 될 수 있어요. 안 되면 받은 뒤 카톡·메일에 첨부해 주세요.';
    if (failed.length) status('일부를 불러오지 못했어요: ' + failed.join(', ') + '. 나머지는 받거나 보낼 수 있어요.', 'err');
    else status('준비됐어요. 아래에서 골라 주세요.');
  }
  $('pick-send').onclick = function () {
    openSend().catch(function (e) { status('준비하지 못했어요. 닫고 다시 시도해 주세요. ' + plainError(e), 'err'); });      // 예상 못 한 오류에도 "준비하는 중"에 멈추지 않게
  };

  $('s-save').onclick = function () {
    if (!ready) return;
    if (ready.out) { saveBlob(ready.out.blob, ready.out.name); status('"' + ready.out.name + '" 파일을 받았어요. 휴대폰은 "다운로드" 또는 "파일" 앱에서 볼 수 있어요.'); return; }
    var text = ready.linkText;
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
      function () { status('주소를 복사했어요. 카톡·메일에 붙여 넣으면 돼요.'); },
      function () { status('복사하지 못했어요. 아래 주소를 길게 눌러 복사해 주세요.\n' + text, 'err'); });
  };
  $('s-share').onclick = function () {
    if (!ready) return;
    var data = {};
    if (ready.files.length) data.files = ready.files;
    if (ready.linkText) data.text = ready.linkText;
    var cannot = mobile() && ready.files.length
      ? '이 휴대폰에서는 바로 보낼 수 없는 종류이거나 개수·크기가 너무 많아요. 창을 닫고, 목록에서 파일마다 [다운로드]를 눌러 받은 뒤 카톡·메일에 첨부해 주세요.'
      : '이 기기에서는 바로 보낼 수 없는 종류이거나 개수·크기가 너무 많아요. [' + $('s-save').textContent + ']를 누른 뒤 카톡·메일에 첨부해 주세요.';
    if (data.files && navigator.canShare && !navigator.canShare({ files: data.files })) { status(cannot, 'err'); return; }
    navigator.share(data).then(function () { status('보내기 창으로 전달했어요.'); })
      .catch(function (e) { if (e && e.name === 'AbortError') return; status(cannot, 'err'); });        // 보내기 창을 그냥 닫은 경우는 조용히
  };
  $('s-close').onclick = function () { dlg.close(); };
  // 닫으면 불러온 파일을 버려요. "닫힘" 신호가 늦게 와서 그 사이 다시 연 창의 작업을 취소하지 않게, 닫혀 있을 때만 해요.
  dlg.addEventListener('close', function () { if (!dlg.open) { job++; ready = null; } });

  // ---------- 여러 파일 올리기 ----------
  var pending = [], uploading = false;
  function safeExt(name) { var m = /\.([A-Za-z0-9]{1,8})$/.exec(name || ''); return m ? '.' + m[1].toLowerCase() : ''; }
  function upStatus(text, kind) { $('up-status').textContent = text; $('up-status').className = 'msg' + (text ? ' ' + (kind || 'ok') : ''); }
  function renderPending() {
    var ul = $('f-list'); ul.textContent = '';
    pending.forEach(function (f) {
      var li = el('li'); li.appendChild(el('span', '', f.name + ' · ' + fmtSize(f.size)));
      var x = el('button', 'plain', '빼기'); x.type = 'button'; x.disabled = uploading; x.setAttribute('aria-label', f.name + ' 빼기');
      x.onclick = function () { pending.splice(pending.indexOf(f), 1); renderPending(); };
      li.appendChild(x); ul.appendChild(li);
    });
    var many = pending.length > 1;
    $('f-title').disabled = many || uploading;
    $('f-title').placeholder = many ? '여러 개는 파일 이름으로 올라가요' : '';
    $('f-file').disabled = uploading;
    $('f-pick').classList.toggle('off', uploading);
    $('btn-up').disabled = uploading;
    $('btn-up').textContent = many ? pending.length + '개 올리기' : '올리기';
  }
  $('f-file').onchange = function () {
    var big = [];
    Array.prototype.forEach.call($('f-file').files, function (f) {
      if (f.size > FILE_MAX) { big.push(f.name); return; }
      if (!pending.some(function (p) { return p.name === f.name && p.size === f.size && p.lastModified === f.lastModified; })) pending.push(f);
    });
    $('f-file').value = '';                    // 같은 칸에서 더 골라 담을 수 있어요
    upStatus(big.length ? '20MB보다 커서 담지 않은 파일: ' + big.join(', ') : '', 'err');
    renderPending();
  };
  async function uploadOne(f, title) {
    var key = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + safeExt(f.name);
    var u = await client.storage.from(BUCKET).upload(key, f, { contentType: f.type || 'application/octet-stream', upsert: false });
    if (u.error) return plainError(u.error);
    var ins = await client.from('documents').insert({ path: key, title: title || f.name, orig_name: f.name, size_bytes: f.size });
    if (ins.error) { await client.storage.from(BUCKET).remove([key]); return plainError(ins.error); }
    return '';
  }
  $('btn-up').onclick = async function () {
    clear();
    if (!pending.length) { upStatus('올릴 파일을 먼저 골라 주세요.', 'err'); return; }
    var queue = pending.slice(), title = queue.length === 1 ? $('f-title').value.trim() : '', done = 0, failed = [];
    uploading = true; renderPending();
    for (var i = 0; i < queue.length; i++) {
      upStatus('올리는 중 (' + (i + 1) + '/' + queue.length + '): ' + queue[i].name + ' — 끝날 때까지 이 화면을 닫지 마세요.');
      var why;
      try { why = await uploadOne(queue[i], title); } catch (e) { why = plainError(e); }
      if (why) failed.push(queue[i].name + ' (' + why + ')');
      else { done++; pending.splice(pending.indexOf(queue[i]), 1); renderPending(); }
    }
    uploading = false;
    if (!failed.length) { $('f-title').value = ''; upStatus(done + '개를 올렸어요.'); }
    else upStatus(queue.length + '개 중 ' + done + '개를 올렸어요. 올리지 못한 파일은 목록에 남겨 뒀어요: ' + failed.join(', '), 'err');
    renderPending();
    load();
  };
  window.addEventListener('beforeunload', function (e) { if (uploading) { e.preventDefault(); e.returnValue = ''; } });
  renderPending();

  // ---------- 링크 올리기 ----------
  var lb = $('btn-link');
  lb.onclick = async function () {
    clear();
    var url = $('l-url').value.trim(), title = $('l-title').value.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) { show('주소는 http:// 또는 https:// 로 시작해야 해요.'); return; }
    if (!title) { show('화면에 보일 이름을 적어 주세요.'); return; }
    lb.disabled = true;
    var ins = await client.from('documents').insert({ url: url, title: title, orig_name: '', size_bytes: 0 });
    lb.disabled = false;
    if (ins.error) { show('링크를 올리지 못했어요. ' + plainError(ins.error)); return; }
    $('l-url').value = ''; $('l-title').value = '';
    show('링크를 올렸어요.', 'ok'); load();
  };

  load();
});
