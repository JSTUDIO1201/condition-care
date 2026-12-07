/* 컨디션 케어 — 기기 간 동기화 (2026-12-08)
   기록은 이 기기 브라우저에 그대로 저장하고, 같은 내용을 실시간 저장소에도 함께 둔다.
   다른 기기에서 열면 저장소의 최신 기록을 먼저 받아 채운 뒤 앱이 시작된다.
   저장소를 못 쓰면 예전처럼 이 기기 저장소만 쓴다.

   ※ 이 파일은 앱 본문 스크립트보다 먼저 불러온다. 그래야 앱이 저장할 때를 가로챌 수 있다. */
(function () {
  var CLOUD = 'https://loa-sync-default-rtdb.asia-southeast1.firebasedatabase.app/condition.json';
  var PREFIX = 'cc.';
  var dirty = {};
  var timer = null;
  var applying = false;
  var lastSaved = null;

  var ls = window.localStorage;
  var origSet = ls.setItem.bind(ls);
  var origGet = ls.getItem.bind(ls);
  var origRemove = ls.removeItem.bind(ls);

  function readLocal(k) { try { return origGet(k); } catch (e) { return null; } }
  function writeLocal(k, raw) { try { origSet(k, raw); } catch (e) {} }

  function collect() {
    var out = {};
    try {
      for (var i = 0; i < ls.length; i++) {
        var k = ls.key(i);
        if (!k || k.indexOf(PREFIX) !== 0) continue;
        out[k] = origGet(k);
      }
    } catch (e) {}
    return out;
  }

  function repaint() {
    try {
      if (typeof window.__ccRepaint === 'function') { window.__ccRepaint(); return; }
      window.dispatchEvent(new Event('cc-sync-applied'));
    } catch (e) {}
  }

  /* 저장소 값을 이 기기에 반영. 이 기기에서 방금 바꾼 키는 건드리지 않는다. */
  function applyRemote(remote, force) {
    if (!remote || !remote.data) return 0;
    var n = 0;
    applying = true;
    for (var k in remote.data) {
      if (!Object.prototype.hasOwnProperty.call(remote.data, k)) continue;
      if (!force && dirty[k]) continue;
      var raw = remote.data[k];
      if (readLocal(k) !== raw) { writeLocal(k, raw); n++; }
    }
    applying = false;
    if (n) repaint();
    return n;
  }

  /* 이 기기의 기록을 저장소에 올린다. 먼저 받아 키 단위로 합친 뒤 올려 다른 기기 기록을 지우지 않는다. */
  function push() {
    var mine = {};
    for (var k in dirty) if (Object.prototype.hasOwnProperty.call(dirty, k)) mine[k] = readLocal(k);
    if (!Object.keys(mine).length) return;

    fetch(CLOUD + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (remote) {
        var base = (remote && remote.data) ? remote.data : {};
        var merged = {}, key;
        for (key in base) if (Object.prototype.hasOwnProperty.call(base, key)) merged[key] = base[key];
        for (key in mine) if (Object.prototype.hasOwnProperty.call(mine, key)) {
          if (mine[key] === null) delete merged[key];
          else merged[key] = mine[key];
        }
        var stamp = new Date().toISOString();
        return fetch(CLOUD, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ v: 1, savedAt: stamp, data: merged })
        }).then(function (r) { if (r.ok) { dirty = {}; lastSaved = stamp; } return r.ok; });
      })
      .catch(function () {});
  }

  function queue() { clearTimeout(timer); timer = setTimeout(push, 1200); }

  /* 앱이 저장·삭제할 때를 가로채 표시해 둔다 */
  ls.setItem = function (k, v) {
    var r = origSet(k, v);
    if (!applying && String(k).indexOf(PREFIX) === 0) { dirty[k] = 1; queue(); }
    return r;
  };
  ls.removeItem = function (k) {
    origRemove(k);
    if (!applying && String(k).indexOf(PREFIX) === 0) { dirty[k] = -1; queue(); }
  };

  /* 다른 기기에서 바뀌면 바로 받는다 */
  if (typeof EventSource !== 'undefined') {
    var es = null, retry = null;
    function open() {
      if (es) return;
      try { es = new EventSource(CLOUD); } catch (e) { return; }
      es.addEventListener('put', function (ev) {
        try {
          var o = JSON.parse(ev.data);
          if (!o || !o.data || !o.data.data) return;
          if (o.data.savedAt === lastSaved) return;
          lastSaved = o.data.savedAt;
          applyRemote(o.data, false);
        } catch (e) {}
      });
      es.onerror = function () {
        try { es.close(); } catch (e) {}
        es = null;
        clearTimeout(retry);
        retry = setTimeout(open, 5000);
      };
    }
    open();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (Object.keys(dirty).length) push(); return; }
      open();
      fetch(CLOUD + '?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (o) { if (o) applyRemote(o, false); })
        .catch(function () {});
    });
    window.addEventListener('beforeunload', function () { if (Object.keys(dirty).length) push(); });
  }

  /* 앱이 시작되기 전에 저장소 값을 먼저 받아 채운다. 최대 2.5초만 기다린다. */
  window.__ccSyncReady = (function () {
    var timeout = new Promise(function (res) { setTimeout(res, 2500); });
    var load = fetch(CLOUD + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (remote) {
        var hasRemote = remote && remote.data && Object.keys(remote.data).length;
        if (hasRemote) {
          lastSaved = remote.savedAt || null;
          applyRemote(remote, true);
        } else {
          for (var k in collect()) dirty[k] = 1;
          queue();
        }
        return true;
      });
    return Promise.race([load, timeout]);
  })();
})();
