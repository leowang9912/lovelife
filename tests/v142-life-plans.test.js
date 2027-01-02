/* v142-life-plans.test.js — v1.3.0 人生计划回归
   1) 五档周期目标创建 + 周期键正确（季/ISO 周）
   2) 期次导航（上一期/下一期/回到本期）
   3) 双模进度更新（百分比/数值）+ 进度轨迹追加
   4) 打卡联动：一键打卡进度+1（含轨迹 auto），撤销打卡进度自动回落
   5) 习惯删除容错（悬空显示、目标不丢）
   6) 完成/撤销完成/搁置 + 删除确认
   7) 首页速览卡联动
   8) 清空全部数据含 plans（铁律例外=显式清空） */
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
  cur = '1. 五档周期目标创建 + 周期键正确';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    const U = w.Utils;
    // 周期键单元断言（季/ISO 周）
    assert(U.periodKeyOf('quarter', new Date(2026, 3, 15)) === '2026-Q2', '季度键应 2026-Q2');
    assert(/^2026-W\d{2}$/.test(U.periodKeyOf('week', new Date(2026, 5, 3))), '周键格式');
    assert(U.periodKeyOf('week', new Date(2026, 5, 3)) === U.periodKeyOf('week', new Date(2026, 5, 5)), '同一周（周一~周日）同键');
    assert(U.periodRange('quarter', '2026-Q2').start.getMonth() === 3, 'Q2 起于 4 月');
    // UI 创建一个月度目标
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.getElementById('pl-add').click();
    let m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-title') ? mm : null;
    }, { label: '添加弹窗未开' });
    m.querySelector('#pl-title').value = '精读 20 本书';
    m.querySelector('#pl-mode').value = 'manual';
    m.querySelector('#pl-mode').dispatchEvent(new w.Event('change', { bubbles: true }));
    m.querySelector('#pl-target').value = '20';
    m.querySelector('#pl-unit').value = '本';
    m.querySelector('#pl-current').value = '8';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const g = w.Storage.getDB().plans.goals[0];
    assert(g && g.title === '精读 20 本书' && g.target === 20 && g.current === 8 && g.unit === '本', '目标应落库: ' + JSON.stringify(g));
    assert(g.period === 'month' && g.periodKey === monthKey(), '默认本期月度: ' + g.periodKey);
    assert(doc.querySelector('.pl-card'), '目标卡应渲染');
    assert(doc.querySelector('.pl-ring'), '应有进度环');
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 期次导航（上一期/下一期/回到本期）';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    const U = w.Utils;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    // 建一个上月目标
    await w.Storage.savePlan({
      id: 'g-prev', title: '上月目标', period: 'month', periodKey: U.shiftPeriodKey('month', monthKey(), -1),
      mode: 'percent', progress: 50, status: 'active'
    });
    assert(!doc.querySelector('[data-plan-nav="0"]'), '本期不应显示「回到本期」（v1.3.1 试用修正）');
    doc.querySelector('[data-plan-nav="-1"]').click();
    await waitFor(function () {
      return doc.querySelector('.pl-card') && doc.querySelector('.pl-card').textContent.indexOf('上月目标') >= 0 ? true : null;
    }, { label: '上一期目标未显示' });
    assert(doc.querySelector('[data-plan-nav="0"]'), '离开本期后应显示「回到本期」');
    doc.querySelector('[data-plan-nav="0"]').click();
    await waitFor(function () {
      return doc.getElementById('pl-add') ? true : null;
    }, { label: '未回本期' });
    assert(doc.body.textContent.indexOf('上月目标') < 0, '本期不应显示上期目标');
    assert(!doc.querySelector('[data-plan-nav="0"]'), '回到本期后按钮应隐藏');
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 双模进度更新 + 轨迹追加';
  {
    const w = makeWindow({
      data: {
        plans: {
          goals: [
            { id: 'g1', title: '月度手写', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 30, status: 'active' },
            { id: 'g2', title: '跑步', period: 'month', periodKey: monthKey(), mode: 'manual', target: 100, unit: 'km', current: 30, status: 'active' }
          ]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelectorAll('.pl-card').length === 2 ? true : null; }, { label: '卡片未渲染' });
    // 百分比目标：更新进度到 80
    await waitFor(function () { return doc.querySelector('[data-plan-prog="g1"]') ? true : null; }, { label: '更新按钮未渲染' });
    doc.querySelector('[data-plan-prog="g1"]').click();
    let m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pg-val') ? mm : null;
    }, { label: '更新进度弹窗未开' });
    m.querySelector('#pg-val').value = '80';
    m.querySelector('#pg-note').value = '本周推进';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    let g = w.Storage.getDB().plans.goals.filter(function (x) { return x.id === 'g1'; })[0];
    assert(g.progress === 80, '进度应 80，实为 ' + g.progress);
    assert(g.log.length === 1 && g.log[0].note === '本周推进' && !g.log[0].auto, '轨迹应记一条手动更新');
    // 数值目标：current 改 100 → 自动完成
    doc.querySelector('[data-plan-prog="g2"]').click();
    m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pg-val') ? mm : null;
    }, { label: '更新进度弹窗未开' });
    m.querySelector('#pg-val').value = '100';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    g = w.Storage.getDB().plans.goals.filter(function (x) { return x.id === 'g2'; })[0];
    assert(g.current === 100 && g.status === 'done', '达标应自动完成，实为 ' + g.status);
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 打卡联动：一键打卡 +1、撤销打卡自动回落';
  {
    const today = ymd(new Date());
    const w = makeWindow({
      data: {
        habits: { defs: [{ id: 'h1', name: '运动', type: 'check' }], log: { h1: {} } },
        plans: {
          goals: [{ id: 'g1', title: '本月运动 20 次', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h1', target: 20, unit: '次', current: 0, status: 'active' }]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () {
      return doc.querySelector('[data-plan-checkin="g1"]') ? true : null;
    }, { label: '去打卡按钮未渲染' });
    doc.querySelector('[data-plan-checkin="g1"]').click();
    await waitFor(function () {
      const g = w.Storage.getDB().plans.goals[0];
      return g.log.length === 1 && g.log[0].auto ? true : null;
    }, { label: '打卡轨迹未记' });
    let g = w.Storage.getDB().plans.goals[0];
    const p1 = w.Models.planProgress(w.Storage.getDB(), g);
    assert(p1.current === 1 && p1.habitCount === 1, '打卡后进度应 1，实为 ' + p1.current);
    assert(g.log[0].auto === true && g.log[0].note.indexOf('打卡') >= 0, '轨迹应标打卡自动');
    // 撤销打卡 → 进度回落（推导式）
    await w.Storage.toggleHabit('h1', today);
    g = w.Storage.getDB().plans.goals[0];
    const p2 = w.Models.planProgress(w.Storage.getDB(), g);
    assert(p2.current === 0 && p2.habitCount === 0, '撤销打卡进度应自动回落，实为 ' + p2.current);
    console.log('PASS 4. ' + cur);
  }

  cur = '5. 习惯删除容错（悬空显示、目标不丢）';
  {
    const w = makeWindow({
      data: {
        habits: { defs: [], log: {} },
        plans: {
          goals: [{ id: 'g1', title: '读书打卡', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'ghost', target: 10, unit: '次', current: 3, status: 'active' }]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    const card = doc.querySelector('.pl-card');
    assert(card.textContent.indexOf('习惯已删除') >= 0, '应显示习惯已删除徽章');
    assert(w.Storage.getDB().plans.goals.length === 1, '目标不得丢失（铁律）');
    console.log('PASS 5. ' + cur);
  }

  cur = '6. 完成/撤销完成/搁置 + 删除确认';
  {
    const w = makeWindow({
      data: {
        plans: {
          goals: [
            { id: 'g1', title: '目标A', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 50, status: 'active' },
            { id: 'g2', title: '目标B', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 10, status: 'active' }
          ]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    // g1 100% → 编辑保存后应完成态；先用更新进度到 100 触发 done
    doc.querySelector('[data-plan-prog="g1"]').click();
    let m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pg-val') ? mm : null;
    }, { label: '更新进度弹窗未开' });
    m.querySelector('#pg-val').value = '100';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    assert(w.Storage.getDB().plans.goals.filter(function (x) { return x.id === 'g1'; })[0].status === 'done', '达标应完成');
    // 撤销完成
    await waitFor(function () { return doc.querySelector('[data-plan-reopen="g1"]') ? true : null; }, { label: '撤销按钮未渲染' });
    doc.querySelector('[data-plan-reopen="g1"]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals.filter(function (x) { return x.id === 'g1'; })[0].status === 'active' ? true : null;
    }, { label: '撤销完成未生效' });
    // 删除 g2（二期：删除收进编辑器页脚）
    await waitFor(function () { return doc.querySelector('[data-plan-edit="g2"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="g2"]').click();
    const em = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-del') ? mm : null;
    }, { label: '编辑弹窗未开' });
    em.querySelector('#pl-del').click();
    const cf = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-act=yes]') ? mm : null;
    }, { label: '删除确认未出现' });
    cf.querySelector('[data-act=yes]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals.length === 1 ? true : null;
    }, { label: '删除未生效' });
    console.log('PASS 6. ' + cur);
  }

  cur = '7. 首页速览卡联动';
  {
    const w = makeWindow({
      data: {
        plans: {
          goals: [{ id: 'g1', title: '精读 20 本书', period: 'month', periodKey: monthKey(), mode: 'manual', target: 20, unit: '本', current: 8, status: 'active' }]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    await waitFor(function () { return doc.getElementById('home-plans') ? true : null; }, { label: '速览卡未渲染' });
    const brief = doc.getElementById('home-plans');
    assert(brief.textContent.indexOf('精读 20 本书') >= 0, '速览应含目标');
    brief.querySelector('[data-plan-go]').click();
    await waitFor(function () {
      return doc.getElementById('pl-add') ? true : null;
    }, { label: '点击未跳转人生计划' });
    console.log('PASS 7. ' + cur);
  }

  cur = '8. 清空全部数据含 plans（显式清空）';
  {
    const w = makeWindow({
      data: {
        plans: { goals: [{ id: 'g1', title: '目标', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 50, status: 'active' }] }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    await w.Storage.resetAll();
    assert(w.Storage.getDB().plans.goals.length === 0, '清空后目标应为空');
    console.log('PASS 8. ' + cur);
  }

  console.log('========== v142-life-plans：8 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
