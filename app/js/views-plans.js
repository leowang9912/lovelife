/* views-plans.js — 人生计划（v1.3.0）：年/季/月/周/日目标 + 进度轨迹 + 打卡联动
   进度三模式：percent（百分比）/ manual（数值目标）/ checkin（打卡计数，绑定习惯自动累计）。
   设计语言与倒计时卡/统计页同源（白卡 + --line-soft + --shadow-card + --accent 环）。
   维护提示（改前先读）：
   ① 会话态 viewPeriod/viewShift/viewKeyOverride/curKey 决定「看哪一期」，深链统一走 goto()；
   ② render() 全量重建 DOM 后 bind() 逐控件重绑，任何数据变更都靠 render(root) 收口，别打 DOM 补丁；
   ③ 打卡只写习惯（doCheckin → storage.syncPlanLogs 引擎统一记轨迹/自动完成），计划页绝不自写轨迹防双写。 */
window.PlansView = (function () {
  const U = window.Utils;
  const S = window.Storage;
  const M = window.Models;
  const UI = window.UI;

  const PERIODS = [
    { id: 'year', label: '年' }, { id: 'quarter', label: '季' }, { id: 'month', label: '月' },
    { id: 'week', label: '周' }, { id: 'day', label: '日' }
  ];
  /* 会话态：当前周期档 + 期次偏移（0=本期，±1=上/下一期……）+ 深链键覆写 + 类别筛选 + 排序 */
  let viewPeriod = 'month';
  let viewShift = 0;
  let viewKeyOverride = '';
  let viewCat = '';
  let viewSort = 'cat'; // v1.3.1：cat=分类分组（默认）/ pct=进度 / name=名称

  function resetState() { viewPeriod = 'month'; viewShift = 0; viewKeyOverride = ''; viewCat = ''; viewSort = 'cat'; }

  /* 当前期次键：viewKeyOverride（深链覆写）优先，否则 = 基准键按 viewShift 逐格偏移。
     三条不变式（改它注意）：goto() 写覆写并清 viewCat；手动切周期/翻页清覆写（bind 内）；
     「回到本期」按钮显隐也依赖本键是否等于基准键。 */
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
     周期徽章移除（右上期次已有）；截止日短式；阶段条短标签+迷你进度条；删除/阶段收进编辑器
     渲染要点（改它注意）：
     - 阶段 chips 只显顶层（planTopStages），超 MAX_CHIPS=6 折叠「+N」收进「阶段管理」；pl-item 清单同理 MAX_ITEMS=5
     - 主操作三态：done=撤销完成 / checkin=打卡（非本期窗口改「补充/修正」防记错期）/ checklist=无按钮（点清单项即更新）
     - 完成态 done 只看 status（撤销完成才有效）；「今日已打卡」只封顶 check 型，计次型一天可累加 */
  /* 阶段 chip（v1.3.2 抽公用）：短标签 + 窗口实际/计划迷你条；点按跳到该阶段窗口。
     层级过滤在调用方：母卡传 planTopStages（顶层）、阶段卡传 planSubStages（子级）——
     别在本函数里再按 parentStageId 过滤，否则嵌套 chips 会串层 */
  function stageChipHTML(db, goal, k) {
    const kp = M.planStageProgress(db, goal, k);
    return '<button type="button" class="pl-stage-chip' + (kp.target > 0 && kp.actual >= kp.target ? ' done' : '') + '" data-st-jump="' + U.escapeHtml(k.id) + '" title="' + U.escapeHtml((k.title || U.periodShort(k.period, k.periodKey)) + ' · ' + kp.text) + '">' +
      '<span class="pl-stage-k">' + U.escapeHtml(U.periodShort(k.period, k.periodKey)) + '</span>' +
      '<span class="pl-stage-bar"><span class="pl-stage-fill" style="width:' + Math.max(0, Math.min(100, kp.pct)) + '%"></span></span>' +
      '<span class="pl-stage-pct">' + Math.round(kp.pct) + '%</span></button>';
  }

  function goalCardHTML(db, g, p) {
    p = p || M.planProgress(db, g);
    const done = g.status === 'done'; // v1.3.0 修复：完成态只看 status（撤销完成才有效）
    const hab = g.habitId ? habitOf(db, g.habitId) : null;
    const habMissing = g.mode === 'checkin' && g.habitId && !hab;
    // 「今日已打卡」只封顶 check 型（再点=toggle 翻转）；计次型一天可多次累加（帮助文案承诺）
    const doneToday = g.mode === 'checkin' && hab && hab.type !== 'count' && habitDoneToday(db, hab);
    const r = U.periodRange(g.period, g.periodKey);
    // 期末判定按日期零点对零点（daysBetween(now, 期末零点) 会把最后一天算成已过期——修 #1）
    const today = U.todayStr();
    const inRange = !!(r && r.start && r.end && today >= U.todayStr(r.start) && today <= U.todayStr(r.end));
    const over = !done && r && r.end && U.daysBetween(U.parseDate(today), r.end) < 0;
    const stages = M.planTopStages(db, g.id); // v1.3.1：观察视图阶段；v1.3.2 只显顶层（子阶段收进阶段卡）
    const parent = g.parentId ? M.planParent(db, g) : null;
    const catName = catNameOf(db, g.catId);
    const statusTag = done
      ? '<span class="tag tag-ok">已完成</span>'
      : g.status === 'abandoned'
        ? '<span class="tag">已搁置</span>'
        : over ? '<span class="tag tag-warn">已过期</span>' : '';
    const habBadge = g.mode === 'checkin'
      ? (habMissing
        ? '<span class="tag tag-warn" title="关联习惯已删除，进度冻结，可编辑改绑">习惯已删除</span>'
        : '<span class="tag">' + UI.icon('flame', 11) + ' ' + U.escapeHtml(hab ? hab.name : '') + '</span>')
      : '';
    const catBadge = catName ? '<span class="tag">' + U.escapeHtml(catName) + '</span>' : '';
    // v1.3.1：上级只留图标钮（旧文字徽章信息冗余）——悬停见全名
    const parentBadge = parent
      ? '<button type="button" class="tag tag-link pl-up-ic" data-plan-goto="' + U.escapeHtml(parent.id) +
        '" title="回到母目标：' + U.escapeHtml(parent.title) + '" aria-label="回到母目标">' + UI.icon('corner-up-left', 12) + '</button>'
      : '';
    // 阶段观察条（v1.3.1）：短标签 + 窗口实际/计划迷你条；点按跳到该阶段窗口
    const MAX_CHIPS = 6;
    const stageStrip = stages.length
      ? '<div class="pl-stages">' + stages.slice(0, MAX_CHIPS).map(function (k) {
        return stageChipHTML(db, g, k);
      }).join('') +
      (stages.length > MAX_CHIPS ? '<span class="pl-stage-chip more" title="其余阶段见「阶段管理」">+' + (stages.length - MAX_CHIPS) + '</span>' : '') +
      '</div>'
      : '';
    // 逐项打卡清单（v1.3.2）：外显卡片、点子项切换完成（完成项划掉），勾选派生进度
    const items = (g.mode === 'checklist' && Array.isArray(g.items)) ? g.items : [];
    const MAX_ITEMS = 5;
    const itemStrip = items.length
      ? '<div class="pl-items">' + items.slice(0, MAX_ITEMS).map(function (it) {
        return '<button type="button" class="pl-item' + (it.done ? ' done' : '') + '" data-item-toggle="' + U.escapeHtml(it.id) + '" data-item-goal="' + U.escapeHtml(g.id) + '" title="' + (it.done ? '点击取消完成' : '点击标记完成') + '">' +
          '<span class="pl-item-box">' + (it.done ? '☑' : '☐') + '</span>' +
          '<span class="pl-item-name">' + U.escapeHtml(it.text) + '</span></button>';
      }).join('') +
      (items.length > MAX_ITEMS ? '<span class="pl-item more" title="其余清单项见目标详情">+' + (items.length - MAX_ITEMS) + '</span>' : '') +
      '</div>'
      : '';
    // 基值明示：打卡型 current=基值+打卡数，基值>0 时标注
    const baseNote = g.mode === 'checkin' && p.base > 0
      ? '<span class="muted small">（基值 ' + p.base + '）</span>'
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
        : (g.mode === 'checkin' && hab && !habMissing
          ? (!inRange
            // 非本期（翻看上/下一期）：打卡不进本期窗口（修 #3），主操作换成补充/修正
            ? '<button type="button" class="btn btn-primary btn-sm" data-plan-prog="' + U.escapeHtml(g.id) + '">补充/修正</button>'
            : (doneToday
              ? '<button type="button" class="btn btn-ghost btn-sm" disabled>今日已打卡 ✓</button>'
              : '<button type="button" class="btn btn-primary btn-sm" data-plan-checkin="' + U.escapeHtml(g.id) + '">' +
              (hab.type === 'count' ? '去打卡 +1' : '去打卡') + '</button>'))
          : (g.mode === 'checklist'
            // 逐项打卡（v1.3.2）：点清单项即更新，不需要「更新进度」钮
            ? ''
            : '<button type="button" class="btn btn-primary btn-sm" data-plan-prog="' + U.escapeHtml(g.id) + '">更新进度</button>'))) +
      // 七期：编辑改铅笔图标（文字标签见 title/aria-label）
      '<button type="button" class="btn btn-ghost btn-sm pl-edit-ic" data-plan-edit="' + U.escapeHtml(g.id) +
      '" title="编辑" aria-label="编辑">' + UI.icon('pencil', 14) + '</button>' +
      '</div></div>' +
      '<div class="pl-title" title="' + U.escapeHtml(g.title) + '">' + U.escapeHtml(g.title) + '</div>' +
      '<div class="pl-sub">' + U.escapeHtml(p.text) + baseNote + '</div>' +
      stageStrip +
      itemStrip +
      '</div></div></div>';
  }

  /* 阶段观察卡（v1.3.1）：时间窗视图——更新=往母目标记一条带窗口时间的轨迹
     v1.3.2：卡上外显子阶段 chips + 「拆分」入口（嵌套拆分逐级收纳）
     子 chips 来自 planSubStages（本阶段下一级），同样 MAX_CHIPS=6 折叠；
     窗口完成判定 = target>0 且 actual>=target（与 planDone 同语义，只是作用在窗口观察值上） */
  function stageCardHTML(db, s, goal) {
    const kp = M.planStageProgress(db, goal, s);
    const done = kp.target > 0 && kp.actual >= kp.target;
    const label = s.title || U.periodShort(s.period, s.periodKey);
    const catName = catNameOf(db, goal.catId);
    const subs = M.planSubStages(db, s.id);
    const MAX_CHIPS = 6;
    const subStrip = subs.length
      ? '<div class="pl-stages">' + subs.slice(0, MAX_CHIPS).map(function (k) {
        return stageChipHTML(db, goal, k);
      }).join('') +
      (subs.length > MAX_CHIPS ? '<span class="pl-stage-chip more" title="其余子阶段见「拆分」管理">+' + (subs.length - MAX_CHIPS) + '</span>' : '') +
      '</div>'
      : '';
    return '<div class="pl-card' + (done ? ' done' : '') + '" data-stage="' + U.escapeHtml(s.id) + '">' +
      '<div class="pl-card-main">' +
      '<div class="pl-ring-wrap">' + ringSVG(kp.pct, done) + '</div>' +
      '<div class="pl-info">' +
      '<div class="pl-tags-row">' +
      // v1.3.2 试用修正：阶段卡不显分类徽章与期次蓝框（标题/右上角已能区分），只留回母目标图标
      '<div class="pl-tags">' +
      '<button type="button" class="tag tag-link pl-up-ic" data-plan-goto="' + U.escapeHtml(goal.id) +
      '" title="回到母目标：' + U.escapeHtml(goal.title) + '" aria-label="回到母目标">' + UI.icon('corner-up-left', 12) + '</button>' +
      '</div>' +
      '<div class="pl-actions">' +
      '<button type="button" class="btn btn-ghost btn-sm" data-st-split="' + U.escapeHtml(s.id) + '" title="把本阶段继续拆到更低阶段">拆分</button>' +
      '<button type="button" class="btn btn-primary btn-sm" data-st-prog="' + U.escapeHtml(s.id) + '">更新进度</button>' +
      '<button type="button" class="btn btn-ghost btn-sm pl-edit-ic" data-st-edit="' + U.escapeHtml(s.id) +
      '" title="编辑阶段" aria-label="编辑阶段">' + UI.icon('pencil', 14) + '</button>' +
      '</div></div>' +
      '<div class="pl-title" title="' + U.escapeHtml(label + '（' + goal.title + '）') + '">' + U.escapeHtml(label) + '</div>' +
      '<div class="pl-sub">' + U.escapeHtml(kp.text) + '<span class="muted small"> · ' + U.escapeHtml(goal.title) + '</span></div>' +
      subStrip +
      '</div></div></div>';
  }

  /* 本期总览 KPI：进行中数 / 平均完成度（只算 active，除零已挡）/ 已完成数 / 本期剩余天数
     （零点对零点口径；未来期次显「未开始」，防剩余天数误导） */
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

  /* 主渲染管线（一切就地刷新的收口）：
     ensureHabitSeeds 播种 → reconcilePlans 状态自愈（撤销打卡/进度回落后 done→active）→
     过滤本期目标 + 窗口命中当前 key 的阶段卡 → 一次算完 pmap（排序/总览/卡片共用，#25）→
     排序（cat/pct/name）→ 组装空态/平铺混排/分类分组 → bind。
     改它注意：数据变更后必须 render(root) 全量重建，不要在旧节点上做补丁式修改。 */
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
    // v1.3.1：阶段观察卡并入本期（窗口命中当前期次的 stage 视图）
    const stageCards = [];
    (((db.plans || {}).stages) || []).forEach(function (s) {
      if (!s || s.period !== viewPeriod || s.periodKey !== key) return;
      const goal = goals.filter(function (g) { return g.id === s.goalId; })[0] ||
        (((db.plans || {}).goals) || []).filter(function (g) { return g.id === s.goalId; })[0];
      if (!goal || (viewCat && goal.catId !== viewCat)) return;
      stageCards.push({ s: s, goal: goal });
    });
    // 排序（v1.3.1）：分类分组（默认）/ 进度 / 名称
    const rank = { active: 0, done: 1, abandoned: 2 };
    const byPct = function (a, b) { return ((pmap[b.id] || {}).pct || 0) - ((pmap[a.id] || {}).pct || 0); }; // goal 对象无 pct，须走 pmap
    if (viewSort === 'pct') {
      goals.sort(byPct);
      stageCards.sort(function (a, b) {
        return M.planStageProgress(db, b.goal, b.s).pct - M.planStageProgress(db, a.goal, a.s).pct;
      });
    } else if (viewSort === 'name') {
      goals.sort(function (a, b) { return String(a.title || '').localeCompare(String(b.title || ''), 'zh'); });
      stageCards.sort(function (a, b) {
        return String(a.s.title || a.goal.title || '').localeCompare(String(b.s.title || b.goal.title || ''), 'zh');
      });
    } else {
      // 分类分组（默认）：组内进行中在前（截止近→进度高），已完成/已搁置沉底
      goals.sort(function (a, b) {
        const ra = rank[a.status], rb = rank[b.status];
        if (ra !== rb) return ra - rb;
        const ka = String(a.deadline || '9999-99-99'), kb = String(b.deadline || '9999-99-99');
        if (ka !== kb) return ka < kb ? -1 : 1;
        return pmap[b.id].pct - pmap[a.id].pct;
      });
    }
    const goalCardOf = function (g) { return goalCardHTML(db, g, pmap[g.id]); };
    const stageCardOf = function (sc) { return stageCardHTML(db, sc.s, sc.goal); };
    let body;
    if (!goals.length && !stageCards.length) {
      body = '<div class="empty-state empty-card"><div class="empty-icon">' + UI.icon('target', 48) + '</div>' +
        (viewCat
          ? '<p>「' + U.escapeHtml(catNameOf(db, viewCat) || '该类别') + '」下本期暂无目标</p>'
          : '<p>本期还没有目标——为' + U.periodLabel(viewPeriod, key) + '定一个小目标吧</p>') +
        '<button class="btn btn-primary" id="pl-empty-add">＋ 添加目标</button></div>';
    } else if (viewSort !== 'cat') {
      // 进度/名称：目标+阶段卡平铺混排（各按自身键已排好）
      const flat = [];
      goals.forEach(function (g) { flat.push({ k: viewSort === 'pct' ? pmap[g.id].pct : String(g.title || ''), html: goalCardOf(g) }); });
      stageCards.forEach(function (sc) {
        const kp = M.planStageProgress(db, sc.goal, sc.s);
        flat.push({ k: viewSort === 'pct' ? kp.pct : String(sc.s.title || sc.goal.title || ''), html: stageCardOf(sc) });
      });
      if (viewSort === 'pct') flat.sort(function (a, b) { return b.k - a.k; });
      else flat.sort(function (a, b) { return String(a.k).localeCompare(String(b.k), 'zh'); });
      body = '<div class="pl-group"><div class="pl-grid">' + flat.map(function (f) { return f.html; }).join('') + '</div></div>';
    } else {
      // 分类分组（默认）：cats 顺序 + 未分类残尾；orphan catId 归未分类
      const catIds = (((db.plans || {}).cats) || []).map(function (c) { return c.id; });
      const inCat = function (cid, catOf) {
        return goals.filter(function (g) { return g.catId === cid; }).map(goalCardOf)
          .concat(stageCards.filter(function (sc) { return sc.goal.catId === cid; }).map(stageCardOf));
      };
      const groups = catIds.map(function (cid) {
        return { label: catNameOf(db, cid) || '未分类', list: inCat(cid) };
      });
      const orphan = goals.filter(function (g) { return g.catId && catIds.indexOf(g.catId) < 0; }).map(goalCardOf)
        .concat(stageCards.filter(function (sc) { return sc.goal.catId && catIds.indexOf(sc.goal.catId) < 0; }).map(stageCardOf));
      const noCat = goals.filter(function (g) { return !g.catId; }).map(goalCardOf)
        .concat(stageCards.filter(function (sc) { return !sc.goal.catId; }).map(stageCardOf));
      if (orphan.length || noCat.length) groups.push({ label: '未分类', list: noCat.concat(orphan) });
      body = groups.filter(function (gr) { return gr.list.length; }).map(function (gr) {
        return '<div class="pl-group">' +
          '<div class="muted small" style="margin:14px 0 8px">' + U.escapeHtml(gr.label) + ' · ' + gr.list.length + '</div>' +
          '<div class="pl-grid">' + gr.list.join('') + '</div>' +
          '</div>';
      }).join('');
    }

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
      '<select id="pl-sort" class="pl-cat-filter" title="排序方式">' +
      '<option value="cat"' + (viewSort === 'cat' ? ' selected' : '') + '>分类排序</option>' +
      '<option value="pct"' + (viewSort === 'pct' ? ' selected' : '') + '>按进度</option>' +
      '<option value="name"' + (viewSort === 'name' ? ' selected' : '') + '>按名称</option>' +
      '</select>' +
      '<span class="flex1"></span>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-plan-nav="-1">' + UI.icon('chevron-left', 14) + ' 上一期</button>' +
      '<strong class="pl-key">' + U.escapeHtml(U.periodLabel(viewPeriod, key)) + '</strong>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-plan-nav="1">下一期 ' + UI.icon('chevron-right', 14) + '</button>' +
      // v1.3.1 试用修正：深链/偏移恰好落在本期时不再显示「回到本期」（点了无视觉变化易困惑）
      ((viewShift || viewKeyOverride) && key !== U.periodKeyOf(viewPeriod) ? '<button type="button" class="btn btn-ghost btn-sm" data-plan-nav="0">回到本期</button>' : '') +
      '</div>' +
      overviewHTML(db, goals, key, pmap) +
      body;

    bind(main);
  }

  /* ---------- 交互 ----------
     bind(root)：render 重建 DOM 后逐控件重绑（旧节点随 innerHTML 回收，不会重复触发）。
     卡片级点击穿透规则：e.target.closest('button, a, input, select, label') 命中即跳过，
     保证按钮/链接不冒泡成「打开详情」。新增交互优先挂 data-* 属性、在这里集中绑定。 */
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
    // v1.3.1：排序切换（分类/进度/名称）
    const sortSel = root.querySelector('#pl-sort');
    if (sortSel) sortSel.addEventListener('change', function () {
      viewSort = sortSel.value || 'cat';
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

    // v1.3.1 阶段观察卡：点卡开母目标详情；按钮=更新进度/编辑阶段/跳窗口
    root.querySelectorAll('[data-stage]').forEach(function (card) {
      card.addEventListener('click', function (e) {
        if (e.target.closest('button, a, input, select, label')) return;
        const s = findStage(card.getAttribute('data-stage'));
        const g = s && findGoal(s.goalId);
        if (g) openGoalDetail(root, g);
      });
    });
    root.querySelectorAll('[data-st-prog]').forEach(function (b) {
      b.addEventListener('click', function () {
        const s = findStage(b.getAttribute('data-st-prog'));
        const g = s && findGoal(s.goalId);
        if (s && g) openStageProgress(root, s, g);
      });
    });
    root.querySelectorAll('[data-st-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        const s = findStage(b.getAttribute('data-st-edit'));
        if (s) openStageEdit(root, s);
      });
    });
    // v1.3.2 嵌套拆分：阶段卡「拆分」→ 在该阶段窗内拆子阶段
    root.querySelectorAll('[data-st-split]').forEach(function (b) {
      b.addEventListener('click', function () {
        const s = findStage(b.getAttribute('data-st-split'));
        const g = s && findGoal(s.goalId);
        if (s && g) openSplit(root, g, s);
      });
    });
    // v1.3.2 逐项打卡：点清单项切换完成（划掉/回退），勾选派生进度、全勾自动完成
    root.querySelectorAll('[data-item-toggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        const g = findGoal(b.getAttribute('data-item-goal'));
        const iid = b.getAttribute('data-item-toggle');
        if (!g) return;
        const items = (g.items || []).map(function (x) {
          return x.id === iid ? Object.assign({}, x, { done: !x.done }) : x;
        });
        const rec = Object.assign({}, g, { items: items, updatedAt: Date.now() });
        const p = M.planProgress(S.getDB(), rec);
        if (M.planDone(p)) {
          if (rec.status === 'active') { rec.status = 'done'; rec.doneAt = Date.now(); } // 全勾自动完成
        } else if (rec.status === 'done' && rec.doneAt) {
          rec.status = 'active'; rec.doneAt = 0; // 取消勾选回退自动完成（手动完成不动）
        }
        S.savePlan(rec).then(function () { render(root); });
      });
    });
    // 阶段 chip 跳窗口（母卡/阶段卡/拆分管理的短标签钮共用）：goto 到该阶段的期次再渲染
    root.querySelectorAll('[data-st-jump]').forEach(function (b) {
      b.addEventListener('click', function () {
        const s = findStage(b.getAttribute('data-st-jump'));
        if (s) { goto(s.period, s.periodKey); render(root); }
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

  /* 按 id 反查目标/阶段——始终实时读 S.getDB()，弹窗开着时被后台同步改过也不会拿到陈旧对象 */
  function findGoal(id) {
    return (((S.getDB().plans || {}).goals) || []).filter(function (g) { return g.id === id; })[0] || null;
  }
  function findStage(id) {
    return (((S.getDB().plans || {}).stages) || []).filter(function (s) { return s && s.id === id; })[0] || null;
  }

  /* 一键打卡（二期薄壳）：只调习惯写入——轨迹/自动完成由 storage.syncPlanLogs 统一同步
     （任何入口打卡都走同一引擎，计划页不再自写轨迹防双写）。
     改它注意：checkinBusy 按目标 id 防重入（请求飞行中忽略连点，防 toggle 翻转/陈旧覆盖）；
     窗口外 / 习惯已删 / 今日已打（check 型）都在此兜底拦截；计次型走 setHabitCount 累加可多次。 */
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
     reconcilePlans 只回退带 doneAt 的目标——手动「已完成」（可低于目标）不被自动翻回。
     手选状态优先：仅当用户没手动改过状态（statusPicked=false）才跑本钩子，
     手选「进行中」保存后不会被立刻翻回 done（openEditor 保存分支的前置条件） */
  function maybeAutoDone(rec, p) {
    const done = M.planDone(p);
    if (done && rec.status === 'active') {
      rec.status = 'done';
      rec.doneAt = Date.now();
    }
    return done;
  }

  /* ---------- 新建/编辑目标 ----------
     四模式（percent/manual/checkin/checklist）字段面板随模式重绘（paintRows），保存分支互斥收口。
     改它注意：
     - 清单草稿 itemsDraft 跨模式切换保留，仅 checklist 分支收口入库；切走即丢弃（rec.items 清空）
     - 幽灵习惯（#8）：绑定 def 缺失时补占位 option，保存回退保留原 habitId——别改成强制清空，会卡住普通编辑
     - 保存分支各模式互斥清零他模式字段（progress/target/current/unit/items），防旧模式字段串味
     - 打卡型 current=手动基值（与打卡叠加）；unit 默认「次」可自定义（v1.3.2 打卡单位）
     - doneAt 状态机（#2/#10）：手选「已完成」不带标记；状态离开 done 清标记；仅状态未手动改过才跑 maybeAutoDone */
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
    // 五期轨迹：只记增加「时间 +增量」；v1.3.1 内容全在母目标，轨迹=自身 log；
    // planDescendants 兼容未迁移旧数据；头部 flex 布局（修标题/按钮重叠）
    const mergedLog = [];
    [t].concat(M.planDescendants(db, t)).forEach(function (x) {
      (x.log || []).forEach(function (l) {
        if (!l.hidden) mergedLog.push({ l: l, gid: x.id, gtitle: x.title });
      });
    });
    mergedLog.sort(function (a, b) { return String(b.l.t) > String(a.l.t) ? 1 : (String(b.l.t) < String(a.l.t) ? -1 : 0); });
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
          ? '<div class="f-full muted small">所属上级：' + U.escapeHtml((M.planParent(db, t) || {}).title || '（已删除）') + '</div>'
          : '') +
        '<label class="f-full"><span class="f-label">进度方式</span><select id="pl-mode">' +
        '<option value="percent"' + (t.mode === 'percent' ? ' selected' : '') + '>百分比（手动更新）</option>' +
        '<option value="manual"' + (t.mode === 'manual' ? ' selected' : '') + '>数值目标（如 8/20 本）</option>' +
        '<option value="checkin"' + (t.mode === 'checkin' ? ' selected' : '') + '>打卡计数（绑定习惯自动累计）</option>' +
        '<option value="checklist"' + (t.mode === 'checklist' ? ' selected' : '') + '>逐项打卡（清单核对）</option>' +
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
        '<button type="button" class="btn btn-ghost" id="pl-save-split">保存并拆分</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        const modeSel = w.querySelector('#pl-mode');
        const rowsBox = w.querySelector('#pl-mode-rows');
        // v1.3.2 逐项打卡：清单草稿（跨模式切换保留，保存时收口归一）
        let itemsDraft = ((t.items || []).map(function (x) { return Object.assign({}, x); }));
        function itemRowsHTML() {
          return itemsDraft.map(function (x, i) {
            return '<div class="tm-row">' +
              '<input class="tm-name" data-item-text="' + i + '" value="' + U.escapeHtml(x.text) + '" placeholder="如：读完第一章">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-item-move="up:' + i + '" title="上移">↑</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-item-move="down:' + i + '" title="下移">↓</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-item-del="' + i + '" title="删除该项">删除</button>' +
              '</div>';
          }).join('');
        }
        function paintRows() {
          const mode = modeSel.value;
          // v1.3.1：内容只存母目标——目标值/当前值恒可编辑（阶段只是观察窗，不派生）
          if (mode === 'percent') {
            rowsBox.innerHTML =
              '<label><span class="f-label">初始进度 %（可超 100）</span><input type="number" id="pl-progress" min="0" value="' + (Number(t.progress) || 0) + '"></label>';
          } else if (mode === 'manual') {
            rowsBox.innerHTML =
              '<label><span class="f-label">目标值 <span class="req-star">*</span></span><input type="number" id="pl-target" min="0" value="' + (t.target || '') + '" placeholder="如 20"></label>' +
              '<label><span class="f-label">单位</span><input id="pl-unit" value="' + U.escapeHtml(t.unit) + '" placeholder="本 / km / 顿"></label>' +
              '<label><span class="f-label">当前值</span><input type="number" id="pl-current" min="0" value="' + (t.current || 0) + '"></label>';
          } else if (mode === 'checklist') {
            // v1.3.2 逐项打卡：清单项可增删改排序，完成项在卡片/详情划掉
            rowsBox.innerHTML =
              '<div class="f-full"><span class="f-label">清单项（逐项确认完成）</span><div id="pl-items">' + itemRowsHTML() + '</div>' +
              '<button type="button" class="btn btn-ghost btn-sm" id="pl-item-add">＋ 添加一项</button></div>' +
              '<p class="muted small f-full">进度 = 已完成项 / 总项数；全部完成自动标记达成。点击卡片上的清单项即可勾选。</p>';
          } else {
            rowsBox.innerHTML = '<label><span class="f-label">关联习惯 <span class="req-star">*</span></span><select id="pl-habit">' +
              '<option value="">请选择习惯</option>' +
              (ghostHabit ? '<option value="' + U.escapeHtml(ghostHabit.id) + '" selected>' + U.escapeHtml(ghostHabit.name) + '</option>' : '') +
              habits.map(function (h) {
                return '<option value="' + U.escapeHtml(h.id) + '"' + (t.habitId === h.id ? ' selected' : '') + '>' + U.escapeHtml(h.name) + '</option>';
              }).join('') + '</select></label>' +
              '<label><span class="f-label">目标次数 <span class="req-star">*</span></span><input type="number" id="pl-target" min="1" value="' + (t.target || '') + '" placeholder="如 20"></label>' +
              '<label><span class="f-label">单位</span><input id="pl-unit" value="' + U.escapeHtml(t.unit || '次') + '" placeholder="次 / 个 / 天"></label>' +
              '<label><span class="f-label">手动补充基值（选填，与打卡叠加）</span><input type="number" id="pl-base" min="0" value="' + (t.current || 0) + '"></label>' +
              '<p class="muted small f-full">进度 = 基值 + 本期内该习惯打卡数自动累计（打卡型按天、计次型按次）。</p>';
          }
        }
        paintRows();
        modeSel.addEventListener('change', paintRows);
        // 清单行编辑委托（v1.3.2）：改文本/增删/排序即时归草稿
        rowsBox.addEventListener('input', function (e) {
          const ti = e.target.closest('[data-item-text]');
          if (!ti) return;
          const i = Number(ti.getAttribute('data-item-text'));
          if (itemsDraft[i]) itemsDraft[i].text = ti.value;
        });
        rowsBox.addEventListener('click', function (e) {
          const t2 = e.target;
          if (t2.closest('#pl-item-add')) {
            itemsDraft.push({ id: U.uid(), text: '', done: false });
            const box = w.querySelector('#pl-items');
            if (box) {
              box.innerHTML = itemRowsHTML();
              const inputs = box.querySelectorAll('[data-item-text]');
              if (inputs.length) inputs[inputs.length - 1].focus();
            }
            return;
          }
          const mv = t2.closest('[data-item-move]');
          if (mv) {
            const parts = mv.getAttribute('data-item-move').split(':');
            const i = Number(parts[1]), j = i + (parts[0] === 'up' ? -1 : 1);
            if (j >= 0 && j < itemsDraft.length) {
              const tmp = itemsDraft[i]; itemsDraft[i] = itemsDraft[j]; itemsDraft[j] = tmp;
              const box = w.querySelector('#pl-items');
              if (box) box.innerHTML = itemRowsHTML();
            }
            return;
          }
          const del = t2.closest('[data-item-del]');
          if (del) {
            itemsDraft.splice(Number(del.getAttribute('data-item-del')), 1);
            const box = w.querySelector('#pl-items');
            if (box) box.innerHTML = itemRowsHTML();
          }
        });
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
        const logAllBtn = w.querySelector('#pl-log-all');
        if (logAllBtn) logAllBtn.addEventListener('click', function () {
          close();
          setTimeout(function () { openGoalDetail(root, findGoal(t.id) || t); }, 80); // 五期：详情弹窗（含完整轨迹）
        });
        // 保存并拆分（v1.3.1：创建阶段即可拆分）——同一保存链，成功后开阶段管理
        let afterSaveSplit = false;
        w.querySelector('#pl-save-split').addEventListener('click', function () {
          afterSaveSplit = true;
          w.querySelector('[data-x=s]').click();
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
          // 保存分支：按模式互斥清零他模式字段，校验失败 toast 后 return（rec 不落库）
          if (mode === 'percent') {
            rec.progress = Math.max(0, Number((w.querySelector('#pl-progress') || {}).value) || 0); // 只钳下限（二期）
            rec.target = 0; rec.current = 0; rec.unit = ''; // items 保留（模式互转不丢清单，v1.3.2 试用修正）
          } else if (mode === 'checklist') {
            // v1.3.2 逐项打卡：进度由清单派生（planProgress），不落 target/current
            rec.items = itemsDraft
              .filter(function (x) { return String(x.text || '').trim(); })
              .map(function (x) { return { id: x.id || U.uid(), text: String(x.text).trim(), done: !!x.done }; });
            if (!rec.items.length) { UI.toast('请至少添加一个清单项', 'error'); return; }
            rec.target = 0; rec.current = 0; rec.unit = ''; rec.progress = 0;
          } else {
            const tv = Number((w.querySelector('#pl-target') || {}).value) || 0;
            if (tv <= 0) { UI.toast('请填写目标值', 'error'); return; }
            rec.target = tv; // items 保留（模式互转不丢清单）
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
              rec.unit = (w.querySelector('#pl-unit') || {}).value.trim() || '次'; // v1.3.2 打卡单位可自定义（默认次）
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
            if (afterSaveSplit) {
              // 保存并拆分：直接进阶段管理（创建阶段即可拆分）
              setTimeout(function () { openSplit(root, findGoal(rec.id) || rec); }, 80);
            } else {
              render(root);
            }
          }).catch(function (e) { UI.loadingBtn(sBtn, false); UI.toast('保存失败：' + ((e && e.message) || e), 'error'); });
        });
      }
    });
  }

  /* ---------- 更新进度 ----------
     只记「增加」：净增量 inc>0 才写轨迹条目（减少/持平不留痕）；记录时间可改 = 补录。
     percent 改 progress；manual/checkin 改 current（checkin 的 current=手动基值，打卡数实时推导不落盘）。 */
  function openProgress(root, g) {
    const db = S.getDB();
    const p = M.planProgress(db, g);
    // v1.3.1：内容只存母目标——更新进度直接改目标值本身
    let rows = '';
    if (g.mode === 'percent') {
      rows = '<label><span class="f-label">进度 %（可超 100）</span><input type="number" id="pg-val" min="0" value="' + Math.round(p.pct) + '"></label>';
    } else if (g.mode === 'manual') {
      rows = '<label><span class="f-label">当前值（目标 ' + g.target + ' ' + U.escapeHtml(g.unit || '') + '）</span><input type="number" id="pg-val" min="0" value="' + p.current + '"></label>';
    } else {
      rows = '<p class="muted small">打卡目标进度由打卡自动累计（当前 ' + U.escapeHtml(p.text) + '，其中打卡 ' + p.habitCount + ' ' + U.escapeHtml(p.unit || '次') + '）。</p>' +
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

  /* ---------- 阶段进度（v1.3.1 观察视图）：更新=往母目标记一条带窗口时间的轨迹 ----------
     增量直接加在母目标 progress/current 上（阶段不持有内容，窗口只做汇总观察）；
     默认记录时间：在窗口内=当前时刻，否则窗口末日 12:00（补录合理默认） */
  function openStageProgress(root, s, g) {
    const db = S.getDB();
    const kp = M.planStageProgress(db, g, s);
    const r = U.periodRange(s.period, s.periodKey);
    // 默认记录时间：现在落在窗口内→当前时刻；否则窗口末日 12:00（补录合理默认）
    const today = U.todayStr();
    let defT = localNowInput();
    if (r) {
      const inWin = today >= U.todayStr(r.start) && today <= U.todayStr(r.end);
      if (!inWin) defT = U.todayStr(r.end) + 'T12:00';
    }
    const label = s.title || U.periodShort(s.period, s.periodKey);
    UI.modal({
      title: '更新进度 · ' + label, width: 420, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<p class="muted small f-full">窗口实际 ' + U.escapeHtml(kp.text) + '——记录一条<b>增量</b>并计入母目标「' + U.escapeHtml(g.title) + '」</p>' +
        '<label><span class="f-label">增量（&gt;0 记入轨迹）</span><input type="number" id="pg-val" min="0" step="any" value="1"></label>' +
        '<label><span class="f-label">记录时间（默认窗口内当前）</span><input type="datetime-local" id="pg-time" value="' + U.escapeHtml(defT) + '"></label>' +
        '<label class="f-full"><span class="f-label">备注（选填）</span><input id="pg-note" placeholder="如：本周读完第 3 本"></label></div>',
      footerHTML: '<div class="flex1"></div><button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        w.querySelector('[data-x=c]').addEventListener('click', close);
        w.querySelector('[data-x=s]').addEventListener('click', function () {
          const sBtn = this;
          if (sBtn.disabled) return; // 防重
          const v = Number(w.querySelector('#pg-val').value);
          if (isNaN(v) || v <= 0) { UI.toast('请输入大于 0 的增量', 'error'); return; }
          const tInp = (w.querySelector('#pg-time') || {}).value || '';
          const logT = tInp ? (tInp.length === 16 ? tInp + ':00' : tInp) : '';
          const note = w.querySelector('#pg-note').value.trim();
          const live = findGoal(g.id) || g;
          const rec = Object.assign({}, live);
          if (live.mode === 'percent') rec.progress = Math.max(0, (Number(live.progress) || 0) + v);
          else rec.current = (Number(live.current) || 0) + v;
          const np = M.planProgress(S.getDB(), rec);
          const done = maybeAutoDone(rec, np);
          rec.updatedAt = Date.now();
          UI.loadingBtn(sBtn, true);
          S.savePlan(rec, { t: logT, value: v, note: note, auto: false })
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

  /* ---------- 阶段编辑（v1.3.1）：标题/计划值 + 移除观察（内容不动） ----------
     移除=removeStage 级联删子阶段（v1.3.2 递归），弹窗文案「连同 N 个子阶段一并移除」就是这个级联 */
  function openStageEdit(root, s) {
    const db = S.getDB();
    const g = findGoal(s.goalId);
    const kp = M.planStageProgress(db, g || {}, s);
    const subN = M.planSubStages(db, s.id).length; // v1.3.2 嵌套：移除级联提示
    UI.modal({
      title: '编辑阶段 · ' + (s.title || U.periodShort(s.period, s.periodKey)), width: 420, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<p class="muted small f-full">窗口 ' + U.escapeHtml(U.periodLabel(s.period, s.periodKey)) + '，实际 ' + U.escapeHtml(kp.text) + '</p>' +
        '<label class="f-full"><span class="f-label">阶段名称</span><input id="st-title" value="' + U.escapeHtml(s.title || '') + '" placeholder="如：第一季度冲刺"></label>' +
        '<label><span class="f-label">计划值（观察用）</span><input type="number" id="st-target" min="0" step="any" value="' + (Number(s.target) || 0) + '"></label>' +
        '</div>' +
        '<p class="muted small" style="margin-top:8px">移除阶段只是取消观察窗口——进度与轨迹仍留在母目标' + (subN ? '；将连同 ' + subN + ' 个子阶段一并移除' : '') + '。</p>',
      footerHTML: '<button type="button" class="btn btn-ghost btn-sm" id="st-split-sub">拆分子阶段</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" id="st-del" style="color:#c62828">移除阶段</button>' +
        '<div class="flex1"></div><button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        w.querySelector('[data-x=c]').addEventListener('click', close);
        w.querySelector('#st-split-sub').addEventListener('click', function () {
          close();
          if (g) openSplit(root, g, s);
        });
        w.querySelector('#st-del').addEventListener('click', function () {
          UI.confirmDialog('移除阶段', '移除后该观察窗口消失，进度与轨迹仍保留在母目标' + (subN ? '；连同 ' + subN + ' 个子阶段一并移除' : '')).then(function (ok) {
            if (!ok) return;
            S.removeStage(s.id).then(function () {
              close();
              UI.toast('已移除阶段（内容保留在母目标）', 'success');
              render(root);
            }).catch(function (e) { UI.toast('移除失败：' + ((e && e.message) || e), 'error'); });
          });
        });
        w.querySelector('[data-x=s]').addEventListener('click', function () {
          const sBtn = this;
          if (sBtn.disabled) return;
          const rec = Object.assign({}, s, {
            title: w.querySelector('#st-title').value.trim(),
            target: Math.max(0, Number(w.querySelector('#st-target').value) || 0),
            updatedAt: Date.now()
          });
          UI.loadingBtn(sBtn, true);
          S.saveStage(rec).then(function () {
            close();
            UI.toast('阶段已保存', 'success');
            render(root);
          }).catch(function (e) { UI.loadingBtn(sBtn, false); UI.toast('保存失败：' + ((e && e.message) || e), 'error'); });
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

  /* ---------- 阶段管理（二期重排）：拆分（整数均分+继承打卡）+ 挂接 + 阶段清单（行内改） ----------
     openSplit 泛化（v1.3.2 嵌套拆分）——改它注意：
     - parentStage 缺省=目标级拆分（列顶层阶段 + 挂接候选）；给定=在该阶段窗内拆子阶段（层级收纳，无挂接区）
     - 多维拆分：层级勾选（data-st-level）→ 生成行（stageKeys 跳过已拆窗口防重复）→「创建阶段」按粗到细
       串行落库，新窗经 planNestStage 自动归级（同批季+月一起拆时，月自动挂到刚建的季下）
     - 防重复两道：生成时排除已存在窗口；创建前再用 exist 映射兜底一次
     - 级联语义：挂接=attachAsStage（内容并入母目标→转阶段→删原目标）；一键取消=cancelStages（只删视图，
       内容仍留母目标）；移除=removeStage（连同子阶段递归删）——三者都只动视图/归属，不丢进度与轨迹
     - 挂接候选过滤：排除自身、已挂者（id 已成阶段）、祖先（防环）、同窗目标 */
  const PERIOD_ORDER = ['year', 'quarter', 'month', 'week', 'day'];
  const PERIOD_NAME = { year: '年', quarter: '季', month: '月', week: '周', day: '日' };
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
  function openSplit(root, g, parentStage) {
    // v1.3.2 嵌套拆分：parentStage 给定时=在该阶段窗内拆子阶段（层级收纳），缺省=目标级拆分
    const db = S.getDB();
    const stages = parentStage ? M.planSubStages(db, parentStage.id) : M.planStages(db, g.id);
    const basePeriod = parentStage ? parentStage.period : g.period;
    const baseKey = parentStage ? parentStage.periodKey : g.periodKey;
    const baseTitle = parentStage ? (parentStage.title || U.periodShort(parentStage.period, parentStage.periodKey)) : g.title;
    const baseTarget = parentStage ? (Number(parentStage.target) || 0) : (Number(g.target) || 0);
    const lower = PERIOD_ORDER.slice(PERIOD_ORDER.indexOf(basePeriod) + 1);
    // 生成某低档期次在父窗口内的全部期次键（跳过已有阶段——防重复拆分）。
    // 注意：判界只挡 kr.start > r.end，首/末期次窗口可与父窗口部分重叠（如月拆周时跨月的周），
    // 观察值按各自窗口独立汇总，属既定语义
    function stageKeys(stagePeriod) {
      const r = U.periodRange(basePeriod, baseKey);
      if (!r) return [];
      const exist = {};
      M.planStages(db, g.id).forEach(function (s) { exist[s.period + '|' + s.periodKey] = true; });
      const keys = [];
      let k = U.periodKeyOf(stagePeriod, r.start);
      let guard = 0;
      while (guard++ < 80) {
        const kr = U.periodRange(stagePeriod, k);
        if (!kr || kr.start > r.end) break;
        if (!exist[stagePeriod + '|' + k]) keys.push(k);
        k = U.shiftPeriodKey(stagePeriod, k, 1);
      }
      return keys;
    }
    // v1.3.2 多维拆分：可多选层级一次生成（每层一组行，data-st-level 标记层级）
    function genRowsHTML(levels) {
      const groups = levels.map(function (lv) {
        const keys = stageKeys(lv);
        if (!keys.length) {
          return '<div class="st-group"><div class="muted small" style="margin-top:6px;font-weight:600">' +
            U.escapeHtml(PERIOD_NAME[lv]) + '度</div><p class="muted small">全部期次已拆分</p></div>';
        }
        const tvs = splitTargets(baseTarget, keys.length);
        return '<div class="st-group"><div class="muted small" style="margin-top:6px;font-weight:600">' +
          U.escapeHtml(PERIOD_NAME[lv]) + '度</div>' +
          '<div class="st-head muted small"><span>期次</span><span>阶段名称</span>' +
          '<span>计划值</span></div>' +
          keys.map(function (k, i) {
            return '<div class="tm-row st-row">' +
              '<span class="st-key">' + U.escapeHtml(U.periodShort(lv, k)) + '</span>' +
              '<input class="tm-name" data-st-title="' + U.escapeHtml(k) + '" data-st-level="' + lv + '" value="' + U.escapeHtml(baseTitle + ' · ' + U.periodShort(lv, k)) + '">' +
              '<input type="number" class="tm-name st-target" data-st-target="' + U.escapeHtml(lv + '|' + k) + '" value="' + tvs[i] + '" min="0">' +
              '</div>';
          }).join('') + '</div>';
      });
      if (!levels.length) return '<p class="muted small">请先勾选要拆分的层级</p>';
      return groups.join('');
    }
    // 挂接候选：排除自身、已挂者、祖先（防环）
    function isAncestorOf(a, b) {
      let w = b, guard = 0;
      while (w && w.parentId && guard++ < 50) {
        if (w.parentId === a.id) return true;
        w = findGoal(w.parentId);
      }
      return false;
    }
    const existStageGoal = {};
    stages.forEach(function (s) { existStageGoal[s.id] = true; });
    const cand = (((db.plans || {}).goals) || []).filter(function (x) {
      // 逐项打卡目标不参与挂接（清单项无窗口归属，挂接会吞掉清单）（v1.3.2 试用修正）
      return x.id !== g.id && x.mode !== 'checklist' && !existStageGoal[x.id] && !isAncestorOf(x, g) &&
        !stages.some(function (s) { return s.period === x.period && s.periodKey === x.periodKey; });
    });
    function stagesHTML() {
      if (!stages.length) return '';
      return '<h4 class="detail-sub">当前阶段（' + stages.length + '）</h4>' +
        '<div class="st-list">' + stages.map(function (k) {
          const kp = M.planStageProgress(db, g, k);
          return '<div class="st-item">' +
            '<button type="button" class="st-jump" data-st-jump="' + U.escapeHtml(k.id) + '" title="跳到该窗口">' +
            '<span class="pl-stage-k">' + U.escapeHtml(U.periodShort(k.period, k.periodKey)) + '</span></button>' +
            '<span class="st-title">' + U.escapeHtml(k.title || U.periodShort(k.period, k.periodKey)) + '</span>' +
            '<span class="pl-stage-bar st-bar"><span class="pl-stage-fill" style="width:' + Math.max(0, Math.min(100, kp.pct)) + '%"></span></span>' +
            '<span class="muted small st-val">' + U.escapeHtml(kp.text) + '</span>' +
            '<input type="number" class="st-edit" data-st-edit="' + U.escapeHtml(k.id) + '" value="' + (Number(k.target) || 0) + '" min="0" title="阶段计划值，改动即时保存">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-st-detach="' + U.escapeHtml(k.id) + '">移除</button>' +
            '</div>';
        }).join('') + '</div>' +
        '<p class="muted small" style="margin-top:4px">阶段只是母目标轨迹的时间窗观察视图——移除/取消拆分只删视图，进度与轨迹不动。</p>';
    }
    const splitSection = lower.length
      ? '<h4 class="detail-sub">拆分到低阶段（观察视图；可多选层级一次拆多层，打卡自动落当天所在窗口）</h4>' +
      '<div class="tm-new-row" id="st-levels">' + lower.map(function (p, i) {
        return '<label style="cursor:pointer;white-space:nowrap"><input type="checkbox" data-st-level="' + p + '"' +
          (i === 0 ? ' checked' : '') + '> ' + U.escapeHtml(PERIOD_NAME[p]) + '度</label>';
      }).join('') +
      '<button type="button" class="btn btn-ghost btn-sm" data-x="gen">生成</button></div>' +
      '<div id="st-rows"></div>' +
      '<button type="button" class="btn btn-primary btn-sm" data-x="create" style="margin-top:10px">创建阶段</button>'
      : '<p class="muted small">日度目标已是最细粒度，只能挂接已有目标。</p>';
    UI.modal({
      title: (parentStage ? '拆分子阶段 · ' : '阶段管理 · ') + baseTitle, width: 640,
      bodyHTML: stagesHTML() +
        (stages.length ? '<div style="margin-top:10px"><button type="button" class="btn btn-ghost btn-sm" id="st-cancel-all" style="color:#c62828">' +
          (parentStage ? '一键取消本阶段拆分' : '一键取消全部拆分') + '</button> <span class="muted small">内容仍存在于母目标</span></div>' : '') +
        splitSection +
        (parentStage ? '' :
          '<h4 class="detail-sub" style="margin-top:18px">挂接已有目标为阶段（内容并入本目标后转为观察窗）</h4>' +
          '<div id="st-cand">' + (cand.length
            ? cand.map(function (x) {
              const xp = M.planProgress(db, x);
              return '<label class="tm-row"><input type="checkbox" data-st-cand="' + U.escapeHtml(x.id) + '">' +
                '<span class="muted small" style="width:56px">' + U.escapeHtml(U.periodShort(x.period, x.periodKey)) + '</span>' +
                '<span class="flex1">' + U.escapeHtml(x.title) + '</span>' +
                '<span class="muted small">' + U.escapeHtml(xp.text) + '</span></label>';
            }).join('')
            : '<p class="muted small">暂无可挂接目标</p>') + '</div>' +
          (cand.length ? '<p class="muted small" style="margin-top:4px">挂接=先合并内容进本目标再转阶段视图（原目标删除，内容不丢）</p>' +
            '<button type="button" class="btn btn-primary btn-sm" data-x="attach" style="margin-top:8px">挂接所选</button>' : '')),
      footerHTML: '<div class="flex1"></div><button type="button" class="btn btn-primary" data-x="c">完成</button>',
      onMount: function (w, close) {
        const rowsBox = w.querySelector('#st-rows');
        function levelsOf() {
          return Array.from(w.querySelectorAll('[data-st-level]:checked')).map(function (c) { return c.getAttribute('data-st-level'); })
            .sort(function (a, b) { return PERIOD_ORDER.indexOf(a) - PERIOD_ORDER.indexOf(b); });
        }
        const levelsBox = w.querySelector('#st-levels');
        if (levelsBox) {
          rowsBox.innerHTML = genRowsHTML(levelsOf());
          levelsBox.addEventListener('change', function () { rowsBox.innerHTML = genRowsHTML(levelsOf()); });
        }
        const cancelAll = w.querySelector('#st-cancel-all');
        if (cancelAll) cancelAll.addEventListener('click', function () {
          UI.confirmDialog(parentStage ? '一键取消本阶段拆分' : '一键取消拆分',
            parentStage ? '删除本阶段下全部子阶段视图——进度与轨迹仍完整保留在母目标' : '删除全部阶段视图——进度与轨迹仍完整保留在母目标'
          ).then(function (ok) {
            if (!ok) return;
            S.cancelStages(g.id, parentStage ? parentStage.id : undefined).then(function () {
              close();
              UI.toast('已取消拆分（内容保留在母目标）', 'success');
              render(root);
            }).catch(function (err) { UI.toast('操作失败：' + ((err && err.message) || err), 'error'); });
          });
        });
        // 阶段计划值行内改：change 即存（观察视图，不回流母目标）
        w.addEventListener('change', function (e) {
          const ed = e.target.closest('[data-st-edit]');
          if (!ed) return;
          const st = findStage(ed.getAttribute('data-st-edit'));
          if (!st) return;
          const val = Math.max(0, Number(ed.value) || 0);
          S.saveStage(Object.assign({}, st, { target: val, updatedAt: Date.now() })).then(function () {
            UI.toast('阶段计划值已保存', 'success');
            render(root);
          }).catch(function (err) { UI.toast('保存失败：' + ((err && err.message) || err), 'error'); });
        });
        w.addEventListener('click', function (e) {
          const t = e.target;
          const jump = t.closest('[data-st-jump]');
          if (jump) {
            const ks = findStage(jump.getAttribute('data-st-jump'));
            if (ks) {
              close();
              goto(ks.period, ks.periodKey);
              render(root);
            }
            return;
          }
          if (t.closest('[data-x=gen]') && levelsBox) {
            rowsBox.innerHTML = genRowsHTML(levelsOf());
            if (!rowsBox.querySelector('[data-st-title]')) UI.toast('该档期次已全部拆分（不重复拆解）', 'info');
          } else if (t.closest('[data-x=create]')) {
            const rows = Array.from(rowsBox.querySelectorAll('[data-st-title]'));
            if (!rows.length) { UI.toast('请先生成阶段', 'error'); return; }
            // 防重复：已存在的窗口跳过（生成行本就排除了，这里再兜底一次）
            const exist = {};
            M.planStages(S.getDB(), g.id).forEach(function (s) { exist[s.period + '|' + s.periodKey] = true; });
            const plan = [];
            rows.forEach(function (row) {
              const stagePeriod = row.getAttribute('data-st-level');
              const k = row.getAttribute('data-st-title');
              if (exist[stagePeriod + '|' + k]) return;
              const target = Number((rowsBox.querySelector('[data-st-target="' + stagePeriod + '|' + k + '"]') || {}).value) || 0;
              plan.push({
                stagePeriod: stagePeriod, k: k, target: target,
                title: row.value.trim() || (baseTitle + ' · ' + U.periodShort(stagePeriod, k))
              });
            });
            if (!plan.length) { UI.toast('所选期次均已拆分', 'error'); return; }
            // v1.3.2 多维拆分：按层级从粗到细串行落库——浅窗先建，细窗经「最窄包含窗」自动归级
            // （同批季+月一起拆时，月自动挂到刚建的季下）
            plan.sort(function (a, b) { return PERIOD_ORDER.indexOf(a.stagePeriod) - PERIOD_ORDER.indexOf(b.stagePeriod); });
            plan.reduce(function (chain, item) {
              return chain.then(function () {
                const within = parentStage ? { period: parentStage.period, periodKey: parentStage.periodKey } : undefined;
                const nest = M.planNestStage(S.getDB(), g.id, item.stagePeriod, item.k, within);
                return S.saveStage({
                  id: U.uid(), goalId: g.id,
                  parentStageId: nest || (parentStage ? parentStage.id : ''),
                  period: item.stagePeriod, periodKey: item.k,
                  title: item.title, target: item.target, createdAt: Date.now(), updatedAt: Date.now()
                });
              });
            }, Promise.resolve()).then(function () {
              close();
              UI.toast('已创建 ' + plan.length + ' 个观察阶段', 'success');
              render(root);
            }).catch(function (err) {
              // 中途失败：已建阶段独立落盘保留，明示数量防误判全失败（v1.3.2 试用修正）
              const doneN = plan.filter(function (it) {
                return M.planStages(S.getDB(), g.id).some(function (s) { return s.period === it.stagePeriod && s.periodKey === it.k; });
              }).length;
              UI.toast(doneN ? ('创建中断：已建 ' + doneN + ' 个，其余失败——' + ((err && err.message) || err)) : ('创建失败：' + ((err && err.message) || err)), 'error');
            });
          } else if (t.closest('[data-x=attach]')) {
            const ids = Array.from(w.querySelectorAll('[data-st-cand]:checked')).map(function (c) {
              return c.getAttribute('data-st-cand');
            });
            if (!ids.length) { UI.toast('请勾选目标', 'error'); return; }
            UI.confirmDialog('挂接为阶段', '所选目标的内容将并入「' + g.title + '」并转为观察阶段（原目标删除，内容不丢）').then(function (ok) {
              if (!ok) return;
              ids.reduce(function (p, id) {
                return p.then(function () { return S.attachAsStage(g.id, id); });
              }, Promise.resolve()).then(function () {
                close();
                UI.toast('已挂接 ' + ids.length + ' 个目标', 'success');
                render(root);
              }).catch(function (err) { UI.toast('挂接失败：' + ((err && err.message) || err), 'error'); });
            });
          } else {
            const det = t.closest('[data-st-detach]');
            if (det) {
              const id = det.getAttribute('data-st-detach');
              const subN2 = M.planSubStages(S.getDB(), id).length; // v1.3.2：级联提示
              UI.confirmDialog('移除阶段', '移除后该观察窗口消失——进度与轨迹仍保留在母目标' + (subN2 ? '；连同 ' + subN2 + ' 个子阶段一并移除' : '')).then(function (ok) {
                if (!ok) return;
                S.removeStage(id).then(function () {
                  close();
                  UI.toast('已移除阶段（内容保留在母目标）', 'success');
                  render(root);
                }).catch(function (err) { UI.toast('移除失败：' + ((err && err.message) || err), 'error'); });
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

  /* ---------- 目标详情（五期）：点卡片打开——概览 + 轨迹 + 全部操作 ----------
     v1.3.1：内容全在母目标——轨迹=自身 log；阶段=观察窗列表（跳转/更新/移除）
     改它注意：
     - 轨迹=自身 + 全后代合并（六期：月轨迹也进年详情），操作键="目标id:条目下标" 复合键，
       回写各自目标（resolveEntry 实时 findGoal）；隐藏条目默认不显示（showHidden 开关），删除只删轨迹不动进度
     - 清单勾选（data-d-item）走 items 状态机：全勾自动完成、取消勾回退自动完成（手动完成不动）；
       保存后 close→render→重开详情，保证弹窗与页面数据同步 */
  function openGoalDetail(root, g) {
    const db = S.getDB();
    const p = M.planProgress(db, g);
    const stages = M.planTopStages(db, g.id); // v1.3.2：详情只显顶层阶段（子阶段在阶段卡/拆分管理里）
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
      all.sort(function (a, b) { return String(b.l.t) > String(a.l.t) ? 1 : (String(b.l.t) < String(a.l.t) ? -1 : 0); });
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
      '<span>进度 <strong>' + U.escapeHtml(p.text) + '</strong>' + (g.mode === 'checkin' && p.base > 0 ? '（基值 ' + p.base + '）' : '') + '</span>' +
      (catName ? '<span class="tag">' + U.escapeHtml(catName) + '</span>' : '<span class="muted small">未分类</span>') +
      (hab ? '<span class="tag">' + UI.icon('flame', 11) + ' ' + U.escapeHtml(hab.name) + '</span>' : '') +
      (g.deadline ? '<span class="muted small">截止 ' + U.escapeHtml(g.deadline) + '</span>' : '') +
      '<span class="muted small">创建于 ' + (g.createdAt ? U.escapeHtml(fmtTs(g.createdAt)) : '—') + '</span>' +
      (parent ? '<button type="button" class="tag tag-link pl-up-ic" data-d-goto="' + U.escapeHtml(parent.id) + '" title="回到母目标：' + U.escapeHtml(parent.title) + '" aria-label="回到母目标">' + UI.icon('corner-up-left', 12) + '</button>' : '') +
      '</div>' +
      (stages.length
        ? '<div class="pl-stages" style="margin:8px 0">' + stages.map(function (k) {
          const kp = M.planStageProgress(S.getDB(), g, k);
          return '<button type="button" class="pl-stage-chip' + (kp.target > 0 && kp.actual >= kp.target ? ' done' : '') + '" data-d-goto="' + U.escapeHtml(k.id) + '" title="' + U.escapeHtml((k.title || '') + ' ' + kp.text) + '">' +
            '<span class="pl-stage-k">' + U.escapeHtml(U.periodShort(k.period, k.periodKey)) + '</span>' +
            '<span class="pl-stage-bar"><span class="pl-stage-fill" style="width:' + Math.max(0, Math.min(100, kp.pct)) + '%"></span></span>' +
            '<span class="pl-stage-pct">' + Math.round(kp.pct) + '%</span></button>';
        }).join('') + '</div>'
        : '') +
      // v1.3.2 逐项打卡：详情列全量清单可勾（完成项划掉）
      ((g.mode === 'checklist' && (g.items || []).length)
        ? '<div class="pl-items" style="margin:8px 0">' + g.items.map(function (it) {
          return '<button type="button" class="pl-item' + (it.done ? ' done' : '') + '" data-d-item="' + U.escapeHtml(it.id) + '" title="' + (it.done ? '点击取消完成' : '点击标记完成') + '">' +
            '<span class="pl-item-box">' + (it.done ? '☑' : '☐') + '</span>' +
            '<span class="pl-item-name">' + U.escapeHtml(it.text) + '</span></button>';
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
          : (g.mode === 'checklist'
            ? '' // v1.3.2 逐项打卡：勾选清单即更新
            : '<button type="button" class="btn btn-primary" id="d-prog">更新进度</button>')) +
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
        // 详情内跳转：上级（目标）/ 阶段（观察窗）芯片
        w.addEventListener('click', function (e) {
          const j = e.target.closest('[data-d-goto]');
          if (j) {
            const id = j.getAttribute('data-d-goto');
            const kg = findGoal(id) || findStage(id);
            if (kg) { close(); goto(kg.period, kg.periodKey); render(root); }
          }
        });
        // v1.3.2 逐项打卡：详情内勾选清单项（保存后重开详情刷新 + 页面同步）
        w.addEventListener('click', function (e) {
          const it = e.target.closest('[data-d-item]');
          if (!it) return;
          const cur = findGoal(g.id) || g;
          const iid = it.getAttribute('data-d-item');
          const items = (cur.items || []).map(function (x) {
            return x.id === iid ? Object.assign({}, x, { done: !x.done }) : x;
          });
          const rec = Object.assign({}, cur, { items: items, updatedAt: Date.now() });
          const pp = M.planProgress(S.getDB(), rec);
          if (M.planDone(pp)) {
            if (rec.status === 'active') { rec.status = 'done'; rec.doneAt = Date.now(); }
          } else if (rec.status === 'done' && rec.doneAt) {
            rec.status = 'active'; rec.doneAt = 0;
          }
          S.savePlan(rec).then(function () {
            close();
            render(root);
            setTimeout(function () { openGoalDetail(root, findGoal(g.id) || rec); }, 80);
          }).catch(function (err) { UI.toast('保存失败：' + ((err && err.message) || err), 'error'); });
        });
        const live = findGoal(g.id) || g;
        w.querySelector('#d-del').addEventListener('click', function () {
          UI.confirmDialog('删除目标', '删除「' + live.title + '」？其进度轨迹与全部阶段视图一并删除').then(function (ok) {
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
