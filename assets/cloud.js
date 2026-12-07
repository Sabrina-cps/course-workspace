/* ============================================================
   云服务接入（评奖投票的数据存储）
   endpoint / publishableKey 来自 workbuddy_cloud_service 的 publicConfig
   ============================================================ */
(function () {
  'use strict';

  var CFG = {
    endpoint: 'https://scu-ai-literacy-ta.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_pOJhgvwyvZqziCbS3VoEke_R9jc1JQgT8xugEP3p5DfcObK758qSwde'
  };

  var client = null;

  // SDK 由 CDN 脚本提供全局 WorkBuddyCloud；加载失败时返回 null，调用方需给出提示
  window.__cloud = function () {
    if (client) return client;
    if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) return null;
    try {
      client = window.WorkBuddyCloud.createWorkBuddyCloud(CFG);
    } catch (e) {
      console.error('cloud init failed', e);
      client = null;
    }
    return client;
  };

  // CDN 脚本是异步加载的，这里等它就位（默认最多等 8 秒）
  window.__cloudReady = function (ms) {
    var deadline = Date.now() + (ms || 8000);
    return new Promise(function (resolve) {
      (function wait() {
        var c = window.__cloud();
        if (c) return resolve(c);
        if (Date.now() > deadline) return resolve(null);
        setTimeout(wait, 200);
      })();
    });
  };
})();
