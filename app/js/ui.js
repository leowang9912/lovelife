/* ui.js — 通用组件 v3：Toast、Modal、裁切、表单、选择器、卡片 */
window.UI = (function () {
  const U = window.Utils;

  /* ---------- Toast ---------- */
  /* 同文案 2 秒节流（v1.1.9）：连点打卡同一条提示不再连弹刷屏；不同文案不受影响 */
  const _toastShownAt = {};
  function toast(msg, type) {
    const key = String(msg);
    const now = Date.now();
    if (_toastShownAt[key] && now - _toastShownAt[key] < 2000) return; // 2 秒内同文案不重复弹
    _toastShownAt[key] = now;
    let box = document.getElementById('toast-box');
    if (!box) {
      box = document.createElement('div');
      box.id = 'toast-box';
      document.body.appendChild(box);
    }
    const el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.classList.add('show'); }, 10);
    setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 300);
    }, type === 'error' ? 5000 : 2600); // 错误信息多看几秒（乙3），成功保持 2.6s
  }

  /* ---------- Modal ---------- */
  // 弹窗栈：Esc 只响应最上层弹窗（嵌套 confirmDialog 时不连锁关闭底层）
  const modalStack = [];

  function modal(opts) {
    // 契约：onMount(wrap, close) 供调用方绑事件；返回 {close, el}，wrap.__modalClose 供 askLeaveModals 批量收口。
    // bodyHTML/footerHTML/headExtra 原样拼入——用户可控文本必须调用方自行 escapeHtml
    const wrap = document.createElement('div');
    wrap.className = 'modal-mask';
    wrap.innerHTML =
      '<div class="modal' + (opts.width ? (Number(opts.width) <= 460 ? ' modal-sm' : Number(opts.width) >= 680 ? ' modal-lg' : '') : '') + '">' +
      '<div class="modal-head"><h3>' + U.escapeHtml(opts.title || '') + '</h3>' +
      (opts.headExtra || '') +
      '<button class="modal-close" title="关闭">' + icon('x', 16) + '</button></div>' +
      '<div class="modal-body">' + (opts.bodyHTML || '') + '</div>' +
      (opts.footerHTML ? '<div class="modal-foot">' + opts.footerHTML + '</div>' : '') +
      '</div>';
    document.body.appendChild(wrap);
    modalStack.push(wrap);
    // 弹窗元信息（v1.2.9 跨页残留治理）：导航离开时统一收口
    wrap.__formGuard = !!opts.formGuard;
    // 表单内的 <button> 默认 type=submit，点击会触发表单提交→整页导航（用户看到"软件重启"）。
    // 弹窗内所有 form 一律拦截提交：本应用全部走 JS 保存，从不原生提交（v1.1.4 修复）
    wrap.querySelectorAll('form').forEach(function (fm) {
      fm.addEventListener('submit', function (e) { e.preventDefault(); });
    });
    // 日期输入 → 自定义日期选择控件（v1.2.0）：弹窗内表单自动覆盖（幂等转换）
    bindDatePickers(wrap);
    requestAnimationFrame(function () { wrap.classList.add('show'); });
    let closed = false;
    let keyHandler = null;
    function close() {
      if (closed) return;
      closed = true;
      const si = modalStack.indexOf(wrap);
      if (si >= 0) modalStack.splice(si, 1);
      if (keyHandler) { document.removeEventListener('keydown', keyHandler); keyHandler = null; }
      wrap.classList.remove('show');
      // 渐隐 220ms 内遮罩透明但仍拦截点击（嵌套弹窗关闭/连点场景，v1.2.01 合并弹窗"点保存没反应"根因之一）
      wrap.style.pointerEvents = 'none';
      setTimeout(function () { wrap.remove(); }, 220);
      if (opts.onClose) { try { opts.onClose(); } catch (e) {} }
    }
    wrap.querySelector('.modal-close').addEventListener('click', close);
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap && opts.closable !== false) {
        // 带表单的弹窗（formGuard）误点遮罩先确认，防填一半全丢（甲8）
        if (opts.formGuard) {
          confirmDialog('放弃已填内容？', '弹窗里已填写的内容将丢失，确定关闭吗？').then(function (yes) {
            if (yes) close();
          });
        } else {
          close();
        }
      }
    });
    // Esc 统一关闭（甲8）：IME 组词中不拦截；只最上层弹窗响应。
    // 设计语义（v116 甲8 用例锁定）：Esc=快速关闭；formGuard 仅拦「点遮罩」误触
    keyHandler = function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      if (modalStack[modalStack.length - 1] !== wrap) return;
      e.preventDefault();
      close();
    };
    document.addEventListener('keydown', keyHandler);
    // 弹窗内方向键=纯粹的框间跳转（v1.2.16.v1 三稿）：↑/←=上一框、↓/→=下一框，
    // 严格按表单顺序（用户反馈空间跳转"混乱无序"）；无数字加减/日期微调/下拉换项特例。
    // 多行文本框保留原生光标移动；日期三段视为一框
    wrap.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const t = e.target;
      if (!t || !t.matches) return;
      if (t.tagName === 'TEXTAREA' || t.isContentEditable) return;
      if (!t.matches('input, select')) return;
      e.preventDefault();
      e.stopPropagation();
      const list = Array.prototype.filter.call(
        wrap.querySelectorAll('input:not([type=hidden]), select'),
        function (el) {
          if (el.disabled || el.readOnly) return false;
          if (el.type === 'file') return false; // 文件选择框不参与跳转
          // 日期三段视为一框：只留首段作停靠点（月/日段不单独停留）
          if (el.classList && el.classList.contains('dp-seg-p') && el.getAttribute('data-seg') !== 'y') return false;
          // 只跳可见框（隐藏分区/未展示字段不参与，防"跳进虚空"的截断感）
          for (let n = el; n && n !== wrap.parentNode; n = n.parentElement) {
            if (n.hidden) return false;
            const cs = getComputedStyle(n);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          }
          return true;
        });
      let cur = t, i = list.indexOf(cur);
      if (i < 0 && t.classList && t.classList.contains('dp-seg-p')) {
        const segWrap = t.closest ? t.closest('.dp-seg') : null;
        cur = (segWrap && segWrap.querySelector('[data-seg=y]')) || t;
        i = list.indexOf(cur);
      }
      if (i < 0) return;
      const next = list[i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1)];
      if (!next) return;
      next.focus();
      if (next.tagName === 'INPUT' && next.select) { try { next.select(); } catch (err) {} }
    }, true);
    if (opts.onMount) opts.onMount(wrap, close);
    wrap.__modalClose = close;
    return { close: close, el: wrap };
  }

  /* ---------- 弹窗跨页残留治理（v1.2.9）：导航离开时收口 ----------
     弹窗挂在 document.body 上，换页重渲染 #app 不会关它——会残留盖在新页面上。
     导航入口（App.go/goPage）先调 askLeaveModals：无弹窗秒过；普通弹窗静默关；
     带表单（formGuard）的弹窗先确认「放弃已填内容？」，取消则放弃本次导航 */
  function anyOpenModal() {
    return modalStack.length > 0;
  }
  function askLeaveModals() {
    if (!modalStack.length) return Promise.resolve(true);
    const guarded = modalStack.some(function (w2) { return w2.__formGuard; });
    const closeAll = function () {
      modalStack.slice().forEach(function (w2) {
        if (w2.__modalClose) { try { w2.__modalClose(); } catch (e) {} }
      });
    };
    if (!guarded) {
      closeAll();
      return Promise.resolve(true);
    }
    return confirmDialog('离开当前页面？', '弹窗里已填写的内容将丢失，确定离开吗？').then(function (yes) {
      if (yes) closeAll();
      return !!yes;
    });
  }

  /* 保存按钮 loading 挂点（丙4）：保存中加 .is-loading + 文案「保存中…」，完成/失败还原。
     样式（透明度/spinner）由 app\css 定义，这里只接线状态。 */
  function loadingBtn(btn, on) {
    // 用 innerHTML 快照存 data-label 还原（带 icon 的按钮可完整还原）；同一按钮并发两次 loading 会互相覆盖，调用方须防连点
    if (!btn) return;
    if (on) {
      if (!btn.hasAttribute('data-label')) btn.setAttribute('data-label', btn.innerHTML);
      btn.classList.add('is-loading');
      btn.innerHTML = '保存中…';
      btn.disabled = true;
    } else {
      btn.classList.remove('is-loading');
      if (btn.hasAttribute('data-label')) {
        btn.innerHTML = btn.getAttribute('data-label');
        btn.removeAttribute('data-label');
      }
      btn.disabled = false;
    }
  }

  function confirmDialog(title, text) {
    return new Promise(function (resolve) {
      let settled = false;
      let keyHandler = null;
      const done = function (v) { if (!settled) { settled = true; resolve(v); } };
      modal({
        title: title,
        bodyHTML: '<p class="confirm-text">' + U.escapeHtml(text) + '</p>',
        footerHTML: '<button class="btn btn-ghost" data-act="no">取消</button><button class="btn btn-danger" data-act="yes">确认</button>',
        onMount: function (wrap, close) {
          // 先结算再 close：close 会触发 onClose 的 done(false)，done 幂等保证按钮结果优先
          wrap.querySelector('[data-act=no]').addEventListener('click', function () { done(false); close(); });
          wrap.querySelector('[data-act=yes]').addEventListener('click', function () { done(true); close(); });
          // 键盘（乙3）：Enter=确认、Esc=取消。IME 组词中不拦截；焦点在 textarea/多行输入时
          // 不抢 Enter（让换行进原文）；弹窗有输入框时仅按钮聚焦才确认，无输入框直接确认（保守）
          keyHandler = function (e) {
            if (e.isComposing || e.keyCode === 229) return;
            // 只最上层确认框响应；焦点在下层弹窗按钮上时不抢 Enter（防「确认+底层按钮」双触发）
            if (modalStack[modalStack.length - 1] !== wrap) return;
            if (e.key === 'Escape' || e.key === 'Esc') {
              e.preventDefault();
              done(false); close();
              return;
            }
            if (e.key !== 'Enter') return;
            const t = e.target || {};
            const tag = String(t.tagName || '').toLowerCase();
            if (tag === 'textarea' || t.isContentEditable) return;
            const onButton = !!(t.closest && t.closest('button'));
            if (onButton && !wrap.contains(t)) return; // 焦点在底层按钮：交还给该按钮，不连带确认
            if (wrap.querySelector('input, textarea, select') && !onButton) return;
            e.preventDefault();
            done(true); close();
          };
          document.addEventListener('keydown', keyHandler);
        },
        // 点遮罩/× 关闭同样结算（否则调用方 await 永久挂起、重复点击叠加确认框）
        onClose: function () {
          if (keyHandler) { document.removeEventListener('keydown', keyHandler); keyHandler = null; }
          done(false);
        }
      });
    });
  }

  /* ---------- 日期选择控件（v1.2.1）：自定义月历弹层 + 可直接键入 ----------
     根治原生 <input type="date"> 三问题：Chrome 聚焦后中英混杂占位（yyyy/mm/日）、
     原生弹层与整体 UI 风格不符、旧 CSS 伪元素方案覆盖不全。
     做法：input[type=date] 原地转成 <input type="text">（name/id/class/value/
     disabled 全保留，可直接键入），value 恒为 YYYY-MM-DD（数据语义零改动，
     readItemForm/FormData 读值不用改）；空值显示占位「年 / 月 / 日」。
     输入容错（v1.2.1）：失焦/回车把 2026-11-10 / 2026/11/10 / 20261110 /
     2026.2.3 / 2026年2月3日 等常见格式规范化为 YYYY-MM-DD；非法输入回退原值 + 轻提示；
     清空合法。弹层：pointerdown 弹月历（纯键盘 Tab 聚焦不弹层，打字不被日历挡住），
     Esc 关弹层；头部年份数字可点改（键入年份回车/失焦生效跳该年月）。
     全局替换：UI.bindDatePickers(root) 幂等转换（data-dp-bound 标记），modal 创建时
     自动对 wrap 调用，页面级表单由 app.js 的 MutationObserver 兜底调用。 */
  const DP_WEEK = ['一', '二', '三', '四', '五', '六', '日'];
  let dpPop = null;    // 当前月历弹层（全局单例）
  let dpInput = null;  // 弹层锚定的日期输入
  let dpViewY = 0, dpViewM = 0; // 当前浏览月（0-11）
  // dp 状态机：dpPop/dpInput 为全局单例（同一时刻至多一个月历弹层）；dpViewY/M=浏览月；
  // dpOpen 前必经 dpClose 清监听，弹层生命周期与锚定输入的 isConnected 联动（dpOnAnchorMove）

  /* 'YYYY-MM-DD' → {y,m,d}（真实日历日校验）；非法/空返回 null */
  function dpParse(v) {
    const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
    if (!p) return null;
    const y = Number(p[1]), m = Number(p[2]) - 1, d = Number(p[3]);
    const t = new Date(y, m, d);
    return (t.getFullYear() === y && t.getMonth() === m && t.getDate() === d) ? { y: y, m: m, d: d } : null;
  }
  /* 容错解析（v1.2.1）：2026-11-10 / 2026/11/10 / 2026.2.3 / 20261110 / 2026年2月3日
     → 'YYYY-MM-DD'；空→''；非法/非真实日历日 → null */
  function dpParseLoose(v) {
    const s = String(v == null ? '' : v).trim();
    if (s === '') return '';
    let m = /^(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})日?$/.exec(s) ||
      /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (!m) return null;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const t = new Date(y, mo - 1, d);
    if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return null;
    return dpISO(y, mo - 1, d);
  }
  function dpISO(y, m, d) {
    return y + '-' + ('0' + (m + 1)).slice(-2) + '-' + ('0' + d).slice(-2);
  }
  function dpToday() {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth(), d: n.getDate() };
  }
  /* 写值并补发 input/change（既有监听不破坏） */
  function dpWrite(v) {
    if (!dpInput) return;
    dpInput.value = v;
    dpInput._dpOrig = v;
    dpInput.dispatchEvent(new Event('input', { bubbles: true }));
    dpInput.dispatchEvent(new Event('change', { bubbles: true }));
  }
  /* 键入提交（失焦/回车）：容错解析 → 规范化为 YYYY-MM-DD；
     非法输入回退编辑前原值 + 轻提示；空=清空（合法）。
     最终值与编辑前不同才补发 input/change（清空/规范化都通知，回退不重复响） */
  function dpCommit(el) {
    const raw = el.value;
    const orig = el._dpOrig != null ? el._dpOrig : '';
    const parsed = dpParseLoose(raw);
    if (parsed === null) {
      if (raw !== orig) { // 只有用户改坏了才回退+提示（历史脏值不打扰）
        el.value = orig;
        toast('日期格式不正确，已还原', 'info');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (parsed !== raw) el.value = parsed; // 规范化（2026/2/3 → 2026-02-03）
    if (parsed !== orig) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el._dpOrig = parsed;
  }
  function dpClose() {
    if (!dpPop) return;
    if (dpPop.parentNode) dpPop.parentNode.removeChild(dpPop);
    dpPop = null; dpInput = null;
    document.removeEventListener('keydown', dpOnKey, true);
    document.removeEventListener('click', dpOnClick, true);
    window.removeEventListener('resize', dpOnAnchorMove);
    window.removeEventListener('scroll', dpOnAnchorMove, true);
  }
  /* Esc：capture 阶段拦截并 stopPropagation——只关月历弹层，不连锁关掉底层弹窗
     （modal 的 Esc 是 document 冒泡监听，拦住后不再到达）；
     弹层内年份输入自己处理 Esc（只撤销年份编辑），此处让路 */
  function dpOnKey(e) {
    if (!dpPop) return;
    if (e.isComposing || e.keyCode === 229) return;
    const ae = document.activeElement;
    if (ae && dpPop.contains(ae) && ae.tagName === 'INPUT') return;
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    e.preventDefault();
    e.stopPropagation();
    dpClose();
  }
  /* 点外部关闭（纯点击，isComposing 无关）；点弹窗遮罩时吞掉本次点击——
     只关月历，不连锁关弹窗 / 触发 formGuard「放弃已填内容」确认 */
  function dpOnClick(e) {
    if (!dpPop) return;
    const t = e.target;
    if (dpPop.contains(t)) return;                       // 弹层内交互交给弹层自身
    if (dpInput && (t === dpInput || (dpInput._dpSeg && dpInput._dpSeg.contains(t)))) return; // 点三段/日历钮=编辑或开关，交给自身 handler
    dpClose();
    if (t && t.classList && t.classList.contains('modal-mask')) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
  /* 输入随弹窗滚动/窗口缩放时重新锚定；输入已脱离 DOM 则收起 */
  function dpOnAnchorMove() {
    if (!dpPop || !dpInput) return;
    if (!dpInput.isConnected) { dpClose(); return; }
    dpPlace();
  }
  /* 焦点检查（v1.2.1）：焦点既不在锚定输入也不在弹层内 → 收弹层。
     setTimeout 等焦点落定（focusout 的 relatedTarget 各浏览器不齐，不依赖它） */
  function dpScheduleCloseCheck() {
    setTimeout(function () {
      if (!dpPop) return;
      const ae = document.activeElement;
      if (ae === dpInput) return;
      if (dpInput && dpInput._dpSeg && ae && dpInput._dpSeg.contains(ae)) return; // 焦点在三段上
      if (ae && dpPop.contains(ae)) return;
      dpClose();
    }, 0);
  }
  function dpPlace() {
    if (!dpPop || !dpInput) return;
    const r = (dpInput._dpSeg || dpInput).getBoundingClientRect(); // 三段容器锚定
    const pw = dpPop.offsetWidth || 272, ph = dpPop.offsetHeight || 330;
    const vh = window.innerHeight || 800, vw = window.innerWidth || 1280;
    let top = r.bottom + 6, left = r.left;
    if (top + ph > vh - 8 && r.top - 6 > ph) top = r.top - ph - 6; // 下方放不下翻到上方
    if (top < 8) top = 8;                                          // 窄窗兜底不越顶
    if (left + pw > vw - 8) left = Math.max(8, vw - pw - 8);
    dpPop.style.top = Math.round(top) + 'px';
    dpPop.style.left = Math.round(left) + 'px';
  }
  /* 月格重绘（翻月（快）：只换 grid 内容，不重建弹层） */
  function dpRender() {
    const y = dpViewY, m = dpViewM;
    // 年份数字可点改（v1.2.1）：点它变输入框直接键入年份
    dpPop.querySelector('.dp-title').innerHTML =
      '<button type="button" class="dp-year-btn" data-dp-year title="点击修改年份">' + y + '</button> 年 ' + (m + 1) + ' 月';
    const sel = dpInput ? dpParse(dpParseLoose(dpInput.value)) : null;
    const t = dpToday();
    const first = new Date(y, m, 1);
    const startOffset = (first.getDay() + 6) % 7; // 周一起始
    let html = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(y, m, 1 - startOffset + i);
      const iso = dpISO(d.getFullYear(), d.getMonth(), d.getDate());
      const out = d.getMonth() !== m;
      const isToday = d.getFullYear() === t.y && d.getMonth() === t.m && d.getDate() === t.d;
      const isSel = !!sel && d.getFullYear() === sel.y && d.getMonth() === sel.m && d.getDate() === sel.d;
      html += '<button type="button" class="dp-day' + (out ? ' dp-out' : '') +
        (isToday ? ' dp-today' : '') + (isSel ? ' dp-sel' : '') +
        '" data-dp-date="' + iso + '">' + d.getDate() + '</button>';
    }
    dpPop.querySelector('.dp-grid').innerHTML = html;
  }
  /* 年份快速修改（v1.2.1）：标题年份数字 → 输入框键入年份，回车/失焦生效跳该年月 */
  function dpYearEdit() {
    const titleEl = dpPop.querySelector('.dp-title');
    if (!titleEl) return;
    const m = dpViewM;
    titleEl.innerHTML = '<input class="dp-year-in" inputmode="numeric" maxlength="4" value="' + dpViewY + '"> 年 ' + (m + 1) + ' 月';
    const inp = titleEl.querySelector('.dp-year-in');
    inp.focus();
    inp.select();
    let done = false;
    function apply() {
      if (done) return;
      done = true;
      dpPop._dpYearApply = null;
      const v = Number(String(inp.value || '').trim());
      if (v >= 1900 && v <= 2100 && v === Math.floor(v)) dpViewY = v; // 非法年份=不改
      dpRender(); // 无论合法与否都回到年月视图（非法仅丢弃输入）
    }
    dpPop._dpYearApply = apply; // 翻月/今天等动作前先应用，避免编辑被丢
    inp.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); apply(); return; }
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation(); // 只撤销年份编辑，不关弹层
        if (!done) { done = true; dpPop._dpYearApply = null; dpRender(); }
      }
    });
    inp.addEventListener('blur', apply);
  }
  /* 打开月历弹层（再点同一输入=收起） */
  function dpOpen(input) {
    if (input.disabled) return;
    if (dpPop && dpInput === input) { dpClose(); return; }
    dpClose();
    dpInput = input;
    const sel = dpParse(dpParseLoose(input.value)); // 容错格式（2026/11/10）也能定位到对应月
    const t = dpToday();
    dpViewY = sel ? sel.y : t.y;
    dpViewM = sel ? sel.m : t.m;
    const pop = document.createElement('div');
    pop.className = 'dp-pop';
    pop.innerHTML =
      '<div class="dp-head">' +
      '<button type="button" class="dp-nav" data-dp-nav="-1" title="上一月">' + icon('chevron-left', 15) + '</button>' +
      '<div class="dp-title"></div>' +
      '<button type="button" class="dp-nav" data-dp-nav="1" title="下一月">' + icon('chevron-right', 15) + '</button>' +
      '<button type="button" class="dp-today-btn" data-dp-today>今天</button>' +
      '</div>' +
      '<div class="dp-week">' + DP_WEEK.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div>' +
      '<div class="dp-grid"></div>' +
      '<div class="dp-foot">' +
      '<button type="button" class="dp-txt-btn" data-dp-clear>清空</button>' +
      '<button type="button" class="dp-txt-btn" data-dp-close>关闭</button>' +
      '</div>';
    document.body.appendChild(pop);
    dpPop = pop;
    dpRender();
    dpPlace();
    // 点弹层按钮不抢走输入框焦点（preventDefault 保住焦点，避免误触发失焦提交）；
    // 年份输入框豁免——它需要正常聚焦打字
    pop.addEventListener('mousedown', function (e) {
      const t = e.target;
      if (t && t.tagName === 'INPUT') return;
      e.preventDefault();
    });
    pop.addEventListener('click', function (e) {
      const t2 = e.target;
      const btn = t2 && t2.closest ? t2.closest('button') : null;
      if (!btn) return;
      if (pop._dpYearApply && !btn.hasAttribute('data-dp-year')) pop._dpYearApply(); // 先定年份再执行动作
      if (btn.hasAttribute('data-dp-year')) { dpYearEdit(); return; }
      if (btn.hasAttribute('data-dp-nav')) {
        // 翻月（快）：只重绘月格
        dpViewM += Number(btn.getAttribute('data-dp-nav'));
        if (dpViewM < 0) { dpViewM = 11; dpViewY--; }
        if (dpViewM > 11) { dpViewM = 0; dpViewY++; }
        dpRender();
        return;
      }
      if (btn.hasAttribute('data-dp-today')) {
        // 「今天」= 跳回今天所在月（视图导航，不写值不关弹层；选中走月格点击）
        const n = dpToday();
        dpViewY = n.y; dpViewM = n.m;
        dpRender();
        return;
      }
      const day = btn.getAttribute('data-dp-date');
      if (day) {
        dpWrite(day); // 选择日期→写入 input（YYYY-MM-DD）+ input/change + 关弹层
        dpClose();
        return;
      }
      if (btn.hasAttribute('data-dp-clear')) { dpWrite(''); dpClose(); return; }
      if (btn.hasAttribute('data-dp-close')) { dpClose(); return; }
    });
    document.addEventListener('keydown', dpOnKey, true);
    document.addEventListener('click', dpOnClick, true);
    window.addEventListener('resize', dpOnAnchorMove);
    window.addEventListener('scroll', dpOnAnchorMove, true);
  }

  /* root 内所有 input[type=date] → 日期三段式控件（幂等，data-dp-bound 标记）。
     v1.2.6 拍板 10：年｜月｜日分段数字输入（自动跳段/方向键/↑↓微调，隔断互不影响），
     尾部日历钮保留月历选取（点段=编辑，点日历=翻月历）。
     原 input 转 hidden 作值载体（value 恒 YYYY-MM-DD，setter 拦截回填三段）——
     各表单读写 el.value / id / disabled 零改动，全域 17 处调用点自动生效 */
  function bindDatePickers(root) {
    if (dpPop && dpInput && !dpInput.isConnected) dpClose(); // 锚定输入随弹窗卸载→收起
    (root || document).querySelectorAll('input[type="date"]').forEach(function (el) {
      if (el.getAttribute('data-dp-bound')) return;
      const val = el.value || '';
      el.setAttribute('data-dp-bound', '1');
      el.setAttribute('type', 'hidden');
      el.classList.add('dp-input');
      // 三段容器（可见交互层，二次定稿）：一个框内 年-月-日 分段；点击框=弹月历（旧习惯）
      const segWrap = document.createElement('span');
      segWrap.className = 'dp-seg';
      segWrap.innerHTML =
        '<input class="dp-seg-p" data-seg="y" inputmode="numeric" maxlength="4" aria-label="年">' +
        '<span class="dp-sep">-</span>' +
        '<input class="dp-seg-p" data-seg="m" inputmode="numeric" maxlength="2" aria-label="月">' +
        '<span class="dp-sep">-</span>' +
        '<input class="dp-seg-p" data-seg="d" inputmode="numeric" maxlength="2" aria-label="日">';
      el.parentNode.insertBefore(segWrap, el.nextSibling);
      el._dpSeg = segWrap;
      const segs = [segWrap.querySelector('[data-seg=y]'), segWrap.querySelector('[data-seg=m]'), segWrap.querySelector('[data-seg=d]')];
      if (el.disabled) {
        segs.forEach(function (s) { s.disabled = true; });
      }
      // 点击框任意处=弹月历（旧文本框习惯一致）；同时点击聚焦段可打字（Tab 亦可）
      segWrap.addEventListener('pointerdown', function () {
        if (el.disabled) return;
        segWrap._dpPdAt = Date.now();
        dpOpen(el);
      });
      segWrap.addEventListener('click', function () {
        if (el.disabled) return;
        if (segWrap._dpPdAt && Date.now() - segWrap._dpPdAt < 800) return;
        dpOpen(el);
      });
      // 值载体 setter：外部 xxx.value = 写入（联动场景如「到达日期跟随使用日期」）自动回填三段。
      // 原生槽同步（v1.2.6 修正）：FormData/表单收集读的是原生 value 槽而非实例 getter——
      // 只盖 getter 会让保存落库拿回旧槽值（v119 测试逮住）；保留原生 setter 双写
      const valueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      let curVal = val;
      function segFill(v) {
        const p = dpParse(dpParseLoose(v));
        segs[0].value = p ? String(p.y) : '';
        segs[1].value = p ? ('0' + (p.m + 1)).slice(-2) : '';
        segs[2].value = p ? ('0' + p.d).slice(-2) : '';
      }
      Object.defineProperty(el, 'value', {
        configurable: true,
        get: function () { return curVal; },
        set: function (nv) {
          curVal = String(nv == null ? '' : nv);
          if (valueDesc && valueDesc.set) valueDesc.set.call(el, curVal); // 同步原生槽
          segFill(curVal);
        }
      });
      if (valueDesc && valueDesc.set) valueDesc.set.call(el, curVal);
      segFill(val);
      // disabled 代理：运行时改 hidden input.disabled 自动联动三段（模板初始态已同步）
      const disabledDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled');
      Object.defineProperty(el, 'disabled', {
        configurable: true,
        get: function () { return disabledDesc.get.call(el); },
        set: function (v) {
          disabledDesc.set.call(el, v);
          segs.forEach(function (s) { s.disabled = !!v; });
        }
      });
      /* 三段聚合：全空=''（合法清空）；不完整/非法=null；合法=YYYY-MM-DD。
         年份口径与月历/方向键一致（1900-2100）：越界视为非法（v1.2.7 统一） */
      function segCollect() {
        const y = segs[0].value.trim(), m = segs[1].value.trim(), d = segs[2].value.trim();
        if (!y && !m && !d) return '';
        if (!y || !m || !d) return null;
        const yNum = Number(y);
        if (isNaN(yNum) || yNum < 1900 || yNum > 2100) return null;
        return dpParseLoose(y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2));
      }
      function segCommit() {
        const v = segCollect();
        if (v === null) {
          if (segs[0].value || segs[1].value || segs[2].value) toast('日期不完整或不合法，已还原', 'info');
          segFill(curVal); // 丢弃本次段编辑，回填上次合法值
          return;
        }
        if (v !== curVal) {
          el.value = v; // 走 setter：同步原生槽（FormData 口径）+ 回填三段
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      function segStep(idx, delta) {
        const s = segs[idx];
        let n = Number(s.value) || (idx === 0 ? dpToday().y : 1);
        n += delta;
        if (idx === 0) {
          s.value = String(Math.min(2100, Math.max(1900, n)));
        } else if (idx === 1) {
          s.value = ('0' + (((n - 1 + 12) % 12) + 1)).slice(-2);
        } else {
          const y = Number(segs[0].value) || dpToday().y, mo = Number(segs[1].value) || 1;
          const dim = new Date(y, mo, 0).getDate();
          s.value = ('0' + (((n - 1 + dim) % dim) + 1)).slice(-2);
        }
      }
      segs.forEach(function (s, idx) {
        s.addEventListener('focus', function () {
          s.select();
        });
        s.addEventListener('input', function () {
          s.value = s.value.replace(/\D/g, '');
          const len = s.value.length;
          if ((idx === 0 && len >= 4) || (idx > 0 && len >= 2)) {
            if (idx < 2) segs[idx + 1].focus();
          }
          // 完整合法即同步提交（防丢改动）：点「保存」的 click 早于 blur 的异步提交，
          // 旧实现会把未提交的日期改动存成旧值（WebKit 按钮不夺焦时 blur 根本不触发）
          if (segCollect() !== null) segCommit();
        });
        s.addEventListener('keydown', function (e) {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation(); // 只提交日期，不串到表单的 Enter=保存/确认
            segCommit();
            return;
          }
          if (e.key === 'ArrowLeft' && s.selectionStart === 0 && idx > 0) {
            e.preventDefault(); segs[idx - 1].focus();
          } else if (e.key === 'ArrowRight' && s.selectionStart === s.value.length && idx < 2) {
            e.preventDefault(); segs[idx + 1].focus();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            segStep(idx, e.key === 'ArrowUp' ? 1 : -1);
            if (segCollect() !== null) segCommit(); // 同步提交，防保存读到旧日期
          } else if (e.key === 'Backspace' && !s.value && idx > 0) {
            segs[idx - 1].focus();
          }
        });
        s.addEventListener('blur', function () {
          // 焦点离开三段（也不在月历内）才聚合提交；段间跳转不打断编辑
          setTimeout(function () {
            const ae = document.activeElement;
            if (segWrap.contains(ae)) return;
            if (dpPop && dpPop.contains(ae)) return;
            segCommit();
            dpScheduleCloseCheck();
          }, 0);
        });
      });
      // 点字段名（label）=弹月历+聚焦年段（旧习惯：点字段区域弹日历）
      const lab = el.closest ? el.closest('label') : null;
      if (lab) {
        lab.addEventListener('click', function (e) {
          if (segWrap.contains(e.target)) return; // 点段归自身
          if (!el.disabled) dpOpen(el);
          segs[0].focus();
        });
      }
    });
  }

  /* ---------- 图片裁切弹窗（1:1 / 3:4 比例档）+ 一键抠图 ---------- */
  /* 回退扩展名按实际类型取（甲2-④）：image/jpeg→.jpg 等，默认 .png——
     不再无脑 .webp（内容与后缀不符会让服务端/看图工具误判） */
  function extOf(fileOrBlob) {
    const t = String((fileOrBlob && fileOrBlob.type) || '').toLowerCase();
    if (t === 'image/jpeg' || t === 'image/jpg') return '.jpg';
    if (t === 'image/webp') return '.webp';
    if (t === 'image/gif') return '.gif';
    if (t === 'image/bmp') return '.bmp';
    return '.png';
  }

  /* 「使用原图」统一路径（甲2-③）：也过 Storage.compressImage 统一压缩入库，
     不把原图直塞进库（大图撑爆存储）；压缩失败才回退原文件并按 file.type 取扩展名（甲2-④）。
     裁切窗「使用原图」按钮与「本批全用原图」剩余图片共用此口径 */
  async function useOriginFile(file) {
    let blob = file, ext = extOf(file);
    try {
      const c = window.Storage && window.Storage.compressImage ? await window.Storage.compressImage(file) : null;
      if (c) { blob = c; ext = extOf(c) || '.webp'; }
    } catch (e) { /* 压缩失败保留原图 */ }
    return { blob: blob, isCutout: false, ext: ext };
  }

  function cropImage(file, opts) {
    opts = opts || {};
    // 比例档（v1.1.5）：'3:4' 竖图（穿搭照片/推荐封面），默认 1:1。框与输出同比例
    // v1.2.6 票据模式（ratios，拍板 Q1）：裁切框可切 1:1 / 横票根 8:5 / 竖票根 5:8，
    // 「使用原图」不裁切——票根长条照片不再被 1:1 强裁
    const portrait = opts.ratio === '3:4' || opts.ratio === '9:16';
    const RATIOS = { '1:1': [320, 320], wide: [320, 200], tall: [200, 320] };
    let frameW = portrait ? 270 : 320;
    let frameH = portrait ? 360 : 320;
    return new Promise(function (resolve, reject) {
      let settled = false;
      // 任何关闭方式（取消/×/遮罩/确认）都会结算，杜绝上传循环挂死丢图（v1.0.9）
      const done = function (v) { if (!settled) { settled = true; resolve(v); } };
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        let scale = 1, offsetX = 0, offsetY = 0;
        modal({
          title: '裁切图片（' + (portrait ? '3:4 竖图' : '1:1') + '）',
          width: 420,
          bodyHTML:
            (opts.ratios ? '<div class="crop-ratios">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-ratio="1:1">1:1</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-ratio="wide">横票根 8:5</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-ratio="tall">竖票根 5:8</button>' +
              '<span class="muted small">或点下方「使用原图」不裁切</span></div>' : '') +
            '<div class="crop-frame" id="crop-frame">' +
            '<canvas id="crop-canvas" width="' + frameW + '" height="' + frameH + '"></canvas>' +
            '<div class="crop-grid"></div></div>' +
            '<div class="crop-controls">' +
            '<label class="f-label">缩放（可缩小，四周自动补白）</label>' +
            '<input type="range" id="crop-zoom" min="33" max="300" value="100">' +
            '<div class="crop-actions">' +
            '<button class="btn btn-ghost btn-sm" id="crop-cutout">' + icon('scissors', 14) + ' 一键抠图</button>' +
            '<span class="muted small" id="crop-tip">拖动图片调整位置</span>' +
            '</div></div>',
          footerHTML:
            '<button class="btn btn-ghost" data-act="cancel">取消</button>' +
            // 「本批全用原图」只在多图批量（opts.batch）时提供：单张行为不变
            (opts.batch ? '<button class="btn btn-ghost" data-act="origin-all">本批全用原图</button>' : '') +
            '<button class="btn btn-ghost" data-act="origin">使用原图</button>' +
            '<button class="btn btn-primary" data-act="ok">确认裁切</button>',
          onClose: function () { done(null); },
          onMount: function (wrap, close) {
            wrap.querySelector('[data-act=cancel]').addEventListener('click', function () {
              done(null); close();
            });
            const canvas = wrap.querySelector('#crop-canvas');
            const ctx = canvas.getContext('2d');
            let cutoutCanvas = null;

            function fit() {
              const base = Math.max(frameW / img.width, frameH / img.height);
              scale = base * (Number(wrap.querySelector('#crop-zoom').value) / 100);
            }
            function draw() {
              ctx.clearRect(0, 0, frameW, frameH);
              ctx.fillStyle = '#ffffff'; // 白底补齐：缩小时四周就是输出的白边
              ctx.fillRect(0, 0, frameW, frameH);
              const w = img.width * scale, h = img.height * scale;
              // 缩小时也允许在白边范围内拖动构图（v1.0.8）
              const maxX = Math.abs(w - frameW) / 2, maxY = Math.abs(h - frameH) / 2;
              offsetX = Math.min(maxX, Math.max(-maxX, offsetX));
              offsetY = Math.min(maxY, Math.max(-maxY, offsetY));
              if (cutoutCanvas) {
                ctx.drawImage(cutoutCanvas, (frameW - w) / 2 + offsetX, (frameH - h) / 2 + offsetY, w, h);
              } else {
                ctx.drawImage(img, (frameW - w) / 2 + offsetX, (frameH - h) / 2 + offsetY, w, h);
              }
            }
            fit(); draw();
            // 票据模式：比例档即时切换（重置缩放，框与输出同变）
            if (opts.ratios) {
              wrap.querySelectorAll('[data-ratio]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                  const r = RATIOS[btn.getAttribute('data-ratio')];
                  if (!r) return;
                  frameW = r[0]; frameH = r[1];
                  canvas.width = frameW; canvas.height = frameH;
                  offsetX = 0; offsetY = 0;
                  wrap.querySelector('#crop-zoom').value = 100;
                  fit(); draw();
                });
              });
            }

            wrap.querySelector('#crop-zoom').addEventListener('input', function () {
              fit(); draw();
            });
            let dragging = false, lastX = 0, lastY = 0;
            canvas.addEventListener('pointerdown', function (e) {
              dragging = true; lastX = e.clientX; lastY = e.clientY;
              canvas.setPointerCapture(e.pointerId);
            });
            canvas.addEventListener('pointermove', function (e) {
              if (!dragging) return;
              offsetX += e.clientX - lastX;
              offsetY += e.clientY - lastY;
              lastX = e.clientX; lastY = e.clientY;
              draw();
            });
            canvas.addEventListener('pointerup', function () { dragging = false; });

            wrap.querySelector('#crop-cutout').addEventListener('click', async function () {
              const btn = wrap.querySelector('#crop-cutout');
              btn.disabled = true;
              btn.textContent = '抠图中…';
              wrap.querySelector('#crop-tip').textContent = '正在处理背景，请稍候';
              try {
                if (!window.Cutout) throw new Error('cutout module missing');
                const tmp = document.createElement('canvas');
                // 与原图同尺寸（v1.1.5 修正）：不再补成正方形——补边会让抠图画回时
                // 被压进原图比例框而变形，且透明补边角会骗过颜色泛洪（白底反而抠不掉）
                tmp.width = img.width; tmp.height = img.height;
                const tctx = tmp.getContext('2d');
                tctx.drawImage(img, 0, 0);
                cutoutCanvas = await window.Cutout.cutout(tmp);
                draw();
                wrap.querySelector('#crop-tip').textContent = window.Cutout.isModelReady()
                  ? '抠图完成，可继续调整'
                  : '已用基础抠图（AI 模型未加载），纯色背景效果最好';
                btn.textContent = '已抠图';
              } catch (e) {
                wrap.querySelector('#crop-tip').textContent = '抠图失败：' + e.message;
                btn.textContent = '一键抠图';
                btn.disabled = false;
              }
            });

            wrap.querySelector('[data-act=origin]').addEventListener('click', async function () {
              // 「使用原图」也过 Storage.compressImage 统一压缩（甲2-③），口径见 useOriginFile
              done(await useOriginFile(file));
              close();
            });
            if (opts.batch) {
              // 「本批全用原图」（v1.1.9 多图批量）：本张 + 剩余全部走「使用原图」路径（同压缩口径），
              // 不再逐张弹裁切窗；后续图片由 imageUploader 按 batch.allOrigin 直取原图
              wrap.querySelector('[data-act=origin-all]').addEventListener('click', async function (e) {
                e.currentTarget.disabled = true;
                opts.batch.allOrigin = true;
                done(await useOriginFile(file));
                close();
              });
            }
            wrap.querySelector('[data-act=ok]').addEventListener('click', async function () {
              // 输出 ≥1024px（甲2-②）：按预览同款构图（等比缩放 + 白底补边）放大输出。
              // 3:4 竖图输出 768×1024，1:1 输出 1024×1024（v1.1.5 比例档）
              // 票据模式按当前框比例输出（横 1024×640 / 竖 640×1024 / 1:1 1024×1024）
              const ratioHW = frameH / frameW;
              const OUT_W = opts.ratios ? (ratioHW > 1 ? 640 : 1024) : (portrait ? 768 : 1024);
              const OUT_H = opts.ratios ? Math.round(OUT_W * ratioHW) : 1024;
              const outCanvas = document.createElement('canvas');
              outCanvas.width = OUT_W; outCanvas.height = OUT_H;
              const octx = outCanvas.getContext('2d');
              octx.fillStyle = '#ffffff';
              octx.fillRect(0, 0, OUT_W, OUT_H);
              const k = OUT_W / frameW;
              const w = img.width * scale, h = img.height * scale;
              octx.drawImage(cutoutCanvas || img, ((frameW - w) / 2 + offsetX) * k, ((frameH - h) / 2 + offsetY) * k, w * k, h * k);
              const blob = await new Promise(function (res) {
                outCanvas.toBlob(res, cutoutCanvas ? 'image/png' : 'image/webp', 0.88);
              });
              done({ blob: blob, isCutout: !!cutoutCanvas, ext: extOf(blob) });
              close();
            });
          }
        });
        URL.revokeObjectURL(url);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
      img.src = url;
    });
  }

  /* ---------- 图片上传区（上传前裁切） ---------- */
  function imageUploader(container, options) {
    // 上传前裁切管线：files→逐张 cropImage（batch.allOrigin 后改走 useOriginFile）→pendingBlobs；
    // finalize() 落盘上传返回路径数组——取消计 skipped、坏文件计 invalid，两张提示分开（甲2-①）
    options = options || {};
    let paths = (options.paths || []).slice();
    let pendingBlobs = [];
    let liveURLs = []; // 追踪 objectURL，重绘前回收防泄漏
    const Storage = window.Storage;

    function render() {
      liveURLs.forEach(function (u) { URL.revokeObjectURL(u); });
      liveURLs = [];
      container.className = 'img-uploader';
      let html = '';
      paths.forEach(function (p, i) {
        html += '<div class="img-thumb" data-idx="' + i + '"><img data-path="' + U.escapeHtml(p) + '" alt=""/>' +
          '<button class="img-del" title="删除">' + icon('trash-2', 14) + '</button></div>';
      });
      pendingBlobs.forEach(function (b, i) {
        html += '<div class="img-thumb" data-pidx="' + i + '"><img data-fidx="' + i + '" alt=""/>' +
          '<button class="img-del" title="移除">' + icon('x', 14) + '</button></div>';
      });
      html += '<label class="img-add"><span>＋<br>添加图片</span><input type="file" accept="image/*" multiple hidden></label>';
      container.innerHTML = html;

      container.querySelectorAll('img[data-path]').forEach(async function (img) {
        const url = await Storage.getImageURL(img.getAttribute('data-path'));
        if (url) img.src = url;
      });
      container.querySelectorAll('img[data-fidx]').forEach(function (img) {
        const f = pendingBlobs[Number(img.getAttribute('data-fidx'))];
        if (f) {
          const u = URL.createObjectURL(f.blob || f);
          liveURLs.push(u);
          img.src = u;
        }
      });

      container.querySelector('input[type=file]').addEventListener('change', async function (e) {
        const files = Array.from(e.target.files || []);
        let skipped = 0, invalid = 0;
        const MAX_SIZE = 30 * 1024 * 1024; // 超大图（>30MB）：解码/上传都不可靠，直接跳过不进库
        // 批量「本批全用原图」状态（仅多图批量传入）：点击后本批剩余图片全部走「使用原图」路径，不再逐张弹窗
        const batch = files.length > 1 ? { allOrigin: false } : null;
        for (const f of files) {
          // 非图片 / 0 字节 / 超大：跳过并计数提示，绝不把坏文件塞进库（v1.1.5 边界）
          if (!f.type.startsWith('image/')) { invalid++; continue; }
          if (!f.size) { invalid++; continue; }
          if (f.size > MAX_SIZE) { invalid++; continue; }
          try {
            if (batch && batch.allOrigin) {
              // 「本批全用原图」后剩余图片：与「使用原图」同口径（useOriginFile 压缩入库），不再弹裁切窗
              const r0 = await useOriginFile(f);
              pendingBlobs.push({ blob: r0.blob, ext: r0.ext });
              continue;
            }
            const result = await cropImage(f, { ratio: options.ratio, ratios: options.ticketMode, batch: batch });
            if (!result) { skipped++; continue; } // 用户取消：跳过该图，不拖累整批
            pendingBlobs.push({ blob: result.blob, ext: result.ext || (result.isCutout ? '.png' : '.webp') });
          } catch (err) {
            // 裁切链路失败回退原图：扩展名按 file.type 取（甲2-④），不再硬编码 .webp；
            // 偏大图（>8MB）回退前先压缩（与「使用原图」同口径，防撑爆存储），压缩失败才放行原文件
            let blob = f, ext = extOf(f);
            if (f.size > 8 * 1024 * 1024) {
              try {
                const c = Storage && Storage.compressImage ? await Storage.compressImage(f) : null;
                if (c) { blob = c; ext = extOf(c) || '.png'; }
              } catch (e2) { /* 压缩失败保留原图 */ }
            }
            pendingBlobs.push({ blob: blob, ext: ext });
          }
        }
        // 取消不再无声消失（甲2-①）：整批处理完统一提示跳过张数
        if (skipped > 0) toast('已跳过 ' + skipped + ' 张图片', 'info');
        if (invalid > 0) toast('已跳过 ' + invalid + ' 张无法处理的文件（非图片 / 空文件 / 超大）', 'info');
        render();
      });

      container.querySelectorAll('.img-del').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const thumb = btn.closest('.img-thumb');
          if (thumb.hasAttribute('data-idx')) paths.splice(Number(thumb.getAttribute('data-idx')), 1);
          else pendingBlobs.splice(Number(thumb.getAttribute('data-pidx')), 1);
          render();
        });
      });
    }
    render();

    return {
      finalize: async function () {
        const saved = paths.slice();
        for (const p of pendingBlobs) {
          const blob = p.blob || p;
          const ext = p.ext || '.png';
          saved.push(await Storage.uploadBlob(blob, 'img' + ext));
        }
        return saved;
      },
      getPaths: function () { return paths.slice(); },
      // 取第一张图（票据 OCR 用）：优先未上传的新图，其次已存图
      getFirstBlob: async function () {
        if (pendingBlobs.length) {
          const p = pendingBlobs[0];
          return p.blob || p;
        }
        if (paths.length) {
          const url = await Storage.getImageURL(paths[0]);
          if (!url) return null;
          const r = await fetch(url);
          return await r.blob();
        }
        return null;
      },
      // 有没有图（已保存 + 待上传）：纯拍照打卡校验用（甲23-②）
      hasImages: function () { return paths.length > 0 || pendingBlobs.length > 0; }
    };
  }

  /* ---------- 物品表单 ---------- */
  /* ---------- 分类解析（v1.0.1：digital 树统一） ---------- */
  function catsFor(db, kind) {
    const key = (kind === 'digital' || kind === 'device' || kind === 'game') ? 'digital' : kind;
    return (db.categories[key] || []);
  }

  function kindOfCategory(db, kind, categoryId, subCategoryId) {
    if (kind !== 'digital') return kind;
    return (categoryId === 'game' || String(subCategoryId || '').indexOf('gm_') === 0) ? 'game' : 'device';
  }

  function isGameCategory(db, categoryId, subCategoryId) {
    return categoryId === 'game' || String(subCategoryId || '').indexOf('gm_') === 0;
  }

  function lab(req, key, text) {
    return text + (req[key] !== false ? '<span class="req-star"> *</span>' : '');
  }

  const STATUS_OPTS = [
    ['in_use', '在用'], ['idle', '闲置'], ['borrowed', '借出'],
    ['to_sell', '待出闲置'], ['broken', '损坏报废'],
    ['sold', '已售出（归档）'], ['gifted', '已转赠（归档）']
  ];

  /* ---------- 列表排序（v1.0.8）：字段 + 方向双向可调，三类通用 + 各类专属 ---------- */
  function cmpNumGet(get, dir) {
    return function (a, b) {
      const va = get(a), vb = get(b);
      const aN = va == null || isNaN(va), bN = vb == null || isNaN(vb);
      if (aN && bN) return 0;
      if (aN) return 1;   // 无值永远排最后，方向都不影响
      if (bN) return -1;
      return dir * (va - vb);
    };
  }
  const REMAIN_VAL = { '满': 1, '¾': 0.75, '½': 0.5, '¼': 0.25, '空': 0 };
  // cmp 一律为升序自然序；dir = 1 顺着排 / -1 反着排；dirs = [升序文案, 降序文案]
  const SORT_DEFS = [
    { key: 'date', label: '购买时间', kinds: ['digital', 'clothing', 'life'], defDir: -1,
      dirs: ['旧→新', '新→旧'],
      cmp: function (a, b) {
        const ka = a.purchaseDate || '', kb = b.purchaseDate || '';
        if (!ka && !kb) return 0; if (!ka) return 1; if (!kb) return -1;
        return ka.localeCompare(kb);
      } },
    { key: 'price', label: '购入价格', kinds: ['digital', 'clothing', 'life'], defDir: -1,
      dirs: ['低→高', '高→低'],
      cmp: cmpNumGet(function (i) {
        return (i.purchasePrice == null || i.purchasePrice === '') ? null : Number(i.purchasePrice);
      }, 1) },
    { key: 'uses', label: '使用次数', kinds: ['digital', 'clothing', 'life'], defDir: -1,
      dirs: ['少→多', '多→少'],
      cmp: cmpNumGet(function (i) { return (i.kind === 'clothing' ? i.wearCount : i.useCount) || 0; }, 1) },
    { key: 'cpw', label: '单次使用成本', kinds: ['clothing', 'life'], defDir: 1,
      dirs: ['低→高', '高→低'],
      cmp: cmpNumGet(function (i) { return i.cost && i.cost.costPerUse; }, 1) },
    { key: 'daily', label: '单日使用成本', kinds: ['digital'], defDir: -1,
      dirs: ['低→高', '高→低'],
      cmp: cmpNumGet(function (i) { return i.cost && i.cost.dailyCost; }, 1) },
    { key: 'held', label: '使用天数', kinds: ['digital', 'clothing', 'life'], defDir: -1,
      dirs: ['短→长', '长→短'],
      cmp: cmpNumGet(function (i) { return i.cost && i.cost.heldDays; }, 1) },
    { key: 'idle', label: '吃灰天数', kinds: ['digital', 'clothing', 'life'], defDir: -1,
      dirs: ['最近用过', '吃灰最久'],
      cmp: cmpNumGet(function (i) { return window.Models.idleDaysOf(window.Storage.getDB(), i); }, 1) },
    { key: 'name', label: '名称', kinds: ['digital', 'clothing', 'life'], defDir: 1,
      dirs: ['A→Z', 'Z→A'],
      cmp: function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'zh'); } },
    { key: 'cat', label: '分类', kinds: ['digital', 'clothing', 'life'], defDir: 1,
      dirs: ['正序', '倒序'],
      cmp: function (a, b) {
        return String(a.categoryId || '').localeCompare(String(b.categoryId || '')) ||
          String(a.subCategoryId || '').localeCompare(String(b.subCategoryId || ''));
      } },
    { key: 'remain', label: '剩余量', kinds: ['life'], defDir: 1,
      dirs: ['少→多', '多→少'],
      cmp: cmpNumGet(function (i) { return REMAIN_VAL[i.remainLevel]; }, 1) },
    { key: 'fresh', label: '开封时长', kinds: ['life'], defDir: 1,
      dirs: ['开封最久→新', '新开→久'],
      cmp: function (a, b) {
        return String(a.openedDate || '￿').localeCompare(String(b.openedDate || '￿'));
      } },
    { key: 'pao', label: 'PAO 剩余', kinds: ['life'], defDir: 1,
      dirs: ['临期最紧→宽', '宽→最紧'],
      cmp: cmpNumGet(function (i) { return window.Models.lifeStatus(i).paoDaysLeft; }, 1) },
    { key: 'warranty', label: '保修剩余', kinds: ['digital'], defDir: 1,
      dirs: ['临期最紧→宽', '宽→最紧'],
      cmp: cmpNumGet(function (i) { const d = U.parseDate(i.warrantyEnd); return d ? d.getTime() : null; }, 1) }
  ];
  function sortOptionsFor(kind) {
    return SORT_DEFS.filter(function (d) { return d.kinds.indexOf(kind) >= 0; });
  }
  function sortDirLabel(key, dir) {
    const def = SORT_DEFS.find(function (d) { return d.key === key; });
    if (!def) return '';
    return dir === 1 ? def.dirs[0] : def.dirs[1];
  }
  function sortItems(list, key, dir, db) {
    const def = SORT_DEFS.find(function (d) { return d.key === key; });
    if (!def) return list;
    const d = dir === 1 ? 1 : -1;
    return list.slice().sort(function (a, b) { return d * def.cmp(a, b); });
  }

  function enumSel(list, cur, blank) {
    return '<option value="">' + (blank || '（不指定）') + '</option>' +
      (list || []).map(function (v) {
        return '<option value="' + U.escapeHtml(v) + '"' + (String(cur || '') === String(v) ? ' selected' : '') + '>' + U.escapeHtml(v) + '</option>';
      }).join('');
  }

  /* ---------- Lucide 图标（强制规范见 docs/UI-ICON-GUIDE.md） ---------- */
  const ICON_SIZES = { xs: 14, sm: 16, md: 20, lg: 24 };
  /* 规范扩展图标：lucide 缺失且语义必需时自绘（lucide 同风格 24 网格 / stroke 2 / 圆角端点），
     每枚必须在 docs/UI-ICON-GUIDE.md §7 登记 */
  const CUSTOM_ICONS = {
    pants: [['path', { d: 'M5 4h14l-1 5-1 11h-4l-1-9-1 9H8L7 9z' }]]
  };
  function icon(name, size) {
    size = Number(size) || 16;
    const key = String(name || '').split('-').map(function (p) {
      return p ? p.charAt(0).toUpperCase() + p.slice(1) : '';
    }).join('');
    const node = (window.lucide && window.lucide.icons && window.lucide.icons[key]) ||
      (CUSTOM_ICONS[name] ? ['svg', {}, CUSTOM_ICONS[name]] : null);
    if (!node || node[0] !== 'svg') {
      if (window.console && console.warn) console.warn('[icon] 未找到 lucide 图标: ' + name);
      return '<span class="ic ic-missing" style="width:' + size + 'px;height:' + size + 'px"></span>';
    }
    const attrs = node[1] || {};
    function ser(n) {
      if (!Array.isArray(n)) return '';
      const a = n[1] || {};
      // 属性值来自本地打包的 lucide 常量（可信），直接拼接
      return '<' + n[0] + Object.keys(a).map(function (k) {
        return ' ' + k + '="' + a[k] + '"';
      }).join('') + (n[2] && n[2].length ? '>' + n[2].map(ser).join('') + '</' + n[0] + '>' : '/>');
    }
    return '<svg class="ic" xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
      '" viewBox="' + (attrs.viewBox || '0 0 24 24') + '" fill="none" stroke="currentColor" stroke-width="' +
      (attrs['stroke-width'] || 2) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (node[2] || []).map(ser).join('') + '</svg>';
  }
  /* 分类图标兼容：新值=lucide 名，旧数据=emoji（显示为文本不报错） */
  function iconOrEmoji(name, size) {
    if (name && /^[a-z0-9-]+$/.test(name)) return icon(name, size);
    return '<span class="ic ic-emoji" style="font-size:' + (Number(size) || 20) + 'px">' + U.escapeHtml(name || '') + '</span>';
  }

  function chips(name, list, cur) {
    const arr = Array.isArray(cur) ? cur : (cur ? [cur] : []);
    return (list || []).map(function (v) {
      const on = arr.indexOf(v) >= 0;
      return '<label class="chip-check"><input type="checkbox" name="' + name + '" value="' + U.escapeHtml(v) + '"' +
        (on ? ' checked' : '') + '><span>' + U.escapeHtml(v) + '</span></label>';
    }).join('');
  }

  /* 日历单元格公共件（穿搭/美食两日历共用，v1.0.9 抽取） */
  function calAddMini() {
    return '<button class="cal-add-mini" title="再记一条">' + icon('plus', 14) + '</button>';
  }
  function calHint() {
    return '<div class="cal-hint">' + icon('plus', 16) + '</div>';
  }
  function calNav() {
    return '<button class="cal-nav prev" data-nav-dir="-1" title="上一张">' + icon('chevron-left', 16) + '</button>' +
      '<button class="cal-nav next" data-nav-dir="1" title="下一张">' + icon('chevron-right', 16) + '</button>';
  }

  /* 标签 chip：非预设标签带 ×（仅移出本物品；库管理在设置页，v1.0.9） */
  function tagChipHTML(list, cur, presets) {
    const arr = Array.isArray(cur) ? cur : (cur ? [cur] : []);
    return (list || []).map(function (v) {
      const on = arr.indexOf(v) >= 0;
      const fixed = (presets || []).indexOf(v) >= 0;
      return '<span class="chip-wrap op-host">' +
        '<label class="chip-check"><input type="checkbox" name="tags" value="' + U.escapeHtml(v) + '"' +
        (on ? ' checked' : '') + '><span title="' + U.escapeHtml(v) + '">' + U.escapeHtml(v) + '</span></label>' +
        (fixed ? '' : '<span class="op-float"><button type="button" class="chip-del" data-del-tag="' + U.escapeHtml(v) + '" title="移出本物品">' + icon('x', 14) + '</button></span>') +
        '</span>';
    }).join('');
  }

  /* 自定义标签输入：回车/按钮把输入变成新 chip 并自动选中；× 删除标签（v1.0.7） */
  function bindTagAdd(root) {
    const row = root.querySelector('#tag-chips');
    const input = root.querySelector('#tag-new');
    const btn = root.querySelector('#tag-add-btn');
    if (!row || !input) return;
    const db = window.Storage.getDB();
    const presets = (db && db.categories && db.categories.tagPresets) || [];
    function currentVals() {
      return Array.from(row.querySelectorAll('input[name=tags]')).map(function (x) { return x.value; });
    }
    function currentSel() {
      return Array.from(row.querySelectorAll('input[name=tags]:checked')).map(function (x) { return x.value; });
    }
    function rerender(vals, sel) {
      row.innerHTML = tagChipHTML(vals, sel, presets);
    }
    function add() {
      const v = (input.value || '').trim();
      if (!v) { input.focus(); return; }
      const vals = currentVals();
      const sel = currentSel();
      if (vals.indexOf(v) < 0) vals.push(v);
      if (sel.indexOf(v) < 0) sel.push(v);
      rerender(vals, sel);
      input.value = '';
      input.focus();
    }
    // × 仅从当前物品移除并隐藏该 chip（本次表单）；标签库不动（库管理在设置页，v1.0.9 语义修正）
    row.addEventListener('click', function (e) {
      const del = e.target && e.target.closest ? e.target.closest('.chip-del') : null;
      if (!del) return;
      e.preventDefault();
      e.stopPropagation();
      const v = del.getAttribute('data-del-tag');
      rerender(currentVals().filter(function (x) { return x !== v; }),
        currentSel().filter(function (x) { return x !== v; }));
    });
    if (btn) btn.addEventListener('click', add);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); add(); }
    });
  }

  function itemFormHTML(db, item, kind) {
    const req = db.settings.requiredFields || {};
    const cats = catsFor(db, kind);
    const isDigital = kind === 'digital' || item.kind === 'device' || item.kind === 'game';

    // 分类下拉兜底（旧数据兼容）：物品存的分类 id 不在当前分类树（如旧库无「发饰」等新增子类、
    // 或分类被删）时补一个可选中的占位项——否则编辑保存会把分类静默清空（数据丢失）
    function optFallback(list, curId) {
      const hit = (list || []).some(function (c) { return c && c.id === curId; });
      return (!hit && curId)
        ? [{ id: curId, name: curId + '（旧数据保留）', children: [] }]
        : [];
    }
    const cats2 = optFallback(cats, item.categoryId).concat(cats);
    const catOpts = cats2.map(function (c) {
      return '<option value="' + c.id + '"' + (item.categoryId === c.id ? ' selected' : '') + '>' +
        U.escapeHtml(c.name) + '</option>';
    }).join('');
    const l1 = cats.find(function (c) { return c.id === item.categoryId; });
    const subs2 = optFallback((l1 && l1.children) || [], item.subCategoryId).concat((l1 && l1.children) || []);
    const subOpts = subs2.map(function (c) {
      return '<option value="' + c.id + '"' + (item.subCategoryId === c.id ? ' selected' : '') + '>' +
        U.escapeHtml(c.name) + '</option>';
    }).join('');

    let html =
      '<div class="form-section"><div class="form-section-title">基础信息</div><div class="form-grid">' +
      '<label class="f-full"><span class="f-label">' + lab(req, 'name', '物品名称') + '</span>' +
      '<input name="name" value="' + U.escapeHtml(item.name || '') + '"></label>' +
      '<label><span class="f-label">' + lab(req, 'category', '分类') + '</span>' +
      '<select name="categoryId" id="f-cat"><option value="">请选择</option>' + catOpts + '</select></label>' +
      '<label><span class="f-label">子分类</span><select name="subCategoryId" id="f-sub">' +
      '<option value="">（可选）</option>' + subOpts + '</select></label>' +
      '<label><span class="f-label">' + lab(req, 'purchaseDate', '购买日期') + '</span>' +
      '<input type="date" name="purchaseDate" value="' + U.escapeHtml(item.purchaseDate || '') + '"></label>' +
      '<label><span class="f-label">' + lab(req, 'purchasePrice', '购入金额') + '</span>' +
      '<input type="number" step="0.01" name="purchasePrice" value="' +
      (item.purchasePrice !== null && item.purchasePrice !== undefined ? U.escapeHtml(String(item.purchasePrice)) : '') + '"></label>' +
      '<label><span class="f-label">购入渠道</span><input name="channel" value="' + U.escapeHtml(item.channel || '') + '" placeholder="京东/闲鱼/线下…"></label>' +
      '<label><span class="f-label">存放位置</span><input name="storageLocation" value="' + U.escapeHtml(item.storageLocation || '') + '" placeholder="如：书房抽屉2"></label>' +
      '<label><span class="f-label">状态</span><select name="status" id="f-status">' +
      STATUS_OPTS.map(function (s) {
        return '<option value="' + s[0] + '"' + ((item.status || 'in_use') === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
      }).join('') + '</select></label>' +
      // 使用周期截止（v1.1.0）：非在用时补充停用时间，日均成本等使用类指标冻结在该日
      '<label id="f-retired-row"' + ((item.status || 'in_use') === 'in_use' ? ' style="display:none"' : '') + '>' +
      '<span class="f-label">停用时间</span><input type="date" name="retiredAt" value="' +
      U.escapeHtml(item.retiredAt || U.todayStr()) + '"></label>' +
      // 售出回血（甲4）：状态=已售出 时展开售出价/售出日期（默认今天）；
      // 二手回血自动回填的值原样可见可改
      '<label id="f-sold-row"' + ((item.status || 'in_use') === 'sold' ? '' : ' style="display:none"') + '>' +
      '<span class="f-label">售出价 / 售出日期</span><div class="tag-add-row">' +
      '<input type="number" step="0.01" name="soldPrice" placeholder="售出价" style="width:110px" value="' +
      (item.soldPrice !== null && item.soldPrice !== undefined ? U.escapeHtml(String(item.soldPrice)) : '') + '">' +
      '<input type="date" name="soldDate" value="' + U.escapeHtml(item.soldDate || '') + '"></div></label>' +
      '<label><span class="f-label">品牌</span><input name="brand" value="' + U.escapeHtml(item.brand || '') + '"></label>' +
      '<label class="f-full"><span class="f-label">备注</span><input name="notes" value="' + U.escapeHtml(item.notes || '') + '"></label>' +
      '<div class="f-full"><span class="f-label">标签（可多选）</span><div class="chip-row" id="tag-chips">' +
      tagChipHTML((db.categories.tagPresets || []).concat(db.settings.customTags || []).concat(item.tags || []).filter(function (v, i, a) { return a.indexOf(v) === i; }), item.tags, db.categories.tagPresets || []) +
      '</div>' +
      '<div class="tag-add-row"><input id="tag-new" placeholder="自定义标签，回车添加">' +
      '<button type="button" class="btn btn-ghost btn-sm" id="tag-add-btn">＋ 添加</button></div>' +
      '</div></div></div>';

    if (isDigital) {
      // 「所属主机」候选：不能选自己，也不能选自己的下级（A 挂 B 再把 B 挂 A = 循环挂靠，
      // 总投入会互相重复计价）——沿候选的父链上溯，凡能走到本机的一律不进下拉
      const deviceOpts = '<option value="">（无）</option>' + db.items.filter(function (i) {
        return (i.kind === 'device' || i.kind === 'game') && i.id !== item.id &&
          !(window.Models && window.Models.parentChainReaches && window.Models.parentChainReaches(db, i.id, item.id));
      }).map(function (i) {
        return '<option value="' + i.id + '"' + (item.parentItemId === i.id ? ' selected' : '') + '>' + U.escapeHtml(i.name) + '</option>';
      }).join('');
      html += '<div class="form-section"><div class="form-section-title">数码专属</div><div class="form-grid">' +
        '<label><span class="f-label">SN 序列号</span><input name="serialNumber" value="' + U.escapeHtml(item.serialNumber || '') + '" placeholder="保修/验机/出二手必备"></label>' +
        '<label><span class="f-label">型号</span><input name="model" value="' + U.escapeHtml(item.model || '') + '"></label>' +
        '<label><span class="f-label">配置参数</span><input name="configText" value="' + U.escapeHtml(item.configText || '') + '" placeholder="内存/硬盘/版本…"></label>' +
        '<label><span class="f-label">成色</span><select name="condition">' + enumSel(db.categories.condition, item.condition) + '</select></label>' +
        '<label><span class="f-label">保修截止</span><input type="date" name="warrantyEnd" value="' + U.escapeHtml(item.warrantyEnd || '') + '"></label>' +
        '<label><span class="f-label">固件版本</span><input name="firmware" value="' + U.escapeHtml(item.firmware || '') + '"></label>' +
        '<label><span class="f-label">电池健康度 %</span><input type="number" min="0" max="100" name="batteryHealth" value="' + U.escapeHtml(String(item.batteryHealth !== null && item.batteryHealth !== undefined ? item.batteryHealth : '')) + '"></label>' +
        '<label><span class="f-label">所属主机</span><select name="parentItemId">' + deviceOpts + '</select>' +
        '<span class="muted small">挂到主机名下：本机价格将计入该主机的总投入（配件挂靠 TCO）</span></label>' +
        '<label><span class="f-label">预估寿命（年）</span><input type="number" step="0.5" name="estimatedLifeYears" value="' + U.escapeHtml(String(item.estimatedLifeYears || '')) + '"></label>' +
        '<label><span class="f-label">预估二手价</span><input type="number" step="0.01" name="estimatedResalePrice" value="' + U.escapeHtml(String(item.estimatedResalePrice || '')) + '"></label>' +
        '<label class="game-only"><span class="f-label">游玩状态</span><select name="gameStatus">' +
        [['unopened', '未开坑'], ['playing', '在玩'], ['finished', '已通关'], ['dropped', '弃坑']].map(function (s) {
          return '<option value="' + s[0] + '"' + ((item.gameStatus || 'unopened') === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
        }).join('') + '</select></label>' +
        '<label class="game-only"><span class="f-label">游玩时长（小时）</span><input type="number" step="0.1" name="playHours" value="' + U.escapeHtml(String(item.playHours || '')) + '"></label>' +
        '</div></div>';
    }

    if (kind === 'clothing' || item.kind === 'clothing') {
      html += '<div class="form-section"><div class="form-section-title">服饰专属</div><div class="form-grid">' +
        '<label><span class="f-label">颜色</span><input name="color" value="' + U.escapeHtml(item.color || '') + '"></label>' +
        '<label><span class="f-label">尺码制</span><select name="sizeSystem">' + enumSel(db.categories.sizeSystem, item.sizeSystem) + '</select></label>' +
        '<label><span class="f-label">号型/尺码</span><input name="size" value="' + U.escapeHtml(item.size || '') + '" placeholder="如 165/88A、M、42"></label>' +
        '<label><span class="f-label">面料材质</span><input name="material" value="' + U.escapeHtml(item.material || '') + '"></label>' +
        '<label><span class="f-label">款式类型</span><input name="styleType" value="' + U.escapeHtml(item.styleType || '') + '" placeholder="修身/宽松/工装…"></label>' +
        '<label><span class="f-label">清洗方式</span><select name="washMethod">' + enumSel(db.categories.washMethod, item.washMethod) + '</select></label>' +
        '<label><span class="f-label">上次清洗日期</span><input type="date" name="lastCleanedDate" value="' + U.escapeHtml(item.lastCleanedDate || '') + '"></label>' +
        '<label><span class="f-label">手动穿着次数</span><input type="number" name="manualWearCount" value="' + U.escapeHtml(String(item.manualWearCount || 0)) + '"></label>' +
        '<div class="f-full"><div class="chip-row">' +
        '<label class="chip-check"><input type="checkbox" name="wrinkleProne"' + (item.wrinkleProne ? ' checked' : '') + '><span>易皱</span></label>' +
        '<label class="chip-check"><input type="checkbox" name="valuable"' + (item.valuable ? ' checked' : '') + '><span>贵重</span></label>' +
        '<label class="chip-check"><input type="checkbox" name="keepTag"' + (item.keepTag ? ' checked' : '') + '><span>吊牌保留</span></label>' +
        '</div></div>' +
        '<div class="f-full"><span class="f-label">季节</span><div class="chip-row">' +
        chips('season', db.categories.season, item.season) + '</div></div>' +
        '<div class="f-full"><span class="f-label">适合场景</span><div class="chip-row">' +
        chips('occasion', db.categories.occasion, item.occasion) + '</div></div>' +
        '</div></div>';
    }

    if (kind === 'life' || item.kind === 'life') {
      html += '<div class="form-section"><div class="form-section-title">美妆专属</div><div class="form-grid">' +
        '<label><span class="f-label">色号/色名</span><input name="shade" value="' + U.escapeHtml(item.shade || '') + '"></label>' +
        '<label><span class="f-label">容量/规格</span><input name="spec" value="' + U.escapeHtml(item.spec || '') + '" placeholder="30ml / 5g…"></label>' +
        '<label><span class="f-label">开封日期（重点）</span><input type="date" name="openedDate" value="' + U.escapeHtml(item.openedDate || '') + '"></label>' +
        '<label><span class="f-label">PAO 开封保质</span><select name="paoMonths">' +
        [['', '不限'], ['3', '3M'], ['6', '6M'], ['12', '12M'], ['18', '18M'], ['24', '24M'], ['36', '36M']].map(function (s) {
          return '<option value="' + s[0] + '"' + (String(item.paoMonths || '') === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
        }).join('') + '</select></label>' +
        // 保质区三项定稿（v1.1.5）：开封日期 / PAO 开封保质 / 未开封保质期（年数自动推算限用日期）
        '<label><span class="f-label">未开封保质期（年）</span>' +
        '<input type="number" name="shelfYears" min="0" step="0.5" placeholder="如 3" value="' +
        (item.shelfYears != null ? U.escapeHtml(String(item.shelfYears)) : '') + '">' +
        '<span class="muted small">按购买日期自动推算限用日期（临期提醒用）</span></label>' +
        '<label><span class="f-label">剩余量 / 空瓶日期（选填）</span><div class="tag-add-row">' +
        '<select name="remainLevel">' + enumSel(db.categories.remainLevel, item.remainLevel, '（未记录）') + '</select>' +
        '<input type="date" name="emptyDate" title="剩余量选「空」后填写" value="' + U.escapeHtml(item.emptyDate || '') + '"></div></label>' +
        '<label><span class="f-label">使用频率</span><select name="usageFreq">' + enumSel(db.categories.usageFreq, item.usageFreq) + '</select></label>' +
        '<label><span class="f-label">是否致敏</span><select name="allergenic">' +
        ['', '是', '否', '不确定'].map(function (v) {
          return '<option value="' + v + '"' + (item.allergenic === v ? ' selected' : '') + '>' + (v || '（不指定）') + '</option>';
        }).join('') + '</select></label>' +
        '<label><span class="f-label">使用次数</span><input type="number" name="useCount" value="' + U.escapeHtml(String(item.useCount || 0)) + '"></label>' +
        '<div class="f-full"><span class="f-label">肤质适配</span><div class="chip-row">' +
        chips('skinType', db.categories.skinType, item.skinType) + '</div></div>' +
        '<div class="f-full"><div class="chip-row">' +
        '<label class="chip-check"><input type="checkbox" name="repurchase"' + (item.repurchase ? ' checked' : '') + '><span>加入回购清单</span></label>' +
        '</div></div></div></div>';
    }

    html += '<div class="form-section"><div class="form-grid"><div class="f-full">' +
      '<span class="f-label">图片（上传时可裁切/抠图）</span><div id="form-img-uploader"></div></div></div></div>';
    return html;
  }

  function bindFormToggles(formEl, db, kind) {
    const sel = formEl.querySelector('[name=categoryId]');
    const sub = formEl.querySelector('#f-sub');
    if (!sel) return;
    // keepStale=false（切分类时）：子分类重置为空；缺省/子分类自身变化时保留旧值，
    // 旧值不在当前树里也补占位项（与 itemFormHTML 兜底同口径，防旧数据分类被静默清空）
    function update(keepStale) {
      const cats = catsFor(db, kind === 'digital' ? 'digital' : (kind || 'digital'));
      const l1 = cats.find(function (c) { return c.id === sel.value; });
      if (sub) {
        const cur = keepStale === false ? '' : sub.value;
        const ch = (l1 && l1.children) || [];
        const keep = (cur && !ch.some(function (c) { return c.id === cur; }))
          ? [{ id: cur, name: cur + '（旧数据保留）' }] : [];
        sub.innerHTML = '<option value="">（可选）</option>' +
          keep.concat(ch).map(function (c) {
            return '<option value="' + c.id + '"' + (cur === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>';
          }).join('');
      }
      const isGame = isGameCategory(db, sel.value, sub && sub.value);
      formEl.querySelectorAll('.game-only').forEach(function (el) {
        el.style.display = isGame ? '' : 'none';
      });
    }
    sel.addEventListener('change', function () { update(false); });
    if (sub) sub.addEventListener('change', update);
    // 状态联动（v1.1.0）：非在用显示「停用时间」（默认今天），使用类指标从该日起冻结
    const statusSel = formEl.querySelector('#f-status');
    const retiredRow = formEl.querySelector('#f-retired-row');
    if (statusSel && retiredRow) {
      const retiredInput = retiredRow.querySelector('[name=retiredAt]');
      const syncRetired = function () {
        const off = statusSel.value !== 'in_use';
        retiredRow.style.display = off ? '' : 'none';
        if (off && retiredInput && !retiredInput.value) retiredInput.value = U.todayStr();
      };
      statusSel.addEventListener('change', syncRetired);
      syncRetired();
    }
    // 售出联动（甲4）：选「已售出」展开售出价/售出日期，日期默认今天
    const soldRow = formEl.querySelector('#f-sold-row');
    if (statusSel && soldRow) {
      const soldDateInput = soldRow.querySelector('[name=soldDate]');
      const syncSold = function () {
        const on = statusSel.value === 'sold';
        soldRow.style.display = on ? '' : 'none';
        if (on && soldDateInput && !soldDateInput.value) soldDateInput.value = U.todayStr();
      };
      statusSel.addEventListener('change', syncSold);
      syncSold();
    }
    update();
  }

  /* 未开封限用日期推算（v1.1.5 保质期精简）：购买日期 + N 年（0.5 年 = 6 个月，表单 step=0.5）。
     按月推进：new Date(y + 0.5, …) 的小数年会被截断成整年（0.5 年曾退化成 0 天偏移=当天到期）；
     日溢出回退到目标月最后一天（2-29 + N 年 → 2-28，8-31 + 0.5 年 → 2 月末），不顺延出月 */
  function shelfExpiryDate(purchaseDate, years) {
    const p = String(purchaseDate || '').split('-');
    const y = Number(p[0]), m = Number(p[1]) - 1, d = Number(p[2]);
    if (isNaN(y) || isNaN(m) || isNaN(d)) return null;
    const months = Math.round((Number(years) || 0) * 12);
    const t = new Date(y, m + months, 1);
    const lastDay = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    return new Date(t.getFullYear(), t.getMonth(), Math.min(d, lastDay));
  }

  function readItemForm(formEl, baseItem, kind) {
    const fd = new FormData(formEl);
    const item = Object.assign({}, baseItem);
    const db = window.Storage.getDB();
    item.categoryId = fd.get('categoryId') || '';
    item.subCategoryId = fd.get('subCategoryId') || '';
    item.name = (fd.get('name') || '').trim();
    item.status = fd.get('status') || 'in_use';
    // 使用周期截止：非在用记停用时间（表单补充，默认今天）；在用则清除恢复计时
    if (item.status !== 'in_use') {
      item.retiredAt = fd.get('retiredAt') || U.todayStr();
    } else {
      delete item.retiredAt;
    }
    item.purchaseDate = fd.get('purchaseDate') || '';
    const pp = fd.get('purchasePrice');
    item.purchasePrice = pp === '' || pp === null ? null : Number(pp);
    // 售出回血（甲4）：状态=已售出 读取售出价/售出日期（空价记 ''=未填）；
    // 其他状态保留原值不动（二手回血自动回填的数据不被表单抹掉）
    if (item.status === 'sold') {
      const sp = fd.get('soldPrice');
      item.soldPrice = sp === '' || sp === null ? '' : Number(sp);
      item.soldDate = fd.get('soldDate') || U.todayStr();
    }
    item.brand = (fd.get('brand') || '').trim();
    item.notes = (fd.get('notes') || '').trim();
    item.channel = (fd.get('channel') || '').trim();
    item.storageLocation = (fd.get('storageLocation') || '').trim();
    item.tags = fd.getAll('tags').filter(Boolean);
    // 自定义标签入个人标签库（预设不入库），下次录入直接可选（v1.0.7）
    if (item.tags.length) {
      const presets = db.categories.tagPresets || [];
      const lib = (db.settings.customTags || []).slice();
      let changed = false;
      item.tags.forEach(function (t) {
        if (presets.indexOf(t) < 0 && lib.indexOf(t) < 0) { lib.push(t); changed = true; }
      });
      if (changed) {
        db.settings.customTags = lib;
        window.Storage.saveSettings();
      }
    }
    // kind 跟随分类重算（甲21-②）：数码域入口（digital/device/game）都要重算——
    // 编辑 device 物品把分类改到「游戏」侧时 kind 必须变 game，游戏字段才存得上
    item.kind = (kind === 'digital' || kind === 'device' || kind === 'game')
      ? (kindOfCategory(db, 'digital', item.categoryId, item.subCategoryId) || 'device')
      : kind;

    if (item.kind === 'device' || item.kind === 'game') {
      item.serialNumber = (fd.get('serialNumber') || '').trim();
      item.model = (fd.get('model') || '').trim();
      item.configText = (fd.get('configText') || '').trim();
      item.condition = fd.get('condition') || '';
      item.warrantyEnd = fd.get('warrantyEnd') || '';
      item.firmware = (fd.get('firmware') || '').trim();
      const bh = fd.get('batteryHealth');
      // 数值范围收口（v1.2.7）：越界钳制，防 500% 电池/负寿命等脏数据入库
      item.batteryHealth = bh === '' ? null : Math.min(100, Math.max(0, Number(bh) || 0));
      // 所属主机：自己/自己的下级（循环挂靠）即便被伪造提交也丢弃（下拉已过滤，此处兜底）
      let pid = fd.get('parentItemId') || '';
      if (pid && (pid === item.id ||
        (window.Models && window.Models.parentChainReaches && window.Models.parentChainReaches(db, pid, item.id)))) {
        pid = '';
      }
      item.parentItemId = pid;
      const el = fd.get('estimatedLifeYears');
      item.estimatedLifeYears = el === '' ? null : Math.max(0, Number(el) || 0);
      const er = fd.get('estimatedResalePrice');
      item.estimatedResalePrice = er === '' ? null : Math.max(0, Number(er) || 0);
    }
    if (item.kind === 'game') {
      item.gameStatus = fd.get('gameStatus') || 'unopened';
      const ph = fd.get('playHours');
      item.playHours = ph === '' ? null : Math.max(0, Number(ph) || 0);
    }
    if (item.kind === 'clothing') {
      item.color = (fd.get('color') || '').trim();
      item.sizeSystem = fd.get('sizeSystem') || '';
      item.size = (fd.get('size') || '').trim();
      item.material = (fd.get('material') || '').trim();
      item.styleType = (fd.get('styleType') || '').trim();
      item.washMethod = fd.get('washMethod') || '';
      item.lastCleanedDate = fd.get('lastCleanedDate') || '';
      item.manualWearCount = Math.max(0, Number(fd.get('manualWearCount')) || 0);
      item.wrinkleProne = fd.get('wrinkleProne') === 'on';
      item.valuable = fd.get('valuable') === 'on';
      item.keepTag = fd.get('keepTag') === 'on';
      item.season = fd.getAll('season').filter(Boolean);
      item.occasion = fd.getAll('occasion').filter(Boolean);
    }
    if (item.kind === 'life') {
      item.shade = (fd.get('shade') || '').trim();
      item.spec = (fd.get('spec') || '').trim();
      item.openedDate = fd.get('openedDate') || '';
      const pao = fd.get('paoMonths');
      item.paoMonths = pao === '' ? null : Number(pao);
      // 未开封保质期（年）→ 自动推算限用日期（v1.1.5）：购买日期 + N 年；
      // 未填年数/0/负数时保留原限用日期（旧数据兼容，baseItem 值经 Object.assign 带入不覆盖）
      const sy = fd.get('shelfYears');
      item.shelfYears = sy === '' || sy == null ? null : Math.max(0, Number(sy) || 0);
      if (item.shelfYears > 0 && item.purchaseDate) {
        const expD = shelfExpiryDate(item.purchaseDate, item.shelfYears);
        if (expD) item.expiryDate = U.todayStr(expD);
      } else if (item.shelfYears > 0 && !item.purchaseDate &&
        (db.settings.requiredFields || {}).purchaseDate === false) {
        // 「购买日期必填」已关 + 填了年数但无购买日期（v1.1.9）：无法推算限用日期，保存时提示。
        // 必填开着时会被 validateItem 的「购买日期必填」拦下，到不了这（提示语义只在真能保存时成立）
        toast('未填购买日期，保质期年数已保存但未推算限用日期', 'info');
      }
      item.remainLevel = fd.get('remainLevel') || '';
      item.emptyDate = fd.get('emptyDate') || '';
      item.usageFreq = fd.get('usageFreq') || '';
      item.allergenic = fd.get('allergenic') || '';
      item.useCount = Number(fd.get('useCount')) || 0;
      item.skinType = fd.getAll('skinType').filter(Boolean);
      item.repurchase = fd.get('repurchase') === 'on';
    }
    return item;
  }


  /* ---------- 图文选择器（分类 tab + 搜索 + 图文卡片） ---------- */
  /**
   * renderPicker(container, items, selectedIds, opts)
   * items: [{id, name, images, categoryName}]
   */
  function picker(container, items, selectedIds, opts) {
    opts = opts || {};
    const selected = new Set(selectedIds || []);
    let activeCat = '';
    let keyword = '';
    // 缩略图统一异步解析（v1.0.7）：组合编辑/打卡等所有调用方自动出图，
    // 不再各自手写转换补丁
    const thumbMap = {};
    function thumbOf(i) {
      return i.thumb || thumbMap[i.id] || '';
    }
    function resolveThumbs() {
      const jobs = items.map(function (i) {
        if (thumbOf(i)) return null;
        const p = (i.images && i.images[0]) || i.thumbPath || '';
        if (!p) return null;
        return window.Storage.getImageURL(p).then(function (url) {
          if (url) thumbMap[i.id] = url;
        }).catch(function () {});
      }).filter(Boolean);
      if (!jobs.length) return;
      Promise.all(jobs).then(function () {
        if (container.isConnected === false) return; // 弹窗已关，不再重绘
        renderResults();
      });
    }

    /* 结果区独立重绘（甲9）：搜索输入不再整格重建——input 本身不动，
       中文输入法候选词/光标不被打断；选中/切 tab 也只刷结果区 */
    function filtered() {
      let list = items;
      if (activeCat) list = list.filter(function (i) { return (i.categoryName || '其他') === activeCat; });
      if (keyword) {
        const q = keyword.toLowerCase();
        list = list.filter(function (i) {
          return (i.name || '').toLowerCase().indexOf(q) >= 0 ||
            ((i.brand || '') + (i.shade || '')).toLowerCase().indexOf(q) >= 0;
        });
      }
      return list;
    }

    function renderResults() {
      const grid = container.querySelector('#pk-results');
      if (!grid) return;
      const list = filtered();
      grid.innerHTML = list.length ? list.map(function (i) {
        const on = selected.has(i.id);
        return '<div class="pick-card' + (on ? ' on' : '') + '" data-pid="' + i.id + '">' +
          (thumbOf(i)
            ? '<img src="' + U.escapeHtml(thumbOf(i)) + '"/>'
            : '<div class="pick-noimg">' + iconOrEmoji(opts.icon || 'package', 32) + '</div>') +
          '<div class="pick-name">' + U.escapeHtml(i.name) + '</div>' +
          (on ? '<div class="pick-check">' + icon('check', 16) + '</div>' : '') +
          '</div>';
      }).join('') : '<p class="empty-hint">没有匹配的物品</p>';
      grid.querySelectorAll('.pick-card').forEach(function (card) {
        card.addEventListener('click', function () {
          const id = card.getAttribute('data-pid');
          if (selected.has(id)) selected.delete(id);
          else selected.add(id);
          renderResults();
          if (opts.onChange) opts.onChange(Array.from(selected));
        });
      });
    }

    function render() {
      const cats = [];
      items.forEach(function (i) {
        const c = i.categoryName || '其他';
        if (cats.indexOf(c) < 0) cats.push(c);
      });
      container.innerHTML =
        '<div class="picker-search"><input type="search" id="pk-search" placeholder="搜索名称 / 品牌 / 色号…" value="' + U.escapeHtml(keyword) + '"></div>' +
        '<div class="picker-tabs">' +
        '<button type="button" class="ptab' + (activeCat === '' ? ' on' : '') + '" data-cat="">全部</button>' +
        cats.map(function (c) {
          return '<button type="button" class="ptab' + (activeCat === c ? ' on' : '') + '" data-cat="' + U.escapeHtml(c) + '">' + U.escapeHtml(c) + '</button>';
        }).join('') + '</div>' +
        '<div class="picker-grid" id="pk-results"></div>';

      const searchEl = container.querySelector('#pk-search');
      // IME 组词期间挂起重绘，组词完成才刷新结果（甲9）
      let composing = false;
      searchEl.addEventListener('compositionstart', function () { composing = true; });
      searchEl.addEventListener('compositionend', function (e) {
        composing = false;
        keyword = e.target.value;
        renderResults();
      });
      searchEl.addEventListener('input', U.debounce(function (e) {
        if (composing) return;
        keyword = e.target.value;
        renderResults();
      }, 250));
      container.querySelectorAll('.ptab').forEach(function (b) {
        b.addEventListener('click', function () {
          activeCat = b.getAttribute('data-cat');
          container.querySelectorAll('.ptab').forEach(function (x) {
            x.classList.toggle('on', x.getAttribute('data-cat') === activeCat);
          });
          renderResults();
        });
      });
      renderResults();
    }
    render();
    resolveThumbs();
    return {
      getSelected: function () { return Array.from(selected); },
      setSelected: function (ids) { selected.clear(); (ids || []).forEach(function (i) { selected.add(i); }); render(); }
    };
  }

  /* ---------- 卡片 ---------- */
  function catIcon(db, item, size) {
    size = Number(size) || 20;
    const key = (item.kind === 'device' || item.kind === 'game') ? 'digital' : item.kind;
    const list = (db && db.categories && db.categories[key]) || [];
    const cat = list.find(function (c) { return c.id === item.categoryId; });
    if (cat && cat.icon) return iconOrEmoji(cat.icon, size);
    if (cat && cat.children) {
      const sub = cat.children.find(function (c) { return c.id === item.subCategoryId; });
      if (sub && sub.icon) return iconOrEmoji(sub.icon, size);
    }
    return icon({ device: 'gamepad-2', game: 'disc-3', clothing: 'shirt', life: 'heart' }[item.kind] || 'package', size);
  }

  /* 卡片信息行：跟随当前排序字段展示对应数值（v1.0.8），无对应则回退成本行 */
  function sortValueLine(sortKey, item, db) {
    switch (sortKey) {
      case 'date': return item.purchaseDate ? '购于 ' + item.purchaseDate : '';
      case 'price': return item.purchasePrice != null ? U.formatMoney(item.purchasePrice) : '';
      case 'uses': return ((item.kind === 'clothing' ? item.wearCount : item.useCount) || 0) + ' 次';
      case 'cpw': return item.cost && item.cost.costPerUse != null ? U.formatCost(item.cost.costPerUse) + ' / 次' : '暂无使用记录';
      case 'daily': return item.cost && item.cost.dailyCost != null ? U.formatCost(item.cost.dailyCost) + ' / 天' : '';
      case 'held': {
        if (!item.cost || item.cost.heldDays == null) return '';
        const stopped = item.retiredAt || item.soldDate;
        return (stopped ? '共使用 ' : '已使用 ') + item.cost.heldDays + ' 天';
      }
      case 'idle': {
        // 已停用显示「已停用」（排序仍按数值参与）
        if (item.retiredAt || item.soldDate) return '已停用';
        const d = window.Models.idleDaysOf(db, item);
        return d <= 1 ? '刚用过' : '吃灰 ' + d + ' 天';
      }
      case 'remain': return item.remainLevel ? '剩余 ' + item.remainLevel : '';
      case 'fresh': return item.openedDate ? '开封 ' + item.openedDate : '未开封';
      case 'pao': {
        const s = window.Models.lifeStatus(item);
        return s.paoState === 'expired' ? 'PAO 已过期'
          : s.paoState === 'near' ? 'PAO 余 ' + s.paoDaysLeft + ' 天'
            : (item.paoMonths ? 'PAO ' + item.paoMonths + ' 个月' : '');
      }
      case 'warranty': return item.warrantyEnd ? '保修至 ' + item.warrantyEnd : '';
      case 'cat': {
        const key = (item.kind === 'device' || item.kind === 'game') ? 'digital' : item.kind;
        const list = catsFor(db, key);
        const l1 = list.find(function (c) { return c.id === item.categoryId; });
        const sub = l1 && l1.children ? l1.children.find(function (c) { return c.id === item.subCategoryId; }) : null;
        return sub ? sub.name : (l1 ? l1.name : '');
      }
      default: return ''; // 名称等：值已在卡片标题，回退成本行
    }
  }

  function itemCard(item, opts) {
    opts = opts || {};
    const cost = item.cost || {};
    const img = (item.images && item.images[0]) ? item.images[0] : '';
    const db = window.Storage.getDB();
    let badges = '';
    // 全状态外显（v1.2.5 拍板 4）：闲置曾独享徽章，其余状态同款显示
    // v1.2.6 拍板 11：**在用不标注**（默认态安静），其余状态分色外显 st-*
    const ST_LABEL = {
      in_use: '在用', idle: '闲置', borrowed: '借出', to_sell: '待出闲置',
      broken: '损坏报废', sold: '已售出', gifted: '已转赠'
    };
    if (item.status === 'empty' || item.remainLevel === '空') {
      badges += '<span class="badge badge-empty">空瓶</span>';
    }
    // 状态徽章与空瓶并显：曾 else-if 互斥，空瓶把借出等状态盖掉
    if (ST_LABEL[item.status] && item.status !== 'in_use') {
      badges += '<span class="badge badge-status st-' + item.status + '">' + ST_LABEL[item.status] + '</span>';
    }
    if (item.kind === 'game' && item.gameStatus) {
      badges += '<span class="badge badge-game">' + ({ unopened: '未开坑', playing: '在玩', finished: '通关', dropped: '弃坑' }[item.gameStatus] || '—') + '</span>';
    }
    if (item.kind === 'clothing') badges += '<span class="badge badge-wear">穿 ' + item.wearCount + ' 次</span>';
    if (item.kind === 'life') badges += '<span class="badge badge-wear">用 ' + (item.useCount || 0) + ' 次</span>';

    let costLine = '';
    if (item.kind === 'clothing' || item.kind === 'life') {
      costLine = cost.costPerUse != null ? U.formatCost(cost.costPerUse) + ' / 次' : U.formatMoney(item.purchasePrice);
    } else if (item.kind === 'game') {
      costLine = cost.costPerHour ? U.formatCost(cost.costPerHour) + '/小时' : U.formatMoney(item.purchasePrice);
    } else {
      costLine = U.formatCost(cost.dailyCost) + ' / 天';
    }

    return '<div class="item-card" data-id="' + item.id + '">' +
      '<div class="item-thumb">' + (img
        ? '<img data-path="' + U.escapeHtml(img) + '" alt=""/>'
        : '<div class="item-noimg">' + catIcon(db, item, 48) + '</div>') +
      '<div class="item-badges">' + badges + '</div>' +
      (opts.quickAdd ? '<button type="button" class="quick-add" data-quick="' + item.id + '" title="' + (item.kind === 'clothing' ? '穿着 +1' : '使用 +1') + '">' + icon('plus', 12) + '1</button>' : '') +
      '</div>' +
      '<div class="item-info">' +
      '<div class="item-name" title="' + U.escapeHtml(item.name) + '">' + U.escapeHtml(item.name) + '</div>' +
      '<div class="item-meta">' + U.escapeHtml(item.brand || '') + (item.shade ? ' · ' + U.escapeHtml(item.shade) : '') + '</div>' +
      '<div class="item-cost">' + ((opts.sortKey ? sortValueLine(opts.sortKey, item, db) : '') || costLine) + '</div></div></div>';
  }

  /* ---------- 使用流水面板 ---------- */
  function usageLogHTML(item) {
    const log = (item.usageLog || []).slice().reverse();
    const sourceLabel = { manual: '手动', outfit: '打卡', edit: '修正' };
    return log.length
      ? log.map(function (l) {
        return '<div class="log-row op-host">' +
          '<span class="log-delta ' + (l.delta >= 0 ? 'up' : 'down') + '">' + (l.delta >= 0 ? '+' : '') + l.delta + '</span>' +
          '<span class="muted">' + U.escapeHtml(l.date || '') + '</span>' +
          '<span class="tag">' + (sourceLabel[l.source] || U.escapeHtml(l.source || '手动')) + '</span>' +
          '<span class="flex1">' + U.escapeHtml(l.note || '') + '</span>' +
          '<span class="op-float"><button class="btn-icon" data-del-log="' + l.id + '" title="删除此条">' + icon('trash-2', 14) + '</button></span>' +
          '</div>';
      }).join('')
      : '<p class="empty-hint">暂无使用记录</p>';
  }

  /* ---------- 组合管理（妆容/穿搭通用）：列表 + 新建/编辑 + 范例图 ---------- */
  const COMBO_TEMPS = ['>30℃', '25~30℃', '20~25℃', '15~20℃', '10~15℃', '5~10℃', '0~5℃', '-5~0℃', '<-5℃'];
  const COMBO_SEASONS = ['春', '夏', '秋', '冬'];
  /* 组合温度 chip：自定义区间带 ×（仅移出该组合，v1.0.9） */
  function tempChipHTML(vals, sel) {
    return (vals || []).map(function (v) {
      const fixed = COMBO_TEMPS.indexOf(v) >= 0;
      const on = (sel || []).indexOf(v) >= 0;
      return '<span class="chip-wrap">' +
        '<label class="chip-check"><input type="checkbox" name="ctemp" value="' + U.escapeHtml(v) + '"' +
        (on ? ' checked' : '') + '><span>' + U.escapeHtml(v) + '</span></label>' +
        (fixed ? '' : '<button type="button" class="chip-del" data-del-temp="' + U.escapeHtml(v) + '" title="移除该区间">' + icon('x', 14) + '</button>') +
        '</span>';
    }).join('');
  }

  /* 温度候选 = 细化档位 + 该组合已有的自定义区间（老的 5 档标签也兼容显示） */
  function tempCandidates(ed) {
    const extra = ((ed && ed.tempRanges) || []).filter(function (t) { return COMBO_TEMPS.indexOf(t) < 0; });
    return COMBO_TEMPS.concat(extra);
  }
  function comboBadges(c) {
    return (c.seasons || []).concat(c.tempRanges || []).map(function (t) {
      return '<span class="tag">' + U.escapeHtml(t) + '</span>';
    }).join('');
  }

  function comboManager(cfg) {
    // cfg: { title, icon, items, combos, onChange }
    // v1.0.7 两级弹窗：列表只管看/删/进编辑，编辑在独立弹窗，界面不再混作一团
    const combos = cfg.combos;

    function openList() {
      modal({
        title: cfg.title, width: 620,
        bodyHTML:
          (combos.length ? '<div class="combo-list">' + combos.map(function (c, i) {
            return '<div class="combo-row op-host">' +
              (c.images && c.images[0]
                ? '<img class="combo-thumb" data-path="' + U.escapeHtml(c.images[0]) + '" alt=""/>'
                : '<div class="combo-thumb combo-thumb-empty">' + iconOrEmoji(cfg.icon || 'sparkles', 24) + '</div>') +
              '<div class="combo-info"><div class="combo-name">' + U.escapeHtml(c.name) + '</div>' +
              '<div class="combo-meta">' + comboBadges(c) +
              '<span class="muted small">' + (c.itemIds || []).length + ' 件物品' +
              ((c.images || []).length ? ' · 范例图 ' + c.images.length : '') + '</span></div></div>' +
              '<span class="op-float">' +
              '<button class="btn btn-ghost btn-sm" data-edit-combo="' + i + '">编辑</button>' +
              '<button class="btn-icon" data-del-combo="' + i + '" title="删除">' + icon('trash-2', 14) + '</button></span></div>';
          }).join('') + '</div>'
            : '<p class="empty-hint">还没有' + U.escapeHtml(cfg.title) + '，点下方「新建组合」创建第一个</p>'),
        footerHTML: '<button class="btn btn-ghost" data-x="c">关闭</button>' +
          '<button class="btn btn-primary" data-x="n">＋ 新建组合</button>',
        onMount: function (wrap, close) {
          wrap.querySelectorAll('img[data-path]').forEach(async function (img) {
            const url = await window.Storage.getImageURL(img.getAttribute('data-path'));
            if (url) img.src = url;
          });
          wrap.querySelectorAll('[data-edit-combo]').forEach(function (b) {
            b.addEventListener('click', function () {
              close(); openEditor(Number(b.getAttribute('data-edit-combo')));
            });
          });
          wrap.querySelectorAll('[data-del-combo]').forEach(function (b) {
            b.addEventListener('click', async function () {
              if (!await confirmDialog('删除组合', '删除该组合？（不影响物品本身）')) return;
              combos.splice(Number(b.getAttribute('data-del-combo')), 1);
              cfg.onChange();
              toast('已删除', 'success');
              close(); openList();
            });
          });
          wrap.querySelector('[data-x=c]').addEventListener('click', close);
          wrap.querySelector('[data-x=n]').addEventListener('click', function () {
            close(); openEditor(-1);
          });
        }
      });
    }

    function openEditor(editIdx) {
      const ed = editIdx >= 0 ? combos[editIdx] : null;
      let navigated = false;
      modal({
        title: (ed ? '编辑组合 · ' : '新建组合 · ') + cfg.title, width: 720,
        bodyHTML:
          '<div class="form-grid">' +
          '<label class="f-full"><span class="f-label">组合名称</span>' +
          '<input id="combo-name" placeholder="如：日常通勤" value="' + U.escapeHtml(ed ? (ed.name || '') : '') + '"></label>' +
          '<label class="f-full"><span class="f-label">适配温度（可多选）</span><div class="chip-row" id="ctemp-chips">' +
          tempChipHTML(tempCandidates(ed), ed ? (ed.tempRanges || []) : []) + '</div>' +
          '<div class="tag-add-row"><input type="number" id="ctemp-min" placeholder="最低 ℃" style="width:92px">' +
          '<span class="muted">~</span>' +
          '<input type="number" id="ctemp-max" placeholder="最高 ℃" style="width:92px">' +
          '<button type="button" class="btn btn-ghost btn-sm" id="ctemp-add">＋ 添加区间</button></div></label>' +
          '<label class="f-full"><span class="f-label">适配季节（可多选）</span><div class="chip-row">' +
          chips('cseason', COMBO_SEASONS, ed ? (ed.seasons || []) : []) + '</div></label></div>' +
          '<h4 class="detail-sub">选择成员物品</h4><div id="combo-picker"></div>' +
          '<h4 class="detail-sub">范例图（可多张，便于打卡时对照参考）</h4><div id="combo-imgs"></div>',
        footerHTML: '<button class="btn btn-ghost" data-x="c">取消</button>' +
          '<button class="btn btn-primary" data-x="s">' + (ed ? '保存修改' : '保存组合') + '</button>',
        formGuard: true, // 带表单弹窗：误点遮罩先确认（甲8）
        // × / 遮罩关闭也回列表（列表是这棵流程的根）
        onClose: function () { if (!navigated) openList(); },
        onMount: function (wrap, close) {
          const pick = picker(wrap.querySelector('#combo-picker'), cfg.items,
            ed ? (ed.itemIds || []).slice() : [], {});
          const uploader = imageUploader(wrap.querySelector('#combo-imgs'),
            { paths: ed ? (ed.images || []).slice() : [] });
          // 自定义温度区间 → 生成选中 chip（v1.0.8）
          const trow = wrap.querySelector('#ctemp-chips');
          function addTempRange() {
            const a = Number(wrap.querySelector('#ctemp-min').value);
            const b = Number(wrap.querySelector('#ctemp-max').value);
            const minEl = wrap.querySelector('#ctemp-min');
            const maxEl = wrap.querySelector('#ctemp-max');
            if (minEl.value.trim() === '' || maxEl.value.trim() === '') { toast('请填写最低和最高温度', 'error'); return; }
            if (isNaN(a) || isNaN(b)) { toast('温度必须是数字', 'error'); return; }
            if (a > b) { toast('最低温度不能高于最高温度', 'error'); return; }
            const label = a + '~' + b + '℃';
            const vals = Array.from(trow.querySelectorAll('input[name=ctemp]')).map(function (x) { return x.value; });
            const sel = Array.from(trow.querySelectorAll('input[name=ctemp]:checked')).map(function (x) { return x.value; });
            if (vals.indexOf(label) < 0) vals.push(label);
            if (sel.indexOf(label) < 0) sel.push(label);
            trow.innerHTML = tempChipHTML(vals, sel);
            minEl.value = ''; maxEl.value = '';
          }
          const tbtn = wrap.querySelector('#ctemp-add');
          if (tbtn) tbtn.addEventListener('click', addTempRange);
          // 自定义区间 ×：仅移出该组合（v1.0.9）
          trow.addEventListener('click', function (e) {
            const del = e.target && e.target.closest ? e.target.closest('[data-del-temp]') : null;
            if (!del) return;
            e.preventDefault(); e.stopPropagation();
            const v = del.getAttribute('data-del-temp');
            const vals = Array.from(trow.querySelectorAll('input[name=ctemp]')).map(function (x) { return x.value; })
              .filter(function (x) { return x !== v; });
            const sel = Array.from(trow.querySelectorAll('input[name=ctemp]:checked')).map(function (x) { return x.value; })
              .filter(function (x) { return x !== v; });
            trow.innerHTML = tempChipHTML(vals, sel);
          });
          wrap.querySelector('[data-x=c]').addEventListener('click', function () {
            navigated = true; close(); openList();
          });
          wrap.querySelector('[data-x=s]').addEventListener('click', async function () {
            const name = wrap.querySelector('#combo-name').value.trim();
            const ids = pick.getSelected();
            if (!name) { toast('请填写组合名称', 'error'); return; }
            if (!ids.length) { toast('至少选择一件物品', 'error'); return; }
            const btn = wrap.querySelector('[data-x=s]');
            loadingBtn(btn, true); // 丙4：保存中 loading
            try {
              const images = await uploader.finalize();
              const rec = {
                id: ed ? ed.id : U.uid(), name: name, itemIds: ids, images: images,
                tempRanges: Array.from(wrap.querySelectorAll('input[name=ctemp]:checked')).map(function (x) { return x.value; }),
                seasons: Array.from(wrap.querySelectorAll('input[name=cseason]:checked')).map(function (x) { return x.value; })
              };
              if (ed) combos[editIdx] = rec; else combos.push(rec);
              cfg.onChange();
              toast(ed ? '已保存' : '组合已保存', 'success');
              navigated = true; close(); openList();
            } catch (e) {
              toast('保存失败：' + e.message, 'error'); loadingBtn(btn, false);
            }
          });
        }
      });
    }

    openList();
  }

  /* ---------- 日历多条记录选择器（先选后编辑） ---------- */
  function pickRecord(title, rows, cb) {
    modal({
      title: title, width: 520,
      bodyHTML: rows.map(function (r) {
        return '<div class="pick-rec-row" data-pick="' + r.id + '">' +
          (r.thumbPath ? '<img data-path="' + U.escapeHtml(r.thumbPath) + '" alt=""/>'
            : '<div class="pick-rec-thumb-empty">' + iconOrEmoji(r.icon || 'file-text', 24) + '</div>') +
          '<div class="flex1"><div>' + U.escapeHtml(r.text) + '</div>' +
          (r.sub ? '<div class="muted small">' + U.escapeHtml(r.sub) + '</div>' : '') + '</div>' +
          '<span class="muted">' + icon('chevron-right', 14) + '</span></div>';
      }).join(''),
      footerHTML: '<button class="btn btn-ghost" data-x="c">取消</button>' +
        '<button class="btn btn-primary" data-x="n">＋ 新增一条</button>',
      onMount: function (wrap, close) {
        wrap.querySelectorAll('img[data-path]').forEach(async function (img) {
          const url = await window.Storage.getImageURL(img.getAttribute('data-path'));
          if (url) img.src = url;
        });
        wrap.querySelectorAll('[data-pick]').forEach(function (row) {
          row.addEventListener('click', function () {
            close();
            cb(row.getAttribute('data-pick'));
          });
        });
        wrap.querySelector('[data-x=c]').addEventListener('click', close);
        wrap.querySelector('[data-x=n]').addEventListener('click', function () {
          close();
          cb(null);
        });
      }
    });
  }

  /* v1.1.8：排行条名称过长 → 悬停自动滚动展示（进入时测量溢出量，Web Animations 平移到名称尾） */
  function bindRankMarquee(scope) {
    var root = scope || document;
    if (root.__rankMarqueeBound) return;
    root.__rankMarqueeBound = true;
    root.addEventListener('mouseover', function (e) {
      var lab = e.target && e.target.closest ? e.target.closest('.rank-label') : null;
      if (!lab || lab.__mq) return;
      var t = lab.querySelector('.rank-label-text');
      if (!t || !t.animate) return; // JSDOM/老环境无 Web Animations：静态省略号即可
      var over = t.scrollWidth - lab.clientWidth;
      if (over <= 2) return;
      lab.__mq = t.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(' + (-(over + 8)) + 'px)' }],
        { duration: Math.min(3000, 500 + over * 14), fill: 'forwards', easing: 'linear' }
      );
    });
    root.addEventListener('mouseout', function (e) {
      var lab = e.target && e.target.closest ? e.target.closest('.rank-label') : null;
      if (!lab || !lab.__mq) return;
      if (e.relatedTarget && lab.contains(e.relatedTarget)) return;
      try { lab.__mq.cancel(); } catch (err) {}
      lab.__mq = null;
    });
  }

  return {
    toast: toast, modal: modal, confirmDialog: confirmDialog, loadingBtn: loadingBtn,
    cropImage: cropImage, imageUploader: imageUploader, picker: picker,
    itemFormHTML: itemFormHTML, bindFormToggles: bindFormToggles, readItemForm: readItemForm,
    calAddMini: calAddMini, calHint: calHint, calNav: calNav,
    anyOpenModal: anyOpenModal, askLeaveModals: askLeaveModals,
    itemCard: itemCard, catsFor: catsFor, kindOfCategory: kindOfCategory, pickRecord: pickRecord, comboManager: comboManager,
    icon: icon, iconOrEmoji: iconOrEmoji, ICON_SIZES: ICON_SIZES,
    bindTagAdd: bindTagAdd, comboBadges: comboBadges,
    sortOptionsFor: sortOptionsFor, sortItems: sortItems, sortDirLabel: sortDirLabel,
    isGameCategory: isGameCategory, usageLogHTML: usageLogHTML, catIcon: catIcon,
    bindDatePickers: bindDatePickers, bindRankMarquee: bindRankMarquee
  };
})();
