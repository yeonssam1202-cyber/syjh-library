// 여러 파일을 압축파일(ZIP) 하나로 묶는 도우미. 외부 라이브러리 없이, 압축은 하지 않고 묶기만 해요
// (사진·PDF·한글 파일은 이미 압축돼 있어서 크기 차이가 거의 없어요). 한글 파일 이름은 UTF-8 로 표시해요.
window.Zip = (function () {
  var TABLE = new Uint32Array(256);
  for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; TABLE[n] = c >>> 0; }
  function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

  // entries: [{ name: '파일 이름', data: Uint8Array }]  →  Blob
  function make(entries, when) {
    var d = when || new Date(), enc = new TextEncoder(), body = [], central = [], offset = 0, centralSize = 0;
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    function record(size, fields) {
      var v = new DataView(new ArrayBuffer(size));
      fields.forEach(function (f) { if (f[2] === 4) v.setUint32(f[0], f[1], true); else v.setUint16(f[0], f[1], true); });
      return v.buffer;
    }
    entries.forEach(function (e) {
      var name = enc.encode(e.name), crc = crc32(e.data), len = e.data.length;
      body.push(record(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, len, 4], [22, len, 4], [26, name.length, 2]]), name, e.data);
      central.push(record(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, len, 4], [24, len, 4], [28, name.length, 2], [42, offset, 4]]), name);
      offset += 30 + name.length + len; centralSize += 46 + name.length;
    });
    var end = record(22, [[0, 0x06054b50, 4], [8, entries.length, 2], [10, entries.length, 2], [12, centralSize, 4], [16, offset, 4]]);
    return new Blob(body.concat(central, [end]), { type: 'application/zip' });
  }

  // 파일 이름에 쓸 수 없는 글자를 바꾸고, 같은 이름이 있으면 " (2)" 를 붙여요
  function safeNames(names) {
    var used = {};
    return names.map(function (raw) {
      var s = String(raw || '').normalize('NFC').replace(/[\u0000-\u001f\\\/:*?"<>|]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '') || '파일';
      var m = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(s), base = m[1] || s, ext = m[2] || '', out = base + ext, i = 2;
      while (used[out.toLowerCase()]) out = base + ' (' + (i++) + ')' + ext;
      used[out.toLowerCase()] = true;
      return out;
    });
  }

  return { make: make, safeNames: safeNames, crc32: crc32 };
})();
