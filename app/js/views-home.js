/* views-home.js — 我的主页（v1.1.2）：快捷记录 / 打卡 / 天气穿搭推荐 / 概览提醒
   维护提示（改前先读）：
   ① 局部重绘各自收口：待办 redrawTodos、习惯 redrawHabits、打卡行 redrawChecks、速览 redrawPlansBrief——
      都是「换节点 + 重绑」，禁止整页 refresh（会弹回页首，违反交互铁律）；
   ② 习惯热力会话态 habView（周/月）+ habAnchor（锚日）：翻页动锚、切视图保锚、「今天」回锚、跨天自动跟随；
   ③ 打卡与人生计划联动：任何习惯打卡入口收尾都 redrawPlansBrief() 刷速览卡。 */
window.HomeView = (function () {
  const S = window.Storage;
  const U = window.Utils;
  const UI = window.UI;
  const M = window.Models;

  function today() { return U.todayStr(); }

  function greet() {
    const h = new Date().getHours();
    if (h < 6) return '夜深了';
    if (h < 11) return '早上好';
    if (h < 14) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }

  function weekName() {
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()];
  }

  /* 主渲染：问候/日期 hero → 五大快捷记录 → 打卡行 → 待办周视图 → 双列（天气+倒计时+计划速览 / 概览+习惯热力）。
     改它注意：最前面是跨天锚日跟随（用户不翻页时锚随今天走，防常驻旧锚错周/月）；
     末尾 bind() 全量重绑 + bindHeadResponsive() 卡头两态响应式。 */
  function render(root) {
    const db = S.getDB();
    const t = today();
    // 稽核修复：跨天锚日跟随——用户未翻页（锚=旧今天）时锚随今天走，防常驻跨天锚错周/月
    if (t !== habLastToday) {
      if (habAnchor === habLastToday) habAnchor = t;
      habLastToday = t;
    }
    // 今日概览
    const todayBills = ((db.wallet || {}).bills || []).filter(function (b) { return b.date === t; });
    let todayExp = 0, todayInc = 0;
    todayBills.forEach(function (b) {
      const a = Math.abs(Number(b.amount) || 0);
      if (b.type === 'income') todayInc += a; else if (b.type === 'expense') todayExp += a;
    });
    const outfitDone = (db.outfits || []).filter(function (o) { return o.date === t; });
    const foodDone = (db.food || []).filter(function (f) { return f.date === t; });

    // 倒计时（v1.1.5）：settings.countdowns [{id,name,date,repeat}]，日期行只显示最近一个
    // repeat='year' = 每年循环（生日/纪念日）：按下一个周年计算剩余天数
    // 排序：未过期近→远在前、过期近→远垫底、非法日期最后（cdDaysLeft=NaN）
    const cdList = (Array.isArray(db.settings.countdowns) ? db.settings.countdowns : [])
      .filter(function (c) { return c && c.date; })
      .map(function (c) { return { c: c, left: cdDaysLeft(t, c) }; });
    cdList.sort(function (a, b) {
      const fa = isFinite(a.left), fb = isFinite(b.left);
      if (fa !== fb) return fa ? -1 : 1;
      if (!fa) return 0;
      const ua = a.left >= 0, ub = b.left >= 0;
      if (ua !== ub) return ua ? -1 : 1;
      return ua ? a.left - b.left : b.left - a.left;
    });
    // hero 简报只显示未过期的最近一个（v1.1.9 拍板 2）：全部过期或没有 → 不显示「·」和文案
    const upcoming = cdList.filter(function (x) { return isFinite(x.left) && x.left >= 0; })[0];
    const cdBrief = upcoming
      ? '<span class="home-cd-brief"> · 距离' + esc(upcoming.c.name || '目标') + '还有 ' + upcoming.left + ' 天</span>'
      : '';

    root.innerHTML =
      '<div class="home-hero">' +
      '<div class="home-greet">' + greet() + ' 👋</div>' +
      '<div class="home-date">' + U.cnDate(t) + ' ' + weekName() + cdBrief + '</div>' +
      '</div>' +

      // 五大快捷记录（大按钮、各颜色，一行 5 个）
      '<div class="home-quick-grid">' +
      homeQuick('hq-digital', 'gamepad-2', '记数码', '#0071e3') +
      homeQuick('hq-clothing', 'shirt', '记衣服', '#ff2d55') +
      homeQuick('hq-life', 'heart', '记美妆', '#af52de') +
      homeQuick('hq-bill', 'wallet', '记笔账', '#34c759') +
      homeQuick('hq-ticket', 'ticket', '记票据', '#ff9500') +
      '</div>' +

      // 打卡区（完成态）
      '<div class="home-check-row" id="home-checks">' +
      homeCheck('hc-outfit', 'shirt', '穿搭打卡', outfitDone.length) +
      homeCheckFood(foodDone) +
      '</div>' +

      // 待办周视图（v1.2.2 拍板）：打卡行下整宽 7 列周板（无时间轴，形态参考时间日历）
      todoWeekHTML() +
      // 左列：天气穿搭推荐 + 倒计时；右列：今日概览 + 习惯打卡
      '<div class="home-two">' +
      '<div class="home-col">' +
      '<div class="panel weather-card" id="home-weather"><div class="panel-body"></div></div>' +
      countdownsHTML(cdList) +
      planBriefHTML() +
      '</div>' +
      '<div class="home-col">' +
      overviewHTML(todayBills, todayExp, todayInc, outfitDone, foodDone) +
      habitsHTML(db) +
      '</div>' +
      '</div>';

    bind(root, outfitDone, foodDone);
    bindHeadResponsive();
  }

  function esc(t) { return U.escapeHtml(t == null ? '' : t); }

  /* 待办落盘失败显式提示（稽核：静默失败会让用户以为已保存） */
  function todoFail(e) {
    UI.toast('保存失败：' + ((e && e.message) || e) + '，请重试', 'error');
  }

  /* ---------- 今日概览（v1.2.01 挪至倒计时下半宽，左列内） ---------- */
  function overviewHTML(todayBills, todayExp, todayInc, outfitDone, foodDone) {
    return '<div class="panel" id="home-overview"><div class="panel-head">' + UI.icon('sun', 16) +
      '<span class="card-title">今日概览</span><div class="flex1"></div></div><div class="panel-body">' +
      '<div class="home-mini-grid">' +
      '<div class="home-mini"><div class="yw-bal-label">今日记账</div><div class="home-mini-val">' + todayBills.length + ' 笔</div></div>' +
      '<div class="home-mini"><div class="yw-bal-label">今日支出</div><div class="home-mini-val out">' + U.formatMoney(todayExp) + '</div></div>' +
      '<div class="home-mini"><div class="yw-bal-label">今日收入</div><div class="home-mini-val in">' + U.formatMoney(todayInc) + '</div></div>' +
      '<div class="home-mini"><div class="yw-bal-label">打卡</div><div class="home-mini-val ck-pills">' +
      // v1.2.9 状态徽章对（用户拍板）：与金额大字同高的胶囊，绿=已打 ✓、灰=未打
      '<span class="ck-pill' + (outfitDone.length ? ' on' : '') + '">' + (outfitDone.length ? '✓ ' : '') + '穿搭</span>' +
      '<span class="ck-pill' + (foodDone.length ? ' on' : '') + '">' + (foodDone.length ? '✓ ' : '') + '美食</span>' +
      '</div></div>' +
      '</div></div></div>';
  }

  /* ---------- 待办事项（v1.2.0）：即将到期前 5 条 + 倒计时进度 + 过期确认 ---------- */
  function todoLeftInfo(def, dateStr, now) {
    // 时间段待办按**开始**倒计时（v1.2.4，与提醒锚点一致）；瞬时按截止
    const anchor = def.start || def.due || '23:59';
    const due = new Date(dateStr + 'T' + anchor + ':00');
    const ms = due - now;
    const abs = Math.abs(ms);
    const h = Math.floor(abs / 3600000);
    const m = Math.floor((abs % 3600000) / 60000);
    const unit = def.start ? '开始' : '到期';
    const txt = (ms >= 0 ? '还有 ' : (def.start ? '已开始 ' : '已过期 ')) + (h >= 24
      ? Math.floor(h / 24) + ' 天 ' + (h % 24) + ' 小时'
      : (h ? h + ' 小时 ' + m + ' 分' : m + ' 分'));
    return { txt: txt, ms: ms, prog: Math.max(0, Math.min(1, 1 - ms / 86400000)) };
  }
  /* 逐日视图（v1.2.0）：选中日实例——未决按绝对截止（倒计时）升序 + 已决垫底；
     今天视图附带近 7 天逾期未决（"到时不消失"停留语义）。
     注意：仅旧逐日卡 todoCardHTML 调用，当前 render 已改走 todoWeekHTML 周视图 */
  let todoViewDate = ''; // '' = 今天
  function todoDayList(dateStr, now) {
    const defs = ((S.getDB().todos || {}).defs || []);
    const nowStr = S.todoNowStr(now);
    const today = U.todayStr(now);
    const open = [], done = [];
    defs.forEach(function (def) {
      if (!S.todoDueOn(def, dateStr)) return;
      const s = S.todoStatus(def.id, dateStr);
      const inst = {
        def: def, dateStr: dateStr, s: s,
        overdue: !s && dateStr + ' ' + (def.due || '23:59') < nowStr,
        future: dateStr > today
      };
      if (s) done.push(inst); else open.push(inst);
    });
    if (dateStr === today) {
      // 逾期停留：近 7 天到期未决的实例继续显示在今天（等人工确认）
      for (let back = 1; back <= 7; back++) {
        const ds = U.todayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
        defs.forEach(function (def) {
          if (!S.todoDueOn(def, ds) || S.todoStatus(def.id, ds)) return;
          open.push({ def: def, dateStr: ds, s: '', overdue: true, future: false });
        });
      }
    }
    // 始终以倒计时排序（绝对截止升序）；已完成/已跳过垫底
    open.sort(function (a, b) {
      return (a.dateStr + (a.def.due || '')) < (b.dateStr + (b.def.due || '')) ? -1 : 1;
    });
    return open.concat(done);
  }

  /* ===== 待办周视图（v1.2.2 拍板）：打卡行下整宽 7 列周板 =====
     无时间轴（列=天、条=待办）；列内=名称+时刻；倒计时等详情进 hover 预览卡；
     点条目=编辑；hover 划入 完成/跳过；‹ 周 › 翻周 + 今天 */
  let todoWeekStart = ''; // ''=本周（周一）
  function twMonday(ds) {
    const p = ds.split('-');
    const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return U.todayStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
  }
  function twAddDays(ds, n) {
    const p = ds.split('-');
    const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + n);
    return U.todayStr(d);
  }
  function todoItemsOf(ds) {
    const defs = ((S.getDB().todos || {}).defs) || [];
    const out = [];
    defs.forEach(function (d) {
      if (!d || d.archived || !S.todoDueOn(d, ds)) return;
      out.push({ def: d, dateStr: ds, s: S.todoStatus(d.id, ds) || '' });
    });
    const PRIO = { high: 0, mid: 1, low: 2 };
    const keyOf = function (d) { return d.start || d.due || '23:59'; }; // 时间主序：起始早者在前
    out.sort(function (a, b) {
      // 已决垫底；未决按时间升序（起始/截止），同刻再按优先级
      if (!!a.s !== !!b.s) return a.s ? 1 : -1;
      const ka = keyOf(a.def), kb = keyOf(b.def);
      if (ka !== kb) return ka < kb ? -1 : 1;
      const pa = PRIO[a.def.priority] != null ? PRIO[a.def.priority] : 1;
      const pb = PRIO[b.def.priority] != null ? PRIO[b.def.priority] : 1;
      return pa - pb;
    });
    return out;
  }
  function todoWeekHTML() {
    const now = new Date();
    const today = U.todayStr(now);
    const base = todoWeekStart || twMonday(today);
    const full = function (d) {
      return Number(d.slice(0, 4)) + '年' + Number(d.slice(5, 7)) + '月' + Number(d.slice(8, 10)) + '日';
    };
    const days = [];
    for (let i = 0; i < 7; i++) days.push(twAddDays(base, i));
    const cols = days.map(function (ds, i) {
      const items = todoItemsOf(ds);
      const isToday = ds === today;
      const rows = items.length ? items.map(function (it) {
        const over = !it.s && (ds + ' ' + (it.def.due || '23:59')) < (today + ' ' +
          String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'));
        return '<div class="tw-item op-host' + (it.s === 'done' ? ' tw-done' : it.s === 'skipped' ? ' tw-skipped' : (over ? ' tw-over' : '')) + '"' +
          ' data-todo-edit="' + esc(it.def.id) + '" data-tw-date="' + ds + '" title="点击编辑">' +
          '<div class="tw-l1"><span class="todo-prio p-' + esc(it.def.priority || 'mid') + '"></span>' +
          '<span class="tw-name">' + esc(it.def.name) + '</span></div>' +
          '<div class="tw-l2"><b class="tw-time">' + (it.def.start
            ? esc(it.def.start + '-' + (it.def.due || '')) : esc(it.def.due || '')) + '</b>' +
          (it.def.location ? '<span class="tw-loc">' + UI.icon('map-pin', 11) + esc(it.def.location) + '</span>' : '') +
          '<span class="op-float tw-acts">' +
          (it.s
            ? '' // 已决无操作（撤销只进「管理」，v1.2.0 拍板）
            : '<button type="button" class="home-tool-btn" data-todo-skip="' + esc(it.def.id) + '" data-todo-date="' + ds + '" title="跳过">' + UI.icon('x', 12) + '</button>' +
            '<button type="button" class="home-tool-btn" data-todo-done="' + esc(it.def.id) + '" data-todo-date="' + ds + '" title="完成">' + UI.icon('check', 12) + '</button>') +
          '</span></div></div>';
      }).join('') : '<div class="tw-empty muted small">—</div>';
      return '<div class="tw-col' + (isToday ? ' tw-today' : '') + '">' +
        '<div class="tw-head">周' + '一二三四五六日'.charAt(i) + '<b>' + Number(ds.slice(8, 10)) + '</b>' +
        (items.length ? '<i class="tw-n">' + items.filter(function (x) { return !x.s; }).length + '</i>' : '') + '</div>' +
        '<div class="tw-rows">' + rows + '</div></div>';
    }).join('');
    return '<div class="panel" id="home-todos"><div class="panel-head ch-head ch-head-1row">' +
      UI.icon('check-square', 16) +
      '<span class="tw-title-wrap"><span class="card-title">待办事项</span>' +
      '<button type="button" class="home-tool-btn tw-widget-btn" id="btn-widget" title="切换到桌面小窗（关闭主窗口）">' + UI.icon('monitor', 15) + '</button></span>' +
      '<div class="ch-nav">' +
      '<span class="tw-range-nav">' +
      '<button type="button" class="home-tool-btn" id="tw-prev" title="上一周">' + UI.icon('chevron-left', 14) + '</button>' +
      '<span class="tw-week-label">' + full(days[0]) + ' – ' + full(days[6]) + '</span>' +
      '<button type="button" class="home-tool-btn" id="tw-next" title="下一周">' + UI.icon('chevron-right', 14) + '</button>' +
      '</span>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="tw-today">今天</button>' +
      '</div>' +
      '<div class="ch-tools">' +
      '<button type="button" class="home-tool-btn" id="todo-add" title="添加待办">' + UI.icon('plus', 14) + '</button>' +
      '<button type="button" class="home-tool-btn" id="todo-manage" title="管理">' + UI.icon('settings', 14) + '</button>' +
      '</div>' +
      '</div>' +
      '<div class="panel-body"><div class="todo-week">' + cols + '</div></div></div>';
  }
  /* 旧逐日待办卡（v1.2.0）：当前 render 已用 todoWeekHTML 周视图（v1.2.2 拍板），
     本函数暂未被调用——保留作回退/复用，删前先确认没有隐藏引用 */
  function todoCardHTML() {
    const now = new Date();
    const today = U.todayStr(now);
    const viewDate = todoViewDate || today;
    const insts = todoDayList(viewDate, now);
    const vd = viewDate.split('-');
    const dayLabelText = viewDate === today ? '今天'
      : viewDate === U.todayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)) ? '明天'
        : (viewDate === U.todayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)) ? '昨天'
          : Number(vd[1]) + ' 月 ' + Number(vd[2]) + ' 日');
    const repShort = { daily: '每天', workday: '工作日', weekly: '每周', monthly: '每月', ndays: '每N天' };
    const rows = insts.map(function (it) {
      const t = todoLeftInfo(it.def, it.dateStr, now);
      const over = it.overdue;
      return '<div class="todo-row' + (over ? ' todo-over' : '') + (it.s ? ' ' + (it.s === 'done' ? 'todo-done' : 'todo-skipped') : '') + '"' +
        ' data-todo-edit="' + esc(it.def.id) + '" title="点击编辑">' +
        '<div class="todo-main">' +
        '<div class="todo-name">' +
        '<span class="todo-prio p-' + (it.def.priority || 'mid') + '" title="优先级"></span>' +
        esc(it.def.name) +
        (repShort[it.def.repeat] ? '<span class="todo-rep">' + repShort[it.def.repeat] + '</span>' : '') +
        '</div>' +
        (it.s ? ''
          : (it.future
            ? '<div class="todo-left">截止 ' + esc(it.def.due) + '</div>'
            : '<div class="todo-bar"><div class="todo-bar-fill' + (over ? ' over' : '') + '" style="width:' +
              Math.round(t.prog * 100) + '%"></div></div>' +
              '<div class="todo-left">' + esc(t.txt) + '</div>')) +
        '</div>' +
        (it.s ? '' : '<div class="todo-acts">' +
          (over ? '<button type="button" class="btn btn-ghost btn-sm" data-todo-skip="' + esc(it.def.id) +
            '" data-todo-date="' + it.dateStr + '">跳过今天</button>' : '') +
          '<button type="button" class="btn btn-primary btn-sm" data-todo-done="' + esc(it.def.id) +
          '" data-todo-date="' + it.dateStr + '">' + (it.future ? '提前完成' : '完成') + '</button>' +
          '</div>') +
        '</div>';
    }).join('');
    return '<div class="panel" id="home-todos"><div class="panel-head ch-head">' +
      '<span class="ch-icon">' + UI.icon('check', 16) + '</span>' +
      '<span class="card-title">待办事项</span>' +
      '<div class="ch-nav"><div class="ch-pair">' +
      '<div class="seg-nav">' +
      '<button type="button" class="btn-icon" data-td-shift="-1" title="前一天">' + UI.icon('chevron-left', 14) + '</button>' +
      '<span class="seg-nav-label">' + dayLabelText + '</span>' +
      '<button type="button" class="btn-icon" data-td-shift="1" title="后一天">' + UI.icon('chevron-right', 14) + '</button>' +
      '</div>' +
      (viewDate !== today ? '<button type="button" class="tool-link" data-td-today>今天</button>' : '') +
      '</div></div>' +
      '<div class="ch-tools">' +
      '<button type="button" class="home-tool-btn" id="todo-add" title="添加待办">' + UI.icon('plus', 14) + '</button>' +
      '<button type="button" class="home-tool-btn" id="todo-manage" title="管理">' + UI.icon('settings', 14) + '</button>' +
      '</div></div>' +
      '<div class="panel-body todo-body">' +
      (rows || '<p class="empty-hint muted">这一天没有待办</p>') +
      '</div></div>';
  }

  /* 待办编辑（新建/编辑）：名称/日期/时刻/循环/提醒/关联习惯（双向同步自选）。
     改它注意：linkHabitId 双向同步（完成待办=打卡、习惯打卡反向同步）；「＋新建同名习惯」先建 def 再绑 id；
     dueDate 跟随改期仅当原 dueDate==date（拍板 9，独立跨天行程保持原到达日）；weekly 必须勾星期，否则拒存 */
  function openTodoEditor(def, onSaved) {
    const isNew = !def;
    def = def || {
      id: U.uid(), name: '', date: U.todayStr(), due: '21:00', repeat: 'none', location: '',
      repeatOn: [], interval: 1, remindBefore: 15, linkHabitId: '', repeatUntil: '', createdAt: Date.now(), archived: false
    };
    // 播种预设习惯（下拉可见可选）——预设纯内存不落盘，不播种时下拉常为空导致无法同步
    if (S.ensureHabitSeeds) S.ensureHabitSeeds();
    const habits = ((S.getDB().habits || {}).defs) || [];
    const repOpts = [['none', '不循环（一次性）'], ['daily', '每天'], ['workday', '工作日（周一~五）'],
      ['weekly', '每周'], ['monthly', '每月'], ['ndays', '每 N 天']];
    UI.modal({
      title: isNew ? '新建待办' : '编辑待办', width: 560, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<label class="f-full"><span class="f-label">名称 <span class="req-star">*</span></span>' +
        '<input id="td-name" value="' + esc(def.name) + '" placeholder="如：日报"></label>' +
        '<label><span class="f-label">地点（可选）</span><input id="td-loc" value="' + esc(def.location || '') + '" placeholder="如：公司 / 医院"></label>' +
        '<label><span class="f-label" id="td-date-label">' + (def.repeat === 'none' ? '截止日期' : '起始日期') + '</span>' +
        '<input type="date" id="td-date" value="' + esc(def.date) + '"></label>' +
        '<label><span class="f-label">截止时刻</span><input type="time" id="td-due" value="' + esc(def.due) + '"></label>' +
        '<label><span class="f-label">开始时刻（可选，留空=瞬时）</span><input type="time" id="td-start" value="' + esc(def.start || '') + '"></label>' +
        '<label><span class="f-label">循环截止（可空 = 长期）</span><input type="date" id="td-until" value="' + esc(def.repeatUntil || '') + '"></label>' +
        '<label><span class="f-label">优先级</span><select id="td-prio">' +
        ['high', 'mid', 'low'].map(function (p) {
          const lb = p === 'high' ? '高' : p === 'low' ? '低' : '中';
          return '<option value="' + p + '"' + ((def.priority || 'mid') === p ? ' selected' : '') + '>' + lb + '</option>';
        }).join('') + '</select></label>' +
        '<label><span class="f-label">循环</span><select id="td-repeat">' +
        repOpts.map(function (r) {
          return '<option value="' + r[0] + '"' + (def.repeat === r[0] ? ' selected' : '') + '>' + r[1] + '</option>';
        }).join('') + '</select></label>' +
        '<div class="f-full" id="td-rep-on"></div>' +
        '<label><span class="f-label">提前提醒（分钟，0=关）</span>' +
        '<input type="number" id="td-remind" min="0" value="' + (Number(def.remindBefore) || 0) + '"></label>' +
        '<label class="f-full"><span class="f-label">同步到习惯打卡（完成即打卡，习惯打卡反向同步）</span>' +
        '<select id="td-habit"><option value="">不同步</option>' +
        habits.map(function (h) {
          return '<option value="' + esc(h.id) + '"' + (def.linkHabitId === h.id ? ' selected' : '') + '>' + esc(h.name) + '</option>';
        }).join('') + '<option value="__new__">＋ 新建同名习惯</option></select></label></div>',
      footerHTML: (isNew ? '' : '<button class="btn btn-danger" data-x="del">删除</button>') +
        '<div class="flex1"></div>' +
        '<button class="btn btn-ghost" data-x="c">取消</button>' +
        '<button class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        const repSel = w.querySelector('#td-repeat');
        const repBox = w.querySelector('#td-rep-on');
        const dateLabel = w.querySelector('#td-date-label');
        function renderRepOn() {
          const v = repSel.value;
          dateLabel.textContent = v === 'none' ? '截止日期' : '起始日期';
          if (v === 'weekly') {
            const on = Array.isArray(def.repeatOn) ? def.repeatOn : [];
            repBox.innerHTML = '<span class="f-label">星期（可多选）</span><div class="chip-row">' +
              ['一', '二', '三', '四', '五', '六', '日'].map(function (t, i) {
                return '<label class="chip-check"><input type="checkbox" data-td-dow="' + i + '"' +
                  (on.indexOf(i) >= 0 ? ' checked' : '') + '><span>' + t + '</span></label>';
              }).join('') + '</div>';
          } else if (v === 'monthly') {
            repBox.innerHTML = '<span class="f-label">每月几号（短月按月末）</span><div class="form-grid">' +
              '<label><input type="number" id="td-dom" min="1" max="31" value="' + (Number(def.repeatOn) || 1) + '"></label></div>';
          } else if (v === 'ndays') {
            repBox.innerHTML = '<span class="f-label">间隔天数</span><div class="form-grid">' +
              '<label><input type="number" id="td-interval" min="1" value="' + (Number(def.interval) || 1) + '"></label></div>';
          } else {
            repBox.innerHTML = '';
          }
        }
        renderRepOn();
        repSel.addEventListener('change', renderRepOn);
        w.querySelector('[data-x=c]').addEventListener('click', close);
        const delBtn = w.querySelector('[data-x=del]');
        if (delBtn) delBtn.addEventListener('click', async function () {
          if (!await UI.confirmDialog('删除待办', '删除「' + (def.name || '该待办') + '」及其完成记录？')) return;
          try {
            await S.removeTodoDef(def.id);
            close();
            UI.toast('待办已删除', 'success');
            redrawTodos();
          } catch (e) { todoFail(e); }
        });
        w.querySelector('[data-x=s]').addEventListener('click', function () {
          const name = w.querySelector('#td-name').value.trim();
          if (!name) { UI.toast('请填写名称', 'error'); return; }
          const v = repSel.value;
          const linkRaw = w.querySelector('#td-habit').value || '';
          const d = Object.assign({}, def, {
            name: name,
            location: (w.querySelector('#td-loc') ? w.querySelector('#td-loc').value.trim() : ''),
            date: w.querySelector('#td-date').value || U.todayStr(),
            due: w.querySelector('#td-due').value || '21:00',
            // 到达日期跟随改期（仅原本=起始日时跟随；独立跨天行程保持原到达日，拍板 9）
            dueDate: def.dueDate ? (def.dueDate === (def.date || '') ? (w.querySelector('#td-date').value || U.todayStr()) : def.dueDate) : '',
            start: w.querySelector('#td-start') ? w.querySelector('#td-start').value : '',
            repeat: v,
            repeatOn: v === 'weekly'
              ? Array.prototype.map.call(w.querySelectorAll('[data-td-dow]:checked'), function (c) {
                return Number(c.getAttribute('data-td-dow'));
              })
              : (v === 'monthly' ? Number((w.querySelector('#td-dom') || {}).value || 1) : []),
            interval: v === 'ndays' ? Math.max(1, Number((w.querySelector('#td-interval') || {}).value || 1)) : 1,
            remindBefore: Math.max(0, Number(w.querySelector('#td-remind').value) || 0),
            priority: w.querySelector('#td-prio').value || 'mid',
            repeatUntil: v === 'none' ? '' : (w.querySelector('#td-until') ? w.querySelector('#td-until').value : ''),
            linkHabitId: linkRaw === '__new__' ? '' : linkRaw
          });
          if (v === 'weekly' && !d.repeatOn.length) { UI.toast('请选择星期', 'error'); return; }
          const finishSave = function () {
            S.saveTodoDef(d).then(function () {
              close();
              UI.toast('待办已保存', 'success');
              if (onSaved) onSaved(d); else redrawTodos();
            }, todoFail);
          };
          if (linkRaw === '__new__') {
            // 新建同名习惯并绑定（双向同步）
            const nd = { id: U.uid(), name: name, type: 'check', max: 5, showNum: true };
            S.saveHabitDef(nd).then(function () {
              d.linkHabitId = nd.id || '';
              return finishSave();
            }, todoFail);
          } else {
            finishSave();
          }
        });
      }
    });
  }

  /* 待办管理：全部条目 + 编辑/删除 + 系统提醒授权 */
  function openTodoManager() {
    const db = S.getDB();
    const defs = (db.todos || {}).defs || [];
    const today = U.todayStr();
    const repName = { none: '不循环', daily: '每天', workday: '工作日', weekly: '每周', monthly: '每月', ndays: '每 N 天' };
    UI.modal({
      title: '待办事项管理', width: 620,
      bodyHTML:
        '<div class="btn-row"><button type="button" class="btn btn-primary btn-sm" id="td-new">' + UI.icon('plus', 14) + ' 新建待办</button>' +
        (typeof Notification !== 'undefined' && Notification.permission !== 'granted'
          ? '<button type="button" class="btn btn-ghost btn-sm" id="td-notify">开启系统提醒</button>' : '') + '</div>' +
        '<div class="mini-table" id="td-list">' + (defs.length ? defs.map(function (d) {
          const st = S.todoStatus(d.id, today);
          return '<div class="mini-row op-host"><span class="flex1">' +
            '<span class="todo-prio p-' + (d.priority || 'mid') + '" title="优先级"></span>' + esc(d.name) +
            '<span class="muted small"> · ' + (repName[d.repeat] || d.repeat) + ' · ' + esc(d.due) +
            (d.remindBefore ? ' · 提前 ' + d.remindBefore + ' 分' : '') +
            (d.linkHabitId ? ' · 已联动习惯' : '') + '</span>' +
            (st ? '<span class="tag">今日' + (st === 'done' ? '已完成' : '已跳过') + '</span>' : '') + '</span>' +
            '<span class="op-float">' +
            (st ? '<button type="button" class="btn btn-ghost btn-sm" data-td-undo="' + esc(d.id) + '">撤销今日</button>' : '') +
            '<button type="button" class="btn-icon" data-td-edit="' + esc(d.id) + '" title="编辑">' + UI.icon('pencil', 14) + '</button>' +
            '<button type="button" class="btn-icon" data-td-del="' + esc(d.id) + '" title="删除">' + UI.icon('trash-2', 14) + '</button>' +
            '</span></div>';
        }).join('') : '<p class="muted small">还没有待办</p>') + '</div>',
      footerHTML: '<button class="btn btn-ghost" data-x="c">关闭</button>',
      onMount: function (w, close) {
        w.querySelector('[data-x=c]').addEventListener('click', close);
        w.querySelector('#td-new').addEventListener('click', function () {
          close();
          openTodoEditor(null);
        });
        const nBtn = w.querySelector('#td-notify');
        if (nBtn) nBtn.addEventListener('click', function () {
          if (typeof Notification === 'undefined') return;
          Notification.requestPermission().then(function (p) {
            UI.toast(p === 'granted' ? '系统提醒已开启' : '未获得通知权限（可在浏览器设置中开启）', p === 'granted' ? 'success' : 'warn');
          });
        });
        w.querySelectorAll('[data-td-undo]').forEach(function (b) {
          b.addEventListener('click', function () {
            S.setTodoDone(b.getAttribute('data-td-undo'), today, '').then(function () {
              close();
              redrawTodos();
              UI.toast('已恢复未决', 'success');
            }, todoFail);
          });
        });
        w.querySelectorAll('[data-td-edit]').forEach(function (b) {
          b.addEventListener('click', function () {
            const id = b.getAttribute('data-td-edit');
            const d = defs.filter(function (x) { return x.id === id; })[0];
            close();
            openTodoEditor(d);
          });
        });
        w.querySelectorAll('[data-td-del]').forEach(function (b) {
          b.addEventListener('click', async function () {
            const id = b.getAttribute('data-td-del');
            const d = defs.filter(function (x) { return x.id === id; })[0];
            if (!await UI.confirmDialog('删除待办', '删除「' + ((d && d.name) || '') + '」及其完成记录？')) return;
            try {
              await S.removeTodoDef(id);
              close();
              UI.toast('待办已删除', 'success');
              redrawTodos();
            } catch (e) { todoFail(e); }
          });
        });
      }
    });
  }

  /* ---------- 倒计时（v1.1.5） ---------- */
  function dayDiff(a, b) {
    const pa = a.split('-'), pb = b.split('-');
    const da = new Date(Number(pa[0]), Number(pa[1]) - 1, Number(pa[2]));
    const db2 = new Date(Number(pb[0]), Number(pb[1]) - 1, Number(pb[2]));
    return Math.round((db2 - da) / 86400000);
  }

  /* 剩余天数：每年循环（生日/纪念日）按下一个周年算，一次性按原日期；
     02-29 特判（v1.1.9 拍板 1）：非闰年周年落 2 月最后一天（2-28，保守提醒早 1 天），
     不再让 JS Date 滚动到 3-01；闰年周年仍为 2-29。
     日期非法（缺段/非数字/非真实日历日）返回 NaN——排序垫底、卡片显示「—」，不进 hero */
  function cdDaysLeft(todayStr, c) {
    const p = String((c && c.date) || '').split('-');
    if (p.length !== 3 || !/^\d{4}$/.test(p[0]) || !/^\d{2}$/.test(p[1]) || !/^\d{2}$/.test(p[2])) return NaN;
    const probe = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    if (probe.getFullYear() !== Number(p[0]) || probe.getMonth() !== Number(p[1]) - 1 || probe.getDate() !== Number(p[2])) return NaN;
    if (c.repeat === 'year') {
      const ty = Number(todayStr.split('-')[0]);
      const occOf = function (yy) {
        if (p[1] === '02' && p[2] === '29') {
          const leap = (yy % 4 === 0 && yy % 100 !== 0) || yy % 400 === 0;
          return yy + '-02-' + (leap ? '29' : '28');
        }
        return yy + '-' + p[1] + '-' + p[2];
      };
      let occ = occOf(ty);
      if (occ < todayStr) occ = occOf(ty + 1);
      return dayDiff(todayStr, occ);
    }
    return dayDiff(todayStr, c.date);
  }

  /* 单张倒计时卡（主条/折叠组共用） */
  function cdCardHTML(x) {
    const c = x.c;
    const left = x.left;
    const ok = isFinite(left);
    const yearly = c.repeat === 'year';
    const p = String(c.date || '').split('-');
    return '<div class="cd-card" data-cd-edit="' + esc(c.id) + '">' +
      '<div class="cd-name">' + esc(c.name || '目标') + (yearly ? ' <span class="tag">每年</span>' : '') + '</div>' +
      '<div class="cd-days' + (ok && left < 0 ? ' over' : '') + '">' +
      (ok ? (left < 0 ? '已过 ' + (-left) : left) : '—') + '</div>' +
      '<div class="cd-date muted small">' + (ok ? (left < 0 ? '天前 · ' : '天 · ') : '· ') +
      // 年循环显示 MM-DD（不露年份）；日期部件来自数据，转义后拼接（防脏数据注入）
      (yearly ? esc(p[1] || '') + '-' + esc(p[2] || '') + ' 每年' : esc(c.date)) + '</div>' +
      '</div>';
  }

  /* 倒计时卡列表：cds = [{c, left}]（render 已算好剩余天数并排序）。
     过期折叠（v1.1.9 拍板 3）：过期的**一次性**倒计时收进「已过期 · N」折叠组（默认收起、不删除）；
     每年循环不过期（永远有下个周年）不进折叠组 */
  /* 人生计划速览（v1.3.0）：本期活跃目标一瞥（跨日/周/月/季/年），点击直达。
     深链语义（#21）：data-plan-period/key 先 PlansView.goto 对齐周期档/期次再跳页；「全部」按钮不带 key。
     联动：习惯打卡后 redrawPlansBrief() 就地换节点重算百分比（见该函数）。
     （注：上方「倒计时卡列表」注释块描述的是 countdownsHTML，历史排版落在本函数之前） */
  function planBriefHTML() {
    const db = S.getDB();
    const Mo = window.Models;
    const goals = ((db.plans || {}).goals || []).filter(function (g) {
      return g && g.status === 'active' && g.periodKey && g.periodKey === U.periodKeyOf(g.period);
    });
    goals.sort(function (a, b) {
      return String(a.deadline || '9999-99-99').localeCompare(String(b.deadline || '9999-99-99'));
    });
    const rows = goals.slice(0, 3).map(function (g) {
      const pp = Mo.planProgress(db, g);
      const pct = Math.round(pp.pct);
      // data-plan-period/key：点击直达目标所属周期档与期次（#21），而不是停在默认月档
      return '<div class="pl-brief-row" data-plan-go="1" data-plan-period="' + esc(g.period) +
        '" data-plan-key="' + esc(g.periodKey) + '" title="' + esc(g.title) + '">' +
        '<span class="pl-brief-title">' + esc(g.title) + '</span>' +
        '<span class="pl-brief-bar"><span class="pl-brief-fill" style="width:' + Math.min(100, pct) + '%"></span></span>' +
        '<span class="pl-brief-pct">' + pct + '%</span></div>';
    }).join('');
    return '<div class="panel" id="home-plans"><div class="panel-head">' + UI.icon('target', 16) +
      '<span class="card-title">人生计划</span><div class="flex1"></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-plan-go="1">全部</button></div>' +
      '<div class="panel-body">' + (rows || '<p class="muted small">本期暂无进行中的目标——去「人生计划」定一个吧</p>') + '</div></div>';
  }

  /* 倒计时卡列表：cds = [{c, left}]（render/cdListNow 已算好剩余天数并排序，口径两处必须一致）。
     过期折叠（v1.1.9 拍板 3）：过期的**一次性**倒计时收进「已过期 · N」折叠组（默认收起、不删除）；
     每年循环不过期（永远有下个周年）不进折叠组 */
  function countdownsHTML(cds) {
    const expired = cds.filter(function (x) { return isFinite(x.left) && x.left < 0 && x.c.repeat !== 'year'; });
    const active = cds.filter(function (x) { return !(isFinite(x.left) && x.left < 0 && x.c.repeat !== 'year'); });
    return '<div class="panel" id="home-cd"><div class="panel-head">' + UI.icon('timer', 16) +
      '<span class="card-title">倒计时</span>' +
      '<div class="flex1"></div>' +
      '<button type="button" class="home-tool-btn" data-cd-add title="添加倒计时">' + UI.icon('plus', 14) + '</button></div>' +
      '<div class="panel-body">' +
      (active.length ? '<div class="cd-strip">' + active.map(cdCardHTML).join('') + '</div>' : '') +
      (expired.length
        ? '<div style="margin-top:8px">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-cd-exp-toggle aria-expanded="false">' +
        UI.icon('chevron-down', 14) + ' 已过期 · ' + expired.length + '</button>' +
        '<div data-cd-exp-body hidden style="margin-top:6px"><div class="cd-strip">' +
        expired.map(cdCardHTML).join('') + '</div></div></div>'
        : '') +
      (!active.length && !expired.length
        ? '<div class="empty-hint muted">还没有倒计时，点「添加」记录一个重要日子</div>'
        : '') +
      '</div></div>';
  }

  /* 倒计时编辑（新增/改/删）：目标日期校验真实日历日；
     落盘失败回滚内存（saveSettings 失败时还原/撤新增），防内存与磁盘分叉——改它注意别省回滚 */
  function openCountdownEditor(rec) {
    const editing = !!rec;
    UI.modal({
      title: editing ? '编辑倒计时' : '添加倒计时', width: 440, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<label class="f-full"><span class="f-label">名称 <span class="req-star">*</span></span>' +
        '<input id="cd-name" value="' + esc(rec ? rec.name : '') + '" placeholder="如：考研 / 旅行"></label>' +
        '<label class="f-full"><span class="f-label">目标日期 <span class="req-star">*</span></span>' +
        '<input type="date" id="cd-date" value="' + esc(rec ? rec.date : '') + '"></label>' +
        '<label class="f-full cd-repeat-row"><input type="checkbox" id="cd-repeat"' +
        (rec && rec.repeat === 'year' ? ' checked' : '') + '>' +
        '<span>每年重复（生日 / 纪念日，按月日每年循环）</span></label></div>',
      footerHTML: (editing ? '<button type="button" class="btn btn-danger" data-cd-del>删除</button>' : '') +
        '<button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        w.querySelector('[data-x=c]').addEventListener('click', close);
        const delBtn = w.querySelector('[data-cd-del]');
        if (delBtn) delBtn.addEventListener('click', async function () {
          if (!(await UI.confirmDialog('删除确认', '删除倒计时「' + (rec.name || '') + '」？'))) return;
          const db = S.getDB();
          const list = Array.isArray(db.settings.countdowns) ? db.settings.countdowns : (db.settings.countdowns = []);
          const i = list.findIndex(function (c) { return c.id === rec.id; });
          if (i < 0) { close(); return; }
          const bak = list[i];
          list.splice(i, 1);
          try {
            await S.saveSettings();
          } catch (e) {
            list.splice(i, 0, bak); // 落盘失败回滚，防内存/磁盘分叉
            UI.toast('删除失败：' + (e.message || '请重试'), 'error');
            return;
          }
          close(); UI.toast('倒计时已删除', 'success'); redrawCountdowns();
        });
        w.querySelector('[data-x=s]').addEventListener('click', async function () {
          const name = w.querySelector('#cd-name').value.trim();
          const date = w.querySelector('#cd-date').value;
          const repeat = w.querySelector('#cd-repeat').checked ? 'year' : '';
          if (!name) { UI.toast('请填写名称', 'error'); return; }
          // 校验真实日历日（type=date 在部分环境/历史数据下可能带出非法值）
          const dp = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').map(Number) : null;
          const dt = dp ? new Date(dp[0], dp[1] - 1, dp[2]) : null;
          if (!dt || dt.getFullYear() !== dp[0] || dt.getMonth() !== dp[1] - 1 || dt.getDate() !== dp[2]) {
            UI.toast('请选择合法日期', 'error');
            return;
          }
          const db = S.getDB();
          const list = Array.isArray(db.settings.countdowns) ? db.settings.countdowns : (db.settings.countdowns = []);
          if (editing) {
            const it = list.find(function (c) { return c.id === rec.id; });
            if (!it) { UI.toast('倒计时不存在，请重新添加', 'error'); return; }
            const bak = { name: it.name, date: it.date, repeat: it.repeat };
            it.name = name; it.date = date; it.repeat = repeat;
            try {
              await S.saveSettings();
            } catch (e) {
              it.name = bak.name; it.date = bak.date; it.repeat = bak.repeat;
              UI.toast('保存失败：' + (e.message || '请重试'), 'error');
              return;
            }
          } else {
            const item = { id: U.uid(), name: name, date: date, repeat: repeat };
            list.push(item);
            try {
              await S.saveSettings();
            } catch (e) {
              const i = list.indexOf(item);
              if (i >= 0) list.splice(i, 1); // 回滚本次新增（连点重试也不会重复堆积）
              UI.toast('保存失败：' + (e.message || '请重试'), 'error');
              return;
            }
          }
          close(); UI.toast(editing ? '已保存' : '已添加倒计时', 'success'); redrawCountdowns();
        });
      }
    });
  }

  /* ---------- 热力打卡（v1.1.5）：月视图（首页），数据域 habits ----------
     视图状态（v1.2.x 拍板 2）：habView='week'|'month'（会话态，默认月）；
     habAnchor='YYYY-MM-DD' 锚日（默认今天）——月=锚日所在月、周=锚日所在周；
     翻页移动锚日（月=±1 月、周=±7 天）、周/月切换保持锚日、「今天」跳回今天。
     勘误：现默认**周**视图（habView 初始化见下方 v1.2.3 拍板，本段「默认月」为旧文案）。
     格子交互（改它注意）：check 型点格=toggle；count 型今日格=点 +1/右键 −1、历史格=小编辑弹层；
     未来格 disabled；周视图=表格（习惯名行×7 格）、月视图=每习惯一卡，格子/统计/done 态与卡片同源。 */
  let habView = 'week'; // v1.2.3 拍板：默认周视图
  let habAnchor = (function () {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  })();
  let habLastToday = habAnchor; // 跨天跟随用（稽核修复）
  const HABIT_COLORS = ['#aecbfa', '#d7aefb', '#b7e1c1', '#fbd2a7', '#f6b8d0', '#a8e0e8', '#f7e6a1', '#f2b3b3'];

  function hfmt(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function hparse(s) {
    const p = String(s || '').split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  /* 单日格子 HTML（月/周视图共用）：梯度色/格心数字/未来 disabled/今天描边 */
  function habitCellHTML(def, log, ds, t) {
    const isCount = def.type === 'count';
    const max = Math.max(1, Number(def.max) || 5);
    const showNum = def.showNum !== false;
    const v = typeof log[ds] === 'number' ? log[ds] : (log[ds] ? 1 : 0);
    const on = v > 0;
    const future = ds > t;
    const bg = on ? (isCount ? S.habitColorScale(def.color, v, max) : (def.color || '#aecbfa')) : '#f2f2f4';
    return '<button type="button" class="hb-cell' + (on ? ' on' : '') + (future ? ' future' : '') + (ds === t ? ' today' : '') + '"' +
      ' data-hb-cell="' + esc(def.id) + '" data-date="' + ds + '"' + (future ? ' disabled' : '') +
      ' style="--hc:' + esc(def.color || '#aecbfa') + ';background:' + bg + '"' +
      ' title="' + ds + (on ? (isCount ? ' · ' + v + ' 次' : ' · 已打卡') : '') + '">' +
      (isCount && on && showNum ? '<span class="hb-n">' + v + '</span>' : '') + '</button>';
  }

  function habitsHTML(db) {
    // 预设三例播种（v1.1.9 拍板 5）：**纯内存零副作用**（Storage.ensureHabitSeeds 同款口径，
    // 统计页 habitHeat 共用）——建议带 __seed 标记不落盘；被交互的那条才随交互转正落盘；
    // habitSeeded（删光标记）/ habitPresetGone（删除墓碑）控制重启后哪些还播。
    if (S.ensureHabitSeeds) S.ensureHabitSeeds();
    const hb = db.habits || { defs: [], log: {} };
    const defs = hb.defs || [];
    const aw = hparse(habAnchor);
    const y = aw.getFullYear(), m = aw.getMonth() + 1;
    const daysInMonth = new Date(y, m, 0).getDate();
    const t = U.todayStr();
    const countOf = function (v) { return typeof v === 'number' ? v : (v ? 1 : 0); };
    const isWeek = habView === 'week';
    const pad = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 周一=0
    // 周视图：锚日所在周（周一~周日）7 天
    const wDow = (aw.getDay() + 6) % 7;
    const wMon = new Date(aw.getFullYear(), aw.getMonth(), aw.getDate() - wDow);
    const wSun = new Date(wMon.getFullYear(), wMon.getMonth(), wMon.getDate() + 6);
    // 卡片式月视图（v1.1.6）：每习惯一卡；周视图（v1.2.3 拍板）= **表格**——习惯名左列、周几列头，
    // 行内 7 格（格子/统计/done 态与卡片完全同源，交互零改动）
    function streakOnly(def) {
      return (S.habitCurrentStreak ? S.habitCurrentStreak(def.id) : 0) || 0;
    }
    function statLine(def, log) {
      const isCount = def.type === 'count';
      let monthSum = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        monthSum += countOf(log[y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0')]);
      }
      const streak = (S.habitCurrentStreak ? S.habitCurrentStreak(def.id) : 0) || 0;
      return (isCount ? '本月 ' + monthSum + ' 次' : '本月 ' + monthSum + ' 天') +
        (streak ? ' · 连续 ' + streak + ' 天' : '');
    }
    let cards = '';
    if (isWeek) {
      // 表头：周几 + 日期
      const th = ['一', '二', '三', '四', '五', '六', '日'].map(function (w, i) {
        const d = new Date(wMon.getFullYear(), wMon.getMonth(), wMon.getDate() + i);
        const isToday = hfmt(d) === t;
        return '<div class="hb-th' + (isToday ? ' today' : '') + '">' + w + '</div>';
      }).join('');
      const rows = defs.map(function (def) {
        const log = ((S.getDB().habits || {}).log || {})[def.id] || {};
        const done = countOf(log[t]) > 0;
        const cells = [];
        for (let i = 0; i < 7; i++) {
          cells.push(habitCellHTML(def, log, hfmt(new Date(wMon.getFullYear(), wMon.getMonth(), wMon.getDate() + i)), t));
        }
        return '<div class="hb-tr hb-row' + (done ? ' done' : '') + '" data-hb-card="' + esc(def.id) + '" style="--hc:' + esc(def.color || '#aecbfa') + '">' +
          '<button type="button" class="hb-row-name" data-hb-edit="' + esc(def.id) + '" title="编辑习惯">' +
          '<span class="hb-dot" style="background:' + esc(def.color || '#aecbfa') + '"></span>' +
          '<span class="hb-row-label">' + esc(def.name) + '</span>' +
          (streakOnly(def) ? '<span class="hb-row-streak">连续 ' + streakOnly(def) + ' 天</span>' : '') +
          '</button>' +
          cells.join('') + '</div>';
      }).join('');
      cards = defs.length
        ? '<div class="hb-table"><div class="hb-tr hb-thead"><div class="hb-th hb-th-name">习惯</div>' + th + '</div>' + rows + '</div>'
        : '';
    } else {
      cards = defs.map(function (def) {
        const log = ((S.getDB().habits || {}).log || {})[def.id] || {};
        const cells = [];
        for (let i = 0; i < pad; i++) cells.push('<span class="hb-cell empty"></span>');
        for (let d = 1; d <= daysInMonth; d++) {
          cells.push(habitCellHTML(def, log, y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), t));
        }
        const done = countOf(log[t]) > 0;
        return '<div class="hb-card' + (done ? ' done' : '') + '" data-hb-card="' + esc(def.id) + '" style="--hc:' + esc(def.color || '#aecbfa') + '">' +
          '<button type="button" class="hb-card-head" data-hb-edit="' + esc(def.id) + '" title="编辑习惯">' +
          '<span class="hb-dot" style="background:' + esc(def.color || '#aecbfa') + '"></span>' + esc(def.name) + '</button>' +
          '<div class="hb-card-stat">' + statLine(def, log) + '</div>' +
          '<div class="hb-card-grid">' + cells.join('') + '</div>' +
          '<div class="hb-card-week">' + ['一', '二', '三', '四', '五', '六', '日'].map(function (w) {
            return '<span>' + w + '</span>';
          }).join('') + '</div>' +
          '</div>';
      }).join('');
    }
    const label = isWeek
      ? (wMon.getMonth() + 1) + '/' + wMon.getDate() + ' ~ ' + (wSun.getMonth() + 1) + '/' + wSun.getDate()
      : y + ' 年 ' + m + ' 月';
    // 「今天」弱化链接仅在未锚定时显示（v1.2.0 工具簇统一）
    const anchorIsNow = isWeek
      ? (wMon <= new Date() && new Date() <= wSun)
      : (y === new Date().getFullYear() && m === new Date().getMonth() + 1);
    return '<div class="panel" id="home-habits"><div class="panel-head ch-head">' +
      '<span class="ch-icon">' + UI.icon('flame', 16) + '</span>' +
      '<span class="card-title">习惯打卡</span>' +
      '<div class="ch-nav"><div class="ch-pair">' +
      '<div class="seg-toggle seg-toggle-head hb-view-toggle">' +
      '<button type="button" class="seg-btn' + (isWeek ? ' on' : '') + '" data-hb-view="week">周</button>' +
      '<button type="button" class="seg-btn' + (isWeek ? '' : ' on') + '" data-hb-view="month">月</button>' +
      '</div>' +
      '<div class="seg-nav">' +
      '<button type="button" class="btn-icon" data-hb-mv="-1" title="上一期">' + UI.icon('chevron-left', 14) + '</button>' +
      '<span class="seg-nav-label hb-month-label">' + label + '</span>' +
      '<button type="button" class="btn-icon" data-hb-mv="1" title="下一期">' + UI.icon('chevron-right', 14) + '</button>' +
      '</div>' +
      (anchorIsNow ? '' : '<button type="button" class="tool-link" data-hb-today title="回到今天所在周/月">今天</button>') +
      '</div></div>' +
      '<div class="ch-tools">' +
      '<button type="button" class="home-tool-btn" data-hb-add title="添加习惯">' + UI.icon('plus', 14) + '</button>' +
      '<button type="button" class="home-tool-btn" data-hb-manage title="管理（排序/编辑/删除）">' + UI.icon('settings', 14) + '</button>' +
      '</div></div>' +
      // 表格直出 panel-body（曾套 .hb-cards flex 容器→行宽被内容收缩，名称底框拖长）
      '<div class="panel-body">' + (isWeek
        ? (cards || '<div class="empty-hint muted">还没有习惯项，点「添加」开始记录</div>')
        : '<div class="hb-cards">' + (cards || '<div class="empty-hint muted">还没有习惯项，点「添加」开始记录</div>') + '</div>') +
      '</div></div>';
  }

  /* 习惯管理（v1.2.0）：排序（上移/下移）+ 编辑 + 删除 */
  function openHabitManager() {
    const m = UI.modal({
      title: '习惯管理（拖动顺序 = 卡片顺序）', width: 520,
      bodyHTML: '<div class="mini-table" id="hb-mgr-list"></div>',
      footerHTML: '<button class="btn btn-ghost" data-x="c">关闭</button>',
      onMount: function (w, close) {
        w.querySelector('[data-x=c]').addEventListener('click', close);
        const listBox = w.querySelector('#hb-mgr-list');
        // 列表局部重渲（v1.2.2）：排序不再关弹窗重开——消除整页闪烁
        function paint() {
          const defs = ((S.getDB().habits || {}).defs) || [];
          listBox.innerHTML = defs.length ? defs.map(function (d, i) {
            return '<div class="mini-row op-host">' +
              '<span class="hb-dot" style="background:' + esc(d.color || '#aecbfa') + '"></span>' +
              '<span class="flex1">' + esc(d.name || '未命名') +
              (d.type === 'count' ? '<span class="muted small"> · 计数</span>' : '') + '</span>' +
              '<span class="op-float">' +
              '<button type="button" class="btn-icon" data-hb-move="up" data-idx="' + i + '" title="上移"' + (i === 0 ? ' disabled' : '') + '>' + UI.icon('chevron-up', 14) + '</button>' +
              '<button type="button" class="btn-icon" data-hb-move="down" data-idx="' + i + '" title="下移"' + (i === defs.length - 1 ? ' disabled' : '') + '>' + UI.icon('chevron-down', 14) + '</button>' +
              '<button type="button" class="btn-icon" data-hb-medit="' + esc(d.id) + '" title="编辑">' + UI.icon('pencil', 14) + '</button>' +
              '<button type="button" class="btn-icon" data-hb-mdel="' + esc(d.id) + '" title="删除">' + UI.icon('trash-2', 14) + '</button>' +
              '</span></div>';
          }).join('') : '<p class="muted small">还没有习惯项</p>';
        }
        paint();
        // 事件委托（一次绑定，重渲不失效）
        listBox.addEventListener('click', async function (e) {
          const t = e.target;
          const mv = t.closest ? t.closest('[data-hb-move]') : null;
          if (mv && !mv.disabled) {
            const i = Number(mv.getAttribute('data-idx'));
            const dir = mv.getAttribute('data-hb-move') === 'up' ? -1 : 1;
            const list = ((S.getDB().habits || {}).defs) || [];
            const j = i + dir;
            if (i < 0 || j < 0 || j >= list.length) return;
            const tmp = list[i]; list[i] = list[j]; list[j] = tmp; // 就地换序（defs 顺序=卡片顺序）
            try {
              await S.saveHabits();
              paint();          // 弹窗内就地重排（无闪烁）
              redrawHabits();   // 主页习惯卡局部重绘（非整页）
            } catch (e2) { todoFail(e2); }
            return;
          }
          const ed = t.closest ? t.closest('[data-hb-medit]') : null;
          if (ed) {
            const id = ed.getAttribute('data-hb-medit');
            const d = ((S.getDB().habits || {}).defs).filter(function (x) { return x.id === id; })[0];
            close();
            openHabitEditor(d || null);
            return;
          }
          const del = t.closest ? t.closest('[data-hb-mdel]') : null;
          if (del) {
            const id = del.getAttribute('data-hb-mdel');
            if (!await UI.confirmDialog('删除习惯', '删除「' + (((S.getDB().habits || {}).defs).filter(function (x) { return x.id === id; })[0] || {}).name + '」及其打卡记录？')) return;
            S.removeHabitDef(id).then(function () {
              paint();
              redrawHabits();
              UI.toast('已删除', 'success');
            }).catch(todoFail);
          }
        });
      }
    });
    return m;
  }

  /* 习惯编辑：check/count 类型、渐变最深次数（count 专属）、颜色（快捷色块+颜色盘双向联动）、格心显数 */
  function openHabitEditor(def) {
    const editing = !!def;
    const color = (def && def.color) || HABIT_COLORS[0];
    const type = (def && def.type) || 'check';
    UI.modal({
      title: editing ? '编辑习惯' : '添加习惯', width: 440, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<label class="f-full"><span class="f-label">名称 <span class="req-star">*</span></span>' +
        '<input id="hb-name" value="' + esc(def ? def.name : '') + '" placeholder="如：跑步 / 喝水"></label>' +
        '<label><span class="f-label">类型</span><select id="hb-type">' +
        '<option value="check"' + (type === 'check' ? ' selected' : '') + '>打卡一次（打 / 取消）</option>' +
        '<option value="count"' + (type === 'count' ? ' selected' : '') + '>计数型（一天多次，如喝水）</option>' +
        '</select></label>' +
        '<label id="hb-max-row"' + (type === 'count' ? '' : ' hidden') + '><span class="f-label">多少次最深</span>' +
        '<input type="number" id="hb-max" min="1" max="99" value="' + Math.max(1, Number(def && def.max) || 5) + '">' +
        '<span class="muted small">色块随次数渐深，达到即满色</span></label>' +
        '<label class="f-full"><span class="f-label">颜色</span>' +
        '<div class="hb-color-row"><input type="color" id="hb-colorpick" value="' + esc(/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#aecbfa') + '" title="颜色盘自选">' +
        '<div class="chip-row" id="hb-colors">' +
        HABIT_COLORS.map(function (c) {
          return '<button type="button" class="hb-color-swatch' + (c === color ? ' on' : '') + '" data-hc="' + c + '" style="background:' + c + '"></button>';
        }).join('') + '</div></div></label>' +
        '<label class="f-full cd-repeat-row"><input type="checkbox" id="hb-shownum"' +
        // 默认勾选（域口径 showNum 默认 true）；编辑时按现值，显式 false 才不勾
        ((def ? def.showNum !== false : true) ? ' checked' : '') + '>' +
        '<span>色块中心显示次数（计数型）</span></label></div>',
      footerHTML: (editing ? '<button type="button" class="btn btn-danger" data-hb-del>删除</button>' : '') +
        '<button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        let picked = color;
        w.querySelectorAll('[data-hc]').forEach(function (el) {
          el.addEventListener('click', function () {
            picked = el.getAttribute('data-hc');
            w.querySelectorAll('[data-hc]').forEach(function (x) { x.classList.toggle('on', x === el); });
            const pk = w.querySelector('#hb-colorpick');
            if (pk && /^#[0-9a-fA-F]{6}$/.test(picked)) pk.value = picked;
          });
        });
        // 颜色盘自选（时间日历同款）：选色即入 picked，快捷色块高亮联动
        const pk = w.querySelector('#hb-colorpick');
        if (pk) pk.addEventListener('input', function () {
          picked = pk.value;
          w.querySelectorAll('[data-hc]').forEach(function (x) { x.classList.remove('on'); });
        });
        // 计数型才显示「多少次最深」
        const typeSel = w.querySelector('#hb-type');
        typeSel.addEventListener('change', function () {
          w.querySelector('#hb-max-row').hidden = typeSel.value !== 'count';
        });
        w.querySelector('[data-x=c]').addEventListener('click', close);
        const delBtn = w.querySelector('[data-hb-del]');
        if (delBtn) delBtn.addEventListener('click', async function () {
          if (!(await UI.confirmDialog('删除确认', '删除习惯「' + (def.name || '') + '」及其打卡记录？'))) return;
          try {
            if (S.removeHabitDef) await S.removeHabitDef(def.id);
          } catch (e) {
            UI.toast('删除失败：' + (e.message || '请重试'), 'error');
            return;
          }
          close(); UI.toast('习惯已删除', 'success'); redrawHabits();
        });
        w.querySelector('[data-x=s]').addEventListener('click', async function () {
          const name = w.querySelector('#hb-name').value.trim();
          if (!name) { UI.toast('请填写名称', 'error'); return; }
          const payload = editing
            ? { id: def.id, name: name, color: picked }
            : { id: U.uid(), name: name, color: picked };
          payload.type = typeSel.value === 'count' ? 'count' : 'check';
          // check 型无渐变最深概念（不写 max）
          if (payload.type === 'count') payload.max = Math.max(1, Math.floor(Number(w.querySelector('#hb-max').value) || 5));
          payload.showNum = w.querySelector('#hb-shownum').checked;
          try {
            if (S.saveHabitDef) await S.saveHabitDef(payload);
          } catch (e) {
            UI.toast('保存失败：' + (e.message || '请重试'), 'error');
            return;
          }
          close(); UI.toast(editing ? '已保存' : '已添加习惯', 'success'); redrawHabits();
        });
      }
    });
  }

  /* 习惯热力事件绑定：视图切换/锚日导航/格子打卡/编辑入口。
     重绑语义：redrawHabits 换整块节点后以 document 为根重新走本函数，旧监听随节点回收（不会双绑） */
  function bindHabits(root) {
    const box = root.querySelector('#home-habits');
    if (!box) return;
    // 局部重绘热力面板（v1.1.6）：翻页/切视图不整页刷新——不再跳回页面顶端
    // 周/月视图切换（v1.2.x 拍板 2）：保持锚日，仅重绘本面板
    box.querySelectorAll('[data-hb-view]').forEach(function (el) {
      el.addEventListener('click', function () {
        const v = el.getAttribute('data-hb-view');
        if (habView === v) return;
        habView = v;
        redrawHabits();
      });
    });
    // 「今天」：锚日回今天（月=今天所在月、周=今天所在周）
    const todayBtn = box.querySelector('[data-hb-today]');
    if (todayBtn) todayBtn.addEventListener('click', function () {
      habAnchor = U.todayStr();
      redrawHabits();
    });
    box.querySelectorAll('[data-hb-mv]').forEach(function (el) {
      el.addEventListener('click', function () {
        const delta = Number(el.getAttribute('data-hb-mv'));
        const aw = hparse(habAnchor);
        if (habView === 'week') {
          // 周视图 ‹ › 翻周（锚日 ±7 天）
          habAnchor = hfmt(new Date(aw.getFullYear(), aw.getMonth(), aw.getDate() + delta * 7));
        } else {
          // 月视图 ‹ › 翻月：锚日换到目标月同日（短月夹到月末）
          const target = new Date(aw.getFullYear(), aw.getMonth() + delta, 1);
          const dim = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
          target.setDate(Math.min(aw.getDate(), dim));
          habAnchor = hfmt(target);
        }
        redrawHabits();
      });
    });
    const addBtn = box.querySelector('[data-hb-add]');
    if (addBtn) addBtn.addEventListener('click', function () { openHabitEditor(null); });
    const mgrBtn = box.querySelector('[data-hb-manage]');
    if (mgrBtn) mgrBtn.addEventListener('click', openHabitManager);
    box.querySelectorAll('[data-hb-edit]').forEach(function (el) {
      el.addEventListener('click', function () {
        const def = ((S.getDB().habits || {}).defs || []).find(function (x) { return x.id === el.getAttribute('data-hb-edit'); });
        if (def) openHabitEditor(def);
      });
    });
    box.querySelectorAll('[data-hb-cell]').forEach(function (el) {
      const hid = el.getAttribute('data-hb-cell');
      const ds = el.getAttribute('data-date');
      const def = ((S.getDB().habits || {}).defs || []).find(function (x) { return x.id === hid; });
      const isToday = ds === U.todayStr();
      if (def && def.type === 'count') {
        if (isToday) {
          // 计数习惯今日格：点击 +1、右键 -1（v1.1.6 改版：原今日行操作迁到今日格）
          el.addEventListener('click', function () {
            if (el.disabled) return;
            bumpHabitToday(hid, 1, box);
          });
          el.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            if (el.disabled) return;
            bumpHabitToday(hid, -1, box);
          });
        } else {
          // 计数习惯历史格：弹小编辑（改次数/清零），避免误触连加
          el.addEventListener('click', function () {
            if (el.disabled) return;
            openHabitDayEditor(def, ds);
          });
        }
      } else {
        el.addEventListener('click', function () {
          if (el.disabled) return;
          toggleHabitAt(hid, ds, box, el);
        });
      }
    });
  }

  /* 打卡交互（v1.1.5）：乐观更新——点击即时变色/切状态 + toast 确认，不整页刷新（消除延迟）。
     状态以 db 同步现值派生（toggleHabit/setHabitCount 是同步改内存再落盘）：
     - 不依赖格子 class（翻月后今日格不在 DOM，pill 也能正确切态）
     - 今日 pill 只反映「今天」的次数——补打/取消历史格不动 pill
     - 落盘失败：数据层已回滚内存，这里按 db 现值重绘（含失败前的连点），保持三处一致 */
  async function toggleHabitAt(habitId, dateStr, box, cellEl) {
    const def = ((S.getDB().habits || {}).defs || []).find(function (x) { return x.id === habitId; }) || {};
    const cur = S.habitCountOf ? S.habitCountOf(habitId, dateStr) : 0;
    const on = cur <= 0;
    if (cellEl) renderHabitDay(box, habitId, dateStr, on ? 1 : 0, def);
    UI.toast(on ? '已打卡 ✓' : '已取消打卡', on ? 'success' : 'info');
    try {
      if (S.toggleHabit) await S.toggleHabit(habitId, dateStr);
      updateHabitStat(box, habitId);
      redrawPlansBrief(); // v1.3.0 二期：打卡后人生计划速览即时联动
    } catch (e) {
      const now = S.habitCountOf ? S.habitCountOf(habitId, dateStr) : 0;
      if (cellEl) renderHabitDay(box, habitId, dateStr, now, def);
      updateHabitStat(box, habitId);
      UI.toast('打卡失败：' + (e.message || '请重试'), 'error');
    }
  }

  /* 计数习惯今日 +1/-1（v1.1.5 梯度式）：乐观更新格子色/数字，失败按 db 现值重绘 */
  async function bumpHabitToday(habitId, delta, box) {
    const t = U.todayStr();
    const def = ((S.getDB().habits || {}).defs || []).find(function (x) { return x.id === habitId; }) || {};
    const cur = S.habitCountOf ? S.habitCountOf(habitId, t) : 0;
    const next = Math.max(0, cur + delta);
    renderHabitDay(box, habitId, t, next, def);
    UI.toast(next > 0 ? ('已打卡 ' + next + ' 次 ✓') : '已清零', next > 0 ? 'success' : 'info');
    try {
      if (S.setHabitCount) await S.setHabitCount(habitId, t, next);
      updateHabitStat(box, habitId);
      redrawPlansBrief(); // v1.3.0 二期：打卡后人生计划速览即时联动
    } catch (e) {
      const now = S.habitCountOf ? S.habitCountOf(habitId, t) : 0;
      renderHabitDay(box, habitId, t, now, def);
      updateHabitStat(box, habitId);
      UI.toast('打卡失败：' + (e.message || '请重试'), 'error');
    }
  }

  /* 人生计划速览局部重绘（v1.3.0 二期）：打卡后百分比/进度条即时联动（redrawHabits 同款换节点）。
     换节点后必须重绑深链（事件是按节点绑定的）；重绑的 data-plan-go 处理要与 bind() 保持一致口径 */
  function redrawPlansBrief() {
    const host = document.getElementById('home-plans');
    if (!host || !planBriefHTML) return;
    try {
      const tmp = document.createElement('div');
      tmp.innerHTML = planBriefHTML();
      const node = tmp.firstElementChild;
      if (!node) return;
      host.replaceWith(node);
      // 深链重绑（节点已换，事件委托在 bind() 里按节点绑定）
      node.querySelectorAll('[data-plan-go]').forEach(function (el) {
        el.addEventListener('click', function (e) {
          e.stopPropagation();
          const per = el.getAttribute('data-plan-period');
          if (per && window.PlansView && window.PlansView.goto) {
            window.PlansView.goto(per, el.getAttribute('data-plan-key'));
          } else if (window.PlansView && window.PlansView.resetState) {
            // 「全部」分支：清深链残留态（与首绑路径一致，v1.3.2 试用修正）
            window.PlansView.resetState();
          }
          if (window.App && window.App.go) window.App.go('plans');
        });
      });
    } catch (e) { /* 局部重绘失败不影响主流程 */ }
  }

  /* 单日格子重绘（次数→梯度色/数字），乐观更新共用；今日格变化同步卡片 done 态（拍板 1） */
  function renderHabitDay(box, habitId, dateStr, n, def) {
    const cell = box.querySelector('[data-hb-cell="' + habitId + '"][data-date="' + dateStr + '"]');
    if (!cell) return;
    const isCount = def && def.type === 'count';
    const max = Math.max(1, Number(def && def.max) || 5);
    const on = n > 0;
    cell.classList.toggle('on', on);
    cell.style.background = on
      ? (isCount ? S.habitColorScale(def.color, n, max) : ((def && def.color) || '#aecbfa'))
      : '#f2f2f4';
    cell.innerHTML = (isCount && on && def.showNum !== false) ? '<span class="hb-n">' + n + '</span>' : '';
    cell.title = dateStr + (on ? (isCount ? ' · ' + n + ' 次' : ' · 已打卡') : '');
    // 完成态即时切换（与格子变色同步）：done 只看「今天」
    if (dateStr === U.todayStr()) {
      const card = box.querySelector('[data-hb-card="' + habitId + '"]');
      if (card) card.classList.toggle('done', on);
    }
  }

  /* 卡片数据行更新（v1.1.6 改版）：本月 N 次/天 · 连续 M 天（从 db 重算）+ done 态一并更新 */
  function updateHabitStat(box, habitId) {
    const card = box.querySelector('[data-hb-card="' + habitId + '"]');
    if (!card) return;
    const stat = card.querySelector('.hb-card-stat');
    if (!stat) return;
    const def = ((S.getDB().habits || {}).defs || []).find(function (x) { return x.id === habitId; }) || {};
    const [y, m] = habAnchor.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const log = ((S.getDB().habits || {}).log || {})[habitId] || {};
    const countOf = function (v) { return typeof v === 'number' ? v : (v ? 1 : 0); };
    let monthSum = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      monthSum += countOf(log[ds]);
    }
    const streak = (S.habitCurrentStreak ? S.habitCurrentStreak(habitId) : 0) || 0;
    stat.textContent = (def.type === 'count' ? '本月 ' + monthSum + ' 次' : '本月 ' + monthSum + ' 天') +
      (streak ? ' · 连续 ' + streak + ' 天' : '');
    // 完成态（拍板 1）：今日已打卡 → .hb-card.done（对齐 home-check.done），无文字提示
    card.classList.toggle('done', (S.habitCountOf ? S.habitCountOf(habitId, U.todayStr()) : 0) > 0);
  }

  /* 计数习惯：历史日小编辑弹层（改次数/清零） */
  function openHabitDayEditor(def, dateStr) {
    const cur = S.habitCountOf ? S.habitCountOf(def.id, dateStr) : 0;
    UI.modal({
      title: def.name + ' · ' + dateStr, width: 380, formGuard: true,
      bodyHTML: '<div class="form-grid">' +
        '<label class="f-full"><span class="f-label">当日次数</span>' +
        '<div class="tag-add-row">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-hd="-1">' + UI.icon('minus', 14) + '</button>' +
        '<input type="number" min="0" max="99" id="hd-n" value="' + cur + '" style="width:90px;text-align:center">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-hd="1">' + UI.icon('plus', 14) + '</button>' +
        '</div></label></div>' +
        '<p class="muted small">保存后色块深浅随次数变化（' + Math.max(1, Number(def.max) || 5) + ' 次最深）</p>',
      footerHTML: '<button type="button" class="btn btn-ghost" data-hd="0">清零</button>' +
        '<button type="button" class="btn btn-ghost" data-x="c">取消</button>' +
        '<button type="button" class="btn btn-primary" data-x="s">保存</button>',
      onMount: function (w, close) {
        const inp = w.querySelector('#hd-n');
        // 次数上限 0~99（v1.1.9 拍板 4，与定义层 max=99 对齐）：+/− 与直接输入都限幅
        const clampN = function (v) { return Math.min(99, Math.max(0, Math.floor(Number(v) || 0))); };
        w.querySelectorAll('[data-hd]').forEach(function (b) {
          b.addEventListener('click', function () {
            const d = Number(b.getAttribute('data-hd'));
            if (d === 0) { inp.value = '0'; return; }
            inp.value = String(clampN((Number(inp.value) || 0) + d));
          });
        });
        inp.addEventListener('input', function () {
          if (inp.value === '') return; // 允许清空重输，保存时再兜底
          const n = clampN(inp.value);
          if (String(n) !== inp.value) inp.value = String(n);
        });
        w.querySelector('[data-x=c]').addEventListener('click', close);
        w.querySelector('[data-x=s]').addEventListener('click', async function () {
          const n = clampN(inp.value);
          try {
            if (S.setHabitCount) await S.setHabitCount(def.id, dateStr, n);
          } catch (e) {
            UI.toast('保存失败：' + (e.message || '请重试'), 'error');
            return;
          }
          close();
          UI.toast(n > 0 ? ('已记录 ' + n + ' 次') : '已清零', 'success');
          redrawHabits();
          redrawPlansBrief(); // v1.3.0 二期：计划速览联动
        });
      }
    });
  }

  function homeQuick(id, icon, label, color) {
    return '<button class="home-quick" id="' + id + '" style="--hq:' + color + '">' +
      '<span class="home-quick-ic">' + UI.icon(icon, 28) + '</span>' +
      '<span class="home-quick-label">' + label + '</span></button>';
  }

  function homeCheck(id, icon, label, done) {
    return '<button class="home-check' + (done ? ' done' : '') + '" id="' + id + '">' +
      UI.icon(icon, 20) + '<span>' + label + '</span>' +
      '<span class="home-check-state">' + (done ? '今日已打 ✓' : '去打卡') + '</span></button>';
  }
  /* 美食四合一分餐打卡（v1.2.5 拍板 Q1）：早/中/晚/加绿色分餐格，可重复打卡（一顿一条记录），
     状态行=已打卡 x 顿；hover 格出 −1（删该餐最近一条，只动本餐别） */
  const MEAL_SLOTS = [['早', '早餐'], ['中', '午餐'], ['晚', '晚餐'], ['加', '加餐']];
  function homeCheckFood(foodDone) {
    const cnt = {};
    (foodDone || []).forEach(function (f) { cnt[f.meal] = (cnt[f.meal] || 0) + 1; });
    return '<div class="home-check' + ((foodDone || []).length ? ' done' : '') + '" id="hc-food">' +
      '<button type="button" class="home-check-main" id="hc-food-main">' + UI.icon('utensils', 20) + '<span>美食打卡</span></button>' +
      '<span class="home-check-meals">' + MEAL_SLOTS.map(function (p) {
        const n = cnt[p[1]] || 0;
        return '<span class="meal-slot' + (n ? ' on' : '') + '" data-meal="' + p[1] + '" title="' + p[1] + '（点击 +1；− 撤销最近一条）">' +
          p[0] + (n > 1 ? '<i>' + n + '</i>' : '') +
          (n ? '<button type="button" class="meal-del" data-meal-del="' + p[1] + '" title="撤销最近一条' + p[1] + '">−</button>' : '') +
          '</span>';
      }).join('') + '</span>' +
      '<span class="home-check-state">已打卡 ' + (foodDone || []).length + ' 顿</span></div>';
  }
  /* 打卡行局部重绘：换 #home-checks 节点 + 重绑；顺带同步刷新「今日概览」（拍板 2：打卡后即时） */
  function redrawChecks() {
    const box = document.getElementById('home-checks');
    if (!box) { window.App.refresh(); return; }
    const db = S.getDB();
    const t = U.todayStr();
    const foodDone = (db.food || []).filter(function (f) { return f.date === t; });
    const outfitDone = (db.outfits || []).filter(function (o) { return o.date === t; });
    box.innerHTML =
      homeCheck('hc-outfit', 'shirt', '穿搭打卡', outfitDone.length) +
      homeCheckFood(foodDone);
    bindChecks(box, outfitDone, foodDone);
    // 今日概览同步刷新（拍板 2：打卡后即时，不等整页）
    const ov = document.getElementById('home-overview');
    if (ov) {
      const todayBills = ((db.wallet || {}).bills || []).filter(function (b) { return b.date === t; });
      let todayExp = 0, todayInc = 0;
      todayBills.forEach(function (b) {
        const a = Math.abs(Number(b.amount) || 0);
        if (b.type === 'income') todayInc += a; else if (b.type === 'expense') todayExp += a;
      });
      ov.outerHTML = overviewHTML(todayBills, todayExp, todayInc, outfitDone, foodDone);
    }
  }
  /* 打卡行事件：穿搭/美食主钮=开对应编辑器；分餐格点=打开美食编辑器**添加该餐**（非直接打卡，
     与美食日历同语义）；hover −=撤销该餐最近一条（只动本餐别防删错，stopPropagation 防误触格子） */
  function bindChecks(root, outfitDone, foodDone) {
    const oc = root.querySelector('#hc-outfit');
    if (oc) oc.addEventListener('click', function () {
      const rec = (outfitDone || [])[0] || null;
      window.Views.openOutfitEditor(U.todayStr(), rec);
    });
    const fm = root.querySelector('#hc-food-main');
    if (fm) fm.addEventListener('click', function () {
      const rec = (foodDone || [])[0] || null;
      window.FoodView.openFoodEditor(U.todayStr(), rec);
    });
    // 分餐格（拍板修正）：点=打开美食编辑器**添加该餐**（同美食日历语义），非直接打卡；
    // hover − 撤销该餐最近一条（只动本餐别，防删错）
    root.querySelectorAll('.meal-slot').forEach(function (el) {
      el.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('.meal-del')) return; // − 钮不触发
        const name = el.getAttribute('data-meal');
        window.FoodView.openFoodEditor(U.todayStr(), null, name);
      });
    });
    root.querySelectorAll('.meal-del').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        const name = el.getAttribute('data-meal-del');
        const t = U.todayStr();
        // 最近一条=本餐别当天最后录入的一条（数组序）；其他餐别/其他日子不碰
        const food = S.getDB().food || [];
        let idx = -1;
        food.forEach(function (f, i) { if (f.date === t && f.meal === name) idx = i; });
        if (idx < 0) { redrawChecks(); return; }
        S.removeFood(food[idx].id).then(function () {
          UI.toast('已撤销一条 ' + name, 'success');
          redrawChecks();
        }).catch(function (err) { UI.toast('撤销失败：' + ((err && err.message) || err), 'error'); });
      });
    });
  }

  /* 卡头两态响应式（v1.2.0 拍板）：卡宽 ≥560px → head-wide（日期行回第一行靠右）。
     ResizeObserver 驱动（确定生效）；@container 规则同效兜底 */
  function bindHeadResponsive() {
    ['home-todos', 'home-habits'].forEach(function (id) {
      const panel = document.getElementById(id);
      if (!panel || panel.__headRO) return;
      const head = panel.querySelector('.panel-head');
      if (!head) return;
      const apply = function () { head.classList.toggle('head-wide', panel.clientWidth >= 560); };
      apply();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(apply);
        ro.observe(panel);
        panel.__headRO = ro;
      }
    });
  }
  /* v1.2.0：待办卡局部重绘（翻页/勾选不整页刷新、不弹回页首——交互铁律） */
  function redrawTodos() {
    const host = document.getElementById('home-todos');
    if (!host) { window.App.refresh(); return; }
    host.outerHTML = todoWeekHTML();
    bindTodoCards(document);
    bindHeadResponsive();
  }
  /* 习惯卡局部重绘（同铁律）：翻页/保存/打卡只重建本卡 */
  function redrawHabits() {
    const host = document.getElementById('home-habits');
    if (!host) { window.App.refresh(); return; }
    host.outerHTML = habitsHTML(S.getDB());
    bindHabits(document);
    bindHeadResponsive();
  }
  function bindTodoCards(root) {
    // 桌面小窗切换（v1.2.2，待办卡标题旁）：互斥单窗——开小窗关主窗
    const wBtn = root.querySelector('#btn-widget');
    if (wBtn) wBtn.addEventListener('click', function () {
      fetch('/api/window-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'widget' })
      }).catch(function () {
        UI.toast('切换失败（服务未开？）', 'error');
      });
    });
    // 点击条目主体=编辑（v1.2.2）；完成/跳过/撤销按钮各自处理不冒泡误触
    root.querySelectorAll('[data-todo-edit]').forEach(function (row) {
      row.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('button')) return;
        const id = row.getAttribute('data-todo-edit');
        const d = (((S.getDB().todos || {}).defs) || []).filter(function (x) { return x.id === id; })[0];
        if (d) openTodoEditor(d, function () { redrawTodos(); });
      });
    });
    root.querySelectorAll('[data-todo-done]').forEach(function (b) {
      b.addEventListener('click', function () {
        S.setTodoDone(b.getAttribute('data-todo-done'), b.getAttribute('data-todo-date'), 'done')
          .then(function () { redrawTodos(); UI.toast('已完成', 'success'); }, todoFail);
      });
    });
    root.querySelectorAll('[data-todo-skip]').forEach(function (b) {
      b.addEventListener('click', function () {
        S.setTodoDone(b.getAttribute('data-todo-skip'), b.getAttribute('data-todo-date'), 'skipped')
          .then(function () { redrawTodos(); UI.toast('已跳过今天', 'success'); }, todoFail);
      });
    });
    root.querySelectorAll('[data-todo-undo]').forEach(function (b) {
      b.addEventListener('click', function () {
        S.setTodoDone(b.getAttribute('data-todo-undo'), b.getAttribute('data-todo-date'), '')
          .then(function () { redrawTodos(); UI.toast('已恢复未决', 'success'); }, todoFail);
      });
    });
    /* 撤销今日状态入口在「管理」弹窗（v1.2.0：主页已完成行不放撤销） */
    const todoAdd = root.querySelector('#todo-add');
    if (todoAdd) todoAdd.addEventListener('click', function () { openTodoEditor(null); });
    const todoMg = root.querySelector('#todo-manage');
    if (todoMg) todoMg.addEventListener('click', openTodoManager);
    // 周翻动（v1.2.2）：‹ 周 › +「今天」回锚
    const twPrev = root.querySelector('#tw-prev');
    const twNext = root.querySelector('#tw-next');
    const twToday = root.querySelector('#tw-today');
    if (twPrev) twPrev.addEventListener('click', function () {
      const base = todoWeekStart || twMonday(U.todayStr());
      todoWeekStart = twAddDays(base, -7);
      redrawTodos();
    });
    if (twNext) twNext.addEventListener('click', function () {
      const base = todoWeekStart || twMonday(U.todayStr());
      todoWeekStart = twAddDays(base, 7);
      redrawTodos();
    });
    if (twToday) twToday.addEventListener('click', function () {
      todoWeekStart = '';
      redrawTodos();
    });
    // hover 预览卡已按拍板移除（曾固定浮层滞留左下角）
  }

  /* 总绑定入口：待办 / 计划速览深链 / 五大快捷 / 打卡行 / 天气推荐 / 倒计时 / 习惯热力。
     速览深链两分支：带 data-plan-period → PlansView.goto 对齐期次；「全部」→ resetState 清残留态再跳页 */
  function bind(root, outfitDone, foodDone) {
    // v1.2.0 待办事项交互（独立绑定，局部重绘用同一入口）
    bindTodoCards(root);
    root.querySelectorAll('[data-plan-go]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        const per = el.getAttribute('data-plan-period');
        if (per && window.PlansView && window.PlansView.goto) {
          // 深链（#21）：先对齐目标周期档/期次再跳页
          window.PlansView.goto(per, el.getAttribute('data-plan-key'));
        } else if (window.PlansView && window.PlansView.resetState) {
          // 三期：「全部」按钮复位模块态——否则上次深链的期次/筛选残留，落不到默认本期月档
          window.PlansView.resetState();
        }
        if (window.App && window.App.go) window.App.go('plans');
      });
    });
    const _hqD = root.querySelector('#hq-digital'); if (_hqD) _hqD.addEventListener('click', function () {
      window.Views.openItemEditor(null, 'digital');
    });
    const _hqC = root.querySelector('#hq-clothing'); if (_hqC) _hqC.addEventListener('click', function () {
      window.Views.openItemEditor(null, 'clothing');
    });
    const _hqL = root.querySelector('#hq-life'); if (_hqL) _hqL.addEventListener('click', function () {
      window.Views.openItemEditor(null, 'life');
    });
    const _hqB = root.querySelector('#hq-bill'); if (_hqB) _hqB.addEventListener('click', function () {
      window.WalletView.openBillForm(null);
    });
    const _hqT = root.querySelector('#hq-ticket'); if (_hqT) _hqT.addEventListener('click', function () {
      // 直接弹「添加票据」（与其他四个快捷按钮直开编辑器的行为一致，v1.2.7）
      window.TicketsView.openEditor(null);
    });
    // 打卡（v1.2.5：美食四合一分餐格 + 穿搭单打卡）——独立绑定，局部重渲复用
    bindChecks(root, outfitDone, foodDone);
    // 天气穿搭推荐卡（沿用穿搭日历的推荐渲染）
    const weatherCard = root.querySelector('#home-weather');
    if (weatherCard && window.Views && window.Views.renderOutfitRec) {
      window.Views.renderOutfitRec(weatherCard);
    }
    // 倒计时：添加 / 点卡编辑（v1.1.5）——独立绑定函数，局部重绘复用
    bindCountdowns(root);
    // 热力打卡（v1.1.5）
    bindHabits(root);
  }

  /* 倒计时卡事件绑定（v1.2.0 拆出：局部重绘后复绑，同 redrwTodos/redrawHabits 铁律） */
  function bindCountdowns(root) {
    root.querySelectorAll('[data-cd-add]').forEach(function (el) {
      el.addEventListener('click', function () { openCountdownEditor(null); });
    });
    // 过期折叠组展开/收起（v1.1.9 拍板 3，默认收起）
    root.querySelectorAll('[data-cd-exp-toggle]').forEach(function (el) {
      el.addEventListener('click', function () {
        const body = root.querySelector('[data-cd-exp-body]');
        if (!body) return;
        body.hidden = !body.hidden;
        el.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
      });
    });
    root.querySelectorAll('[data-cd-edit]').forEach(function (el) {
      el.addEventListener('click', function () {
        const rec = (S.getDB().settings.countdowns || []).find(function (c) { return c.id === el.getAttribute('data-cd-edit'); });
        openCountdownEditor(rec || null);
      });
    });
  }

  /* 倒计时列表重算（排序口径与 render 一致）+ 卡局部重绘（交互铁律：不弹回页首） */
  function cdListNow() {
    const t = U.todayStr();
    const db = S.getDB();
    const list = (Array.isArray(db.settings.countdowns) ? db.settings.countdowns : [])
      .filter(function (c) { return c && c.date; })
      .map(function (c) { return { c: c, left: cdDaysLeft(t, c) }; });
    list.sort(function (a, b) {
      const fa = isFinite(a.left), fb = isFinite(b.left);
      if (fa !== fb) return fa ? -1 : 1;
      if (!fa) return 0;
      const ua = a.left >= 0, ub = b.left >= 0;
      if (ua !== ub) return ua ? -1 : 1;
      return ua ? a.left - b.left : b.left - a.left;
    });
    return list;
  }
  function redrawCountdowns() {
    const host = document.getElementById('home-cd');
    if (!host) { window.App.refresh(); return; }
    host.outerHTML = countdownsHTML(cdListNow());
    bindCountdowns(document);
  }

  return {
    render: render,
    openTodoEditor: openTodoEditor, // 时间日历计划段编辑复用
    // 稽核修复：账号切换清习惯视图状态，防跨账号残留
    resetState: function () {
      habView = 'week';
      habAnchor = U.todayStr();
      todoViewDate = '';
    }
  };
})();
