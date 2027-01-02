/* utils.js — 基础工具 */
window.Utils = (function () {
  function uid() {
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  /* 'YYYY-MM-DD' 本地日期串（本地年月日直拼，非 UTC）——全站日期键/周期键的基准口径 */
  function todayStr(d) {
    const dt = d || new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function parseDate(s) {
    if (!s) return null;
    // 纯日期串按本地零点解析：JS 默认把 'YYYY-MM-DD' 当 UTC 零点，
    // 东八区会偏成 08:00，天数取整因此可能差 1（v1.1.0 修正）
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  /* b−a 的整天数（毫秒差向下取整）：两端为本地零点日期时=日历天数差，带时刻则舍去不足一天 */
  function daysBetween(a, b) {
    if (!a || !b) return null; // 脏数据兜底：缺日期返回 null，不抛错
    const ms = (b.getTime() - a.getTime());
    return Math.floor(ms / 86400000);
  }

  function formatMoney(n) {
    if (n === null || n === undefined || isNaN(n)) return '—';
    return '¥' + Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }

  function formatDays(n) {
    if (n === null || n === undefined || isNaN(n)) return '—';
    if (n >= 365) return (n / 365).toFixed(1) + ' 年';
    if (n >= 30) return (n / 30).toFixed(1) + ' 个月';
    return n + ' 天';
  }

  function formatCost(n) {
    if (n === null || n === undefined || isNaN(n) || !isFinite(n)) return '—';
    if (n >= 1) return '¥' + n.toFixed(2);
    return '¥' + n.toFixed(3);
  }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function debounce(fn, ms) {
    let t = null;
    return function () {
      const args = arguments, ctx = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(ctx, args); }, ms);
    };
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1000);
  }

  function monthKey(dateStr) {
    return String(dateStr).slice(0, 7); // YYYY-MM
  }

  function daysAgo(n) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d;
  }

  function cnDate(dateStr) {
    const d = parseDate(dateStr);
    if (!d) return dateStr || '—';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function relativeDay(dateStr) {
    const d = parseDate(dateStr);
    if (!d) return '—';
    const diff = daysBetween(d, new Date());
    if (diff === 0) return '今天';
    if (diff === 1) return '昨天';
    if (diff < 0) return (-diff) + ' 天后'; // 未来日期（倒计时等）
    return diff + ' 天前';
  }

  /* ---------- 温度区间 / 季季（v1.0.8 组合温季与穿搭推荐） ---------- */
  // 解析温度标签 → [min, max]：支持 '>28℃' '<5℃' '22~28℃' '-5~0℃' 及自定义 '18~26℃'
  function parseTempRange(label) {
    const s = String(label || '').replace(/\s/g, '').replace(/[Ｃ]/g, 'C').replace(/℃/g, '');
    let m = s.match(/^([<>])((-?\d+(?:\.\d+)?))$/);
    if (m) return m[1] === '>' ? [Number(m[2]), 999] : [-999, Number(m[2])];
    m = s.match(/^(-?\d+(?:\.\d+)?)~(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      return [Math.min(a, b), Math.max(a, b)];
    }
    return null;
  }
  // 温度 T 是否落在任一区间内
  function tempMatch(labels, t) {
    if (t == null || isNaN(t)) return false;
    return (labels || []).some(function (lb) {
      const r = parseTempRange(lb);
      return r && t >= r[0] && t <= r[1];
    });
  }
  // 温度标签集合 与 目标区间 {min,max} 是否重叠（v1.0.8 区间匹配）
  function tempOverlap(labels, range) {
    if (!range || range.min == null || range.max == null) return false;
    return (labels || []).some(function (lb) {
      const r = parseTempRange(lb);
      return r && r[0] <= range.max && r[1] >= range.min;
    });
  }
  // 月份 → 季节（3~5 春 / 6~8 夏 / 9~11 秋 / 12~2 冬）
  function monthSeason(dateStr) {
    const d = parseDate(dateStr) || new Date();
    const m = d.getMonth() + 1;
    if (m >= 3 && m <= 5) return '春';
    if (m >= 6 && m <= 8) return '夏';
    if (m >= 9 && m <= 11) return '秋';
    return '冬';
  }

  /* ===== 人生计划周期（v1.3.0）=====
     周期键：year '2026' / quarter '2026-Q2' / month '2026-06' / week '2026-W22' / day '2026-06-17'
     周一起算（与全站 (getDay()+6)%7 口径一致）；周键以周一所属年计数，单调唯一 */
  function yearFirstMonday(y) {
    const d = new Date(y, 0, 1);
    while ((d.getDay() + 6) % 7 !== 0) d.setDate(d.getDate() + 1);
    return d;
  }
  /* 日期 → 所属期次键。week 口径（关键）：取该日所在周的周一，年=周一年份（跨年周归周一所在年，
     与 ISO 周口径不同），周数=距当年首个周一的整周数+1——键随日期严格单调、无歧义 */
  function periodKeyOf(period, d) {
    const dt = d || new Date();
    if (period === 'year') return String(dt.getFullYear());
    if (period === 'quarter') return dt.getFullYear() + '-Q' + (Math.floor(dt.getMonth() / 3) + 1);
    if (period === 'month') return monthKey(todayStr(dt));
    if (period === 'week') {
      const mon = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - ((dt.getDay() + 6) % 7));
      const wk = Math.floor(daysBetween(yearFirstMonday(mon.getFullYear()), mon) / 7) + 1;
      return mon.getFullYear() + '-W' + String(wk).padStart(2, '0');
    }
    return todayStr(dt); // day
  }
  /* 期次键 → 起止日窗（本地零点日期，含端点）：week=周一~周日、day=单日（start=end）。
     注意 W 序号不校验范围（W0/W53 也会解析出窗），键来源应是 periodKeyOf；解析失败返回 null */
  function periodRange(period, periodKey) {
    // 周期起止日（含端点）；解析失败返回 null
    let m;
    if (period === 'year') {
      m = /^(\d{4})$/.exec(String(periodKey || ''));
      if (!m) return null;
      return { start: new Date(+m[1], 0, 1), end: new Date(+m[1], 11, 31) };
    }
    if (period === 'quarter') {
      m = /^(\d{4})-Q([1-4])$/.exec(String(periodKey || ''));
      if (!m) return null;
      const q = +m[2];
      return { start: new Date(+m[1], (q - 1) * 3, 1), end: new Date(+m[1], q * 3, 0) };
    }
    if (period === 'month') {
      m = /^(\d{4})-(\d{2})$/.exec(String(periodKey || ''));
      if (!m) return null;
      return { start: new Date(+m[1], +m[2] - 1, 1), end: new Date(+m[1], +m[2], 0) };
    }
    if (period === 'week') {
      m = /^(\d{4})-W(\d{1,2})$/.exec(String(periodKey || ''));
      if (!m) return null;
      const mon = yearFirstMonday(+m[1]);
      mon.setDate(mon.getDate() + (+m[2] - 1) * 7);
      const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
      return { start: mon, end: sun };
    }
    const d = parseDate(String(periodKey || ''));
    return d ? { start: d, end: d } : null;
  }
  /* 期次导航：从本期窗起点推 delta 格再用 periodKeyOf 重新归键——跨年/跨季边界自动落回合法键 */
  function shiftPeriodKey(period, periodKey, delta) {
    // 期次导航：delta=±1（年/季/月/周/日各推一格）
    const r = periodRange(period, periodKey);
    if (!r) return periodKey;
    const d = new Date(r.start.getFullYear(), r.start.getMonth(), r.start.getDate());
    if (period === 'year') d.setFullYear(d.getFullYear() + delta);
    else if (period === 'quarter') d.setMonth(d.getMonth() + delta * 3);
    else if (period === 'month') d.setMonth(d.getMonth() + delta);
    else if (period === 'week') d.setDate(d.getDate() + delta * 7);
    else d.setDate(d.getDate() + delta);
    return periodKeyOf(period, d);
  }
  function periodLabel(period, periodKey) {
    // 期次显示名（中文）
    const r = periodRange(period, periodKey);
    if (!r) return String(periodKey || '');
    if (period === 'year') return periodKey + ' 年';
    if (period === 'quarter') return periodKey.replace('-Q', ' 年 Q');
    if (period === 'month') return periodKey.slice(0, 4) + ' 年 ' + Number(periodKey.slice(5, 7)) + ' 月';
    if (period === 'week') return cnDate(todayStr(r.start)) + ' ~ ' + cnDate(todayStr(r.end));
    return cnDate(periodKey);
  }
  function periodShort(period, periodKey) {
    // 期次短标签（v1.3.0 二期）：阶段条/徽章/弹窗行用，绝不撑爆容器。
    // 六期：全中文——2026年 / 2季度 / 6月 / 第22周 / 29日
    const k = String(periodKey || '');
    if (period === 'year') return k + '年';
    if (period === 'quarter') return Number(k.split('-Q')[1] || 0) + '季度';
    if (period === 'month') return Number(k.slice(5, 7)) + '月';
    if (period === 'week') return '第' + String(k.split('-W')[1] || '') + '周';
    return Number(k.slice(8, 10)) + '日';
  }

  return {
    uid: uid, todayStr: todayStr, parseDate: parseDate, daysBetween: daysBetween,
    formatMoney: formatMoney, formatDays: formatDays, formatCost: formatCost,
    escapeHtml: escapeHtml, debounce: debounce, download: download,
    monthKey: monthKey, daysAgo: daysAgo, cnDate: cnDate, relativeDay: relativeDay,
    parseTempRange: parseTempRange, tempMatch: tempMatch, tempOverlap: tempOverlap, monthSeason: monthSeason,
    periodKeyOf: periodKeyOf, periodRange: periodRange, shiftPeriodKey: shiftPeriodKey, periodLabel: periodLabel,
    periodShort: periodShort
  };
})();
