/* v143-checkin-linkage.test.js — 打卡联动专项测试（边界矩阵，铁律：不丢数据）
   T1  计次型习惯一天多累加（count 型按次求和）
   T2  手动基值 + 周期打卡数叠加
   T3  周/月/年目标各按自己的周期窗口统计（同习惯互不串）
   T4  周期外打卡不计入
   T5  改绑习惯后计数跟随新习惯
   T6  打卡达标自动置完成（doCheckin 路径，🎉）
   T7  完成后撤销打卡：进度回落且状态回"进行中"
   T8  种子习惯（运动等）绑定可打卡、打卡自动转正
   T9  双击"去打卡"净效果=打卡 1 次、轨迹 1 条
   T10 周键周日归属本周（周一起算）+ 周区间含端点
   T11 撤销完成一致性：100% 目标撤销后回到"进行中"+可更新
   T12 打卡型目标手动补充入口（更新进度→基值→轨迹"手动"） */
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

  cur = 'T1 计次型习惯按次求和';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'hc', name: '喝水', type: 'count', max: 5 }], log: { hc: { [t]: 3 } } },
      plans: { goals: [{ id: 'g', title: '喝水 20 杯', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'hc', target: 20, unit: '杯', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const p = w.Models.planProgress(w.Storage.getDB(), w.Storage.getDB().plans.goals[0]);
    assert(p.habitCount === 3 && p.current === 3, '计次型应求和，实为 ' + JSON.stringify(p));
    console.log('PASS T1. ' + cur);
  }

  cur = 'T2 手动基值 + 打卡叠加';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { [t]: true } } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 10, unit: '次', current: 4, status: 'active' }] }
    } });
    await waitMain(w);
    const p = w.Models.planProgress(w.Storage.getDB(), w.Storage.getDB().plans.goals[0]);
    assert(p.current === 5 && p.habitCount === 1, '基值4+打卡1 应为 5，实为 ' + p.current);
    console.log('PASS T2. ' + cur);
  }

  cur = 'T3 周期窗口隔离（周/月/年互不串）';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { [t]: true } } },
      plans: { goals: [
        { id: 'gm', title: '月', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 10, current: 0, status: 'active' },
        { id: 'gw', title: '周', period: 'week', periodKey: '', mode: 'checkin', habitId: 'h', target: 10, current: 0, status: 'active' },
        { id: 'gy', title: '年', period: 'year', periodKey: String(today.getFullYear()), mode: 'checkin', habitId: 'h', target: 10, current: 0, status: 'active' }
      ] }
    } });
    await waitMain(w);
    const U = w.Utils;
    const gws = w.Storage.getDB().plans.goals.find(function (g) { return g.id === 'gw'; });
    gws.periodKey = U.periodKeyOf('week'); // 修正夹具（生成时窗口内）
    const db = w.Storage.getDB();
    const pm = w.Models.planProgress(db, db.plans.goals.find(g => g.id === 'gm'));
    const pw = w.Models.planProgress(db, gws);
    const py = w.Models.planProgress(db, db.plans.goals.find(g => g.id === 'gy'));
    assert(pm.habitCount === 1 && pw.habitCount === 1 && py.habitCount === 1,
      '三个周期各计 1，实为 ' + [pm.habitCount, pw.habitCount, py.habitCount].join(','));
    console.log('PASS T3. ' + cur);
  }

  cur = 'T4 周期外打卡不计入';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { [t]: true, '2020-01-01': true, '2020-01-02': true } } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'year', periodKey: String(today.getFullYear()), mode: 'checkin', habitId: 'h', target: 10, current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const p = w.Models.planProgress(w.Storage.getDB(), w.Storage.getDB().plans.goals[0]);
    assert(p.habitCount === 1, '2020 年打卡不得计入 ' + today.getFullYear() + ' 年目标，实为 ' + p.habitCount);
    console.log('PASS T4. ' + cur);
  }

  cur = 'T5 改绑习惯后计数跟随新习惯';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h1', name: 'A', type: 'check' }, { id: 'h2', name: 'B', type: 'check' }], log: { h1: { [t]: true }, h2: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h1', target: 10, current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    let g = S.getDB().plans.goals[0];
    assert(w.Models.planProgress(S.getDB(), g).habitCount === 1, '改绑前应计 1');
    await S.savePlan(Object.assign({}, g, { habitId: 'h2' }));
    g = S.getDB().plans.goals[0];
    assert(w.Models.planProgress(S.getDB(), g).habitCount === 0,
      '改绑后应只计新习惯，实为 ' + w.Models.planProgress(S.getDB(), g).habitCount);
    console.log('PASS T5. ' + cur);
  }

  cur = 'T6 打卡达标自动置完成';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 1, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-checkin="g"]') ? true : null; }, { label: '去打卡按钮未渲染' });
    doc.querySelector('[data-plan-checkin="g"]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length >= 1 ? true : null;
    }, { label: '轨迹未记' });
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].status === 'done' ? true : null;
    }, { label: '达标后应自动完成', timeout: 3000 });
    console.log('PASS T6. ' + cur);
  }

  cur = 'T7 完成后撤销打卡 → 回到进行中';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { [t]: true } } },
      // doneAt=自动完成标记（v1.3.0 #2/#10）：只有带标记的 done 才被 reconcile 翻回
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 1, unit: '次', current: 0, status: 'done', doneAt: 1 }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    // 撤销打卡（从打卡域）
    await S.toggleHabit('h', t);
    // 页面重渲触发状态回退（打卡域旁路 savePlan 的对称闭环）
    w.App.go('plans');
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].status === 'active' ? true : null;
    }, { label: '撤销打卡后应回到进行中', timeout: 3000 });
    const g = S.getDB().plans.goals[0];
    assert(w.Models.planProgress(S.getDB(), g).current === 0, '进度应回落 0');
    console.log('PASS T7. ' + cur);
  }

  cur = 'T8 种子习惯绑定可打卡并转正';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'hb_preset_0', target: 2, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.ensureHabitSeeds();
    await S.toggleHabit('hb_preset_0', t);
    const p = w.Models.planProgress(S.getDB(), S.getDB().plans.goals[0]);
    const seedGone = !S.getDB().habits.defs.find(function (d) { return d.id === 'hb_preset_0' && d.__seed; });
    assert(p.habitCount === 1 && seedGone, '种子应打卡计数且转正，实为 ' + JSON.stringify({ hc: p.habitCount, seedGone }));
    console.log('PASS T8. ' + cur);
  }

  cur = 'T9 双击去打卡净效果=1 次、轨迹 1 条';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 10, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-checkin="g"]') ? true : null; }, { label: '按钮未渲染' });
    const btn = doc.querySelector('[data-plan-checkin="g"]');
    btn.click();
    btn.click(); // 快速双击
    await new Promise(function (r) { setTimeout(r, 400); });
    const db = w.Storage.getDB();
    const g = db.plans.goals[0];
    assert(db.habits.log.h[t] === true || db.habits.log.h[t] === 1, '应打卡 1 次（净效果），实为 ' + JSON.stringify(db.habits.log.h));
    assert(g.log.length === 1, '轨迹应只记 1 条，实为 ' + g.log.length);
    console.log('PASS T9. ' + cur);
  }

  cur = 'T10 周键周日归属 + 区间端点';
  {
    const w = makeWindow({});
    await waitMain(w);
    const U = w.Utils;
    const mon = new Date(2026, 11, 28); // 周一
    const sun = new Date(2027, 0, 3);   // 周日
    assert(U.periodKeyOf('week', mon) === U.periodKeyOf('week', sun),
      '周日应归本周，实为 ' + U.periodKeyOf('week', mon) + ' vs ' + U.periodKeyOf('week', sun));
    const r = U.periodRange('week', U.periodKeyOf('week', mon));
    assert(r.start.getDate() === 28 && r.end.getDate() === 3, '周区间应周一~周日含端点');
    console.log('PASS T10. ' + cur);
  }

  cur = 'T11 撤销完成一致性（100% 目标）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 100, status: 'done' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-reopen="g"]') ? true : null; }, { label: '撤销完成按钮未渲染' });
    doc.querySelector('[data-plan-reopen="g"]').click();
    await waitFor(function () {
      return doc.querySelector('[data-plan-prog="g"]') ? true : null;
    }, { label: '撤销后应回到进行中并可更新进度', timeout: 3000 });
    assert(w.Storage.getDB().plans.goals[0].status === 'active', '状态应 active');
    console.log('PASS T11. ' + cur);
  }

  cur = 'T12 打卡型手动补充入口（编辑器基值）';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 20, unit: '次', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    // 二期：手动补充入口在编辑器「手动补充基值」（卡片瘦身到双按钮）
    await waitFor(function () { return doc.querySelector('[data-plan-edit="g"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="g"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-base') ? mm : null;
    }, { label: '编辑弹窗未开' });
    m.querySelector('#pl-base').value = '3';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const g = w.Storage.getDB().plans.goals[0];
    assert(Number(g.current) === 3, '手动基值应记 3，实为 ' + g.current);
    assert(g.log.length === 1 && g.log[0].auto === false, '轨迹应记一条手动，实为 ' + JSON.stringify(g.log));
    console.log('PASS T12. ' + cur);
  }

  console.log('========== v143-checkin-linkage：12 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
