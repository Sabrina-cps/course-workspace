/* ============================================================
   学生评奖投票页（公开访问，扫码即投）
   - 每个奖项同一设备限投一次：本地标记 + 数据库唯一约束双重保障
   - 已获奖小组不出现在后续奖项选项中
   ============================================================ */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var code = '';
  try { code = (new URLSearchParams(location.search).get('code') || '').trim().toUpperCase(); } catch (e) {}

  var session = null;
  var selected = '';
  var submitted = false;
  var timer = null;

  /* ---------- 本机标识 ---------- */
  var VOTER_KEY = 'ta_voter_token';
  var VOTED_KEY = 'ta_voted_' + code;

  function voterToken() {
    var t = '';
    try { t = localStorage.getItem(VOTER_KEY) || ''; } catch (e) {}
    if (!t) {
      t = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem(VOTER_KEY, t); } catch (e) {}
    }
    return t;
  }

  function votedMap() {
    try { return JSON.parse(localStorage.getItem(VOTED_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function markVoted(awardIndex, group) {
    var m = votedMap();
    m[awardIndex] = group;
    try { localStorage.setItem(VOTED_KEY, JSON.stringify(m)); } catch (e) {}
  }

  /* ---------- 工具 ---------- */
  function setMsg(t) { $('msg').textContent = t || ''; }

  function eligible() {
    if (!session) return [];
    var won = session.winners || {};
    var taken = {};
    Object.keys(won).forEach(function (k) { taken[won[k]] = true; });
    return (session.groups || []).filter(function (g) { return !taken[g]; });
  }

  function currentAward() {
    if (!session) return null;
    var i = session.active_award || 0;
    if (i >= (session.awards || []).length) return null;
    return { index: i, name: session.awards[i] };
  }

  // 当前奖项的重投状态：{ award: 奖项序号, round: 第几轮, groups: 参与重投的并列小组 }
  // groups 非法（空/缺失）时视为无重投，避免历史脏数据卡死流程
  function revote() {
    if (!session || !session.revote || typeof session.revote !== 'object') return null;
    if (!Array.isArray(session.revote.groups) || !session.revote.groups.length) return null;
    return session.revote.award === (session.active_award || 0) ? session.revote : null;
  }

  // 投票数据里用的奖项序号：重投轮使用「原序号 + 100×轮次」的合成序号，
  // 与第一轮的票互不干扰，且「每台设备每奖项限投一次」自然按轮次生效
  function voteIdx() {
    var rv = revote();
    return rv ? (session.active_award || 0) + 100 * (rv.round || 1) : (session.active_award || 0);
  }

  function eligible() {
    if (!session) return [];
    var rv = revote();
    if (rv) return rv.groups || [];   // 重投轮：只显示并列小组
    var won = session.winners || {};
    var taken = {};
    Object.keys(won).forEach(function (k) {
      var v = won[k];
      (Array.isArray(v) ? v : [v]).forEach(function (g) { taken[g] = true; });
    });
    return (session.groups || []).filter(function (g) { return !taken[g]; });
  }

  /* ---------- 渲染 ---------- */
  function render() {
    if (!session) return;

    var aw = currentAward();
    var opts = eligible();
    var voted = votedMap();

    if (!aw) {
      $('vTag').textContent = '已结束';
      $('vTitle').textContent = '全部奖项已公布';
      $('vLead').textContent = '感谢参与，本次微展映评奖投票已结束。';
      $('opts').innerHTML = '';
      $('submit').classList.add('hidden');
      $('done').classList.add('hidden');
      return;
    }

    $('vTag').textContent = '第 ' + (aw.index + 1) + ' / ' + session.awards.length + ' 个奖项';
    $('vTitle').textContent = aw.name;

    if (!session.is_open) {
      $('vLead').textContent = '助教尚未开启本奖项投票，请稍候，页面会自动刷新。';
      $('opts').innerHTML = '';
      $('submit').classList.add('hidden');
      $('done').classList.add('hidden');
      setMsg('');
      return;
    }

    if (voted[voteIdx()]) {
      $('vLead').textContent = '本奖项你已投过票。';
      $('opts').innerHTML = '';
      $('submit').classList.add('hidden');
      $('done').classList.remove('hidden');
      $('doneTip').textContent = '你投给了：' + voted[voteIdx()];
      setMsg('');
      loadCounts(voteIdx(), opts);
      return;
    }

    $('vLead').textContent = revote()
      ? '同票重投：请只从下方并列小组中选择（上一轮投过票也可以再投）。'
      : '请选择一个作品，提交后本奖项不能更改。';
    $('done').classList.add('hidden');
    $('opts').innerHTML = '';
    opts.forEach(function (g) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'opt' + (selected === g ? ' sel' : '');
      b.innerHTML = '<span class="radio"></span><span></span>';
      b.querySelector('span:last-child').textContent = g;
      b.addEventListener('click', function () {
        selected = g;
        Array.prototype.forEach.call($('opts').children, function (c) { c.classList.remove('sel'); });
        b.classList.add('sel');
        setMsg('');
      });
      $('opts').appendChild(b);
    });
    $('submit').classList.remove('hidden');
  }

  function renderResults(counts, opts) {
    var box = $('results');
    box.innerHTML = '';
    var total = 0;
    Object.keys(counts).forEach(function (k) { total += counts[k]; });
    var max = 0;
    opts.forEach(function (g) { if ((counts[g] || 0) > max) max = counts[g] || 0; });

    opts.forEach(function (g) {
      var n = counts[g] || 0;
      var row = document.createElement('div');
      row.className = 'result-row' + (n === max && max > 0 ? ' top' : '');
      row.innerHTML =
        '<div class="result-name"></div><div class="result-count"></div>' +
        '<div class="result-bar-wrap"><div class="result-bar"></div></div>';
      row.querySelector('.result-name').textContent = g;
      row.querySelector('.result-count').textContent = n;
      row.querySelector('.result-bar').style.width = (total ? n / total * 100 : 0) + '%';
      box.appendChild(row);
    });
  }

  /* ---------- 数据 ---------- */
  function load() {
    var cloud = window.__cloud && window.__cloud();
    if (!cloud) {
      $('vTag').textContent = '无法连接';
      $('vTitle').textContent = '投票服务未就绪';
      $('vLead').textContent = '请检查网络后刷新页面重试。';
      return;
    }
    if (!code) {
      $('vTag').textContent = '链接无效';
      $('vTitle').textContent = '缺少投票码';
      $('vLead').textContent = '请用助教投屏上的二维码重新扫码进入。';
      return;
    }

    cloud.database.from('vote_sessions').select('*').eq('code', code).maybeSingle()
      .then(function (r) {
        if (r.error) throw r.error;
        if (!r.data) {
          $('vTag').textContent = '链接无效';
          $('vTitle').textContent = '找不到这场投票';
          $('vLead').textContent = '请确认二维码是否最新，或请助教重新投屏。';
          return;
        }
        session = r.data;
        render();
        // 奖项推进、开关状态变化时自动刷新。
        // 60 人同时在线时，每个人的轮询都会打到数据库，所以：间隔 5 秒、标签页在后台时不查、全部奖项公布后停止。
        timer = setInterval(function () {
          if (document.hidden) return;
          if (!currentAward()) { clearInterval(timer); timer = null; return; }
          cloud.database.from('vote_sessions')
            .select('id,active_award,is_open,winners,groups,awards,revote')
            .eq('code', code).maybeSingle()
            .then(function (r2) {
              if (r2 && r2.data) {
                var prev = session;
                session = r2.data;
                if (prev.active_award !== session.active_award ||
                    prev.is_open !== session.is_open ||
                    JSON.stringify(prev.revote || null) !== JSON.stringify(session.revote || null)) {
                  selected = '';
                  setMsg('');
                  render();
                }
              }
            })
            .catch(function () {});
        }, 5000);
      })
      .catch(function (e) {
        console.error(e);
        $('vTag').textContent = '读取失败';
        $('vLead').textContent = '网络异常，请刷新页面重试。';
      });
  }

  function loadCounts(awardIndex, opts) {
    var cloud = window.__cloud();
    return cloud.database.from('votes')
      .select('group_name')
      .eq('session_id', session.id)
      .eq('award_index', awardIndex)
      .then(function (r) {
        var counts = {};
        (r.data || []).forEach(function (row) { counts[row.group_name] = (counts[row.group_name] || 0) + 1; });
        renderResults(counts, opts);
      })
      .catch(function () {});
  }

  $('submit').addEventListener('click', function () {
    var aw = currentAward();
    if (!aw || !session) return;
    if (!selected) { setMsg('请先选择一个作品'); return; }

    var btn = $('submit');
    btn.disabled = true;
    setMsg('提交中…');

    var cloud = window.__cloud();
    cloud.database.from('votes').insert({
      session_id: session.id,
      award_index: voteIdx(),
      group_name: selected,
      voter_token: voterToken()
    }).then(function (r) {
      if (r.error) {
        // 唯一约束冲突 = 这台设备已经投过
        var msg = String(r.error.message || '');
        if (/duplicate|unique|23505/i.test(msg)) {
          markVoted(voteIdx(), selected);
          render();
          return;
        }
        throw r.error;
      }
      markVoted(voteIdx(), selected);
      render();
    }).catch(function (e) {
      console.error(e);
      setMsg('提交失败，请重试');
    }).then(function () { btn.disabled = false; });
  });

  // 已投过票时，进页面就把统计拉出来
  function boot() {
    if (!window.__cloudReady) { load(); return; }
    $('vTag').textContent = '连接中';
    $('vLead').textContent = '正在连接投票服务…';
    window.__cloudReady(8000).then(function () { load(); });
  }
  boot();
})();
