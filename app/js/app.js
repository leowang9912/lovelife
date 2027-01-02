/* app.js — 启动页 / 账号选择 / 全局搜索 / 路由（人生管家 lovelife） */
window.App = (function () {
  const S = window.Storage;
  const U = window.Utils;

  /* 前端资源版本：与 version.json 的程序版本分开校验。
     两者不一致 = 更新只换了一半（如 exe 新但 app/ 旧），设置页会提示手动覆盖。 */
  const FRONTEND_VERSION = "1.3.2";
  // 发版时此常量须与 version.json 同步 bump；设置页按「清单/程序/前端」三串相等判定更新是否完整落地

  let current = 'home'; // 默认首屏=我的主页（v1.1.2）
  let booted = false;

  const NAV = [
    { id: 'home', label: '我的主页', icon: 'house' },
    { id: 'plan', label: '我的统计', icon: 'chart-column' },
    { id: 'timeline', label: '时间日历', icon: 'clock' },
    { id: 'digital', label: '我的数码', icon: 'gamepad-2' },
    { id: 'clothing', label: '我的衣橱', icon: 'shirt' },
    { id: 'life', label: '我的生活', icon: 'heart' },
    { id: 'wallet', label: '我的钱袋', icon: 'wallet' },
    { id: 'tickets', label: '我的票据', icon: 'ticket' },
    { id: 'plans', label: '人生计划', icon: 'target' },
    { id: 'outfits', label: '穿搭日历', icon: 'calendar-days' },
    { id: 'food', label: '美食日历', icon: 'utensils' },
    { id: 'settings', label: '设置', icon: 'settings' }
  ];

  const AVATARS = ['😊', '😎', '🐱', '🐶', '🦊', '🐼', '🦁', '🌟', '🌙', '🍀',
    '🔥', '💎', '🎨', '🎧', '🍰', '🚀', '🌈', '🦋', '🌊', '🍑',
    '⚽', '🎮', '📚', '☕'];

  // 侧栏导航顺序：settings.navOrder 可在设置中排序。
  // 新增模块（未登记于 navOrder）按 NAV 原位置插入到前驱之后（曾一律垫底——时间日历被钉到设置后，与实际排布漂移）
  function navOrdered(db) {
    const raw = (db && db.settings && db.settings.navOrder) || [];
    const byId = {};
    NAV.forEach(function (n) { byId[n.id] = n; });
    const order = raw.filter(function (id) { return byId[id]; });
    const known = {};
    order.forEach(function (id) { known[id] = true; });
    const out = order.map(function (id) { return byId[id]; });
    NAV.forEach(function (n, ni) {
      if (known[n.id]) return;
      // 插到「NAV 前驱里最后一个已就位项」的后面；前驱都没就位则放头部
      let at = 0;
      for (let i = ni - 1; i >= 0; i--) {
        const idx = out.findIndex(function (x) { return x.id === NAV[i].id; });
        if (idx >= 0) { at = idx + 1; break; }
      }
      out.splice(at, 0, n);
    });
    return out;
  }

  function go(id) {
    current = id;
    render();
  }

  /* 用户导航入口（侧栏点击/搜索直达）专用：弹窗跨页残留治理（v1.2.9）——
     带表单弹窗先确认再离开；普通弹窗静默关。程序化 go() 不拦（应用内跳转惯用留弹窗） */
  function userGo(id) {
    if (window.UI && UI.anyOpenModal && UI.anyOpenModal()) {
      UI.askLeaveModals().then(function (ok) { if (ok) go(id); });
      return;
    }
    go(id);
  }

  function refresh() { render(); }

  /* 账号切换后统一重置各模块状态（A3）：清 filter/search/排序缓存（排序记忆按新账号
     listSort 重读）、统计周期 statRange 回默认——防上一账号的筛选/搜索/排序状态残留 */
  function resetModuleStates() {
    if (window.Views && window.Views.resetState) window.Views.resetState();
    if (window.LifeView && window.LifeView.resetState) window.LifeView.resetState();
    if (window.WalletView && window.WalletView.resetState) window.WalletView.resetState();
    if (window.PlanView && window.PlanView.resetState) window.PlanView.resetState();
    if (window.FoodView && window.FoodView.resetState) window.FoodView.resetState();
    if (window.HomeView && window.HomeView.resetState) window.HomeView.resetState();
    if (window.TimelineView && window.TimelineView.resetState) window.TimelineView.resetState();
    if (window.TicketsView && window.TicketsView.resetState) window.TicketsView.resetState();
    if (window.PlansView && window.PlansView.resetState) window.PlansView.resetState();
    if (window.SettingsView && window.SettingsView.resetState) window.SettingsView.resetState();
  }
  S.onAccountChange(resetModuleStates);

  /* v1.3.0 二期：数据变更订阅——人生计划页打开时，任何域落盘后无弹窗则刷新主区
     （打卡↔计划同步的视图侧闭环：习惯页/首页打卡后计划页数字即时联动）。
     去抖防连环刷新；只在计划页在屏时触发（不动其他页录入） */
  S.onChange(U.debounce(function () {
    try {
      if (window.UI && UI.anyOpenModal && UI.anyOpenModal()) return;
      if (document.querySelector('.pl-bar') && document.getElementById('app')) refresh();
    } catch (e) { /* 刷新失败不影响主流程 */ }
  }, 250));

  /* ---------- 启动页 / 账号选择（横向一排） ---------- */
  function avatarPickerHTML(current) {
    return '<div class="avatar-grid">' + AVATARS.map(function (a) {
      return '<div class="avatar-opt' + (a === current ? ' on' : '') + '" data-av="' + a + '">' + a + '</div>';
    }).join('') + '</div>';
  }

  function bindAvatarPicker(wrap, inputSelector) {
    wrap.querySelectorAll('.avatar-opt').forEach(function (el) {
      el.addEventListener('click', function () {
        wrap.querySelectorAll('.avatar-opt').forEach(function (x) { x.classList.remove('on'); });
        el.classList.add('on');
        const inp = wrap.querySelector(inputSelector);
        if (inp) inp.value = el.getAttribute('data-av');
      });
    });
  }

  function showAccountPicker() {
    const app = document.getElementById('app');
    const session = S.getSession() || { accounts: [] };
    const accounts = session.accounts || [];
    app.innerHTML =
      '<div class="connect-screen">' +
      '<div class="connect-card">' +
      '<div class="connect-icon">∞</div>' +
      '<h1>人生管家</h1>' +
      '<p class="muted">选择账号进入 · 数据彼此独立</p>' +
      '<div class="acc-row">' +
      accounts.map(function (a) {
        return '<div class="acc-card" data-acc="' + a.id + '">' +
          '<div class="acc-avatar">' + U.escapeHtml(a.icon || '😊') + '</div>' +
          '<div class="acc-name">' + U.escapeHtml(a.name) + '</div></div>';
      }).join('') +
      '<div class="acc-card acc-add" id="btn-new-acc"><div class="acc-avatar">＋</div><div class="acc-name">新建账号</div></div>' +
      '</div>' +
      '<label class="chip-check remember"><input type="checkbox" id="remember"' +
      (session.lastAccountId ? ' checked' : '') + '><span>记住上次账号，下次自动进入</span></label>' +
      '<p class="muted small" id="acc-tip"></p>' +
      '</div></div>';

    app.querySelectorAll('[data-acc]').forEach(function (el) {
      el.addEventListener('click', async function () {
        const id = el.getAttribute('data-acc');
        const remember = app.querySelector('#remember').checked;
        try {
          await S.selectAccount(id);
          const db = S.getDB();
          db.settings.rememberAccount = remember;
          await S.saveSettings();
          await fetch('/api/account', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'select', id: remember ? id : '' })
          });
          render();
        } catch (e) {
          console.error('账号进入失败', e);
          const tip = document.getElementById('acc-tip');
          if (tip) tip.textContent = e.message;
          else window.UI.toast(e.message, 'error');
        }
      });
    });
    app.querySelector('#btn-new-acc').addEventListener('click', function () {
      window.UI.modal({
        title: '新建账号', width: 560,
        bodyHTML: '<div class="form-grid">' +
          '<label class="f-full"><span class="f-label">昵称</span><input id="na-name" placeholder="如：我 / 妈妈"></label>' +
          '<div class="f-full"><span class="f-label">选择头像</span><input type="hidden" id="na-icon" value="😊">' +
          avatarPickerHTML('😊') + '</div></div>',
        footerHTML: '<button class="btn btn-ghost" data-x="c">取消</button><button class="btn btn-primary" data-x="s">创建并进入</button>',
        onMount: function (w, c) {
          bindAvatarPicker(w, '#na-icon');
          w.querySelector('[data-x=c]').addEventListener('click', c);
          w.querySelector('[data-x=s]').addEventListener('click', async function () {
            const name = w.querySelector('#na-name').value.trim();
            if (!name) { window.UI.toast('请填写昵称', 'error'); return; }
            try {
              const acc = await S.createAccount(name, w.querySelector('#na-icon').value || '😊');
              await S.selectAccount(acc.id);
              c(); render();
            } catch (e) {
              window.UI.toast(e.message, 'error');
            }
          });
        }
      });
    });
  }

  /* ---------- 主界面 ---------- */
  function render() {
    // 渲染管线：每次整壳重建（侧栏+主区），再按 current 分发到各 View.render(main)、逐控件重绑。
    // 改它要注意：新增 document 级监听须学 docClickBound 只绑一次，否则每次 render 泄漏一个；弹窗挂 body 不受重渲染影响
    const app = document.getElementById('app');
    if (!S.getDB()) {
      showAccountPicker();
      return;
    }
    const db = S.getDB();
    // 侧栏宽度（v1.0.8）：恢复上次拖拽保存的宽度；v1.2.01 图标模式（拖到阈值下自动切换）
    const savedW = Number(db.settings.sidebarWidth) || 200;
    document.documentElement.style.setProperty('--sidebar-w', savedW + 'px');
    document.documentElement.classList.toggle('side-icon-only', savedW < 165);
    const navHidden = db.settings.navHidden || [];
    app.innerHTML =
      '<aside class="sidebar">' +
      '<div class="side-search"><span class="side-search-ic">' + window.UI.icon('search', 18) + '</span>' +
      '<input id="global-search" placeholder="快速搜索"><span class="side-kbd">Ctrl K</span>' +
      '<div class="search-results" id="search-results"></div></div>' +
      '<nav class="nav">' + navOrdered(db).filter(function (n) {
        return n.id !== 'settings' && navHidden.indexOf(n.id) < 0; // v1.2.01 屏蔽模块
      }).map(function (n) {
        return '<a class="nav-item' + (current === n.id ? ' active' : '') + '" data-nav="' + n.id + '" title="' + U.escapeHtml(n.label) + '">' +
          '<span class="nav-icon">' + window.UI.icon(n.icon, 20) + '</span><span>' + n.label + '</span></a>';
      }).join('') + '</nav>' +
      '<div class="sidebar-foot">' +
      '<a class="nav-item' + (current === 'settings' ? ' active' : '') + '" data-nav="settings">' +
      '<span class="nav-icon">' + window.UI.icon('settings', 20) + '</span><span>设置</span></a>' +
      '<div class="side-divider"></div>' +
      '<div class="side-account" id="side-account-jump" title="账号设置">' +
      '<div class="side-avatar">' + U.escapeHtml((db.account && db.account.icon) || '😊') + '</div>' +
      '<div class="side-account-name">' + U.escapeHtml((db.account && db.account.name) || '') + '</div>' +
      '</div>' +
      '</div>' +
      '<div class="sidebar-resizer" id="sidebar-resizer" title="拖动调节侧栏宽度；双击恢复默认"></div>' +
      '</aside>' +
      '<main class="main">' +
      '<div id="main-content"></div></main>';

    app.querySelectorAll('[data-nav]').forEach(function (el) {
      el.addEventListener('click', function () { userGo(el.getAttribute('data-nav')); });
    });
    // 账户行：直达设置 → 账号页（v1.1.2）
    const accJump = app.querySelector('#side-account-jump');
    if (accJump) accJump.addEventListener('click', function () {
      userGo('settings');
      setTimeout(function () {
        const b = document.querySelector('[data-stab-btn="account"]');
        if (b) b.click();
      }, 60);
    });

    const main = document.getElementById('main-content');
      // 路由分发表：current → 各视图入口。新增模块要在 NAV + 此处 + resetModuleStates 三处登记
    if (current === 'home') window.HomeView.render(main);
    else if (current === 'plan') window.PlanView.render(main);
    else if (current === 'timeline') window.TimelineView.render(main);
    else if (current === 'digital') window.Views.items(main, 'digital');
    else if (current === 'clothing') window.Views.items(main, 'clothing');
    else if (current === 'life') window.LifeView.render(main);
    else if (current === 'wallet') window.WalletView.render(main);
    else if (current === 'tickets') window.TicketsView.render(main);
      else if (current === 'plans') window.PlansView.render(main);
    else if (current === 'outfits') window.Views.outfits(main);
    else if (current === 'food') window.FoodView.render(main);
    else if (current === 'settings') window.SettingsView.render(main);

    bindSearch();
    bindSidebarResize(db);
  }

  /* ---------- 侧栏宽度拖拽（v1.0.8）：接缝按住拖动，双击恢复默认 ----------
     v1.2.01：拖到阈值（130px）下自动吸到纯图标模式（64px，再窄也不能更窄） */
  function bindSidebarResize(db) {
    const handle = document.getElementById('sidebar-resizer');
    if (!handle) return;
    const ICON_W = 64, TOGGLE_AT = 165, MAX = 300, DEF = 175;
    let dragging = false;
    let lastW = Number(db.settings.sidebarWidth) || DEF;
    handle.addEventListener('pointerdown', function (e) {
      dragging = true;
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    handle.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      let w = Math.min(MAX, Math.max(ICON_W, e.clientX));
      if (w < TOGGLE_AT) w = ICON_W; // 低于阈值吸到纯图标
      lastW = w;
      document.documentElement.style.setProperty('--sidebar-w', w + 'px');
      document.documentElement.classList.toggle('side-icon-only', w === ICON_W);
    });
    function stop(e) {
      if (!dragging) return;
      dragging = false;
      try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
      db.settings.sidebarWidth = lastW;
      S.saveSettings();
    }
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
    handle.addEventListener('dblclick', function () {
      document.documentElement.style.setProperty('--sidebar-w', DEF + 'px');
      document.documentElement.classList.remove('side-icon-only');
      lastW = DEF;
      db.settings.sidebarWidth = DEF;
      S.saveSettings();
      window.UI.toast('侧栏宽度已恢复默认', 'success');
    });
  }

  /* ---------- 全局搜索 ---------- */
  let docClickBound = false;
  function bindSearch() {
    // 输入框随外壳重建，每次都要绑；document 级监听只绑一次防泄漏
    const input = document.getElementById('global-search');
    const box = document.getElementById('search-results');
    if (!input) return;
    // v1.2.01 纯图标模式：点搜索图标展开侧栏并聚焦（搜索不因图标化失效）
    const searchIc = document.querySelector('.side-search-ic');
    if (searchIc) searchIc.addEventListener('click', function () {
      if (!document.documentElement.classList.contains('side-icon-only')) return;
      document.documentElement.classList.remove('side-icon-only');
      document.documentElement.style.setProperty('--sidebar-w', '175px');
      try { S.getDB().settings.sidebarWidth = 175; S.saveSettings(); } catch (e) {}
      setTimeout(function () { input.focus(); }, 60);
    });

    function doSearch() {
      // 全库线性扫描七域（物品/穿搭/美食/账单/票据/待办/倒计时）→ 最多展示 12 条；展示文本统一 escapeHtml 后再入 innerHTML
      const q = input.value.trim().toLowerCase();
      if (!q) { box.classList.remove('show'); box.innerHTML = ''; return; }
      const db = S.getDB();
      const results = [];
      db.items.forEach(function (i) {
        if (((i.name || '') + (i.brand || '') + (i.notes || '') + (i.shade || '')).toLowerCase().indexOf(q) >= 0) {
          results.push({ type: i.kind === 'life' ? '生活' : i.kind === 'clothing' ? '衣橱' : '数码', name: i.name, go: i.kind === 'life' ? 'life' : i.kind === 'clothing' ? 'clothing' : 'digital', id: i.id });
        }
      });
      db.outfits.forEach(function (o) {
        if (((o.note || '') + (o.occasion || '')).toLowerCase().indexOf(q) >= 0) {
          results.push({ type: '穿搭', name: (o.occasion || '打卡') + ' · ' + o.date, go: 'outfits' });
        }
      });
      db.food.forEach(function (f) {
        if (((f.name || '') + (f.location || '') + (f.note || '') + (f.foodType || '')).toLowerCase().indexOf(q) >= 0) {
          results.push({ type: '美食', name: (f.name || f.foodType) + ' · ' + f.date, go: 'food' });
        }
      });
      // 钱袋账单：备注/分类名/金额可搜，命中直达流水（v1.2.0；分类名按 cats 树解析补齐，乙4）
      const wb = (db.wallet || {}).bills || [];
      const billCatName = (function () {
        const cats = (db.wallet || {}).cats || {};
        const map = {};
        ['expense', 'income'].forEach(function (k) {
          (cats[k] || []).forEach(function (c) {
            if (c && c.id) map[c.id] = c.name || '';
            (c.children || []).forEach(function (ch) { if (ch && ch.id) map[ch.id] = ch.name || ''; });
          });
        });
        return function (b) { return (map[b.catId] || '') + ' ' + (map[b.subCatId] || ''); };
      })();
      wb.forEach(function (b) {
        const hay = ((b.note || '') + ' ' + (b.accountName || '') + ' ' + String(b.amount || '') + ' ' + billCatName(b)).toLowerCase();
        if (hay.indexOf(q) >= 0) {
          results.push({ type: '账单', name: (b.note || '账单') + ' · ' + b.date + ' · ¥' + (b.amount || 0), go: 'wallet', billDate: b.date });
        }
      });
      // 票据（v1.2.9）：票名/类型/站点/场馆/座位/票号/备注可搜，命中直达票据详情
      const tks = ((db.tickets || {}).items) || [];
      // 类型名兜底：自定义类型表为空/缺项时按内置票种名匹配（搜"电影"能中 movie 票）
      const tmap = { train: '火车票', flight: '飞机票', bus: '汽车票', concert: '演唱会', movie: '电影', exhibition: '展览', attraction: '景点门票', other: '其他' };
      ((db.tickets || {}).types || []).forEach(function (t) { if (t) tmap[t.id] = t.name; });
      tks.forEach(function (t) {
        const hay = ((t.name || '') + ' ' + (tmap[t.type] || '') + ' ' + (t.location || '') + ' ' +
          ((t.ext && t.ext.from) || '') + ' ' + ((t.ext && t.ext.to) || '') + ' ' + (t.seat || '') + ' ' +
          (t.ticketNo || '') + ' ' + (t.note || '')).toLowerCase();
        if (hay.indexOf(q) >= 0) {
          results.push({ type: '票据', name: (t.name || '票据') + ' · ' + (t.date || ''), go: 'tickets', tkId: t.id });
        }
      });
      // 待办（v1.2.9）：名称可搜，命中回主页待办区
      (((db.todos || {}).defs) || []).forEach(function (d) {
        if (d && !d.archived && (d.name || '').toLowerCase().indexOf(q) >= 0) {
          results.push({ type: '待办', name: d.name + (d.date ? ' · ' + d.date : ''), go: 'home' });
        }
      });
      // 倒计时（v1.2.9）：名称可搜，命中回主页倒计时区
      (db.events || []).forEach(function (e) {
        if (e && (e.name || '').toLowerCase().indexOf(q) >= 0) {
          results.push({ type: '倒计时', name: (e.name || '倒计时') + ' · ' + (e.date || ''), go: 'home' });
        }
      });
      box.innerHTML = results.length
        ? results.slice(0, 12).map(function (r, ri) {
          return '<div class="sr-row" data-go="' + r.go + '" data-id="' + (r.id || '') + '" data-tkid="' + (r.tkId || '') + '" data-ri="' + ri + '">' +
            '<span class="tag">' + r.type + '</span><span class="flex1">' + U.escapeHtml(r.name) + '</span></div>';
        }).join('')
        : '<div class="sr-row"><span class="muted">没有找到相关内容</span></div>';
      box.classList.add('show');
      box.querySelectorAll('[data-go]').forEach(function (row) {
        row.addEventListener('click', function () {
          const go = row.getAttribute('data-go');
          const id = row.getAttribute('data-id');
          const r = results[Number(row.getAttribute('data-ri'))] || {};
          box.classList.remove('show');
          input.value = '';
          if (go === 'wallet' && r.billDate && window.WalletView && window.WalletView.jumpTo) {
            window.WalletView.jumpTo({ date: r.billDate }); // 账单命中直达流水并定位日期
            return;
          }
          const proceed = function () {
            goPage(go);
            if (id) setTimeout(function () { window.Views.openItemDetail(id); }, 120);
            const tkId = row.getAttribute('data-tkid');
            if (tkId && window.TicketsView && window.TicketsView.openDetail) {
              setTimeout(function () { window.TicketsView.openDetail(tkId); }, 120); // 票据命中直达详情
            }
          };
          // 弹窗跨页残留治理：带表单弹窗先确认再走（v1.2.9）
          if (window.UI && UI.anyOpenModal && UI.anyOpenModal()) {
            UI.askLeaveModals().then(function (ok) { if (ok) proceed(); });
          } else {
            proceed();
          }
        });
      });
    }

    input.addEventListener('input', U.debounce(doSearch, 220));
    input.addEventListener('focus', function () {
      if (input.value.trim()) doSearch();
    });
    if (!docClickBound) {
      docClickBound = true;
      document.addEventListener('click', function (e) {
        if (!e.target.closest('.side-search') && !e.target.closest('.search-results')) {
          const rb = document.getElementById('search-results'); // 实时查找，避免闭包旧元素
          if (rb) rb.classList.remove('show');
        }
      });
    }
  }

  function goPage(id) {
    // 与 go() 同实现（搜索命中用的内部入口名）；改路由语义时两处一起动
    current = id;
    render();
  }

  /* ---------- 启动流程 ---------- */
  async function boot() {
    await S.loadSession();
    return S.getSession();
  }

  /* 启动静默检查更新（3 秒后，避免阻塞启动） */
  function scheduleUpdateCheck() {
    setTimeout(function () {
      if (window.Updater) window.Updater.check(true);
    }, 3000);
  }

  /* 更新完成自动刷新后：提示升级成功并清掉更新标记（v1.0.7） */
  function checkUpgradeToast() {
    try {
      const ver = sessionStorage.getItem('lovelife-upgraded');
      if (!ver) return;
      sessionStorage.removeItem('lovelife-upgraded');
      fetch('/api/update/clear-done', { method: 'POST' }).catch(function () {});
      setTimeout(function () {
        window.UI.toast('升级成功 v' + (ver || FRONTEND_VERSION), 'success');
      }, 500);
    } catch (e) { /* 忽略 */ }
  }

  async function init() {
    // 启动链：loadSession → 升级成功 toast → splash 700ms → 记住账号自动进入/账号选择 → 3 秒后静默检查更新
    try {
      await boot();
      checkUpgradeToast();
      const session = S.getSession();
      // 启动动画 → 账号选择（记住则自动进入）
      const app = document.getElementById('app');
      app.innerHTML =
        '<div class="splash"><div class="splash-logo">∞</div>' +
        '<div class="splash-name">人生管家</div>' +
        '<div class="splash-bar"><i></i></div></div>';
      await new Promise(function (r) { setTimeout(r, 700); });

      const remember = session.lastAccountId && (session.accounts || []).some(function (a) {
        return a.id === session.lastAccountId;
      });
      if (remember) {
        try {
          await S.selectAccount(session.lastAccountId);
          const db = S.getDB();
          if (db.settings.rememberAccount === false) {
            showAccountPicker();
            scheduleUpdateCheck();
            return;
          }
          render();
          scheduleUpdateCheck();
          return;
        } catch (e) { /* fallthrough */ }
      }
      showAccountPicker();
      scheduleUpdateCheck();
    } catch (e) {
      const app = document.getElementById('app');
      app.innerHTML = '<div class="connect-screen"><div class="connect-card">' +
        '<div class="connect-icon">∞</div><h1>人生管家</h1>' +
        '<p class="muted">无法连接本地数据服务</p>' +
        '<p class="muted small">请通过 lovelife.bat 启动，或确认 lovelife-server.exe 正在运行</p>' +
        '<button class="btn btn-primary btn-lg" onclick="location.reload()">重试</button>' +
        '</div></div>';
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    // 全局一次性初始化集中地：Ctrl+K / 日期控件兜底重扫 / 待办提醒轮询 / 关窗信标 / 窗口尺寸记忆
    init();
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = document.getElementById('global-search');
        if (input) { input.focus(); input.select(); }
      }
    });
    // 日期输入 → 自定义日期选择控件（v1.2.0）：全局替换原生 date 输入
    // （UI.bindDatePickers 幂等转换，弹窗内表单由 UI.modal 创建时自动绑定；
    //   此处兜底页面级/动态渲染的表单——子树变化时防抖重扫）
    if (window.UI && UI.bindDatePickers) UI.bindDatePickers(document);
    // 排行条名称过长悬停自动滚动（v1.1.8）：事件委托挂一次全局生效
    if (window.UI && UI.bindRankMarquee) UI.bindRankMarquee(document);
    // 待办提醒（v1.2.0）：DDL 前 remindBefore 分钟 → 应用内 toast + 系统通知（无声音）
    // jsdom 测试环境不起定时器（JSDOM timer 会挂住 node 进程退出；提醒为纯副作用）
    if (!/jsdom/i.test(navigator.userAgent)) {
    const todoNotified = {};
    const todoTimer = setInterval(function () {
      if (!window.Storage) return;
      let insts;
      try { insts = window.Storage.todoOpenInstances(); } catch (e) { return; }
      const now = Date.now();
      insts.forEach(function (it) {
        const rb = Number(it.def.remindBefore) || 0;
        if (!rb) return;
        // 时间段待办按**开始**前提醒（v1.2.4）；瞬时待办按截止
        const anchor = it.def.start || it.def.due || '23:59';
        const due = new Date(it.dateStr + 'T' + anchor + ':00').getTime();
        const key = it.def.id + '@' + it.dateStr;
        if (todoNotified[key] || now < due - rb * 60000 || now > due) return;
        todoNotified[key] = true;
        const leftMin = Math.max(1, Math.round((due - now) / 60000));
        const msg = '「' + it.def.name + '」还有 ' + leftMin + ' 分钟' + (it.def.start ? '开始' : '到期');
        try { window.UI.toast(msg, 'warn'); } catch (e) {}
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification('待办提醒', { body: msg });
          }
        } catch (e) {}
      });
    }, 30000);
    if (todoTimer && todoTimer.unref) todoTimer.unref();
    }
    let dateSyncTimer = null;
    new MutationObserver(function () {
      clearTimeout(dateSyncTimer);
      dateSyncTimer = setTimeout(function () {
        if (window.UI && UI.bindDatePickers) UI.bindDatePickers(document);
      }, 80);
    }).observe(document.body, { childList: true, subtree: true });

    // 关窗信标（v1.1.6）：窗口关闭通知服务进入"10 分钟无请求自动退出"，
    // 消除任务管理器残留进程；期间重新打开窗口（请求到来）自动取消退出
    window.addEventListener('beforeunload', function () {
      try {
        if (navigator.sendBeacon) navigator.sendBeacon('/api/goodbye', '');
      } catch (e) { /* 忽略 */ }
    });
    // 窗口尺寸记忆（v1.1.4）：调整窗口后记录大小，下次启动脚本按此开窗。
    // 小于 1024x700 的尺寸不记（防畸形窗口被记住）；失败静默不影响使用
    const WIN_MIN_W = 1024, WIN_MIN_H = 700;
    let winSizeTimer = null;
    window.addEventListener('resize', function () {
      // 最小窗口硬限制：拖过界立即拉回（--app 软件窗口生效，普通浏览器标签忽略降级）
      if (window.outerWidth < WIN_MIN_W || window.outerHeight < WIN_MIN_H) {
        try {
          window.resizeTo(Math.max(WIN_MIN_W, window.outerWidth || WIN_MIN_W), Math.max(WIN_MIN_H, window.outerHeight || WIN_MIN_H));
        } catch (e) { /* 浏览器拒绝时降级：内容层 min-width 保证不畸形 */ }
      }
      clearTimeout(winSizeTimer);
      winSizeTimer = setTimeout(function () {
        const w = window.outerWidth, h = window.outerHeight;
        if (!w || !h || w < WIN_MIN_W || h < WIN_MIN_H) return;
        try {
          fetch('/api/window-size', { method: 'POST', body: JSON.stringify({ width: w, height: h }) }).catch(function () {});
        } catch (e) { /* 忽略 */ }
      }, 600);
    });
    // 关闭前最后记一次（resize 防抖未到就关窗口也不丢）
    window.addEventListener('beforeunload', function () {
      const w = window.outerWidth, h = window.outerHeight;
      if (!w || !h || w < WIN_MIN_W || h < WIN_MIN_H) return;
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/window-size', JSON.stringify({ width: w, height: h }));
        } else {
          fetch('/api/window-size', { method: 'POST', body: JSON.stringify({ width: w, height: h }), keepalive: true }).catch(function () {});
        }
      } catch (e) { /* 忽略 */ }
    });
  });

  return {
    go: go, refresh: refresh, render: render,
    showAccountPicker: showAccountPicker,
    avatarPickerHTML: avatarPickerHTML, bindAvatarPicker: bindAvatarPicker,
    AVATARS: AVATARS, FRONTEND_VERSION: FRONTEND_VERSION, NAV: NAV, navOrdered: navOrdered
  };
})();
