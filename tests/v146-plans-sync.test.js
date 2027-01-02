/* v146-plans-sync.test.js — v1.3.0 二期：同步引擎 / 拆分回流 / >100% / UI 短标签
   Y1  习惯页打卡（toggleHabit 直调）→ 绑定目标自动记轨迹 + 达标自动完成
   Y2  撤销打卡（toggleHabit 翻回）→ 轨迹记撤销 + 自动完成回退 active
   Y3  计次习惯 Δ>1 → 轨迹 value=合计、进度跳升
   Y4  打卡自动进当前阶段：年目标拆季（继承打卡），今天打卡只落 Q4（本期窗口）
   Y5  聚合父不直记（防双计）：父不产生打卡轨迹，进度由阶段汇总变化
   Y6  阶段目标值改动 → 父目标值合计即时回流（target=Σ阶段）
   Y7  >100% 显示：progress 120 不钳、planProgress pct=120、卡片显示 120%
   Y8  整数均分：splitTargets 50/4 → 13/13/12/12
   Y9  达标自动完成（目标自身）——v1.3.1
   Y10 撤销完成后再保存（无轨迹）不被翻回（达标链只跑进度更新）
   Y11 日期短标签：阶段 chip 不含长日期（周/日档）
   Y12 编辑器改进度值 → 记一条手动轨迹 */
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
  const y = today.getFullYear();

  cur = 'Y1 习惯页打卡 → 目标自动记轨迹+自动完成';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 1, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    // 直接走习惯域入口（模拟习惯页打卡，不经计划页 doCheckin）
    await w.Storage.toggleHabit('h', t);
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length >= 1 ? true : null;
    }, { label: '计划轨迹未记' });
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.log[0].auto === true && g.log[0].note.indexOf('打卡') >= 0, '轨迹应记自动打卡，实为 ' + JSON.stringify(g.log[0]));
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].status === 'done' ? true : null;
    }, { label: '达标未自动完成' });
    assert(g.doneAt > 0, '应记 doneAt 自动完成标记');
    console.log('PASS Y1. ' + cur);
  }

  cur = 'Y2 撤销打卡 → 不入轨迹（只记增加）+ 完成回退';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { [t]: true } } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 1, unit: '次', current: 0, status: 'done', doneAt: 1 }] }
    } });
    await waitMain(w);
    await w.Storage.toggleHabit('h', t); // 撤销
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].status === 'active' ? true : null;
    }, { label: '自动完成未回退' });
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.doneAt === 0, 'doneAt 应清零');
    assert(w.Models.planProgress(w.Storage.getDB(), g).current === 0, '进度应回落 0');
    assert(g.log.length === 0, '五期语义：撤销/减少不入轨迹，实为 ' + JSON.stringify(g.log));
    console.log('PASS Y2. ' + cur);
  }

  cur = 'Y3 计次习惯 Δ>1 → 合计入轨迹';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'hc', name: '喝水', type: 'count', max: 5 }], log: { hc: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'hc', target: 10, unit: '杯', current: 2, status: 'active' }] }
    } });
    await waitMain(w);
    await w.Storage.setHabitCount('hc', t, 3); // 0→3，Δ=3
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length >= 1 ? true : null;
    }, { label: '轨迹未记' });
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.log[0].value === 3, '五期语义：轨迹 value=增量（Δ3），实为 ' + g.log[0].value);
    assert(w.Models.planProgress(w.Storage.getDB(), g).current === 5, '进度应 5');
    console.log('PASS Y3. ' + cur);
  }

  cur = 'Y4 打卡自动进当前阶段（窗口观察）';
  {
    // 动态取今天所在季度（测试不再依赖运行月份）
    const tQ = w => w; // 占位防 lint
    const qKey = t.slice(0, 4) + '-Q' + (Math.floor((Number(t.slice(5, 7)) - 1) / 3) + 1);
    const otherQ = t.slice(0, 4) + '-Q' + (Math.floor((Number(t.slice(5, 7)) - 1) / 3) === 0 ? 4 : Math.floor((Number(t.slice(5, 7)) - 1) / 3));
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: t.slice(0, 4), mode: 'checkin', habitId: 'h', target: 40, unit: '次', current: 0, status: 'active', log: [] }],
        stages: [
          { id: 'sx', goalId: 'gy', period: 'quarter', periodKey: otherQ, title: '', target: 10, createdAt: 1, updatedAt: 1 },
          { id: 'sn', goalId: 'gy', period: 'quarter', periodKey: qKey, title: '', target: 10, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    await w.Storage.toggleHabit('h', t); // 今天落在当季窗口
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length >= 1 ? true : null;
    }, { label: '打卡未记母目标轨迹' });
    const db = w.Storage.getDB();
    const gy = db.plans.goals[0];
    assert(gy.log.length === 1 && gy.log[0].d === t, '配对轨迹应记 1 条');
    const sx = db.plans.stages.filter(function (s) { return s.id === 'sx'; })[0];
    const sn = db.plans.stages.filter(function (s) { return s.id === 'sn'; })[0];
    assert(w.Models.planStageProgress(db, gy, sx).actual === 0, '非当季窗口不该记（不在窗口）');
    assert(w.Models.planStageProgress(db, gy, sn).actual === 1, '当季窗口观察应 1');
    const py = w.Models.planProgress(db, gy);
    assert(py.current === 1, '年目标派生应 1，实为 ' + py.current);
    console.log('PASS Y4. ' + cur);
  }

  cur = 'Y5 打卡只记母目标一条（阶段不双计）';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: t.slice(0, 4), mode: 'checkin', habitId: 'h', target: 40, unit: '次', current: 0, status: 'active', log: [] }],
        stages: [{ id: 'sn', goalId: 'gy', period: 'quarter', periodKey: t.slice(0, 4) + '-Q' + (Math.floor((Number(t.slice(5, 7)) - 1) / 3) + 1), title: '', target: 10, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    await w.Storage.toggleHabit('h', t);
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = w.Storage.getDB();
    const gy = db.plans.goals[0];
    assert(gy.log.length === 1, '母目标只记 1 条配对轨迹，实为 ' + gy.log.length);
    const s4 = db.plans.stages[0];
    assert(w.Models.planStageProgress(db, gy, s4).actual === 1, '阶段窗口观察 1（不双计）');
    assert(w.Models.planProgress(db, gy).current === 1, '母派生 1');
    console.log('PASS Y5. ' + cur);
  }

  cur = 'Y6 阶段计划值改动不动母目标（怪回流拔除）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 5, status: 'active', log: [] }],
        stages: [
          { id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 6, createdAt: 1, updatedAt: 1 },
          { id: 'q2', goalId: 'gy', period: 'quarter', periodKey: y + '-Q2', title: '', target: 6, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    let p = M.planProgress(S.getDB(), S.getDB().plans.goals[0]);
    assert(p.target === 24, '母 target=存值 24（不派生），实为 ' + p.target);
    // 改 Q1 计划值 20 → 母目标不动
    await S.saveStage(Object.assign({}, S.getDB().plans.stages[0], { target: 20 }));
    await new Promise(function (r) { setTimeout(r, 300); });
    p = M.planProgress(S.getDB(), S.getDB().plans.goals[0]);
    assert(p.target === 24, '母 target 不回流，实为 ' + p.target);
    assert(p.current === 5, '母 current 不动，实为 ' + p.current);
    console.log('PASS Y6. ' + cur);
  }

  cur = 'Y7 >100% 不钳（显示真实值）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 120, status: 'active' }] }
    } });
    await waitMain(w);
    const p = w.Models.planProgress(w.Storage.getDB(), w.Storage.getDB().plans.goals[0]);
    assert(p.pct === 120, 'pct 应 120 不钳，实为 ' + p.pct);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    assert(doc.querySelector('.pl-ring text').textContent === '120%', '环中心应显 120%，实为 ' + doc.querySelector('.pl-ring text').textContent);
    console.log('PASS Y7. ' + cur);
  }

  cur = 'Y8 整数均分 50/4 → 13/13/12/12';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'gy', title: '读 50 本书', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('[data-plan-edit="gy"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="gy"]').click();
    const em = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-split-btn') ? mm : null;
    }, { label: '编辑弹窗未开' });
    em.querySelector('#pl-split-btn').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#st-rows') ? mm : null;
    }, { label: '阶段弹窗未开' });
    await waitFor(function () {
      return m.querySelectorAll('[data-st-target]').length === 4 ? true : null;
    }, { label: '季行未生成' });
    const tvs = Array.from(m.querySelectorAll('[data-st-target]')).map(function (i) { return Number(i.value); });
    assert(tvs.join(',') === '13,13,12,12', '应整数均分 13/13/12/12，实为 ' + tvs.join(','));
    assert(tvs.reduce(function (a, b) { return a + b; }, 0) === 50, '合计应 50');
    console.log('PASS Y8. ' + cur);
  }

  cur = 'Y9 达标自动完成（目标自身）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 10, unit: '本', current: 9, status: 'active', log: [] }],
        stages: [{ id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 10, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    // 阶段更新 +1 → 记母轨迹 + 母 current=10 → 达标自动完成
    const gy0 = S.getDB().plans.goals[0];
    await S.savePlan(Object.assign({}, gy0, { current: 10 }), { t: y + '-02-15T10:00:00', value: 1, note: '收官', auto: false });
    await waitFor(function () {
      return S.getDB().plans.goals[0].status === 'done' ? true : null;
    }, { label: '目标未随达标完成', timeout: 3000 });
    const gy = S.getDB().plans.goals[0];
    assert(gy.doneAt > 0, '应记 doneAt');
    console.log('PASS Y9. ' + cur);
  }

  cur = 'Y10 撤销完成后再保存不被翻回';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'manual', target: 10, unit: '本', current: 10, status: 'done', doneAt: 1 }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    // 撤销完成（无轨迹的状态保存）
    const g = S.getDB().plans.goals[0];
    await S.savePlan(Object.assign({}, g, { status: 'active', doneAt: 0 }));
    await new Promise(function (r) { setTimeout(r, 200); });
    assert(S.getDB().plans.goals[0].status === 'active', '撤销完成应生效不被达标链翻回，实为 ' + S.getDB().plans.goals[0].status);
    console.log('PASS Y10. ' + cur);
  }

  cur = 'Y11 阶段 chip 短标签（周档不撑爆）';
  {
    const w0 = makeWindow({});
    await waitMain(w0);
    const wk = w0.Utils.periodKeyOf('week'); // 与页面同口径
    const w = w0;
    await w.Storage.savePlan({ id: 'gw', title: '周', period: 'week', periodKey: wk, mode: 'manual', target: 5, unit: '次', current: 0, status: 'active', log: [] });
    await w.Storage.savePlan({ id: 'gd', parentId: 'gw', title: '日阶段', period: 'day', periodKey: ymd(new Date()), mode: 'manual', target: 1, unit: '次', current: 1, status: 'active', log: [] });
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="week"]').click();
    await waitFor(function () { return doc.querySelector('.pl-stage-chip') ? true : null; }, { label: '阶段条未渲染' });
    const chip = doc.querySelector('.pl-stage-chip');
    const txt = chip.textContent;
    assert(txt.indexOf('~') < 0 && txt.indexOf('年') < 0, 'chip 不应含长日期，实为 ' + txt);
    assert(/\d+月/.test(txt) || /\d+日/.test(txt) || /第\d+周/.test(txt) || /\d+季度/.test(txt), 'chip 应中文短标签，实为 ' + txt);
    console.log('PASS Y11. ' + cur);
  }

  cur = 'Y12 编辑器改进度 → 记手动轨迹';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'manual', target: 20, unit: '本', current: 3, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-edit="g"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="g"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-current') ? mm : null;
    }, { label: '编辑弹窗未开' });
    m.querySelector('#pl-current').value = '7';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.current === 7, '当前值应 7');
    assert(g.log.length === 1 && g.log[0].auto === false, '应记一条手动轨迹，实为 ' + JSON.stringify(g.log));
    console.log('PASS Y12. ' + cur);
  }

  console.log('========== v146-plans-sync：12 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
