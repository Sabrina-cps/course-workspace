/* ============================================================
   解锁器（公开代码，不含任何密码与课程内容）
   - 密码由使用者输入；密钥由 PBKDF2 现场派生，不存于任何文件
   - 仓库里的 enc/*.enc 全部是 AES-256-GCM 密文
   - 解锁后内容只在本机浏览器内存中展开，不写盘
   ============================================================ */
(function () {
  'use strict';

  var PASS_KEY = 'ta_gate_pass';
  var MANIFEST_URL = 'enc/manifest.json';

  var manifest = null;
  var cryptoKey = null;
  var blobCache = {};   // 路径 -> blob URL

  /* ---------- 基础工具 ---------- */
  function hexToBuf(hex) {
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  function bufToB64(buf) {
    var bytes = new Uint8Array(buf), bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function mimeOf(path) {
    var ext = (path.split('.').pop() || '').toLowerCase();
    return {
      html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
      js: 'text/javascript; charset=utf-8', png: 'image/png',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
      mp4: 'video/mp4', svg: 'image/svg+xml'
    }[ext] || 'application/octet-stream';
  }

  /* ---------- 加载视图 ---------- */
  var gateEl = document.getElementById('gate');
  var busyEl = document.getElementById('busy');
  var busyText = document.getElementById('busyText');

  function showBusy(text) {
    if (busyText) busyText.textContent = text || '正在解锁…';
    if (busyEl) busyEl.classList.remove('hidden');
  }
  function hideBusy() { if (busyEl) busyEl.classList.add('hidden'); }
  function hideGate() { if (gateEl) gateEl.classList.add('hidden'); }
  function showGate() { if (gateEl) gateEl.classList.remove('hidden'); }

  function setErr(msg) {
    var el = document.getElementById('gateErr');
    if (el) el.textContent = msg || '';
  }

  /* ---------- 密钥与解密 ---------- */
  async function deriveKey(pass) {
    if (!manifest) manifest = await loadManifest();
    var km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({
      name: 'PBKDF2', salt: hexToBuf(manifest.kdf.salt),
      iterations: manifest.kdf.iters, hash: 'SHA-256'
    }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }

  function loadManifest() {
    return fetch(MANIFEST_URL, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('manifest');
      return r.json();
    });
  }

  /* ---------- 大文件分块拉取 ----------
     github.io 在境内极易中途停滞（大文件小文件都会偶发），
     所有请求统一：超时保护 + 重试 + 镜像源优先（境内快）+ GitHub 回退。
     大文件再叠加 4MB 分块，卡住的分块单独重试，不从头来。 */
  var CHUNK = 4 * 1024 * 1024;
  var CHUNK_TIMEOUT = 25000;
  var SMALL_TIMEOUT = 12000;

  // 镜像配置：解锁门页面注入（清单未加载前即可用），清单里也带一份
  function mirrorUrls(rel) {
    var cfg = window.__MIRROR__ ||
      (manifest && manifest.mirror ? { base: manifest.mirror, query: manifest.mirrorQuery || '' } : null);
    if (!cfg) return [];
    return [cfg.base + rel + (cfg.query ? '?' + cfg.query : '')];
  }

  // enc/<rel> 的全部候选源：镜像在前，GitHub 兜底
  function encSources(rel) {
    return mirrorUrls(rel).concat(['enc/' + rel]);
  }

  function fetchTimeout(url, opts, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
    return fetch(url, Object.assign({ cache: 'no-cache' }, opts || {}, ctrl ? { signal: ctrl.signal } : {}))
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer().then(function (b) { clearTimeout(timer); return b; });
      }, function (e) { clearTimeout(timer); throw e; });
  }

  // 小文件：逐源尝试，每源 2 次
  async function fetchSmall(rel) {
    var urls = encSources(rel), lastErr = null;
    for (var s = 0; s < urls.length; s++) {
      for (var t = 0; t < 2; t++) {
        try { return await fetchTimeout(urls[s], {}, SMALL_TIMEOUT); }
        catch (e) { lastErr = e; }
      }
    }
    throw lastErr || new Error('拉取失败: ' + rel);
  }

  async function fetchRange(url, start, end) {
    var lastErr = null;
    for (var t = 0; t < 2; t++) {
      try {
        return await fetchTimeout(url, { headers: { 'Range': 'bytes=' + start + '-' + end } }, CHUNK_TIMEOUT);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('分块拉取失败');
  }

  async function fetchLarge(rel, size, onProgress) {
    var urls = encSources(rel);
    var out = new Uint8Array(size);
    var done = 0;
    var nChunks = Math.ceil(size / CHUNK);
    for (var i = 0; i < nChunks; i++) {
      var start = i * CHUNK;
      var end = Math.min(size, start + CHUNK) - 1;
      var buf = null, err = null;
      for (var s = 0; s < urls.length && !buf; s++) {
        try { buf = await fetchRange(urls[s], start, end); }
        catch (e) { err = e; console.warn('分块失败(' + urls[s].slice(0, 60) + '):', e && e.message); }
      }
      if (!buf) throw (err || new Error('分块 ' + (i + 1) + '/' + nChunks + ' 拉取失败'));
      out.set(new Uint8Array(buf), start);
      done += buf.byteLength;
      if (onProgress) onProgress(done / size);
    }
    return out.buffer;
  }

  function loadManifest() {
    // 清单：镜像优先（解锁门注入的配置此时已可用），GitHub 兜底
    var urls = mirrorUrls('manifest.json').concat([MANIFEST_URL]);
    var attempt = function (u) {
      return fetchTimeout(u, {}, SMALL_TIMEOUT).then(function (b) {
        return JSON.parse(new TextDecoder().decode(b));
      });
    };
    return urls.reduce(function (p, u) {
      return p.catch(function () { return attempt(u); });
    }, attempt(urls[0]));
  }

  // enc 文件布局：12 字节 IV + 16 字节 GCM tag + 密文
  async function decryptFile(path, key, onProgress) {
    var size = manifest.files[path] && manifest.files[path].size;
    var buf;
    if (size && size > CHUNK) {
      buf = new Uint8Array(await fetchLarge(path + '.enc', size, onProgress));
    } else {
      buf = new Uint8Array(await fetchSmall(path + '.enc'));
    }
    var iv = buf.slice(0, 12), tag = buf.slice(12, 28), ct = buf.slice(28);
    var combined = new Uint8Array(ct.length + 16);
    combined.set(ct); combined.set(tag, ct.length);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, combined);
  }

  /* ---------- 解锁校验 ---------- */
  async function tryUnlock(pass) {
    var key = await deriveKey(pass);
    // 金丝雀校验：只有密码正确才能通过 GCM 认证
    var pt = await decryptFile('canary', key);
    if (new TextDecoder().decode(pt) !== manifest.canary) throw new Error('canary');
    cryptoKey = key;
    return true;
  }

  /* ---------- 内容装载 ---------- */
  async function blobFor(path, onProgress) {
    if (blobCache[path]) return blobCache[path];
    var pt = await decryptFile(path, cryptoKey, onProgress);
    var url = URL.createObjectURL(new Blob([pt], { type: mimeOf(path) }));
    blobCache[path] = url;
    return url;
  }

  async function loadPage(page) {
    showBusy('正在解锁课程内容…');
    setErr('');
    try {
      var pt = await decryptFile(page, cryptoKey);
      var doc = new DOMParser().parseFromString(new TextDecoder().decode(pt), 'text/html');

      // 把页面里引用的加密资源换成本地 blob 地址（src / href / srcset）
      // 大视频（mp4）先摘掉 src（防止浏览器去请求不存在的明文路径），
      // 页面写完后后台解密、再挂回去
      var refs = doc.querySelectorAll('[src],[href],[srcset]');
      var jobs = [];
      Array.prototype.forEach.call(refs, function (el) {
        ['src', 'href', 'srcset'].forEach(function (attr) {
          var v = el.getAttribute(attr);
          if (!v || !manifest.files[v]) return;
          if (/\.mp4$/.test(v)) {
            el.setAttribute('data-enc-attr', attr);
            el.setAttribute('data-enc-src', v);
            el.removeAttribute(attr);
            return;
          }
          jobs.push(function () {
            return blobFor(v).then(function (url) { el.setAttribute(attr, url); });
          });
        });
      });
      for (var i = 0; i < jobs.length; i++) await jobs[i]();

      var finalHtml = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
      window.__GATE._page = page;
      document.open(); document.write(finalHtml); document.close();

      // document.write 会清掉旧监听，重新挂内部链接拦截
      installIntercept();

      // 视频延迟解密：页面立即可用，分块后台下载（带进度），完成后自动挂载
      Array.prototype.forEach.call(
        document.querySelectorAll('[data-enc-src]'),
        function (el) { mountEnc(el); }
      );
      if (window.__onGatePageLoad) window.__onGatePageLoad();
    } catch (e) {
      console.error(e);
      hideBusy(); showGate(); setErr('内容加载失败，请刷新重试。');
      return;
    }
    hideBusy();
  }

  /* ---------- 大资源挂载（视频等） ---------- */
  function mountEnc(el) {
    var v = el.getAttribute('data-enc-src');
    var attr = el.getAttribute('data-enc-attr') || 'src';
    if (!v) return;
    // 状态条：插在视频容器后面，显示下载进度；失败时给出重试按钮
    var anchor = el.closest ? (el.closest('.video-frame') || el) : el;
    var status = document.createElement('div');
    status.style.cssText = 'font-size:12.5px;color:#64748b;padding:8px 2px 0;line-height:1.5;';
    status.textContent = '培训录屏加载中 0%…（约 38 MB，可先浏览其他板块）';
    if (anchor.parentNode) anchor.insertAdjacentElement('afterend', status);
    blobFor(v, function (pct) {
      status.textContent = '培训录屏加载中 ' + Math.round(pct * 100) + '%…（可先浏览其他板块）';
    }).then(function (url) {
      if (status.parentNode) status.parentNode.removeChild(status);
      if (el.getAttribute('data-enc-src') === v) el.setAttribute(attr, url);
    }).catch(function (e) {
      console.warn('大资源挂载失败:', v, e && e.message);
      status.textContent = '';
      var msg = document.createElement('span');
      msg.textContent = '培训录屏加载失败（网络不稳定），';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '点此重试';
      btn.style.cssText = 'color:#b3261e;background:none;border:none;cursor:pointer;font:inherit;font-weight:700;text-decoration:underline;padding:0;';
      btn.addEventListener('click', function () {
        if (status.parentNode) status.parentNode.removeChild(status);
        mountEnc(el);
      });
      status.appendChild(msg);
      status.appendChild(btn);
    });
  }

  /* ---------- 内部链接拦截 ---------- */
  function installIntercept() {
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (!href || /^(https?:|mailto:|tel:|blob:|data:|#)/.test(href)) return;
      // 站内加密页：无论是否新标签，都在本页内解锁装载
      var m = href.split('?')[0].split('#')[0];
      if (manifest && manifest.files[m] && /\.html$/.test(m)) {
        e.preventDefault();
        loadPage(m);
      }
    }, true);
  }

  /* ---------- 锁定 ---------- */
  function lock() {
    try { sessionStorage.removeItem(PASS_KEY); } catch (e) {}
    location.reload();
  }

  window.__GATE = { lock: lock, loadPage: loadPage, _page: null };

  /* ---------- 启动 ---------- */
  async function boot() {
    try {
      manifest = await loadManifest();
    } catch (e) {
      setErr('资源加载失败，请检查网络后刷新。');
      return;
    }
    var saved = '';
    try { saved = sessionStorage.getItem(PASS_KEY) || ''; } catch (e) {}
    if (saved) {
      try {
        await tryUnlock(saved);
        hideGate();
        await loadPage('index.html');
        return;
      } catch (e) { try { sessionStorage.removeItem(PASS_KEY); } catch (e2) {} }
    }
    var btn = document.getElementById('gateGo');
    var input = document.getElementById('gatePwd');
    async function submit() {
      var pass = input.value;
      if (!pass) { setErr('请输入访问密码'); return; }
      btn.disabled = true;
      setErr('');
      try {
        await tryUnlock(pass);
        try { sessionStorage.setItem(PASS_KEY, pass); } catch (e) {}
        hideGate();
        await loadPage('index.html');
      } catch (e) {
        setErr('密码不正确，请向课程组确认');
        input.value = ''; input.focus();
      }
      btn.disabled = false;
    }
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    input.focus();
  }

  boot();
})();
