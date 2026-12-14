/* ============================================================
   云服务接入（评奖投票的数据存储）
   - 数据库走 /api/db 转发通道（服务端 server.js 提供），
     使 WorkBuddy 主链接和 GitHub Pages 静态托管都能读写。
   - 不再依赖平台 SDK 与 jsdelivr CDN，弱网/被墙环境也能加载。
   - endpoint / publishableKey 来自 workbuddy_cloud_service 的 publicConfig
   ============================================================ */
(function () {
  'use strict';

  var CFG = {
    endpoint: 'https://scu-ai-literacy-ta.app.workbuddy.host',
    // 分享码：边缘网关路由需要；它本就随投票二维码公开，不构成泄密
    sharecode: 'IJXHWWGJDD'
  };
  var API = CFG.endpoint + '/api/db/';

  /* 极简 PostgREST 风格客户端，覆盖项目用到的全部用法：
     from().select().eq().eq().maybeSingle()
     from().select().eq()...（then 终结）
     from().insert({...}).select()
     from().update({...}).eq().select()
     from().delete().eq()
     返回 { data, error }，error 为 { message } 或 null */
  function Query(table) {
    this.t = table;
    this.params = [];      // 直接拼进查询串的原始参数（limit 等）
    this.filters = [];
    this._select = null;
    this._method = 'GET';
    this._body = null;
    this._single = false;
  }
  Query.prototype.select = function (cols) { this._select = cols || '*'; return this; };
  Query.prototype.eq = function (col, val) { this.filters.push({ c: col, v: val }); return this; };
  Query.prototype.limit = function (n) { this.params.push('limit=' + parseInt(n, 10)); return this; };
  Query.prototype.order = function (col, dir) { this.params.push('order=' + encodeURIComponent(col) + (dir === 'desc' ? '.desc' : '')); return this; };
  Query.prototype.insert = function (o) { this._method = 'POST'; this._body = o; return this; };
  Query.prototype.update = function (o) { this._method = 'PATCH'; this._body = o; return this; };
  Query.prototype['delete'] = function () { this._method = 'DELETE'; return this; };
  Query.prototype.maybeSingle = function () { this._single = true; return this.exec(); };
  Query.prototype.then = function (ok, fail) { return this.exec().then(ok, fail); };

  Query.prototype.exec = function () {
    var self = this;
    var qs = this.params.slice();
    if (this._select) qs.push('select=' + encodeURIComponent(this._select));
    this.filters.forEach(function (f) {
      qs.push(encodeURIComponent(f.c) + '=eq.' + encodeURIComponent(f.v));
    });
    if (CFG.sharecode) qs.push('sharecode=' + encodeURIComponent(CFG.sharecode));
    var url = API + this.t + '?' + qs.join('&');
    var opt = { method: this._method, headers: { 'Accept': 'application/json' } };
    if (this._body !== null) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(this._body);
    }
    if (this._method !== 'GET' && this._select) opt.headers['Prefer'] = 'return=representation';

    return fetch(url, opt).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (body) {
        if (!r.ok) {
          return { data: null, error: { message: (body && (body.message || body.error)) || ('HTTP ' + r.status) } };
        }
        var data = body;
        if (self._single) data = (Array.isArray(body) ? body[0] : body) || null;
        return { data: data, error: null };
      });
    }).catch(function (e) {
      return { data: null, error: { message: (e && e.message) || '网络错误' } };
    });
  };

  var client = { database: { from: function (t) { return new Query(t); } } };

  window.__cloud = function () { return client; };
  // 保持旧接口签名兼容：立即就绪（不再等待 CDN 脚本）
  window.__cloudReady = function () { return Promise.resolve(client); };
})();
