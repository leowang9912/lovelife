/* views-plans.js — 人生计划（v1.3.0）：年/季/月/周/日目标 + 进度轨迹 + 打卡联动
   进度三模式：percent（百分比）/ manual（数值目标）/ checkin（打卡计数，绑定习惯自动累计）。
   设计语言与倒计时卡/统计页同源（白卡 + --line-soft + --shadow-card + --accent 环）。 */
window.PlansView = (function () {
  const U = window.Utils;
  const S = window.Storage;
  const M = window.Models;
  const UI = window.UI;

  const PERIODS = [
    { id: 'year', label: '年' }, { id: 'quarter', label: '季' }, { id: 'month', label: '月' },
    { id: 'week', label: '周' }, { id: 'day', label: '日' }
  ];
  /* 会话态：当前周期档 + 期次偏移（0=本期，±1=上/下一期……）+ 深链键覆写 + 类别筛选 */
  let viewPeriod = 'month';
  let viewShift = 0;
  let viewKeyOverride = '';
  let viewCat = '';

  function resetState() { viewPeriod = 'month'; viewShift = 0; viewKeyOverride = ''; viewCat = ''; }

  function curKey() {
    if (viewKeyOverride) return viewKeyOverride;
    let k = U.periodKeyOf(viewPeriod);
    for (let i = 0; i < Math.abs(viewShift); i++) {
      k = U.shiftPeriodKey(viewPeriod, k, viewShift > 0 ? 1 : -1);
    }
    return k;
  }

  /* 进度环（SVG，与 charts.js 弧线同语言）：完成变绿。
     超 100%（二期）：弧长视觉封顶满环，中心数字显示真实值（如 120%） */
  function ringSVG(pct, done) {
    const r = 27, c = 2 * Math.PI * r;
    const vis = Math.max(0, Math.min(100, pct)); // 弧长只用于视觉
    const off = c * (1 - vis / 100);
    return '<svg class="pl-ring" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">' +
      '<circle cx="32" cy="32" r="27" fill="none" stroke="#eef0f4" stroke-width="6"></circle>' +
      '<circle cx="32" cy="32" r="27" fill="none" stroke="' + (done ? '#248a3d' : 'var(--accent)') + '" stroke-width="6" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 32 32)"></circle>' +
      '<text x="32" y="37" text-anchor="middle" font-size="' + (pct >= 100 ? 12 : 14) + '" font-weight="700">' + Math.round(pct) + '%</text>' +
      '</svg>';
  }

  function habitOf(db, id) {
    return (((db.habits || {}).defs) || []).filter(function (h) { return h && h.id === id; })[0] || null;
  }
  function habitDoneToday(db, habit) {
    if (!habit) return false;
    const v = S.habitCountOf ? S.habitCountOf(habit.id, U.todayStr()) : 0;
    return habit.type === 'count' ? (v || 0) > 0 : !!v;
  }

  function catNameOf(db, catId) {
    if (!catId) return '';
    const c = (((db.plans || {}).cats) || []).filter(function (x) { return x.id === catId; })[0];
    return c ? c.name : '';
  }

  /* datetime-local 输入值（本地时区 'YYYY-MM-DDTHH:mm'）——更新进度时间编辑用 */
  function localNowInput() {
    const d = new Date();
    const p2 = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
      'T' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  /* 时间戳 → 'YYYY-MM-DD HH:MM'（六期：替换英文日期串） */
  function fmtTs(ms) {
    const d = new Date(Number(ms) || 0);
    const p2 = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
      ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  /* 目标卡（二期瘦身）：进度环 + 信息列 + 双按钮操作行。
     周期徽章移除（右上期次已有）；截止日短式；阶段条短标签+迷你进度条；删除/阶段收进编辑器 */
  function goalCardHTML(db, g, p) {
    p = p || M.planProgress(db, g);
    const done = g.status === 'done'; // v1.3.0 修复：完成态只看 status（撤销完成才有效）
    const hab = g.habitId ? habitOf(db, g.habitId) : null;
    const habMissing = g.mode === 'checkin' && g.habitId && !hab && !M.planChildren(db, g).length;
    // 「今日已打卡」只封顶 check 型（再点=toggle 翻转）；计次型一天可多次累加（帮助文案承诺）
    const doneToday = g.mode === 'checkin' && hab && hab.type !== 'count' && habitDoneToday(db, hab);
    const r = U.periodRange(g.period, g.periodKey);
    // 期末判定按日期零点对零点（daysBetween(now, 期末零点) 会把最后一天算成已过期——修 #1）
    const today = U.todayStr();
    const inRange = !!(r && r.start && r.end && today >= U.todayStr(r.start) && today <= U.todayStr(r.end));
    const over = !done && r && r.end && U.daysBetween(U.parseDate(today), r.end) < 0;
    const kids = M.planChildren(db, g); // 阶段（增强）：子目标汇总
    const parent = g.parentId ? M.planParent(db, g) : null;
    const catName = catNameOf(db, g.catId);
    const statusTag = done
      ? '<span class="tag tag-ok">已完成</span>'
      : g.status === 'abandoned'
        ? '<span class="tag">已搁置</span>'
        : over ? '<span class="tag tag-warn">已过期</span>' : '';
    const habBadge = g.mode === 'checkin' && !kids.length
      ? (habMissing
        ? '<span class="tag tag-warn" title="关联习惯已删除，进度冻结，可编辑改绑">习惯已删除</span>'
        : '<span class="tag">' + UI.icon('flame', 11) + ' ' + U.escapeHtml(hab ? hab.name : '') + '</span>')
      : '';
    const catBadge = catName ? '<span class="tag">' + U.escapeHtml(catName) + '</span>' : '';
    const parentBadge = parent
      ? '<button type="button" class="tag tag-link" data-plan-goto="' + U.escapeHtml(parent.id) + '" title="跳到上级目标">↑ ' + U.escapeHtml(parent.title) + '</button>'
      : '';
    // 阶段条（二期）：短标签 + 迷你进度条，点按跳到该阶段；绝不撑爆卡片。
    // 三期：超 6 个封顶 +「+N」（阶段多时卡片不再无限变高）
    const MAX_CHIPS = 6;
    const stageStrip = kids.length
      ? '<div class="pl-stages">' + kids.slice(0, MAX_CHIPS).map(function (k) {
        const kp = M.planProgress(db, k);
        return '<button type="button" class="pl-stage-chip' + (k.status === 'done' ? ' done' : '') + '" data-plan-goto="' + U.escapeHtml(k.id) + '" title="' + U.escapeHtml(k.title) + ' · ' + U.escapeHtml(kp.text) + '">' +
          '<span class="pl-stage-k">' + U.escapeHtml(U.periodShort(k.period, k.periodKey)) + '</span>' +
          '<span class="pl-stage-bar"><span class="pl-stage-fill" style="width:' + Math.max(0, Math.min(100, kp.pct)) + '%"></span></span>' +
          '<span class="pl-stage-pct">' + Math.round(kp.pct) + '%</span></button>';
      }).join('') +
      (kids.length > MAX_CHIPS ? '<span class="pl-stage-chip more" title="其余阶段见「编辑→阶段」">+' + (kids.length - MAX_CHIPS) + '</span>' : '') +
      '</div>'
      : '';
    // 基值明示（二期）：聚合卡 current=基值+Σ阶段，基值>0 时标注，合计与阶段之和一目了然
    const baseNote = kids.length && p.base > 0
      ? '<span class="muted small">（基值 ' + p.base + '）</span>'
      : '';
    // 七期：汇总提示并进副行（原占按键行，徽章行放不下长文案）
    const aggNote = !done && kids.length && g.mode === 'percent'
      ? '<span class="muted small"> · 进度由阶段自动汇总</span>'
      : '';
    return '<div class="pl-card' + (done ? ' done' : '') + '" data-plan="' + U.escapeHtml(g.id) + '">' +
      '<div class="pl-card-main">' +
      '<div class="pl-ring-wrap">' + ringSVG(p.pct, done) + '</div>' +
      '<div class="pl-info">' +
      '<div class="pl-tags-row">' +
      '<div class="pl-tags">' + catBadge + habBadge + parentBadge + statusTag + '</div>' +
      '<div class="pl-actions">' +
      (done
        ? '<button type="button" class="btn btn-ghost btn-sm" data-plan-reopen="' + U.escapeHtml(g.id) + '">撤销完成</button>'
        : (kids.length
          // 聚合卡（有阶段）：进度由阶段汇总，只留基值修正（percent 型全自动无按钮）
          ? (g.mode === 'percent'
            ? ''
            : '<button type="button" class="btn btn-primary btn-sm" data-plan-prog="' + U.escapeHtml(g.id) + '">调整基值</button>')
          : (g.mode === 'checkin' && hab && !habMissing
            ? (!inRange
              // 非本期（翻看上/下一期）：打卡不进本期窗口（修 #3），主操作换成补充/修正
              ? '<button type="button" class="btn btn-primary btn-sm" data-plan-prog="' + U.escapeHtml(g.id) + '">补充/修正</button>'
              : (doneToday
                ? '<button type="button" class="btn btn-ghost btn-sm" disabled>今日已打卡 ✓</button>'
                : '<button type="button" class="btn btn-primary btn-sm" data-plan-checkin="' + U.escapeHtml(g.id) + '">' +
                (hab.type === 'count' ? '去打卡 +1' : '去打卡') + '</button>'))
            : '<button type="button" class="btn btn-primary btn-sm" data-plan-prog="' + U.escapeHtml(g.id) + '">' +
            (kids.length ? '调整基值' : '更新进度') + '</button>'))) +
      // 七期：编辑改铅笔图标（文字标签见 title/aria-label）
      '<button type="button" class="btn btn-ghost btn-sm pl-edit-ic" data-plan-edit="' + U.escapeHtml(g.id) +
      '" title="编辑" aria-label="编辑">' + UI.icon('pencil', 14) + '</button>' +
      '</div></div>' +
      '<div class="pl-title" title="' + U.escapeHtml(g.title) + '">' + U.escapeHtml(g.title) + '</div>' +
      '<div class="pl-sub">' + U.escapeHtml(p.text) + baseNote + aggNote + '</div>' +
      stageStrip +
      '</div></div></div>';
  }

  function overviewHTML(db, goals, key, pmap) {
    const active = goals.filter(function (g) { return g.status === 'active'; });
    // 统计口径与分组一致：平均完成度=进行中目标；已完成=status done（修 #24）
    const avg = active.length
      ? Math.round(active.reduce(function (s, g) { return s + (pmap[g.id] || M.planProgress(db, g)).pct; }, 0) / active.length)
      : 0;
    const r = U.periodRange(viewPeriod, key);
    const todayD = U.parseDate(U.todayStr());
    const left = r ? U.daysBetween(todayD, r.end) : null; // 日期零点对零点（修 #1）
    const notStarted = r && r.start && todayD < r.start; // 未来期次：剩余天数含未开始日，误导（四期）
    const done = goals.filter(function (g) { return g.status === 'done'; }).length;
    return '<div class="pl-overview">' +
      '<div class="stat-kpi"><div class="stat-kpi-label">本期目标</div><div class="stat-kpi-num"><div class="stat-kpi-val">' +
      active.length + ' 个进行中</div></div></div>' +
      '<div class="stat-kpi"><div class="stat-kpi-label">平均完成度</div><div class="stat-kpi-num"><div class="stat-kpi-val">' +
      avg + '%</div></div></div>' +
      '<div class="stat-kpi"><div class="stat-kpi-label">已完成</div><div class="stat-kpi-num"><div class="stat-kpi-val">' +
      done + ' 个</div></div></div>' +
      '<div class="stat-kpi"><div class="stat-kpi-label">本期剩余</div><div class="stat-kpi-num"><div class="stat-kpi-val">' +
      (left == null ? '—' : (notStarted ? '未开始' : (left < 0 ? '已结束' : left + ' 天'))) + '</div></div></div>' +
      '</div>';
  }

  function render(main) {
    if (S.ensureHabitSeeds) S.ensureHabitSeeds(); // 纯内存播种：种子绑定的卡片不误报「关联习惯已删除」
    // 状态对称闭环（v1.3.0 修复）：撤销打卡/进度回落后，done 但未达标 → 回退 active
    if (S.reconcilePlans && S.reconcilePlans()) S.savePlans().catch(function () {});
    const db = S.getDB();
    const key = curKey();
    // 三期：筛选指向的类别已删 → 自动清空筛选，防列表全空假象
    if (viewCat && !catNameOf(db, viewCat)) viewCat = '';
    const goals = (((db.plans || {}).goals) || []).filter(function (g) {
      return g.period === viewPeriod && g.periodKey === key && (!viewCat || g.catId === viewCat);
    });
    // 进度一次算完（#25）：排序/总览/卡片共用，避免 O(n·log n) 重算
    const pmap = {};
    goals.forEach(function (g) { pmap[g.id] = M.planProgress(db, g); });
    // 组内排序（三期）：进行中在前（截止近→进度高），已完成/已搁置沉底
    const rank = { active: 0, done: 1, abandoned: 2 };
    goals.sort(function (a, b) {
      const ra = rank[a.status], rb = rank[b.status];
      if (ra !== rb) return ra - rb;
      const ka = String(a.deadline || '9999-99-99'), kb = String(b.deadline || '9999-99-99');
      if (ka !== kb) return ka < kb ? -1 : 1;
      return pmap[b.id].pct - pmap[a.id].pct;
    });
    // 三期：按类别分大组（cats 顺序 + 未分类残尾；orphan catId 归未分类）
    const catIds = (((db.plans || {}).cats) || []).map(function (c) { return c.id; });
    const groups = catIds.map(function (cid) {
      return {
        id: cid,
        label: catNameOf(db, cid) || '未分类',
        list: goals.filter(function (g) { return g.catId === cid; })
      };
    });
    const orphan = goals.filter(function (g) { return g.catId && catIds.indexOf(g.catId) < 0; });
    const noCat = goals.filter(function (g) { return !g.catId; });
    if (orphan.length || noCat.length) {
      groups.push({ id: '', label: '未分类', list: noCat.concat(orphan) });
    }
    const body = goals.length
      ? groups.filter(function (gr) { return gr.list.length; }).map(function (gr) {
        return '<div class="pl-group">' +
          '<div class="muted small" style="margin:14px 0 8px">' + U.escapeHtml(gr.label) + ' · ' + gr.list.length + '</div>' +
          '<div class="pl-grid">' + gr.list.map(function (g) { return goalCardHTML(db, g, pmap[g.id]); }).join('') + '</div>' +
          '</div>';
      }).join('')
      : '<div class="empty-state empty-card"><div class="empty-icon">' + UI.icon('target', 48) + '</div>' +
      (viewCat
        ? '<p>「' + U.escapeHtml(catNameOf(db, viewCat) || '该类别') + '」下本期暂无目标</p>'
        : '<p>本期还没有目标——为' + U.periodLabel(viewPeriod, key) + '定一个小目标吧</p>') +
      '<button class="btn btn-primary" id="pl-empty-add">＋ 添加目标</button></div>';

    main.innerHTML =
      '<div class="page-head head-fixed"><h2>人生计划</h2><div class="page-actions">' +
      '<button type="button" class="btn btn-ghost" id="pl-cats">' + UI.icon('settings', 14) + ' 类别管理</button>' +
      '<button type="button" class="btn btn-primary" id="pl-add">' + UI.icon('plus', 14) + ' 添加目标</button>' +
      '</div></div>' +
      '<div class="pl-bar">' +
      '<span class="seg-toggle seg-toggle-head">' + PERIODS.map(function (p) {
        return '<button type="button" class="seg-btn' + (p.id === viewPeriod ? ' on' : '') + '" data-plan-period="' + p.id + '">' + p.label + '</button>';
      }).join('') + '</span>' +
      '<select id="pl-cat-filter" class="pl-cat-filter" title="按类别筛选">' +
      '<option value="">全部类别</option>' +
      (((db.plans || {}).cats) || []).map(function (c) {
        return '<option value="' + U.escapeHtml(c.id) + '"' + (viewCat === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>';
      }).join('') + '</select>' +
      '<span class="flex1"></span>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-plan-nav="-1">' + UI.icon('chevron-left', 14) + ' 上一期</button>' +
      '<strong class="pl-key">' + U.escapeHtml(U.periodLabel(viewPeriod, key)) + '</strong>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-plan-nav="1">下一期 ' + UI.icon('chevron-right', 14) + '</button>' +
      ((viewShift || viewKeyOverride) ? '<button type="button" class="btn btn-ghost btn-sm" data-plan-nav="0">回到本期</button>' : '') +
      '</div>' +
      overviewHTML(db, goals, key, pmap) +
      body;

    bind(main);
  }

  /* ---------- 交互 ---------- */
  function bind(root) {
    root.querySelectorAll('[data-plan-period]').forEach(function (b) {
      b.addEventListener('click', function () {
        viewPeriod = b.getAttribute('data-plan-period');
        viewShift = 0;
        viewKeyOverride = ''; // 手动切换清深链覆写
        render(root);
      });
    });
    root.querySelectorAll('[data-plan-nav]').forEach(function (b) {
      b.addEventListener('click', function () {
        const d = Number(b.getAttribute('data-plan-nav'));
        if (viewKeyOverride) {
          // 深链覆写态：直接对覆写键移位（d=0 回本期）
          viewKeyOverride = d === 0 ? '' : U.shiftPeriodKey(viewPeriod, viewKeyOverride, d > 0 ? 1 : -1);
          render(root);
          return;
        }
        viewShift = d === 0 ? 0 : viewShift + d;
        render(root);
      });
    });
    const add = root.querySelector('#pl-add');
    if (add) add.addEventListener('click', function () { openEditor(root, null); });
    const add2 = root.querySelector('#pl-empty-add');
    if (add2) add2.addEventListener('click', function () { openEditor(root, null); });
    const catsBtn = root.querySelector('#pl-cats');
    if (catsBtn) catsBtn.addEventListener('click', function () { openCatManager(root); });
    const catFilter = root.querySelector('#pl-cat-filter');
    if (catFilter) catFilter.addEventListener('change', function () {
      viewCat = catFilter.value;
      render(root);
    });
    // 五期：点卡片开完整详情（轨迹不外显卡上）——按钮/可点控件除外
    root.querySelectorAll('.pl-card').forEach(function (card) {
      card.addEventListener('click', function (e) {
        if (e.target.closest('button, a, input, select, label')) return;
        const g = findGoal(card.getAttribute('data-plan'));
        if (g) openGoalDetail(root, g);
      });
    });
    root.querySelectorAll('[data-plan-goto]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = findGoal(b.getAttribute('data-plan-goto'));
        if (g) { goto(g.period, g.periodKey); render(root); }
      });
    });

    root.querySelectorAll('[data-plan-prog]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = findGoal(b.getAttribute('data-plan-prog'));
        if (g) openProgress(root, g);
      });
    });
    root.querySelectorAll('[data-plan-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = findGoal(b.getAttribute('data-plan-edit'));
        if (g) openEditor(root, g);
      });
    });
    root.querySelectorAll('[data-plan-reopen]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = findGoal(b.getAttribute('data-plan-reopen'));
        if (!g) return;
        g.status = 'active';
        g.doneAt = 0; // 清自动完成标记（撤销后再达标可重新自动完成）
        S.savePlan(g).then(function () { render(root); });
      });
    });
    root.querySelectorAll('[data-plan-checkin]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = findGoal(b.getAttribute('data-plan-checkin'));
        if (g) doCheckin(root, g);
      });
    });
  }

  function findGoal(id) {
    return (((S.getDB().plans || {}).goals) || []).filter(function (g) { return g.id === id; })[0] || null;
  }

  /* 一键打卡（二期薄壳）：只调习惯写入——轨迹/自动完成由 storage.syncPlanLogs 统一同步
     （任何入口打卡都走同一引擎，计划页不再自写轨迹防双写） */
  const checkinBusy = {};
  function doCheckin(root, g) {
    if (checkinBusy[g.id]) return; // 防重入（#4）：请求飞行中忽略连点（防 toggle 翻转/陈旧覆盖）
    const db = S.getDB();
    const hab = habitOf(db, g.habitId);
    if (!hab) { UI.toast('关联习惯已删除，请编辑目标改绑', 'error'); return; }
    const today = U.todayStr();
    // 期次窗口外不打卡（#3）：入口按钮已按窗口隐藏，这里兜底再拦
    const r = U.periodRange(g.period, g.periodKey);
    if (!r || today < U.todayStr(r.start) || today > U.todayStr(r.end)) {
      UI.toast('今天不在该目标期次内，已忽略', 'warning'); return;
    }
    if (hab.type !== 'count' && habitDoneToday(db, hab)) return; // check 型防 toggle 二次翻转；计次型允许多次累加（#5）
    checkinBusy[g.id] = true;
    const job = hab.type === 'count'
      ? S.setHabitCount(hab.id, today, (S.habitCountOf(hab.id, today) || 0) + 1)
      : S.toggleHabit(hab.id, today);
    Promise.resolve(job).then(function () {
      checkinBusy[g.id] = false;
      const goal = findGoal(g.id) || g;
      const done = goal.status === 'done'; // syncPlanLogs 已跑达标钩子
      UI.toast(done ? '已打卡，目标达成 🎉' : '已打卡，目标进度 +1', 'success');
      render(root);
    }).catch(function (e) {
      checkinBusy[g.id] = false;
      UI.toast('打卡失败：' + ((e && e.message) || e), 'error');
    });
  }

  /* 达标钩子（v1.3.0 修复）：进度达标且进行中 → 置完成（记 doneAt=自动完成标记）；
     reconcilePlans 只回退带 doneAt 的目标——手动「已完成」（可低于目标）不被自动翻回 */
  function maybeAutoDone(rec, p) {
    const done = M.planDone(p);
    if (done && rec.status === 'active') {
      rec.status = 'done';
      rec.doneAt = Date.now();
    }
    return done;
  }

  /* ---------- 新建/编辑目标 ---------- */
  function openEditor(root, g) {
    const db = S.getDB();
    // 预设习惯（运动/阅读/早睡）是内存种子：先播种再列，选择器与首页同口径；
    // 绑定种子打卡时 toggleHabit 会自动转正（拍板 5 语义）
    if (S.ensureHabitSeeds) S.ensureHabitSeeds();
    const isNew = !g;
    const t = g || {
      id: '', title: '', note: '', catId: viewCat || '', period: viewPeriod, periodKey: curKey(),
      mode: 'percent', progress: 0, target: 0, unit: '', current: 0,
      habitId: '', deadline: '', status: 'active', log: []
    };
    const habits = (((db.habits || {}).defs) || []).filter(function (h) { return h && h.id; }); // #18：habits 无 archived 字段，去掉死过滤
    // 幽灵习惯（#8）：绑定的 def 已删/种子未转正时补一个占位 option，否则 select 落空、保存被卡
    const ghostHabit = t.habitId && !habits.some(function (h) { return h.id === t.habitId; })
      ? { id: t.habitId, name: '（已删除）' + t.habitId, __ghost: true } : null;
    const r = U.periodRange(t.period, t.periodKey);
    const defDeadline = r ? U.todayStr(r.end) : '';
    // 五期轨迹：合并父+子（显示层合并，标注来源）、只记增加「时间 +增量」；
    // 六期：合并全后代（年→季→月三层，月轨迹也进上级）；
    // 头部 flex 布局（修标题/按钮重叠），条目与头部不再叠压
    const mergedLog = [];
    [t].concat(M.planDescendants(db, t)).forEach(function (x) {
      (x.log || []).forEach(function (l) {
        if (!l.hidden) mergedLog.push({ l: l, gid: x.id, gtitle: x.title });
      });
    });
    mergedLog.sort(function (a, b) { return String(b.l.t) > String(a.l.t) ? 1 : -1; });
    const logHTML = mergedLog.length
      ? '<div class="f-full"><div class="pl-log-head"><span class="f-label">进度轨迹</span>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="pl-log-all">查看全部</button></div><div class="pl-log">' +
      mergedLog.slice(0, 10).map(function (e) {
        return '<div class="pl-log-row muted small">' +
          U.escapeHtml(String(e.l.t || '').replace('T', ' ').slice(0, 16)) + '  +' + (Number(e.l.value) || 0) +
          (e.l.note ? ' · ' + U.escapeHtml(e.l.note) : '') +
          (e.gid !== t.id ? ' <span class="muted small">· ' + U.escapeHtml(e.gtitle) + '</span>' : '') + '</div>';
      }).join('') + '</div></div>'
      : '';
    UI.modal({
      title: isNew ? '添加目标' : '编辑目标', width: 520, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<label><span class="f-label">周期 <span class="req-star">*</span></span><select id="pl-period">' +
        PERIODS.map(function (p) {
          return '<option value="' + p.id + '"' + (t.period === p.id ? ' selected' : '') + '>' + p.label + '度目标</option>';
        }).join('') + '</select></label>' +
        '<label><span class="f-label">所属期次（默认本期，可改）</span><input type="date" id="pl-anchor" value="' +
        U.escapeHtml((U.periodRange(t.period, t.periodKey) ? U.todayStr(U.periodRange(t.period, t.periodKey).start) : U.todayStr())) + '"></label>' +
        '<label class="f-full"><span class="f-label">目标名称 <span class="req-star">*</span></span><input id="pl-title" value="' + U.escapeHtml(t.title) + '" placeholder="如：精读 20 本书"></label>' +
        '<label class="f-full"><span class="f-label">说明（选填）</span><input id="pl-note" value="' + U.escapeHtml(t.note) + '"></label>' +
        '<label class="f-full"><span class="f-label">类别（选填）</span><select id="pl-cat">' +
        '<option value="">未分类</option>' +
        (((db.plans || {}).cats) || []).map(function (c) {
          return '<option value="' + U.escapeHtml(c.id) + '"' + (t.catId === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>';
        }).join('') + '</select></label>' +
        (t.parentId
          ? '<div class="f-full muted small">所属上级：' + U.escapeHtml((M.planParent(db, t) || {}).title || '（已删除）') +
          ' <button type="button" class="btn btn-ghost btn-sm" id="pl-detach">解除挂接</button></div>'
          : '') +
        '<label class="f-full"><span class="f-label">进度方式</span><select id="pl-mode">' +
        '<option value="percent"' + (t.mode === 'percent' ? ' selected' : '') + '>百分比（手动更新）</option>' +
        '<option value="manual"' + (t.mode === 'manual' ? ' selected' : '') + '>数值目标（如 8/20 本）</option>' +
        '<option value="checkin"' + (t.mode === 'checkin' ? ' selected' : '') + '>打卡计数（绑定习惯自动累计）</option>' +
        '</select></label>' +
        '<div id="pl-mode-rows"></div>' +
        '<label><span class="f-label">截止日（默认期末）</span><input type="date" id="pl-deadline" value="' + U.escapeHtml(isNew ? (t.deadline || defDeadline) : t.deadline) + '"></label>' +
        '<label><span class="f-label">状态</span><select id="pl-status">' +
        '<option value="active"' + (t.status === 'active' ? ' selected' : '') + '>进行中</option>' +
        '<option value="done"' + (t.status === 'done' ? ' selected' : '') + '>已完成</option>' +
        '<option value="abandoned"' + (t.status === 'abandoned' ? ' selected' : '') + '>已搁置</option>' +
        '</select></label>' +
        logHTML +
        '</div>',
      footerHTML: (isNew ? '' : '<button type="button" class="btn btn-ghost btn-sm" id="pl-del" style="color:#c62828">删除目标</button>') +
        '<button type="button" class="btn btn-ghost btn-sm" id="pl-split-btn">阶段</button>' +
        '<div class="flex1"></div><button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        const modeSel = w.querySelector('#pl-mode');
        const rowsBox = w.querySelector('#pl-mode-rows');
        function paintRows() {
          const mode = modeSel.value;
          // 三期：有阶段的聚合目标，数值由阶段派生——相关字段只读提示，改了也不生效
          const hasKids = M.planChildren(db, t).length > 0;
          const aggNote = hasKids
            ? '<p class="muted small f-full">该目标已有阶段：目标值/进度由各阶段自动汇总，此处仅编辑基本信息。</p>'
            : '';
          if (mode === 'percent') {
            rowsBox.innerHTML = aggNote +
              '<label><span class="f-label">初始进度 %（可超 100）</span><input type="number" id="pl-progress" min="0" value="' + (Number(t.progress) || 0) + '"' + (hasKids ? ' disabled' : '') + '></label>';
          } else if (mode === 'manual') {
            rowsBox.innerHTML = aggNote +
              '<label><span class="f-label">目标值 <span class="req-star">*</span></span><input type="number" id="pl-target" min="0" value="' + (t.target || '') + '" placeholder="如 20"' + (hasKids ? ' disabled' : '') + '></label>' +
              '<label><span class="f-label">单位</span><input id="pl-unit" value="' + U.escapeHtml(t.unit) + '" placeholder="本 / km / 顿"></label>' +
              '<label><span class="f-label">当前值</span><input type="number" id="pl-current" min="0" value="' + (t.current || 0) + '"' + (hasKids ? ' disabled' : '') + '></label>';
          } else {
            rowsBox.innerHTML = '<label><span class="f-label">关联习惯 <span class="req-star">*</span></span><select id="pl-habit">' +
              '<option value="">请选择习惯</option>' +
              (ghostHabit ? '<option value="' + U.escapeHtml(ghostHabit.id) + '" selected>' + U.escapeHtml(ghostHabit.name) + '</option>' : '') +
              habits.map(function (h) {
                return '<option value="' + U.escapeHtml(h.id) + '"' + (t.habitId === h.id ? ' selected' : '') + '>' + U.escapeHtml(h.name) + '</option>';
              }).join('') + '</select></label>' +
              '<label><span class="f-label">目标次数 <span class="req-star">*</span></span><input type="number" id="pl-target" min="1" value="' + (t.target || '') + '" placeholder="如 20"></label>' +
              '<label><span class="f-label">手动补充基值（选填，与打卡叠加）</span><input type="number" id="pl-base" min="0" value="' + (t.current || 0) + '"></label>' +
              '<p class="muted small f-full">进度 = 基值 + 本期内该习惯打卡数自动累计（打卡型按天、计次型按次）。</p>';
          }
        }
        paintRows();
        modeSel.addEventListener('change', paintRows);
        w.querySelector('[data-x=c]').addEventListener('click', close);
        // 二期：删除/阶段入口收进编辑器（卡片只留主操作+编辑）
        const delBtn = w.querySelector('#pl-del');
        if (delBtn) delBtn.addEventListener('click', function () {
          UI.confirmDialog('删除目标', '删除「' + t.title + '」？其进度轨迹一并删除；若有子阶段则转为独立目标').then(function (ok) {
            if (!ok) return;
            S.removePlan(t.id).then(function () {
              close();
              UI.toast('已删除', 'success');
              render(root);
            }).catch(function (e) { UI.toast('删除失败：' + ((e && e.message) || e), 'error'); });
          });
        });
        const splitBtn = w.querySelector('#pl-split-btn');
        if (splitBtn) splitBtn.addEventListener('click', function () {
          if (!t.id) { UI.toast('请先保存目标再拆分阶段', 'warning'); return; }
          close();
          setTimeout(function () { openSplit(root, findGoal(t.id) || t); }, 80);
        });
        const detachBtn = w.querySelector('#pl-detach');
        if (detachBtn) detachBtn.addEventListener('click', function () {
          // 解挂并折入父基值（父总数不掉）；完成后重开编辑器刷新
          S.detachStage(t.id).then(function () {
            close();
            UI.toast('已解除挂接，累计进度折入上级', 'success');
            render(root);
          }).catch(function (e) { UI.toast('解除失败：' + ((e && e.message) || e), 'error'); });
        });
        const logAllBtn = w.querySelector('#pl-log-all');
        if (logAllBtn) logAllBtn.addEventListener('click', function () {
          close();
          setTimeout(function () { openGoalDetail(root, findGoal(t.id) || t); }, 80); // 五期：详情弹窗（含完整轨迹）
        });
        w.querySelector('[data-x=s]').addEventListener('click', function () {
          const sBtn = this;
          if (sBtn.disabled) return; // 防重（#7）：连点不产生双写
          const title = w.querySelector('#pl-title').value.trim();
          if (!title) { UI.toast('请填写目标名称', 'error'); return; }
          const mode = modeSel.value;
          const anchor = w.querySelector('#pl-anchor').value || U.todayStr();
          const period = w.querySelector('#pl-period').value;
          const rec = Object.assign({}, t, {
            id: t.id || U.uid(),
            title: title,
            note: w.querySelector('#pl-note').value.trim(),
            catId: (w.querySelector('#pl-cat') || {}).value || '',
            period: period,
            periodKey: U.periodKeyOf(period, U.parseDate(anchor) || new Date()),
            mode: mode,
            habitId: '',
            deadline: w.querySelector('#pl-deadline').value || '',
            status: w.querySelector('#pl-status').value
          });
          if (mode === 'percent') {
            rec.progress = Math.max(0, Number((w.querySelector('#pl-progress') || {}).value) || 0); // 只钳下限（二期）
            rec.target = 0; rec.current = 0; rec.unit = '';
          } else {
            const tv = Number((w.querySelector('#pl-target') || {}).value) || 0;
            const aggNow = M.planChildren(db, rec).length > 0;
            if (tv <= 0 && !aggNow) { UI.toast('请填写目标值', 'error'); return; } // 聚合卡目标值派生，不校验
            rec.target = aggNow ? (t.target || 0) : tv;
            if (mode === 'manual') {
              rec.current = Math.max(0, Number((w.querySelector('#pl-current') || {}).value) || 0);
              rec.unit = (w.querySelector('#pl-unit') || {}).value || '';
              rec.progress = 0;
            } else {
              const hv = (w.querySelector('#pl-habit') || {}).value || '';
              // 幽灵保留（#8）：select 落空但目标原本绑着习惯 → 保留原绑定，不因 def 缺失卡住改名等普通编辑
              rec.habitId = hv || t.habitId || '';
              if (!rec.habitId) { UI.toast('请选择关联习惯', 'error'); return; }
              rec.current = Math.max(0, Number((w.querySelector('#pl-base') || {}).value) || 0); // 手动基值（打卡自动叠加）
              rec.unit = '次';
              rec.progress = 0;
            }
          }
          rec.updatedAt = Date.now();
          if (isNew) rec.createdAt = Date.now();
          // doneAt 语义（#2/#10）：手选「已完成」=手动完成不带标记；状态离开 done 清标记
          rec.doneAt = rec.status === 'done' ? (t.status === 'done' ? (t.doneAt || 0) : 0) : 0;
          // 达标钩子只对「状态没被手动改过」的目标跑（三期）：手选「进行中」保存后不被立刻翻回 done
          const statusPicked = t.status !== rec.status;
          if (!statusPicked) maybeAutoDone(rec, M.planProgress(S.getDB(), rec));
          // 五期轨迹：只记「增加」——编辑器改动进度产生净增量才留痕（时间默认当前）；
          // 新建不记（创建时间已单独展示）
          const liveT = isNew ? t : (findGoal(t.id) || t);
          const prevTotal = isNew ? 0 : M.planProgress(S.getDB(), liveT).current;
          const newTotal = M.planProgress(S.getDB(), rec).current;
          const inc = Math.round(newTotal) - Math.round(prevTotal);
          const logEntry = (!isNew && inc > 0) ? { value: inc, note: '', auto: false } : undefined;
          UI.loadingBtn(sBtn, true); // 保存中 loading（票务同款丙4）
          S.savePlan(rec, logEntry).then(function () {
            close();
            UI.toast(isNew ? '目标已添加' : '已保存', 'success');
            render(root);
          }).catch(function (e) { UI.loadingBtn(sBtn, false); UI.toast('保存失败：' + ((e && e.message) || e), 'error'); });
        });
      }
    });
  }

  /* ---------- 更新进度 ---------- */
  function openProgress(root, g) {
    const db = S.getDB();
    const p = M.planProgress(db, g);
    const isAgg = M.planChildren(db, g).length > 0; // 聚合卡（有阶段）：编辑的是基值而非合计
    let rows = '';
    if (g.mode === 'percent') {
      rows = '<label><span class="f-label">进度 %（可超 100）</span><input type="number" id="pg-val" min="0" value="' + Math.round(p.pct) + '"></label>';
    } else if (g.mode === 'manual') {
      rows = isAgg
        ? '<p class="muted small">阶段合计 ' + U.escapeHtml(p.text) + '（基值 + Σ阶段自动汇总）</p>' +
        '<label><span class="f-label">调整基值（加在阶段之和上）</span><input type="number" id="pg-val" min="0" value="' + (Number(g.current) || 0) + '"></label>'
        : '<label><span class="f-label">当前值（目标 ' + g.target + ' ' + U.escapeHtml(g.unit || '') + '）</span><input type="number" id="pg-val" min="0" value="' + p.current + '"></label>';
    } else {
      rows = '<p class="muted small">打卡目标进度由打卡自动累计（当前 ' + U.escapeHtml(p.text) + '，其中打卡 ' + p.habitCount + ' 次）。</p>' +
        '<label><span class="f-label">手动补充基值（与打卡叠加）</span><input type="number" id="pg-val" min="0" value="' + (Number(g.current) || 0) + '"></label>';
    }
    UI.modal({
      title: '更新进度 · ' + g.title, width: 420, formGuard: true,
      bodyHTML: '<div class="form-grid">' + rows +
        '<label><span class="f-label">记录时间（可改，默认当前）</span><input type="datetime-local" id="pg-time" value="' + U.escapeHtml(localNowInput()) + '"></label>' +
        '<label class="f-full"><span class="f-label">备注（选填）</span><input id="pg-note" placeholder="如：本周读完第 3 本"></label></div>',
      footerHTML: '<div class="flex1"></div><button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        w.querySelector('[data-x=c]').addEventListener('click', close);
        w.querySelector('[data-x=s]').addEventListener('click', function () {
          const sBtn = this;
          if (sBtn.disabled) return; // 防重（#7）：双击保存不追加双轨迹
          const v = Number(w.querySelector('#pg-val').value);
          if (isNaN(v) || v < 0) { UI.toast('请输入有效数值', 'error'); return; }
          const note = w.querySelector('#pg-note').value.trim();
          const live = findGoal(g.id) || g; // 弹窗开着期间可能被后台同步改过——取活对象
          const rec = Object.assign({}, live);
          if (live.mode === 'percent') rec.progress = Math.max(0, v); // 只钳下限（二期）
          else rec.current = v;
          const np = M.planProgress(S.getDB(), rec); // 更新后合计（打卡型=基值+推导）
          const done = maybeAutoDone(rec, np);      // 达标自动完成（与 doCheckin 同钩子）
          rec.updatedAt = Date.now();
          // 五期轨迹：只记「增加」（增量），时间可编辑（补录）；减少/持平不入轨迹
          const prevTotal = M.planProgress(S.getDB(), live).current;
          const inc = Math.round(np.current) - Math.round(prevTotal);
          const tInp = (w.querySelector('#pg-time') || {}).value || '';
          const logT = tInp ? (tInp.length === 16 ? tInp + ':00' : tInp) : '';
          const logEntry = inc > 0 ? { t: logT, value: inc, note: note, auto: false } : undefined;
          UI.loadingBtn(sBtn, true); // 保存中 loading（票务同款丙4）
          S.savePlan(rec, logEntry)
            .then(function () {
              close();
              UI.toast(done ? '已达成目标 🎉' : '进度已更新', 'success');
              render(root);
            })
            .catch(function (e) { UI.loadingBtn(sBtn, false); UI.toast('保存失败：' + ((e && e.message) || e), 'error'); });
        });
      }
    });
  }

  /* ---------- 类别管理（增强）：行内改名即存、删除归未分类、恢复预设 ---------- */
  function openCatManager(root) {
    const db = S.getDB();
    function rowsHTML() {
      return (((db.plans || {}).cats) || []).map(function (c) {
        return '<div class="tm-row" data-cat-row="' + U.escapeHtml(c.id) + '">' +
          '<input class="tm-name" data-cat-name="' + U.escapeHtml(c.id) + '" value="' + U.escapeHtml(c.name) + '">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cat-move="up:' + U.escapeHtml(c.id) + '" title="上移">↑</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cat-move="down:' + U.escapeHtml(c.id) + '" title="下移">↓</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cat-del="' + U.escapeHtml(c.id) + '">删除</button>' +
          '</div>';
      }).join('');
    }
    UI.modal({
      title: '计划类别管理', width: 480,
      bodyHTML: '<div id="cat-list">' + rowsHTML() + '</div>' +
        '<div class="tm-new-row" style="margin-top:10px">' +
        '<input id="cat-new-name" placeholder="新类别名称，如：副业">' +
        '<button type="button" class="btn btn-primary btn-sm" data-x="add">添加</button></div>' +
        '<p class="muted small" style="margin-top:8px">删除类别：使用它的目标归入「未分类」，目标本身不受影响。</p>',
      footerHTML: '<div class="flex1"></div><button type="button" class="btn btn-ghost" data-x="restore">恢复预设</button>' +
        '<button type="button" class="btn btn-primary" data-x="c">完成</button>',
      onClose: function () {
        // 三期：任意路径关闭（X/Esc/遮罩）都刷主区——下拉/分组与类别管理保持一致
        setTimeout(function () { render(root); }, 60);
      },
      onMount: function (w, close) {
        const list = w.querySelector('#cat-list');
        list.addEventListener('change', function (e) {
          const el = e.target.closest('[data-cat-name]');
          if (!el) return;
          S.savePlanCat({ id: el.getAttribute('data-cat-name'), name: el.value }).catch(function (err) {
            UI.toast('保存失败：' + ((err && err.message) || err), 'error');
          });
        });
        list.addEventListener('click', function (e) {
          const mv = e.target.closest('[data-cat-move]');
          if (mv) {
            const parts = String(mv.getAttribute('data-cat-move')).split(':');
            const dir = parts[0] === 'up' ? -1 : 1;
            S.movePlanCat(parts[1], dir).then(function () {
              list.innerHTML = rowsHTML();
            }).catch(function (err) { UI.toast('排序失败：' + ((err && err.message) || err), 'error'); });
            return;
          }
          const del = e.target.closest('[data-cat-del]');
          if (!del) return;
          const id = del.getAttribute('data-cat-del');
          UI.confirmDialog('删除类别', '删除该类别？使用它的目标归入「未分类」').then(function (ok) {
            if (!ok) return;
            S.removePlanCat(id).then(function () {
              list.innerHTML = rowsHTML();
              UI.toast('已删除', 'success');
            }).catch(function (err) { UI.toast('删除失败：' + ((err && err.message) || err), 'error'); });
          });
        });
        w.querySelector('[data-x=add]').addEventListener('click', function () {
          const inp = w.querySelector('#cat-new-name');
          const name = inp.value.trim();
          if (!name) { UI.toast('请输入类别名称', 'error'); return; }
          S.savePlanCat({ name: name }).then(function () {
            inp.value = '';
            list.innerHTML = rowsHTML();
            UI.toast('已添加', 'success');
          }).catch(function (err) { UI.toast('添加失败：' + ((err && err.message) || err), 'error'); });
        });
        w.querySelector('[data-x=restore]').addEventListener('click', function () {
          const cur = ((db.plans || {}).cats) || [];
          const missing = S.PLAN_CATS.filter(function (p) {
            return !cur.some(function (c) { return c.id === p.id; });
          });
          if (!missing.length) { UI.toast('预设类别已齐全', 'info'); return; }
          Promise.all(missing.map(function (p) { return S.savePlanCat({ id: p.id, name: p.name }); })).then(function () {
            list.innerHTML = rowsHTML();
            UI.toast('已恢复 ' + missing.length + ' 个预设类别', 'success');
          }).catch(function (err) { UI.toast('恢复失败：' + ((err && err.message) || err), 'error'); });
        });
        w.querySelector('[data-x=c]').addEventListener('click', function () {
          close();
        });
      }
    });
  }

  /* ---------- 阶段管理（二期重排）：拆分（整数均分+继承打卡）+ 挂接 + 阶段清单（行内改） ---------- */
  const PERIOD_ORDER = ['year', 'quarter', 'month', 'week', 'day'];
  function splitTargets(total, n) {
    // 整数均分、余数摊前段（二期）：50→13/13/12/12；非整数目标保留 2 位小数同规则
    if (n <= 0) return [];
    const t = Number(total) || 0;
    const isInt = t % 1 === 0;
    const base = isInt ? Math.floor(t / n) : Math.floor(t / n * 100) / 100;
    const out = [];
    let acc = 0;
    for (let i = 0; i < n; i++) {
      let v = base;
      if (isInt && i < t - base * n) v = base + 1; // 余数摊前段
      else if (!isInt && i === n - 1) v = Math.round((t - acc) * 100) / 100; // 尾段吃小数余数
      out.push(v);
      acc += v;
    }
    return out;
  }
  function openSplit(root, g) {
    const db = S.getDB();
    const kids = M.planChildren(db, g);
    const lower = PERIOD_ORDER.slice(PERIOD_ORDER.indexOf(g.period) + 1);
    // 生成某低档期次在父窗口内的全部期次键
    function stageKeys(stagePeriod) {
      const r = U.periodRange(g.period, g.periodKey);
      if (!r) return [];
      const keys = [];
      let k = U.periodKeyOf(stagePeriod, r.start);
      let guard = 0;
      while (guard++ < 80) { // 年→周 52 期、月→日 31 期都能生成全（三期：原 20 截断）
        const kr = U.periodRange(stagePeriod, k);
        if (!kr || kr.start > r.end) break;
        keys.push(k);
        k = U.shiftPeriodKey(stagePeriod, k, 1);
      }
      return keys;
    }
    function genRowsHTML(stagePeriod) {
      const keys = stageKeys(stagePeriod);
      if (!keys.length) return '<p class="muted small">该档没有可拆期次</p>';
      const tvs = splitTargets(g.target, keys.length);
      return '<div class="st-head muted small"><span>期次</span><span>阶段名称</span>' +
        (g.mode === 'percent' ? '' : '<span>目标值</span>') + '</div>' +
        keys.map(function (k, i) {
          return '<div class="tm-row st-row">' +
            '<span class="st-key">' + U.escapeHtml(U.periodShort(stagePeriod, k)) + '</span>' +
            '<input class="tm-name" data-st-title="' + U.escapeHtml(k) + '" value="' + U.escapeHtml(g.title + ' · ' + U.periodShort(stagePeriod, k)) + '">' +
            (g.mode === 'percent' ? '' : '<input type="number" class="tm-name st-target" data-st-target="' + U.escapeHtml(k) + '" value="' + tvs[i] + '" min="0">') +
            '</div>';
        }).join('');
    }
    // 挂接候选：非自身/非祖先后代/非已挂本目标
    function isAncestorOf(a, b) { // a 是 b 的祖先？
      let w = b, guard = 0;
      while (w && w.parentId && guard++ < 50) {
        if (w.parentId === a.id) return true;
        w = findGoal(w.parentId);
      }
      return false;
    }
    const cand = (((db.plans || {}).goals) || []).filter(function (x) {
      return x.id !== g.id && x.parentId !== g.id && !isAncestorOf(x, g);
    });
    function kidsHTML() {
      if (!kids.length) return '';
      return '<h4 class="detail-sub">当前阶段（' + kids.length + '）</h4>' +
        '<div class="st-list">' + kids.map(function (k) {
          const kp = M.planProgress(db, k);
          return '<div class="st-item">' +
            '<button type="button" class="st-jump" data-st-jump="' + U.escapeHtml(k.id) + '" title="跳到该阶段">' +
            '<span class="pl-stage-k">' + U.escapeHtml(U.periodShort(k.period, k.periodKey)) + '</span></button>' +
            '<span class="st-title">' + U.escapeHtml(k.title) + '</span>' +
            '<span class="pl-stage-bar st-bar"><span class="pl-stage-fill" style="width:' + Math.max(0, Math.min(100, kp.pct)) + '%"></span></span>' +
            '<span class="muted small st-val">' + U.escapeHtml(kp.text) + '</span>' +
            (k.mode === 'percent' ? '' : '<input type="number" class="st-edit" data-st-edit="' + U.escapeHtml(k.id) + '" value="' + (Number(k.target) || 0) + '" min="0" title="阶段目标值，改动即时保存">') +
            '<button type="button" class="btn btn-ghost btn-sm" data-st-detach="' + U.escapeHtml(k.id) + '">解除</button>' +
            '</div>';
        }).join('') + '</div>' +
        '<p class="muted small" style="margin-top:4px">目标值即时保存；解除=转独立目标（累计折入本目标基值）。本目标合计 = 基值 + 各阶段之和。</p>';
    }
    const splitSection = lower.length
      ? '<h4 class="detail-sub">拆分到低阶段（自动汇总进度；打卡型阶段继承习惯绑定，打卡自动落当天所在阶段）</h4>' +
      '<div class="tm-new-row">' +
      '<select id="st-period">' + lower.map(function (p) {
        return '<option value="' + p + '">' + ({ year: '年', quarter: '季', month: '月', week: '周', day: '日' })[p] + '度阶段</option>';
      }).join('') + '</select>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-x="gen">生成</button></div>' +
      '<div id="st-rows"></div>' +
      '<button type="button" class="btn btn-primary btn-sm" data-x="create" style="margin-top:10px">创建阶段</button>'
      : '<p class="muted small">日度目标已是最细粒度，只能挂接已有目标。</p>';
    UI.modal({
      title: '阶段管理 · ' + g.title, width: 640,
      bodyHTML: kidsHTML() +
        splitSection +
        '<h4 class="detail-sub" style="margin-top:18px">挂接已有目标为阶段（低级计划并入本目标）</h4>' +
        '<div id="st-cand">' + (cand.length
          ? cand.map(function (x) {
            const xp = M.planProgress(db, x);
            return '<label class="tm-row"><input type="checkbox" data-st-cand="' + U.escapeHtml(x.id) + '">' +
              '<span class="muted small" style="width:56px">' + U.escapeHtml(U.periodShort(x.period, x.periodKey)) + '</span>' +
              '<span class="flex1">' + U.escapeHtml(x.title) + '</span>' +
              '<span class="muted small">' + U.escapeHtml(xp.text) + '</span></label>';
          }).join('')
          : '<p class="muted small">暂无可挂接目标</p>') + '</div>' +
        (cand.length ? '<button type="button" class="btn btn-primary btn-sm" data-x="attach" style="margin-top:8px">挂接所选</button>' : ''),
      footerHTML: '<div class="flex1"></div><button type="button" class="btn btn-primary" data-x="c">完成</button>',
      onMount: function (w, close) {
        const rowsBox = w.querySelector('#st-rows');
        const perSel = w.querySelector('#st-period');
        if (perSel) {
          rowsBox.innerHTML = genRowsHTML(perSel.value);
          perSel.addEventListener('change', function () { rowsBox.innerHTML = genRowsHTML(perSel.value); });
        }
        // 阶段目标值行内改（二期）：change 即存 → 父合计自动回流
        w.addEventListener('change', function (e) {
          const ed = e.target.closest('[data-st-edit]');
          if (!ed) return;
          const kid = findGoal(ed.getAttribute('data-st-edit'));
          if (!kid) return;
          const val = Math.max(0, Number(ed.value) || 0);
          S.savePlan(Object.assign({}, kid, { target: val, updatedAt: Date.now() })).then(function () {
            UI.toast('阶段目标值已保存', 'success');
            render(root);
          }).catch(function (err) { UI.toast('保存失败：' + ((err && err.message) || err), 'error'); });
        });
        w.addEventListener('click', function (e) {
          const t = e.target;
          const jump = t.closest('[data-st-jump]');
          if (jump) {
            const kg = findGoal(jump.getAttribute('data-st-jump'));
            if (kg) {
              close();
              goto(kg.period, kg.periodKey);
              render(root);
            }
            return;
          }
          if (t.closest('[data-x=gen]') && perSel) {
            rowsBox.innerHTML = genRowsHTML(perSel.value);
          } else if (t.closest('[data-x=create]')) {
            const stagePeriod = perSel.value;
            const rows = Array.from(rowsBox.querySelectorAll('[data-st-title]'));
            if (!rows.length) { UI.toast('请先生成阶段', 'error'); return; }
            // 二期：阶段继承父目标 mode+habitId（打卡自动落当天所在阶段，父聚合不直记防双计）
            const jobs = rows.map(function (row) {
              const k = row.getAttribute('data-st-title');
              const target = Number((rowsBox.querySelector('[data-st-target="' + k + '"]') || {}).value) || 0;
              return S.savePlan({
                id: U.uid(), title: row.value.trim() || (g.title + ' · ' + k),
                note: '', catId: g.catId || '', parentId: g.id,
                period: stagePeriod, periodKey: k,
                mode: g.mode, progress: 0, target: target, unit: g.unit || '', current: 0,
                habitId: g.habitId || '', deadline: '', status: 'active', log: [],
                createdAt: Date.now(), updatedAt: Date.now()
              });
            });
            Promise.all(jobs).then(function () {
              // 六期：季/月混挂自动嵌套（月进所属季，全链同步防双计）
              return S.renestStages(g.id);
            }).then(function () {
              close();
              UI.toast('已创建 ' + rows.length + ' 个阶段，进度自动汇总', 'success');
              render(root);
            }).catch(function (err) { UI.toast('创建失败：' + ((err && err.message) || err), 'error'); });
          } else if (t.closest('[data-x=attach]')) {
            const ids = Array.from(w.querySelectorAll('[data-st-cand]:checked')).map(function (c) {
              return c.getAttribute('data-st-cand');
            });
            if (!ids.length) { UI.toast('请勾选目标', 'error'); return; }
            Promise.all(ids.map(function (id) { return S.attachStage(g.id, id); })).then(function () {
              close();
              UI.toast('已挂接 ' + ids.length + ' 个目标', 'success');
              render(root);
            }).catch(function (err) { UI.toast('挂接失败：' + ((err && err.message) || err), 'error'); });
          } else {
            const det = t.closest('[data-st-detach]');
            if (det) {
              const id = det.getAttribute('data-st-detach');
              UI.confirmDialog('解除挂接', '解除后该阶段转为独立目标，累计进度折入本目标基值').then(function (ok) {
                if (!ok) return;
                S.detachStage(id).then(function () {
                  close();
                  UI.toast('已解除挂接', 'success');
                  render(root);
                }).catch(function (err) { UI.toast('解除失败：' + ((err && err.message) || err), 'error'); });
              });
            }
          }
        });
        w.querySelector('[data-x=c]').addEventListener('click', function () {
          close();
          setTimeout(function () { render(root); }, 60);
        });
      }
    });
  }

  /* ---------- 目标详情（五期）：点卡片打开——概览 + 合并轨迹 + 全部操作 ----------
     轨迹不外显卡上；详情里含父+子合并轨迹（标注来源）、隐藏/删除、增删改操作入口 */
  function openGoalDetail(root, g) {
    const db = S.getDB();
    const p = M.planProgress(db, g);
    const kids = M.planChildren(db, g);
    const parent = g.parentId ? M.planParent(db, g) : null;
    const hab = g.habitId ? habitOf(db, g.habitId) : null;
    const catName = catNameOf(db, g.catId);
    const done = g.status === 'done';
    function liveSources() {
      const live = findGoal(g.id) || g;
      // 六期：合并全后代（年→季→月三层，月轨迹也进年详情）
      return [live].concat(M.planDescendants(S.getDB(), live));
    }
    function mergedRows() {
      const all = [];
      liveSources().forEach(function (x) {
        (x.log || []).forEach(function (l, i) { all.push({ l: l, gid: x.id, gtitle: x.title, idx: i }); });
      });
      all.sort(function (a, b) { return String(b.l.t) > String(a.l.t) ? 1 : -1; });
      return all;
    }
    function logRowText(e) {
      // 五期轨迹：只记增加——「时间 +增量（备注）」
      const inc = Number(e.l.value) || 0;
      const head = String(e.l.t || '').replace('T', ' ').slice(0, 16);
      return head + '  +' + inc + (e.l.note ? ' · ' + U.escapeHtml(e.l.note) : '');
    }
    let showHidden = false; // 五期：隐藏条目默认不显示（数据保留），可展开找回
    function rowsHTML() {
      const all = mergedRows();
      const vis = showHidden ? all : all.filter(function (e) { return !e.l.hidden; });
      if (!vis.length) return '<p class="muted small">暂无轨迹记录</p>';
      return vis.map(function (e) {
        const fromKid = e.gid !== g.id;
        return '<div class="tm-row' + (e.l.hidden ? ' wcat-hidden' : '') + '">' +
          '<span class="flex1">' + logRowText(e) +
          (fromKid ? ' <span class="muted small">· ' + U.escapeHtml(e.gtitle) + '</span>' : '') + '</span>' +
          (e.l.hidden ? '<span class="tag">已隐藏</span>' : '') +
          '<button type="button" class="btn btn-ghost btn-sm" data-lg-toggle="' + U.escapeHtml(e.gid + ':' + e.idx) + '">' + (e.l.hidden ? '显示' : '隐藏') + '</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-lg-del="' + U.escapeHtml(e.gid + ':' + e.idx) + '">删除</button>' +
          '</div>';
      }).join('');
    }
    const overview =
      '<div class="detail-sub">概览</div>' +
      '<div class="st-item" style="flex-wrap:wrap;gap:8px 16px">' +
      '<span>进度 <strong>' + U.escapeHtml(p.text) + '</strong>' + (kids.length && p.base > 0 ? '（基值 ' + p.base + '）' : '') + '</span>' +
      (catName ? '<span class="tag">' + U.escapeHtml(catName) + '</span>' : '<span class="muted small">未分类</span>') +
      (hab ? '<span class="tag">' + UI.icon('flame', 11) + ' ' + U.escapeHtml(hab.name) + '</span>' : '') +
      (g.deadline ? '<span class="muted small">截止 ' + U.escapeHtml(g.deadline) + '</span>' : '') +
      '<span class="muted small">创建于 ' + (g.createdAt ? U.escapeHtml(fmtTs(g.createdAt)) : '—') + '</span>' +
      (parent ? '<button type="button" class="tag tag-link" data-d-goto="' + U.escapeHtml(parent.id) + '">↑ ' + U.escapeHtml(parent.title) + '</button>' : '') +
      '</div>' +
      (kids.length
        ? '<div class="pl-stages" style="margin:8px 0">' + kids.map(function (k) {
          const kp = M.planProgress(S.getDB(), k);
          return '<button type="button" class="pl-stage-chip' + (k.status === 'done' ? ' done' : '') + '" data-d-goto="' + U.escapeHtml(k.id) + '">' +
            '<span class="pl-stage-k">' + U.escapeHtml(U.periodShort(k.period, k.periodKey)) + '</span>' +
            '<span class="pl-stage-bar"><span class="pl-stage-fill" style="width:' + Math.max(0, Math.min(100, kp.pct)) + '%"></span></span>' +
            '<span class="pl-stage-pct">' + Math.round(kp.pct) + '%</span></button>';
        }).join('') + '</div>'
        : '');
    UI.modal({
      title: g.title, width: 640,
      bodyHTML: overview +
        '<div class="detail-sub">进度轨迹</div>' +
        '<div id="lg-list">' + rowsHTML() + '</div>' +
        '<div style="margin-top:6px"><button type="button" class="btn btn-ghost btn-sm" id="lg-show-hidden" hidden>显示已隐藏</button></div>',
      footerHTML: '<button type="button" class="btn btn-ghost btn-sm" id="d-del" style="color:#c62828">删除目标</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" id="d-split">阶段</button>' +
        '<div class="flex1"></div>' +
        (done
          ? '<button type="button" class="btn btn-ghost" id="d-reopen">撤销完成</button>'
          : '<button type="button" class="btn btn-primary" id="d-prog">' + (kids.length ? '调整基值' : '更新进度') + '</button>') +
        '<button type="button" class="btn btn-ghost" id="d-edit">编辑</button>' +
        '<button type="button" class="btn btn-primary" data-x="c">完成</button>',
      onMount: function (w, close) {
        const list = w.querySelector('#lg-list');
        const hidBtn = w.querySelector('#lg-show-hidden');
        function syncHiddenBtn() {
          const n = mergedRows().filter(function (e) { return e.l.hidden; }).length;
          if (!n) { hidBtn.hidden = true; return; }
          hidBtn.hidden = false;
          hidBtn.textContent = showHidden ? '收起已隐藏（' + n + '）' : '显示已隐藏（' + n + '）';
        }
        syncHiddenBtn();
        hidBtn.addEventListener('click', function () {
          showHidden = !showHidden;
          list.innerHTML = rowsHTML();
          syncHiddenBtn();
        });
        list.addEventListener('click', function (e) {
          const tg = e.target.closest('[data-lg-toggle]');
          const dl = e.target.closest('[data-lg-del]');
          // 复合键 "目标id:条目下标"（聚合清单含各阶段条目，操作回写各自目标）
          function resolveEntry(key) {
            const pos = String(key).lastIndexOf(':');
            const gid = String(key).slice(0, pos), i = Number(String(key).slice(pos + 1));
            const go = findGoal(gid); // 实时查库（savePlan 重建对象后旧引用会盖掉后台同步）
            return go && go.log[i] ? { goal: go, i: i } : null;
          }
          if (tg) {
            const e2 = resolveEntry(tg.getAttribute('data-lg-toggle'));
            if (e2) {
              e2.goal.log[e2.i].hidden = !e2.goal.log[e2.i].hidden;
              S.savePlan(e2.goal).then(function () { list.innerHTML = rowsHTML(); syncHiddenBtn(); }).catch(function (err) {
                UI.toast('保存失败：' + ((err && err.message) || err), 'error');
              });
            }
          } else if (dl) {
            const e2 = resolveEntry(dl.getAttribute('data-lg-del'));
            if (!e2) return;
            UI.confirmDialog('删除轨迹', '删除这条更新记录？目标进度不受影响').then(function (ok) {
              if (!ok) return;
              e2.goal.log.splice(e2.i, 1);
              S.savePlan(e2.goal).then(function () {
                list.innerHTML = rowsHTML();
                syncHiddenBtn();
                UI.toast('已删除', 'success');
              }).catch(function (err) { UI.toast('删除失败：' + ((err && err.message) || err), 'error'); });
            });
          }
        });
        // 详情内跳转：上级/阶段芯片
        w.addEventListener('click', function (e) {
          const j = e.target.closest('[data-d-goto]');
          if (j) {
            const kg = findGoal(j.getAttribute('data-d-goto'));
            if (kg) { close(); goto(kg.period, kg.periodKey); render(root); }
          }
        });
        const live = findGoal(g.id) || g;
        w.querySelector('#d-del').addEventListener('click', function () {
          UI.confirmDialog('删除目标', '删除「' + live.title + '」？其进度轨迹一并删除；若有子阶段则转为独立目标').then(function (ok) {
            if (!ok) return;
            S.removePlan(live.id).then(function () {
              close(); UI.toast('已删除', 'success'); render(root);
            }).catch(function (err) { UI.toast('删除失败：' + ((err && err.message) || err), 'error'); });
          });
        });
        w.querySelector('#d-split').addEventListener('click', function () {
          close();
          setTimeout(function () { openSplit(root, findGoal(live.id) || live); }, 80);
        });
        const prog = w.querySelector('#d-prog');
        if (prog) prog.addEventListener('click', function () {
          close();
          setTimeout(function () { openProgress(root, findGoal(live.id) || live); }, 80);
        });
        const re = w.querySelector('#d-reopen');
        if (re) re.addEventListener('click', function () {
          live.status = 'active'; live.doneAt = 0;
          S.savePlan(live).then(function () {
            close(); UI.toast('已撤销完成', 'success'); render(root);
          }).catch(function (err) { UI.toast('保存失败：' + ((err && err.message) || err), 'error'); });
        });
        w.querySelector('#d-edit').addEventListener('click', function () {
          close();
          setTimeout(function () { openEditor(root, findGoal(live.id) || live); }, 80);
        });
        w.querySelector('[data-x=c]').addEventListener('click', function () {
          close();
          setTimeout(function () { render(root); }, 60);
        });
      }
    });
  }

  /* 深链跳转（#21）：跳到目标所属周期档 + 期次（首页速览/卡片互跳共用）。
     三期：顺带清类别筛选——否则带着旧筛选进来目标可能不在屏上 */
  function goto(period, key) {
    if (period && PERIODS.some(function (p) { return p.id === period; })) viewPeriod = period;
    viewShift = 0;
    viewKeyOverride = key || '';
    viewCat = '';
  }

  return {
    render: render,
    resetState: resetState,
    goto: goto
  };
})();
