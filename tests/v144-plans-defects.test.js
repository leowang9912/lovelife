/* v144-plans-defects.test.js — v1.3.0 审读缺陷回归（逐条锁定代理确认项）
   D1  期末最后一天不算过期（日目标当天全天不显「已过期」）      ← #1
   D2  非本期不出「去打卡」按钮（只留补充/修正）                ← #3
   D3  计次型习惯一天多次累加（按钮不封顶）                     ← #5
   D4  更新进度双击保存只记一条轨迹                             ← #7
   D5  幽灵习惯可编辑保存（habitId 保留，不被 select 落空卡死）  ← #8
   D6  种子习惯绑定随保存转正落盘                               ← #9
   D7  轨迹时间戳=本地日期（非 UTC 漂移）                       ← #12
   D8  auto 轨迹 note 转义（恶意 note 不进 HTML）               ← #20
   D9  手动「已完成」不被 reconcile 翻回（doneAt 标记）         ← #2/#10
   D10 删除习惯：累计打卡折入基值（进度冻结兑现）               ← #16
   D11 首页速览点击深链到目标所属周期                           ← #21 */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

function ymd(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const today = new Date();
  const t = ymd(today);

  cur = 'D1 期末最后一天不算过期（日目标当天）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '今日事', period: 'day', periodKey: t, mode: 'percent', progress: 10, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans'); // 默认月档
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="day"]').click();
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '日目标卡未渲染' });
    const card = doc.querySelector('.pl-card');
    assert(card.textContent.indexOf('已过期') < 0, '当天日目标不得显「已过期」，实为: ' + card.textContent);
    console.log('PASS D1. ' + cur);
  }

  cur = 'D2 非本期不出去打卡按钮';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: { goals: [{ id: 'g', title: '上月目标', period: 'month', periodKey: '', mode: 'checkin', habitId: 'h', target: 10, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const U = w.Utils;
    const g = w.Storage.getDB().plans.goals[0];
    g.periodKey = U.shiftPeriodKey('month', monthKey(), -1); // 上月
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-nav="-1"]').click(); // 翻到上一期
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '上期卡未渲染' });
    const card = doc.querySelector('.pl-card');
    assert(!card.querySelector('[data-plan-checkin]'), '非本期不得出「去打卡」按钮');
    assert(card.querySelector('[data-plan-prog]'), '应保留「补充/修正」入口');
    console.log('PASS D2. ' + cur);
  }

  cur = 'D3 计次型习惯一天多次累加';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'hc', name: '喝水', type: 'count', max: 5 }], log: { hc: {} } },
      plans: { goals: [{ id: 'g', title: '喝水 20 杯', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'hc', target: 20, unit: '杯', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-checkin="g"]') ? true : null; }, { label: '去打卡按钮未渲染' });
    doc.querySelector('[data-plan-checkin="g"]').click();
    await waitFor(function () {
      return w.Storage.getDB().habits.log.hc[t] === 1 ? true : null;
    }, { label: '首次打卡未生效' });
    // 等首次请求闭环（轨迹落 + 渲染完）再点第二次：防抖期间连点被吞是预期行为
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length >= 1 ? true : null;
    }, { label: '首次轨迹未记' });
    await new Promise(function (r) { setTimeout(r, 200); });
    // 计次型不封顶：按钮应仍在（不显「今日已打卡」）
    await waitFor(function () { return doc.querySelector('[data-plan-checkin="g"]') ? true : null; }, { label: '计次型按钮不应封顶' });
    doc.querySelector('[data-plan-checkin="g"]').click();
    await waitFor(function () {
      return w.Storage.getDB().habits.log.hc[t] === 2 ? true : null;
    }, { label: '第二次打卡未累加，实为 ' + JSON.stringify(w.Storage.getDB().habits.log.hc) });
    const p = w.Models.planProgress(w.Storage.getDB(), w.Storage.getDB().plans.goals[0]);
    assert(p.habitCount === 2, '计次型应累加 2，实为 ' + p.habitCount);
    console.log('PASS D3. ' + cur);
  }

  cur = 'D4 更新进度双击保存只记一条轨迹';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '读书', period: 'month', periodKey: monthKey(), mode: 'manual', target: 20, unit: '本', current: 3, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-prog="g"]') ? true : null; }, { label: '更新按钮未渲染' });
    doc.querySelector('[data-plan-prog="g"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pg-val') ? mm : null;
    }, { label: '弹窗未开' });
    m.querySelector('#pg-val').value = '5';
    const sBtn = m.querySelector('[data-x=s]');
    sBtn.click();
    sBtn.click(); // 快速双击
    await waitNoModal(doc);
    await new Promise(function (r) { setTimeout(r, 300); });
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.log.length === 1, '双击保存应只记 1 条轨迹，实为 ' + g.log.length);
    console.log('PASS D4. ' + cur);
  }

  cur = 'D5 幽灵习惯可编辑保存（habitId 保留）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '旧目标', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'ghost', target: 10, unit: '次', current: 3, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-edit="g"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="g"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-title') ? mm : null;
    }, { label: '编辑弹窗未开' });
    m.querySelector('#pl-title').value = '改名后的目标';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.title === '改名后的目标', '应保存成功，实为 ' + g.title);
    assert(g.habitId === 'ghost', 'habitId 应保留幽灵绑定，实为 ' + g.habitId);
    assert(g.current === 3, '基值不得被编辑清掉，实为 ' + g.current);
    console.log('PASS D5. ' + cur);
  }

  cur = 'D6 种子习惯绑定随保存转正落盘';
  {
    const w = makeWindow({});
    await waitMain(w);
    const S = w.Storage;
    await S.ensureHabitSeeds();
    const seed = S.getDB().habits.defs.filter(function (d) { return d.id === 'hb_preset_0'; })[0];
    assert(seed && seed.__seed, '前置：种子应为建议态');
    await S.savePlan({
      id: 'g', title: '运动目标', period: 'month', periodKey: monthKey(),
      mode: 'checkin', habitId: 'hb_preset_0', target: 10, unit: '次', current: 0, status: 'active'
    });
    const def = S.getDB().habits.defs.filter(function (d) { return d.id === 'hb_preset_0'; })[0];
    assert(def && !def.__seed, '绑定保存后种子应转正（无 __seed）');
    console.log('PASS D6. ' + cur);
  }

  cur = 'D7 轨迹时间戳=本地日期';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 5, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-checkin="g"]') ? true : null; }, { label: '按钮未渲染' });
    doc.querySelector('[data-plan-checkin="g"]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length >= 1 ? true : null;
    }, { label: '轨迹未记' });
    const g = w.Storage.getDB().plans.goals[0];
    assert(String(g.log[0].t).slice(0, 10) === t,
      '轨迹日期应为本地今天 ' + t + '，实为 ' + g.log[0].t);
    console.log('PASS D7. ' + cur);
  }

  cur = 'D8 auto 轨迹 note 转义（XSS 防御）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 50, status: 'active',
        log: [{ t: '2026-06-01T08:00:00', value: 50, note: '<img src=x onerror=alert(1)>', auto: true }] }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    // 五期：轨迹在详情弹窗里——点卡片打开后验转义
    doc.querySelector('.pl-card').click();
    await waitFor(function () { return doc.querySelector('#lg-list') ? true : null; }, { label: '详情弹窗未开' });
    const html = doc.querySelector('#lg-list').innerHTML;
    assert(html.indexOf('<img') < 0, '恶意 note 不得进 HTML');
    assert(html.indexOf('&lt;img') >= 0, 'note 应转义展示');
    console.log('PASS D8. ' + cur);
  }

  cur = 'D9 手动「已完成」不被 reconcile 翻回';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '提前完成', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 30, status: 'done' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    // 重渲两次逼出 reconcile 路径
    w.App.go('home');
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未重渲' });
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.status === 'done', '手动完成（无 doneAt）不得被翻回，实为 ' + g.status);
    const card = doc.querySelector('.pl-card');
    assert(card.querySelector('[data-plan-reopen]'), '应显示「撤销完成」');
    assert(card.textContent.indexOf('已完成') >= 0, '应显示已完成徽章');
    console.log('PASS D9. ' + cur);
  }

  cur = 'D10 删除习惯：累计打卡折入基值';
  {
    // 固定用本月 1/2 号两条打卡（永远落在月窗口内，避免"昨天跨月"夹具时间炸弹）
    const mk = monthKey();
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { [mk + '-01']: true, [mk + '-02']: true } } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: mk, mode: 'checkin', habitId: 'h', target: 10, unit: '次', current: 5, status: 'active' }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.removeHabitDef('h');
    const g = S.getDB().plans.goals[0];
    assert(g.current === 7, '删除习惯后基值应折入 2 次打卡（5+2=7），实为 ' + g.current);
    const p = w.Models.planProgress(S.getDB(), g);
    assert(p.current === 7 && p.habitCount === 0, '折入后进度=基值，实为 ' + JSON.stringify(p));
    assert(S.getDB().plans.goals.length === 1, '目标不得丢失（铁律）');
    console.log('PASS D10. ' + cur);
  }

  cur = 'D11 首页速览深链到目标所属周期';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '本周跑步', period: 'week', periodKey: '', mode: 'percent', progress: 40, status: 'active' }] }
    } });
    await waitMain(w);
    const U = w.Utils;
    w.Storage.getDB().plans.goals[0].periodKey = U.periodKeyOf('week'); // 本周（速览筛选口径）
    const doc = w.document;
    w.App.go('home');
    await waitFor(function () { return doc.getElementById('home-plans') ? true : null; }, { label: '速览卡未渲染' });
    doc.querySelector('#home-plans .pl-brief-row').click();
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '未跳转人生计划' });
    // 深链应落在周档且显示该目标
    const seg = doc.querySelector('[data-plan-period="week"]');
    assert(seg && seg.classList.contains('on'), '深链后应停在「周」档');
    await waitFor(function () {
      return doc.body.textContent.indexOf('本周跑步') >= 0 ? true : null;
    }, { label: '深链后未显示周目标' });
    console.log('PASS D11. ' + cur);
  }

  console.log('========== v144-plans-defects：11 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
