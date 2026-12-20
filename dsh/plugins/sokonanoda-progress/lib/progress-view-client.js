/* sokonanoda-progress page runtime: renders the live model and keeps it in sync. */
(function () {
  'use strict'
  var root = document.getElementById('pv-app')
  if (!root) return
  var dataEl = document.getElementById('pv-data')
  var initial = {}
  try { initial = JSON.parse(dataEl ? dataEl.textContent : '{}') } catch (error) { initial = {} }
  var model = initial
  var API = root.getAttribute('data-api') || '/sokonanoda-progress'
  var ACK = root.getAttribute('data-ack') || '/sokonanoda-progress-seen'
  var POLL_MS = 6000
  var REDUCED = false
  try { REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch (error) { REDUCED = false }
  var firstPaint = true
  var offline = false
  var toastTimer = null
  var selectedChapter = (model.path && model.path.currentUnit && model.path.currentUnit.chapter) ||
    (model.path && model.path.order && model.path.order[0]) || ''
  var selectedUnit = null

  /* ---------------------------------------------------------------- icons */
  var ICON = {
    flame: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.7 1.7c.3 3.4 2.7 4.8 4.5 7.4 2.4 3.4 2.2 7.8-.6 10.7-1.6 1.7-3.8 2.5-6.1 2.2-3.9-.5-6.7-3.9-6.4-7.8.2-2.3 1.4-4.1 3-5.7.2 1.7.9 2.9 2.1 3.6-.2-3.7.9-7.2 3.5-10.4z"/><path d="M11.6 14.2c1.6.7 2.6 2.1 2.4 3.8-.2 1.7-1.6 3.1-3.4 3.2-1.8.1-3.4-1.2-3.6-3-.2-1.5.6-2.8 1.8-3.6-.1 1.3.4 2.2 1.4 2.6.2-1.1.6-2.1 1.4-3z" fill="rgba(255,255,255,.55)"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.2 2 4.6 13.4h6.1L9.8 22l8.8-12.1h-6.3L13.2 2z"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/><path d="M8 7.5h7M8 11h5"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.6l4.6 4.6L19.5 6.8"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="3"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/><circle cx="12" cy="15.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 4.8v14.4c0 .8.9 1.3 1.6.8l11.1-7.2c.6-.4.6-1.2 0-1.6L9.1 4c-.7-.5-1.6 0-1.6.8z"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9L12 2.6z"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11 2.5 12.9 8l5.6 1.9-5.6 1.9L11 17.3l-1.9-5.5L3.5 9.9 9.1 8 11 2.5z"/><path d="m18.6 14.4.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6z" opacity=".7"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.6-4.2L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0 0 14.6 4.2L20 15.5"/><path d="M20 20v-4.5h-4.5"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7"/></svg>',
    route: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="18" r="2.4"/><circle cx="18" cy="6" r="2.4"/><path d="M8.4 18H14a4 4 0 0 0 0-8h-4a4 4 0 0 1 0-8h2.4" stroke-dasharray="1 4"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/></svg>',
    proof: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 22 20H2L12 3.5z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none"/></svg>',
  }
  function ic(name) { return ICON[name] || '' }
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }
  function num(value) { return Number(value) || 0 }
  function pct(part, whole) { return whole > 0 ? Math.max(0, Math.min(100, Math.round((part / whole) * 100))) : 0 }
  function pad2(value) { return String(value).padStart(2, '0') }
  function shortTime(iso) {
    if (!iso) return ''
    var d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    var now = new Date()
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm
    return pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + ' ' + hm
  }
  function chapterLabel(chapter) { return String(chapter || '').replace(/^未分章$/, '综合') }

  /* --------------------------------------------------------------- mascot */
  /* v2: green study owl — leaf sprout, cream heart face, glossy eyes, ∴ belly, ✓ lemma card, waving wing.
     Replace the old mascotSvg() function body (progress-view-client.js L63–80) with this function. */
  function mascotSvg() {
    return '<svg class="pv-mascot" viewBox="0 0 120 120" role="img" aria-label="绿色猫头鹰学习伙伴，挥翅问好"><g fill="#46a302"><path d="M58.5 24C53 15 45 9.5 35 8.5c1.5 9 10 16.5 23.5 17.5z"/><path d="M61.5 24C67 15 75 9.5 85 8.5c-1.5 9-10 16.5-23.5 17.5z"/><path d="M39.5 12.2c4.4 2.4 9 5.4 12.6 8.8" fill="none" stroke="#6fd61a" stroke-width="1.5" stroke-linecap="round" opacity=".7"/><path d="M80.5 12.2c-4.4 2.4-9 5.4-12.6 8.8" fill="none" stroke="#6fd61a" stroke-width="1.5" stroke-linecap="round" opacity=".7"/></g><ellipse cx="45" cy="106.5" rx="8.6" ry="5.5" fill="#ff9600"/><ellipse cx="75" cy="106.5" rx="8.6" ry="5.5" fill="#ff9600"/><g fill="none" stroke="#e07f00" stroke-width="1.5" stroke-linecap="round" opacity=".8"><path d="M45 108.4v3.2"/><path d="M75 108.4v3.2"/></g><path d="M60 19C40 19 22 37 22 63c0 25 16 43 38 43s38-18 38-43c0-26-18-44-38-44z" fill="#58cc02"/><ellipse cx="60" cy="88" rx="21" ry="13.5" fill="#fff8de"/><g fill="#46a302"><circle cx="60" cy="84.6" r="3"/><circle cx="53.2" cy="93.6" r="3"/><circle cx="66.8" cy="93.6" r="3"/></g><circle cx="46" cy="51" r="17.5" fill="#fff8de"/><circle cx="74" cy="51" r="17.5" fill="#fff8de"/><ellipse cx="37.6" cy="62.4" rx="4.2" ry="2.7" fill="#ffc36b" opacity=".85"/><ellipse cx="82.4" cy="62.4" rx="4.2" ry="2.7" fill="#ffc36b" opacity=".85"/><g class="pv-eyes"><ellipse cx="46" cy="51" rx="10.6" ry="11.2" fill="#3a2a1e"/><ellipse cx="74" cy="51" rx="10.6" ry="11.2" fill="#3a2a1e"/><circle cx="42" cy="46.4" r="4" fill="#fff"/><circle cx="70" cy="46.4" r="4" fill="#fff"/><circle cx="49.6" cy="55.2" r="1.7" fill="#fff" opacity=".9"/><circle cx="77.6" cy="55.2" r="1.7" fill="#fff" opacity=".9"/></g><path d="M60 61.5c3.6 0 6.8 1.6 6.8 4.2 0 3.6-3.4 7-6.8 8.4-3.4-1.4-6.8-4.8-6.8-8.4 0-2.6 3.2-4.2 6.8-4.2z" fill="#ff9600"/><ellipse cx="57.4" cy="65.1" rx="1.3" ry="2.1" fill="#ffc266" opacity=".9" transform="rotate(18 57.4 65.1)"/><path d="M35 61C27 63 20 71 18 80c-1 5 4 8 9 5 6-4 9-13 10-22z" fill="#46a302"/><g transform="rotate(-13 25 90)"><rect x="11.5" y="81.5" width="27" height="17.5" rx="5.5" fill="#fff8de" stroke="#ffd47a" stroke-width="2"/><path d="M17.8 90.3l4.3 4.5 8.6-9.2" fill="none" stroke="#46a302" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></g><g class="pv-wing"><path d="M86 77C86 66 93 55 104 49c5-2 10 2 7 8-5 10-12 18-21 23z" fill="#46a302"/></g></svg>'
  }

  /* --------------------------------------------------------------- header */
  function renderTop() {
    return '<header class="pv-top">' +
      '<div class="pv-brand">' +
        '<div class="pv-logo">' + ic('flame') + '</div>' +
        '<div class="pv-title-wrap"><h1 class="pv-title">形式化证明</h1><p class="pv-sub">学习进度 · 动态题库</p></div>' +
      '</div>' +
      '<button class="pv-refresh" type="button" data-action="refresh" aria-label="立即刷新进度" title="立即刷新">' + ic('refresh') + '</button>' +
    '</header>'
  }

  function renderLive() {
    var bank = model.bank || {}
    var counts = bank.counts || {}
    var added = (bank.added && bank.added.total) || 0
    var text = offline
      ? '连接中断，保留上次快照 · 共 ' + num(counts.total) + ' 题'
      : (added > 0
          ? '题库有更新 +' + added + ' 题 · 共 ' + num(counts.total) + ' 题'
          : '动态题库实时同步 · 共 ' + num(counts.total) + ' 题')
    return '<div class="pv-live' + (offline ? ' is-offline' : '') + '" role="status" aria-live="polite">' +
      '<span class="pv-live-dot"></span><span class="pv-live-text">' + esc(text) + '</span>' +
      '<span class="pv-live-time">' + (bank.updatedAt ? esc(shortTime(bank.updatedAt)) + ' 更新' : '每 6 秒刷新') + '</span>' +
    '</div>'
  }

  function renderBanner() {
    var added = model.bank && model.bank.added ? model.bank.added : { total: 0 }
    if (!(num(added.total) > 0)) return ''
    var parts = []
    if (num(added.proof) > 0) parts.push('证明题 +' + num(added.proof))
    if (num(added.questions) > 0) parts.push('选择/开放题 +' + num(added.questions))
    if (num(added.code) > 0) parts.push('代码题 +' + num(added.code))
    var items = Array.isArray(added.items) ? added.items.slice(0, 2) : []
    var sample = items.map(function (item) {
      var tag = item.category === 'proof' ? '新证明' : (item.category === 'code' ? '新代码' : '新题')
      return tag + '：' + item.title
    }).join('；')
    return '<div class="pv-banner" role="status" aria-live="polite" data-pv-banner="1">' +
      '<div class="pv-banner-icon">' + ic('spark') + '</div>' +
      '<div class="pv-banner-body">' +
        '<div class="pv-banner-title">题库更新啦！+' + num(added.total) + ' 道新题</div>' +
        '<div class="pv-banner-sub">' + esc(parts.join(' · ')) + (sample ? ' · ' + esc(sample) : '') + '</div>' +
      '</div>' +
      '<button class="pv-banner-btn" type="button" data-action="ack">知道啦</button>' +
    '</div>'
  }

  /* ----------------------------------------------------------------- hero */
  function renderHero() {
    var learner = model.learner || {}
    var today = model.today || {}
    var goal = num(today.goal) || num(learner.dailyGoalXp) || 50
    var xp = num(today.xp)
    var goalPct = Math.max(0, Math.min(100, num(today.pct)))
    var done = today.done === true
    var radius = 28
    var circ = 2 * Math.PI * radius
    var offset = circ * (1 - goalPct / 100)
    var speech = done
      ? '今日目标达成，太棒啦！'
      : (learner.activeToday ? '今天也来学一点吧！' : '今天还没开始，续上连胜吧！')
    var sub = done
      ? '已获得 ' + num(today.xp) + ' XP · 目标 ' + goal + ' XP，收下今天的成就吧'
      : (num(today.answered) > 0
          ? '今天已答 ' + num(today.answered) + ' 题，还差 ' + num(today.remaining) + ' XP 达标'
          : '做对一题 +10 XP，证明题 +40 XP，目标 ' + goal + ' XP')
    var chips = '<span class="pv-pill pv-pill--orange">' + ic('flame') + '<span class="pv-pill-text">连续 ' + num(learner.streakDays) + ' 天</span></span>' +
      '<span class="pv-pill pv-pill--green">' + ic('bolt') + '<span class="pv-pill-text">Lv.' + num(learner.level) + ' ' + esc(learner.levelTitle || '') + '</span></span>' +
      (learner.activeToday === false ? '<span class="pv-pill pv-pill--gray"><span class="pv-pill-text">今天还没打卡</span></span>' : '')
    return '<section class="pv-hero" aria-label="今日学习目标">' +
      '<div class="pv-mascot-wrap">' + mascotSvg() + '<span class="pv-mascot-shadow"></span></div>' +
      '<div class="pv-speech">' +
        '<div class="pv-speech-title">' + esc(speech) + '</div>' +
        '<div class="pv-speech-sub">' + esc(sub) + '</div>' +
        '<div class="pv-chips-row">' + chips + '</div>' +
      '</div>' +
      '<div class="pv-hero-goal">' +
        '<div class="pv-ring">' +
          '<svg viewBox="0 0 68 68" aria-hidden="true"><circle class="pv-ring-track" cx="34" cy="34" r="' + radius + '"/>' +
          '<circle class="pv-ring-fill" cx="34" cy="34" r="' + radius + '" data-ring="' + goalPct + '" stroke-dasharray="' + circ.toFixed(2) + '" stroke-dashoffset="' + circ.toFixed(2) + '"/></svg>' +
          '<div class="pv-ring-center"><span class="pv-ring-num">' + xp + '</span><span class="pv-ring-unit">/ ' + goal + ' XP</span></div>' +
        '</div>' +
        '<span class="pv-goal-label' + (done ? ' pv-goal-done' : '') + '">' + (done ? '今日已达标' : '今日目标') + '</span>' +
      '</div>' +
    '</section>'
  }

  function renderStats() {
    var learner = model.learner || {}
    var today = model.today || {}
    var accuracy = Math.round(num(learner.accuracy) * 100)
    var streakSub = '最长连续 ' + num(learner.streakLongest) + ' 天' + (learner.activeToday ? ' · 今天已打卡' : ' · 今天待打卡')
    var nextXp = Math.max(0, num(learner.levelStep) - num(learner.levelXp))
    return '<section class="pv-stats" aria-label="学习概览">' +
      '<div class="pv-stat pv-stat--flame" style="--i:0">' +
        '<div class="pv-stat-top"><span class="pv-stat-icon pv-stat-icon--orange">' + ic('flame') + '</span>连续学习</div>' +
        '<div class="pv-stat-num"><span class="pv-count" data-count="' + num(learner.streakDays) + '">' + num(learner.streakDays) + '</span><small>天</small></div>' +
        '<div class="pv-stat-sub">' + esc(streakSub) + '</div>' +
      '</div>' +
      '<div class="pv-stat" style="--i:1">' +
        '<div class="pv-stat-top"><span class="pv-stat-icon pv-stat-icon--blue">' + ic('target') + '</span>正确率</div>' +
        '<div class="pv-stat-num"><span class="pv-count" data-count="' + accuracy + '">' + accuracy + '</span><small>%</small></div>' +
        '<div class="pv-stat-sub">' + num(learner.correct) + ' / ' + num(learner.answered) + ' 题答对</div>' +
        '<div class="pv-mini-bar"><i data-bar="' + accuracy + '"></i></div>' +
      '</div>' +
      '<div class="pv-stat" style="--i:2">' +
        '<div class="pv-stat-top"><span class="pv-stat-icon pv-stat-icon--green">' + ic('bolt') + '</span>等级经验</div>' +
        '<div class="pv-stat-num"><span class="pv-count" data-count="' + num(learner.level) + '">' + num(learner.level) + '</span><small>级</small></div>' +
        '<div class="pv-stat-sub">' + esc(learner.levelTitle || '') + ' · 距下一级 ' + nextXp + ' XP</div>' +
        '<div class="pv-mini-bar"><i data-bar="' + num(learner.levelPct) + '"></i></div>' +
      '</div>' +
    '</section>'
  }

  /* --------------------------------------------------------- dynamic bank */
  function renderBank() {
    var bank = model.bank || {}
    var counts = bank.counts || {}
    var added = bank.added || {}
    var chapters = Array.isArray(bank.byChapter) ? bank.byChapter : []
    var total = Math.max(1, num(counts.total))
    var choicePct = Math.max(1, Math.round((num(counts.questions) / total) * 100))
    var proofPct = Math.max(1, Math.round((num(counts.proof) / total) * 100))
    var codePct = Math.max(1, 100 - choicePct - proofPct)
    var chapterMinis = chapters.map(function (row) {
      var totalRow = Math.max(1, num(row.total))
      return '<button class="pv-chapter-mini' + (row.chapter === selectedChapter ? ' is-current' : '') + '" type="button" data-chapter="' + esc(row.chapter) + '" title="' + esc(row.title || row.chapter) + ' · ' + num(row.total) + ' 题">' +
        '<b>' + esc(chapterLabel(row.chapter)) + '</b>' +
        '<span>' + num(row.total) + ' 题</span>' +
        '<i><em style="width:' + Math.round((num(row.questions) / totalRow) * 100) + '%"></em></i>' +
      '</button>'
    }).join('')
    var liveText = offline ? '离线重试中' : '实时同步'
    return '<section class="pv-card pv-bank" style="--i:0" aria-labelledby="pv-bank-title">' +
      '<div class="pv-card-head">' +
        '<h2 class="pv-card-title" id="pv-bank-title">' + ic('book') + '动态题库</h2>' +
        '<p class="pv-card-sub">题库变，这里就变</p>' +
        '<span class="pv-spacer"></span>' +
        '<span class="pv-live-inline' + (offline ? ' is-offline' : '') + '"><span class="pv-live-dot"></span>' + esc(liveText) + '</span>' +
      '</div>' +
      '<div class="pv-bank-top">' +
        '<div><span class="pv-bank-total pv-count" data-count="' + num(counts.total) + '">' + num(counts.total) + '</span> <span class="pv-bank-total-label">题 · 动态感知</span></div>' +
        '<span class="pv-bank-updated">' + (bank.updatedAt ? '题库更新于 ' + esc(shortTime(bank.updatedAt)) : '等待题库时间') + '</span>' +
      '</div>' +
      '<div class="pv-bank-grid">' +
        '<div class="pv-bank-cell pv-bank-cell--choice">' +
          '<div class="pv-bank-cell-top"><i class="pv-bank-dot" style="background:#1cb0f6"></i>选择 / 开放</div>' +
          '<div class="pv-bank-cell-num">' + num(counts.questions) + '</div>' +
          '<div class="pv-bank-cell-sub" title="选择 ' + num(counts.choice) + ' · 简答 ' + num(counts.short) + ' · 解释 ' + num(counts.explain) + '">选择 ' + num(counts.choice) + ' · 开放 ' + (num(counts.short) + num(counts.explain)) + '</div>' +
        '</div>' +
        '<div class="pv-bank-cell pv-bank-cell--proof">' +
          '<div class="pv-bank-cell-top"><i class="pv-bank-dot" style="background:#ce82ff"></i>证明题</div>' +
          '<div class="pv-bank-cell-num">' + num(counts.proof) + '</div>' +
          '<div class="pv-bank-cell-sub">已解 ' + num(model.proof && model.proof.solved) + (model.proof && model.proof.inFlight ? ' · 进行中' : ' · 可随时加题') + '</div>' +
        '</div>' +
        '<div class="pv-bank-cell pv-bank-cell--code">' +
          '<div class="pv-bank-cell-top"><i class="pv-bank-dot" style="background:#58cc02"></i>代码题</div>' +
          '<div class="pv-bank-cell-num">' + num(counts.code) + '</div>' +
          '<div class="pv-bank-cell-sub">已解 ' + num(model.code && model.code.solved) + ' · 不含证明题</div>' +
        '</div>' +
      '</div>' +
      '<div class="pv-seg" role="img" aria-label="题库构成：选择 ' + num(counts.questions) + '，证明 ' + num(counts.proof) + '，代码 ' + num(counts.code) + '">' +
        '<i style="width:' + choicePct + '%;background:#1cb0f6"></i>' +
        '<i style="width:' + proofPct + '%;background:#ce82ff"></i>' +
        '<i style="width:' + codePct + '%;background:#58cc02"></i>' +
      '</div>' +
      '<div class="pv-bank-foot"><span class="pv-refresh-hint">' + ic('spark') + '新增题目自动计入</span><span>· 选择题库 / 证明题库 / 代码题库实时合算</span></div>' +
      '<div class="pv-chapter-strip" aria-label="各章题库量">' + chapterMinis + '</div>' +
    '</section>'
  }

  /* ------------------------------------------------------------- the path */
  var OFFSETS = [0, 46, 66, 46, 0, -46, -66, -46]

  function unitState(unit) {
    if (unit.current === true) return 'current'
    if (unit.mark === '✅' || unit.status === '稳') return 'done'
    if (num(unit.kpsWeak) > 0) return 'weak'
    if (unit.status === '在学' || unit.status === '刚起步' || unit.mark === '◐' || unit.mark === '◔') return 'learn'
    return 'todo'
  }

  function unitIcon(state) {
    if (state === 'done') return ic('check')
    if (state === 'current') return ic('play')
    if (state === 'weak') return ic('alert')
    if (state === 'learn') return ic('star')
    return ic('lock')
  }

  function roadPath(points) {
    if (points.length === 0) return ''
    if (points.length === 1) return 'M ' + points[0].x + ' ' + points[0].y
    var d = 'M ' + points[0].x + ' ' + points[0].y
    for (var i = 1; i < points.length; i += 1) {
      var p0 = points[i - 1]
      var p1 = points[i]
      var mid = (p0.y + p1.y) / 2
      d += ' C ' + p0.x + ' ' + mid + ' ' + p1.x + ' ' + mid + ' ' + p1.x + ' ' + p1.y
    }
    return d
  }

  function renderPathUnitDetail(units, selectedIndex) {
    if (!units.length) return ''
    var unit = units[Math.max(0, Math.min(units.length - 1, selectedIndex))]
    if (!unit) return ''
    var state = unitState(unit)
    var statusText = state === 'current' ? '正在学' : (state === 'done' ? '已稳' : (state === 'weak' ? '需巩固' : (state === 'learn' ? '在学' : '未碰')))
    var chipClass = state === 'current' || state === 'done' ? 'green' : (state === 'weak' ? 'orange' : (state === 'learn' ? 'blue' : 'gray'))
    var masteryPct = Math.round(num(unit.mastery) * 100)
    /* Per-unit proof/code counts attribute bank rows by unit label; rows whose
     * label cannot be resolved to this lesson-level unit stay in the chapter's
     * unattributed bucket. Never claim "0/0" for a unit when the chapter has
     * unattributed exercises: show — and explain the remainder below. */
    var rest = ((model.path && model.path.unattributedByChapter) || {})[unit.chapter] || { proof: 0, code: 0 }
    var proofUnknown = num(rest.proof) > 0 && num(unit.proofTotal) === 0
    var codeUnknown = num(rest.code) > 0 && num(unit.codeTotal) === 0
    var proofText = proofUnknown ? '<b>—</b>' : '<b>' + num(unit.proofSolved) + '</b>/' + num(unit.proofTotal)
    var codeText = codeUnknown ? '<b>—</b>' : '<b>' + num(unit.codeSolved) + '</b>/' + num(unit.codeTotal)
    var note = (num(rest.proof) + num(rest.code)) > 0
      ? '<div class="pv-unit-note" data-pv-unit-note="1">本章另有 ' + num(rest.proof) + ' 道证明 / ' + num(rest.code) + ' 道代码按小节标注、未归入课级单元（已计入章级总数）</div>'
      : ''
    return '<div class="pv-unit-detail" data-pv-unit-detail="' + esc(unit.unit) + '">' +
      '<div class="pv-unit-head"><b>' + esc(unit.unit) + '</b><span class="pv-pill pv-pill--' + chipClass + '">' + statusText + '</span>' +
        (unit.current ? '<span class="pv-pill pv-pill--green">' + ic('play') + '从这里继续</span>' : '') + '</div>' +
      '<div class="pv-unit-meta">' +
        '<span>本单元已答 <b>' + num(unit.answered) + '</b> 题</span>' +
        '<span>知识点 <b>' + num(unit.kpsSolved) + '</b>/' + num(unit.kpsTotal) + '</span>' +
        '<span>证明 ' + proofText + '</span>' +
        '<span>代码 ' + codeText + '</span>' +
        '<span>掌握度 <b>' + masteryPct + '%</b></span>' +
      '</div>' + note +
    '</div>'
  }

  function renderPath() {
    var path = model.path || {}
    var order = Array.isArray(path.order) ? path.order : []
    var chapters = Array.isArray(model.chapters) ? model.chapters : []
    var chapterMap = {}
    chapters.forEach(function (row) { chapterMap[row.chapter] = row })
    if (order.indexOf(selectedChapter) < 0) selectedChapter = order[0] || ''
    var units = (path.unitsByChapter && path.unitsByChapter[selectedChapter]) || []
    if (selectedUnit === null || selectedUnit >= units.length) {
      var cur = units.findIndex(function (unit) { return unit.current === true })
      selectedUnit = cur >= 0 ? cur : 0
    }
    var currentChapterRow = chapterMap[selectedChapter] || { chapter: selectedChapter, title: selectedChapter, unitDone: 0, unitTotal: units.length, kpsSolved: 0, kpsTotal: 0 }
    var bankRow = (model.bank && Array.isArray(model.bank.byChapter) ? model.bank.byChapter : []).filter(function (row) { return row.chapter === selectedChapter })[0] || { total: 0, proof: 0, code: 0 }
    var pills = order.map(function (chapter) {
      var row = chapterMap[chapter] || { chapter: chapter, unitDone: 0, unitTotal: 0 }
      var started = num(row.unitDone) > 0 || num(row.kpsSolved) > 0 || num(row.kpsProbing) > 0
      return '<button class="pv-chapter-pill' + (chapter === selectedChapter ? ' is-current' : '') + (started ? ' is-started' : '') + '" type="button" data-chapter="' + esc(chapter) + '" title="' + esc(row.title || chapter) + '" aria-pressed="' + (chapter === selectedChapter ? 'true' : 'false') + '">' +
        '<span class="pv-dot"></span>' + esc(chapterLabel(chapter)) + '<small>' + num(row.unitDone) + '/' + num(row.unitTotal) + '</small></button>'
    }).join('')

    var n = units.length
    var top = 58
    var step = 92
    var height = n > 0 ? top + (n - 1) * step + 68 : 150
    var points = units.map(function (unit, index) {
      var x = 180 + (OFFSETS[index % OFFSETS.length] || 0)
      return { x: x, y: top + index * step }
    })
    var d = roadPath(points)
    var currentIndex = units.findIndex(function (unit) { return unit.current === true })
    var lastDone = -1
    units.forEach(function (unit, index) { if (unitState(unit) === 'done') lastDone = index })
    var roadIndex = currentIndex >= 0 ? currentIndex : (lastDone >= 0 ? lastDone : 0)
    var roadFrac = n > 1 ? Math.max(0.04, Math.min(1, roadIndex / (n - 1))) : 0.55
    var nodeHtml = units.map(function (unit, index) {
      var state = unitState(unit)
      var point = points[index]
      var left = (point.x / 360) * 100
      var topPct = (point.y / height) * 100
      var label = unit.unit
      var statusText = state === 'current' ? '正在学' : (state === 'done' ? '已稳' : (state === 'weak' ? '需巩固' : (state === 'learn' ? '在学' : '未碰')))
      return '<div class="pv-node-wrap is-' + state + (index === selectedUnit ? ' is-selected' : '') + '" style="left:' + left.toFixed(2) + '%;top:' + topPct.toFixed(2) + '%;--j:' + index + '">' +
        (state === 'current' ? '<span class="pv-node-start">从这里继续</span>' : '') +
        '<button class="pv-node" type="button" data-unit="' + index + '" aria-pressed="' + (index === selectedUnit ? 'true' : 'false') + '" aria-label="' + esc(label + ' · ' + statusText) + '" title="' + esc(label + ' · ' + statusText) + '">' + unitIcon(state) + '</button>' +
        '<span class="pv-node-label">' + esc(label) + '</span>' +
      '</div>'
    }).join('')

    var scene = n > 0
      ? '<div class="pv-path-scroll" tabindex="0" aria-label="闯关路径，可上下滚动查看全部单元">' +
          '<div class="pv-path-scene" data-pv-path-scene="1" style="aspect-ratio:360/' + height + '">' +
            '<svg class="pv-road" viewBox="0 0 360 ' + height + '" preserveAspectRatio="none" aria-hidden="true">' +
              '<path class="pv-road-base" d="' + d + '"/>' +
              '<path class="pv-road-done" d="' + d + '" data-road-frac="' + roadFrac.toFixed(3) + '"/>' +
            '</svg>' +
            '<div class="pv-nodes">' + nodeHtml + '</div>' +
          '</div>' +
        '</div>'
      : '<div class="pv-empty">这一章还没有单元，等题库更新后会自动出现。</div>'

    return '<section class="pv-card pv-path-card" id="pv-path" style="--i:1" aria-labelledby="pv-path-title">' +
      '<div class="pv-card-head">' +
        '<h2 class="pv-card-title" id="pv-path-title">' + ic('route') + '闯关路径</h2>' +
        '<p class="pv-card-sub">按单元推进 · 稳了就打勾</p>' +
        '<span class="pv-spacer"></span>' +
        '<div class="pv-path-progress"><span>' + num(path.unitDone) + ' / ' + num(path.unitTotal) + ' 单元稳</span><div class="pv-mini-bar"><i data-bar="' + pct(path.unitDone, path.unitTotal) + '"></i></div></div>' +
      '</div>' +
      '<div class="pv-chapters" role="tablist" aria-label="章节">' + pills + '</div>' +
      '<div class="pv-path-chapter"><b>' + esc(chapterLabel(selectedChapter)) + '</b><span>' + esc(currentChapterRow.title || '') + '</span></div>' +
      '<div class="pv-chapter-summary">' +
        '<div class="pv-sum-cell"><b>' + num(currentChapterRow.unitDone) + ' / ' + num(currentChapterRow.unitTotal) + '</b><span>单元稳</span></div>' +
        '<div class="pv-sum-cell"><b>' + num(currentChapterRow.kpsSolved) + ' / ' + num(currentChapterRow.kpsTotal) + '</b><span>知识点已解</span></div>' +
        '<div class="pv-sum-cell"><b>' + num(bankRow.total) + '</b><span>本章题库</span></div>' +
      '</div>' +
      scene +
      renderPathUnitDetail(units, selectedUnit) +
    '</section>'
  }

  /* ------------------------------------------------------------- weekly XP */
  function renderWeek() {
    var week = Array.isArray(model.week) ? model.week : []
    var goal = num(model.today && model.today.goal) || num(model.learner && model.learner.dailyGoalXp) || 50
    var weekXp = week.reduce(function (sum, row) { return sum + num(row.xp) }, 0)
    var maxXp = Math.max(goal, 1)
    week.forEach(function (row) { if (num(row.xp) > maxXp) maxXp = num(row.xp) })
    var plot = 78
    var cols = week.map(function (row) {
      var xp = num(row.xp)
      var barPx = xp > 0 ? Math.max(5, Math.round((xp / maxXp) * plot)) : 3
      var isToday = row.today === true
      var cls = 'pv-week-col' + (isToday ? ' is-today' : '') + (xp === 0 ? ' is-zero' : '')
      return '<div class="' + cls + '" title="' + esc(row.date + ' · ' + xp + ' XP · 答 ' + num(row.answered) + ' 题') + '">' +
        '<span class="pv-week-val">' + (xp > 0 ? String(xp) : '') + '</span>' +
        '<div class="pv-week-bar-track"><div class="pv-week-bar" data-bar-h="' + barPx + '" style="height:0px"></div></div>' +
        '<span class="pv-week-day">' + esc(row.label) + '</span>' +
      '</div>'
    }).join('')
    var goalBottom = 22 + Math.round((goal / maxXp) * plot)
    if (goalBottom > plot + 18) goalBottom = plot + 18
    return '<section class="pv-card" style="--i:2" aria-labelledby="pv-week-title">' +
      '<div class="pv-card-head">' +
        '<h2 class="pv-card-title" id="pv-week-title">' + ic('chart') + '本周 XP</h2>' +
        '<p class="pv-card-sub">每天一小步，连胜不掉线</p>' +
        '<span class="pv-spacer"></span>' +
        '<span class="pv-pill pv-pill--green">' + ic('bolt') + '本周 ' + weekXp + ' XP</span>' +
      '</div>' +
      '<div class="pv-week" role="img" aria-label="近 7 天 XP：' + esc(week.map(function (row) { return row.label + ' ' + num(row.xp) }).join('，')) + '">' +
        '<div class="pv-week-goal" style="bottom:' + goalBottom + 'px"><span>每日目标 ' + goal + '</span></div>' + cols +
      '</div>' +
      '<div class="pv-week-foot"><span>本周共 <b>' + weekXp + ' XP</b> · 日均 <b>' + Math.round(weekXp / 7) + ' XP</b></span><span>今日 <b>' + num(model.today && model.today.xp) + ' XP</b>' + (model.today && model.today.done ? ' · 已达标' : '') + '</span></div>' +
    '</section>'
  }

  /* --------------------------------------------------------------- mastery */
  function renderMastery() {
    var kps = model.kps || {}
    var total = Math.max(0, num(kps.withQuestions) || num(kps.total))
    var solved = num(kps.solved)
    var probing = num(kps.probing)
    var weak = num(kps.weak)
    var todo = num(kps.todo)
    var segTotal = Math.max(1, solved + probing + weak + todo)
    function seg(n, color) { return n > 0 ? '<i style="width:' + ((n / segTotal) * 100).toFixed(1) + '%;background:' + color + '"></i>' : '' }
    var proofPct = pct(model.proof && model.proof.solved, model.proof && model.proof.total)
    var codePct = pct(model.code && model.code.solved, model.code && model.code.total)
    var coveragePct = Math.round(num(kps.coverage) * 100)
    return '<section class="pv-card" style="--i:3" aria-labelledby="pv-mastery-title">' +
      '<div class="pv-card-head">' +
        '<h2 class="pv-card-title" id="pv-mastery-title">' + ic('layers') + '知识点掌握</h2>' +
        '<p class="pv-card-sub">覆盖 ' + num(kps.covered) + ' / ' + total + ' 个知识点（' + coveragePct + '%）</p>' +
      '</div>' +
      '<div class="pv-kp-stack" role="img" aria-label="知识点：已解 ' + solved + '，探针中 ' + probing + '，薄弱 ' + weak + '，待做 ' + todo + '">' +
        seg(solved, '#58cc02') + seg(probing, '#1cb0f6') + seg(weak, '#ff4b4b') + seg(todo, 'var(--pv-line)') +
      '</div>' +
      '<div class="pv-kp-legend">' +
        '<span><i style="background:#58cc02"></i>已解 <b>' + solved + '</b></span>' +
        '<span><i style="background:#1cb0f6"></i>探针中 <b>' + probing + '</b></span>' +
        '<span><i style="background:#ff4b4b"></i>薄弱 <b>' + weak + '</b></span>' +
        '<span><i style="background:var(--pv-muted)"></i>待做 <b>' + todo + '</b></span>' +
      '</div>' +
      '<div class="pv-progress-rows">' +
        '<div class="pv-progress-row"><span class="pv-pr-name">' + ic('proof') + '证明题</span><span class="pv-progress-track"><i data-bar="' + proofPct + '" style="background:#ce82ff"></i></span><b>' + num(model.proof && model.proof.solved) + ' / ' + num(model.proof && model.proof.total) + '</b></div>' +
        '<div class="pv-progress-row"><span class="pv-pr-name">' + ic('code') + '代码题</span><span class="pv-progress-track"><i data-bar="' + codePct + '" style="background:#58cc02"></i></span><b>' + num(model.code && model.code.solved) + ' / ' + num(model.code && model.code.total) + '</b></div>' +
      '</div>' +
      ((model.proof && model.proof.inFlight) ? '<div class="pv-bank-foot"><span class="pv-refresh-hint">' + ic('spark') + '证明题进行中</span><span>· ' + esc(String(model.proof.inFlight).split('/').pop()) + '</span></div>' : '') +
    '</section>'
  }

  /* ---------------------------------------------------------------- recent */
  function recentKindLabel(row) {
    if (row.kind === 'proof') return '证明'
    if (row.kind === 'code') return '代码'
    if (row.kind === 'short') return '简答'
    if (row.kind === 'explain') return '解释'
    return '选择'
  }

  function renderRecent() {
    var rows = Array.isArray(model.recent) ? model.recent : []
    if (!rows.length) {
      return '<section class="pv-card" style="--i:4" aria-labelledby="pv-recent-title"><div class="pv-card-head"><h2 class="pv-card-title" id="pv-recent-title">' + ic('clock') + '最近学习</h2></div><div class="pv-empty">还没有做题记录，开始第一题吧。</div></section>'
    }
    var list = rows.map(function (row) {
      var ok = row.correct === true
      var detail = recentKindLabel(row) + (row.chapter ? ' · ' + chapterLabel(row.chapter) : '') + (row.stage ? ' · ' + num(row.stage) + ' 步' : '') + (row.when ? ' · ' + row.when : '')
      return '<div class="pv-recent-row' + (ok ? '' : ' is-bad') + '">' +
        '<span class="pv-recent-ic">' + (ok ? ic('check') : ic('close')) + '</span>' +
        '<div class="pv-recent-main"><div class="pv-recent-title">' + esc(row.title || row.qid) + '</div><div class="pv-recent-sub">' + esc(detail) + '</div></div>' +
        (num(row.xp) > 0 ? '<span class="pv-recent-xp">+' + num(row.xp) + ' XP</span>' : '') +
      '</div>'
    }).join('')
    return '<section class="pv-card" style="--i:4" aria-labelledby="pv-recent-title">' +
      '<div class="pv-card-head"><h2 class="pv-card-title" id="pv-recent-title">' + ic('clock') + '最近学习</h2><span class="pv-spacer"></span><p class="pv-card-sub">最近 ' + rows.length + ' 条</p></div>' +
      '<div class="pv-recent-list">' + list + '</div>' +
    '</section>'
  }

  function renderFace() {
    return renderTop() + renderLive() +
      '<div id="pv-banner">' + renderBanner() + '</div>' +
      '<main class="pv-main" id="pv-main">' +
        renderHero() + renderStats() + renderBank() + renderPath() + renderWeek() + renderMastery() + renderRecent() +
      '</main>' +
      '<footer class="pv-foot">数据来自本地题库 + 做题记录 · 每 6 秒自动刷新<br><code>' + esc(API) + '</code> 只读 · 动态题库新增题目自动计入</footer>'
  }

  /* ------------------------------------------------------------- animation */
  function animateIn(scope) {
    var host = scope || root
    var counters = host.querySelectorAll('.pv-count[data-count]')
    if (REDUCED) {
      counters.forEach(function (el) { el.textContent = el.getAttribute('data-count') })
    } else {
      counters.forEach(function (el) {
        var target = Number(el.getAttribute('data-count')) || 0
        var start = null
        var duration = 620
        function tick(ts) {
          if (start === null) start = ts
          var t = Math.min(1, (ts - start) / duration)
          var eased = 1 - Math.pow(1 - t, 3)
          el.textContent = String(Math.round(target * eased))
          if (t < 1) window.requestAnimationFrame(tick)
          else el.textContent = String(target)
        }
        el.textContent = '0'
        window.requestAnimationFrame(tick)
      })
    }
    host.querySelectorAll('[data-ring]').forEach(function (el) {
      var p = Number(el.getAttribute('data-ring')) || 0
      var r = Number(el.getAttribute('r')) || 28
      var circ = 2 * Math.PI * r
      el.style.strokeDasharray = circ.toFixed(2)
      el.style.strokeDashoffset = circ.toFixed(2)
      var target = circ * (1 - Math.max(0, Math.min(100, p)) / 100)
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () { el.style.strokeDashoffset = target.toFixed(2) })
      })
    })
    host.querySelectorAll('[data-bar]').forEach(function (el) {
      var w = Math.max(0, Math.min(100, Number(el.getAttribute('data-bar')) || 0))
      el.style.width = '0%'
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () { el.style.width = w + '%' })
      })
    })
    host.querySelectorAll('[data-bar-h]').forEach(function (el) {
      var h = Number(el.getAttribute('data-bar-h')) || 0
      el.style.height = '0px'
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () { el.style.height = h + 'px' })
      })
    })
    host.querySelectorAll('.pv-road-done[data-road-frac]').forEach(function (el) {
      try {
        var len = el.getTotalLength ? el.getTotalLength() : 0
        if (!len) return
        var frac = Math.max(0, Math.min(1, Number(el.getAttribute('data-road-frac')) || 0))
        el.style.strokeDasharray = String(len)
        el.style.strokeDashoffset = String(len)
        window.requestAnimationFrame(function () {
          window.requestAnimationFrame(function () {
            el.style.strokeDashoffset = String(len * (1 - frac))
          })
        })
      } catch (error) { /* decorative road; static fallback is fine */ }
    })
  }

  function fireConfetti(count) {
    if (REDUCED) return
    var host = document.getElementById('pv-confetti')
    if (!host) return
    var colors = ['#58cc02', '#ffc800', '#1cb0f6', '#ce82ff', '#ff9600', '#ff4b4b', '#7ee21c']
    var pieces = []
    for (var i = 0; i < count; i += 1) {
      var left = Math.round(Math.random() * 100)
      var delay = Math.round(Math.random() * 260)
      var dur = 1700 + Math.round(Math.random() * 900)
      var rot = 360 + Math.round(Math.random() * 720)
      var dx = Math.round((Math.random() - 0.5) * 130)
      var size = 6 + Math.round(Math.random() * 6)
      pieces.push('<i style="left:' + left + '%;background:' + colors[i % colors.length] +
        ';width:' + size + 'px;height:' + (size + 5) + 'px;' +
        'animation-delay:' + delay + 'ms;animation-duration:' + dur + 'ms;' +
        '--rot:' + rot + 'deg;--dx:' + dx + 'px;border-radius:' + (i % 3 === 0 ? '50%' : '2px') + '"></i>')
    }
    host.innerHTML = pieces.join('')
    window.setTimeout(function () { if (host) host.innerHTML = '' }, 3200)
  }

  /* ----------------------------------------------------------------- toast */
  function toast(text) {
    var el = document.getElementById('pv-toast')
    if (!el) return
    el.textContent = text
    el.classList.add('is-show')
    if (toastTimer !== null) window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(function () { el.classList.remove('is-show') }, 2400)
  }

  /* --------------------------------------------------------------- render */
  function centerHorizontal(container, target) {
    if (!container || !target) return
    var cr = container.getBoundingClientRect()
    var tr = target.getBoundingClientRect()
    var next = container.scrollLeft + (tr.left - cr.left) - (cr.width - tr.width) / 2
    container.scrollLeft = Math.max(0, next)
  }

  /** Bring the selected chapter pill into view in the chip rows (never moves the page). */
  function scrollSelectedChips() {
    root.querySelectorAll('.pv-chapters, .pv-chapter-strip').forEach(function (strip) {
      centerHorizontal(strip, strip.querySelector('.is-current'))
    })
  }

  /** Center the current (or selected) unit inside the bounded path viewport. */
  function centerPathCurrent() {
    var view = root.querySelector('.pv-path-scroll')
    if (!view) return
    var node = view.querySelector('.pv-node-wrap.is-current') || view.querySelector('.pv-node-wrap.is-selected') || view.querySelector('.pv-node-wrap')
    if (!node) return
    var vr = view.getBoundingClientRect()
    var nr = node.getBoundingClientRect()
    var top = view.scrollTop + (nr.top - vr.top) - Math.max(20, (vr.height - nr.height) / 2)
    view.scrollTop = Math.max(0, top)
  }

  function renderAll() {
    var content = document.getElementById('pv-content')
    if (!content) return
    content.innerHTML = renderFace()
    root.setAttribute('data-ready', '1')
    root.setAttribute('data-revision', String((model.bank && model.bank.revision) || ''))
    animateIn(content)
    scrollSelectedChips()
    centerPathCurrent()
  }

  function renderPathOnly(shouldCenter) {
    var el = document.getElementById('pv-path')
    if (!el) { renderAll(); return }
    el.outerHTML = renderPath()
    var fresh = document.getElementById('pv-path')
    if (fresh) {
      animateIn(fresh)
      if (shouldCenter === true) centerPathCurrent()
    }
  }

  function setChapter(chapter, fromBank) {
    if (!chapter || chapter === selectedChapter) {
      if (fromBank) scrollToPath()
      return
    }
    selectedChapter = chapter
    selectedUnit = null
    renderPathOnly(true)
    updateBankChapterSelection()
    scrollSelectedChips()
    if (fromBank) scrollToPath()
  }

  function updateBankChapterSelection() {
    root.querySelectorAll('.pv-chapter-mini').forEach(function (el) {
      el.classList.toggle('is-current', el.getAttribute('data-chapter') === selectedChapter)
    })
  }

  function scrollToPath() {
    var el = document.getElementById('pv-path')
    if (!el) return
    try { el.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' }) } catch (error) { el.scrollIntoView() }
  }

  function selectUnit(index) {
    selectedUnit = index
    renderPathOnly(false)
  }

  function signature(value) {
    try {
      var clone = JSON.parse(JSON.stringify(value))
      delete clone.generatedAt
      if (clone.bank) { delete clone.bank.updatedAt }
      return JSON.stringify(clone)
    } catch (error) { return String(Date.now()) }
  }

  function setOffline(next) {
    offline = next
    var strip = root.querySelector('.pv-live')
    if (strip) strip.classList.toggle('is-offline', offline)
    var inline = root.querySelector('.pv-live-inline')
    if (inline) inline.classList.toggle('is-offline', offline)
  }

  /* ------------------------------------------------------------------ ack */
  function ack() {
    var button = root.querySelector('[data-action="ack"]')
    if (button) { button.disabled = true; button.textContent = '收下中…' }
    var revision = String((model.bank && model.bank.revision) || '')
    var url = ACK + (revision === '' ? '' : (ACK.indexOf('?') >= 0 ? '&' : '?') + 'revision=' + encodeURIComponent(revision))
    return fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        return response.json().catch(function () { return null }).then(function (body) {
          return { status: response.status, ok: response.ok, body: body }
        })
      })
      .then(function (result) {
        var body = result.body
        if (!result.ok || !body || body.ok !== true) {
          var error = new Error((body && body.error && body.error.code) || 'ack failed')
          error.code = body && body.error ? body.error.code : ''
          throw error
        }
        if (model.bank) {
          model.bank.added = { total: 0, questions: 0, proof: 0, code: 0, items: [] }
          model.bank.removed = { total: 0, questions: 0, proof: 0, code: 0 }
          model.bank.pendingAck = false
          model.bank.firstSync = false
        }
        var banner = document.getElementById('pv-banner')
        if (banner) banner.innerHTML = ''
        var live = root.querySelector('.pv-live-text')
        if (live) live.textContent = '动态题库实时同步 · 共 ' + num(model.bank && model.bank.counts && model.bank.counts.total) + ' 题'
        toast('已收下题库更新')
      })
      .catch(function (error) {
        if (error && error.code === 'revision-changed') {
          toast('题库又更新了，正在刷新…')
          poll(false)
          return
        }
        toast('收下失败，稍后再试')
        if (button) { button.disabled = false; button.textContent = '知道啦' }
      })
  }

  /* ----------------------------------------------------------------- poll */
  function poll(manual) {
    return fetch(API, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status)
        return response.json()
      })
      .then(function (next) {
        if (!next || next.ok !== true) throw new Error('bad payload')
        setOffline(false)
        var prevSig = signature(model)
        var nextSig = signature(next)
        if (nextSig !== prevSig) {
          var prevAdded = num(model.bank && model.bank.added && model.bank.added.total)
          var prevRevision = String((model.bank && model.bank.revision) || '')
          var prevTodayDone = !!(model.today && model.today.done)
          model = next
          if (!model.path.unitsByChapter || !model.path.unitsByChapter[selectedChapter]) {
            selectedChapter = (model.path && model.path.currentUnit && model.path.currentUnit.chapter) || (model.path && model.path.order && model.path.order[0]) || ''
            selectedUnit = null
          }
          renderAll()
          var nextAdded = num(model.bank && model.bank.added && model.bank.added.total)
          var nextRevision = String((model.bank && model.bank.revision) || '')
          if (nextAdded > prevAdded) {
            toast('题库更新：+' + (nextAdded - prevAdded) + ' 题已入库')
            fireConfetti(30)
          } else if (nextRevision !== prevRevision) {
            toast('题库已同步 · 共 ' + num(model.bank && model.bank.counts && model.bank.counts.total) + ' 题')
          } else if (!prevTodayDone && model.today && model.today.done) {
            toast('今日目标达成！')
            fireConfetti(42)
          } else if (manual) {
            toast('进度已刷新')
          }
        } else if (manual) {
          toast('进度已刷新')
        }
      })
      .catch(function () {
        setOffline(true)
        if (manual) toast('刷新失败，稍后再试')
      })
  }

  /* ---------------------------------------------------------------- events */
  root.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('button, [data-action], [data-chapter], [data-unit]') : null
    if (!target) return
    var action = target.getAttribute('data-action')
    if (action === 'refresh') {
      if (root.getAttribute('data-ready') !== '1') { window.location.reload(); return }
      var button = target
      button.classList.add('is-spinning')
      poll(true).then(function () {
        window.setTimeout(function () { button.classList.remove('is-spinning') }, 380)
      })
      return
    }
    if (action === 'ack') { ack(); return }
    if (target.hasAttribute('data-chapter')) {
      var chapter = target.getAttribute('data-chapter')
      var fromBank = !!(target.closest && target.closest('.pv-bank'))
      setChapter(chapter, fromBank)
      return
    }
    if (target.hasAttribute('data-unit')) {
      selectUnit(Number(target.getAttribute('data-unit')) || 0)
    }
  })

  /* The right-sidebar dock keeps an opened iframe mounted while its tab or
   * panel is hidden; a child document still reports "visible" then. Only poll
   * when this iframe is actually on screen, so hidden tabs cost no python
   * engine launches. */
  function frameOnScreen() {
    try {
      if (document.visibilityState !== 'visible') return false
      var frame = window.frameElement
      if (!frame || typeof frame.getBoundingClientRect !== 'function') return true
      var rect = frame.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return false
      var parentWin = window.parent
      var viewW = parentWin && parentWin.innerWidth ? parentWin.innerWidth : 0
      var viewH = parentWin && parentWin.innerHeight ? parentWin.innerHeight : 0
      if (viewW > 0 && (rect.right <= 0 || rect.left >= viewW)) return false
      if (viewH > 0 && (rect.bottom <= 0 || rect.top >= viewH)) return false
      return true
    } catch (error) {
      return true
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (frameOnScreen()) poll(false)
  })
  window.setInterval(function () {
    if (frameOnScreen()) poll(false)
  }, POLL_MS)

  /* ------------------------------------------------------------------ boot */
  if (model && model.ok === true) {
    renderAll()
    if (firstPaint) {
      firstPaint = false
      if (model.today && model.today.done) window.setTimeout(function () { fireConfetti(36) }, 260)
      else if (model.bank && model.bank.added && num(model.bank.added.total) > 0) window.setTimeout(function () { fireConfetti(28) }, 260)
    }
  } else {
    var content = document.getElementById('pv-content')
    if (content) {
      content.innerHTML = '<section class="pv-card" style="--i:0"><div class="pv-card-head"><h2 class="pv-card-title">形式化证明</h2></div>' +
        '<div class="pv-empty">暂时读不到进度数据：' + esc((model && model.error) || '请稍后重试') + '</div>' +
        '<div style="text-align:center"><button class="pv-btn" type="button" data-action="refresh">重新读取</button></div></section>'
    }
  }
})()
