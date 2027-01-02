/* v150-obs-model.test.js — v1.3.1 观察视图模型：拆分/取消/迁移/配对轨迹/排序
   O1  拆分生成阶段视图（不建子目标；窗口/计划值正确）
   O2  防重复拆分：已拆期次不再生成
   O3  一键取消拆分：阶段全删，内容不动（轨迹/当前值仍在母目标）
   O4  移除单阶段：只删视图，母目标内容不动（怪合并拔除）
   O5  旧模型迁移无损：父子目标→阶段视图+内容折入母目标（显示合计不变）
   O6  打卡↔轨迹配对：打卡记轨迹（带 d），撤销打卡删轨迹
   O7  计次改量→轨迹重写为当日净量；清零→删
   O8  删习惯→配对轨迹一并删，进度总量折入基值不掉
   O9  阶段窗口观察：母目标轨迹按窗口求和（含合成并入条目）
   O10 排序：按进度 / 按名称（分类分组默认）
   O11 上级徽章=图标钮（回到母目标）
   O12 挂接已有目标=内容并入+转阶段+删原目标（无损）
   O13 归属窗：中间层基数合成条目（带 w 标记）不被更细窗口误吞
   O14 v1.3.2 嵌套拆分：拆月自动归季、母卡只显顶层、季卡显子chips、移除级联、取消限层
   O15 v1.3.2 逐项打卡：清单勾选派生进度/划掉、全勾自动完成、取消回退
   O16 v1.3.2 打卡单位自定义
   O17 v1.3.2 persist 不丢 stages（P0 回归锁）
   O18 v1.3.2 多维拆分（季+月一次拆、自动归级）+ 阶段卡不显分类/期次徽章
   O19 v1.3.2 试用修正：清单目标不挂接（候选排除+storage 拒绝）、模式互转不丢清单 */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert, sleep } = require('./helpers/harness');

let cur = '';
// O15 辅助：卡片进度文案
function M15text(w) {
  const el = w.document.querySelector('.pl-card .pl-sub');
  return el ? el.textContent : '';
}

function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const y = new Date().getFullYear();

  cur = 'O1 拆分生成阶段视图（不建子目标）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'gy', title: '读 50 本书', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active', log: [] }] }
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
    m.querySelector('[data-x=gen]').click();
    await waitFor(function () {
      return m.querySelectorAll('[data-st-title]').length === 4 ? true : null;
    }, { label: '应生成 4 个季度行' });
    m.querySelector('[data-x=create]').click();
    await waitNoModal(doc);
    const db = w.Storage.getDB();
    const stages = w.Models.planStages(db, 'gy');
    assert(stages.length === 4, '应生成 4 个阶段视图，实为 ' + stages.length);
    assert(db.plans.goals.length === 1, '不建子目标，goals 应仍为 1，实为 ' + db.plans.goals.length);
    const keys = stages.map(function (s) { return s.periodKey; }).sort();
    assert(keys.join(',') === [y + '-Q1', y + '-Q2', y + '-Q3', y + '-Q4'].join(','), '季键应正确，实为 ' + keys.join(','));
    const sum = stages.reduce(function (a, s) { return a + (Number(s.target) || 0); }, 0);
    assert(sum === 50, '计划值均分合计应 50，实为 ' + sum);
    console.log('PASS O1. ' + cur);
  }

  cur = 'O2 防重复拆分（已拆期次跳过）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 40, unit: '本', current: 0, status: 'active', log: [] }],
        stages: [{ id: 's1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 10, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('[data-plan-edit="gy"]') ? true : null; });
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
    m.querySelector('[data-x=gen]').click();
    await waitFor(function () {
      return m.querySelectorAll('[data-st-title]').length === 3 ? true : null;
    }, { label: '应只生成缺的 3 季（Q1 已拆跳过），实为 ' + m.querySelectorAll('[data-st-title]').length });
    const rows = Array.from(m.querySelectorAll('[data-st-title]')).map(function (r) { return r.getAttribute('data-st-title'); });
    assert(rows.indexOf(y + '-Q1') < 0, 'Q1 不应重复生成');
    m.querySelector('[data-x=create]').click();
    await waitNoModal(doc);
    const stages = w.Models.planStages(w.Storage.getDB(), 'gy');
    assert(stages.length === 4, '合计应 4 个阶段（1 旧 + 3 新），实为 ' + stages.length);
    // v1.3.1 试用修正：全拆完后空态=状态语「全部期次已拆分」，生成点击反馈走轻提示
    doc.querySelector('[data-plan-edit="gy"]').click();
    const em2 = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-split-btn') ? mm : null;
    }, { label: '编辑弹窗未再开' });
    em2.querySelector('#pl-split-btn').click();
    const m2 = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#st-rows') ? mm : null;
    }, { label: '阶段弹窗未再开' });
    assert(!m2.querySelector('[data-st-title]'), '全拆完不应再有生成行');
    assert(m2.querySelector('#st-rows').textContent.indexOf('全部期次已拆分') >= 0, '空态应显状态语「全部期次已拆分」');
    m2.querySelector('[data-x=gen]').click();
    await sleep(150);
    assert(doc.body.textContent.indexOf('该档期次已全部拆分（不重复拆解）') >= 0, '生成点击应出轻提示');
    assert(!m2.querySelector('[data-st-title]'), '轻提示后仍不应有生成行');
    console.log('PASS O2. ' + cur);
  }

  cur = 'O3 一键取消拆分（内容不动）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 10, status: 'active',
          log: [{ t: '2026-05-02T10:00:00', value: 5, note: '读5本', auto: false }] }],
        stages: [
          { id: 's1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q2', title: '', target: 6, createdAt: 1, updatedAt: 1 },
          { id: 's2', goalId: 'gy', period: 'quarter', periodKey: y + '-Q3', title: '', target: 6, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.cancelStages('gy');
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = S.getDB();
    assert(db.plans.stages.length === 0, '阶段应全删，实为 ' + db.plans.stages.length);
    const gy = db.plans.goals[0];
    assert(gy.current === 10, '当前值不动，实为 ' + gy.current);
    assert(gy.log.length === 1 && gy.log[0].value === 5, '轨迹不动');
    assert(gy.target === 24, '目标值不动');
    console.log('PASS O3. ' + cur);
  }

  cur = 'O4 移除单阶段：只删视图（怪合并拔除）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 7, status: 'active',
          log: [{ t: '2026-05-02T10:00:00', value: 5, note: '', auto: false }] }],
        stages: [{ id: 's1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q2', title: '', target: 6, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.removeStage('s1');
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = S.getDB();
    assert(db.plans.stages.length === 0, '阶段应删');
    const gy = db.plans.goals[0];
    assert(gy.current === 7, '母目标 current 不变（不折不缩水），实为 ' + gy.current);
    assert(gy.target === 24, '母目标 target 不变，实为 ' + gy.target);
    assert(gy.log.length === 1, '轨迹不变');
    console.log('PASS O4. ' + cur);
  }

  cur = 'O5 旧模型迁移无损（显示合计不变）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 999, unit: '本', current: 3, status: 'active', log: [] },
        { id: 'gq', parentId: 'gy', title: 'Q1', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 6, unit: '本', current: 5, status: 'active', log: [] }
      ] }
    } });
    await waitMain(w);
    const w2 = w.Storage;
    await w2.reconcilePlans();
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = w2.getDB();
    assert(db.plans.goals.length === 1, '后代转阶段后 goals 应 1 条，实为 ' + db.plans.goals.length);
    const gy = db.plans.goals[0];
    assert(gy.current === 8, '母 current=3+5 折入，实为 ' + gy.current);
    assert(gy.target === 6, '母 target=Σ直系阶段，实为 ' + gy.target);
    const stages = w.Models.planStages(db, 'gy');
    assert(stages.length === 1 && stages[0].id === 'gq', 'gq 应转为阶段视图');
    // 窗口观察=旧派生（含合成并入条目）
    const sp = w.Models.planStageProgress(db, gy, stages[0]);
    assert(sp.actual === 5, 'Q1 窗口观察应 5，实为 ' + sp.actual);
    console.log('PASS O5. ' + cur);
  }

  cur = 'O6 打卡↔轨迹配对（打卡记、撤销删）';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: {} },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 5, unit: '次', current: 0, status: 'active', log: [] }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    const t = w.Utils.todayStr();
    await S.toggleHabit('h', t); // 打卡
    await waitFor(function () { return S.getDB().plans.goals[0].log.length === 1 ? true : null; }, { label: '打卡未记轨迹' });
    let g = S.getDB().plans.goals[0];
    assert(g.log[0].auto === true && g.log[0].d === t, '应记自动轨迹且带配对日期，实为 ' + JSON.stringify(g.log[0]));
    await S.toggleHabit('h', t); // 撤销
    await waitFor(function () { return S.getDB().plans.goals[0].log.length === 0 ? true : null; }, { label: '撤销未删轨迹' });
    g = S.getDB().plans.goals[0];
    assert(w.Models.planProgress(S.getDB(), g).current === 0, '派生应回落 0');
    console.log('PASS O6. ' + cur);
  }

  cur = 'O7 计次改量→轨迹重写；清零→删';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'hc', name: '喝水', type: 'count', max: 5 }], log: {} },
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'hc', target: 10, unit: '杯', current: 0, status: 'active', log: [] }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    const t = w.Utils.todayStr();
    await S.setHabitCount('hc', t, 3);
    await waitFor(function () { return S.getDB().plans.goals[0].log.length === 1 ? true : null; }, { label: '计次未记' });
    assert(S.getDB().plans.goals[0].log[0].value === 3, '轨迹值=当日净量 3，实为 ' + S.getDB().plans.goals[0].log[0].value);
    await S.setHabitCount('hc', t, 5);
    await waitFor(function () { return S.getDB().plans.goals[0].log.length === 1 && S.getDB().plans.goals[0].log[0].value === 5 ? true : null; }, { label: '改量未重写' });
    await S.setHabitCount('hc', t, 0);
    await waitFor(function () { return S.getDB().plans.goals[0].log.length === 0 ? true : null; }, { label: '清零未删轨迹' });
    console.log('PASS O7. ' + cur);
  }

  cur = 'O8 删习惯→配对轨迹删、总量折入基值不掉';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: { '2026-06-10': true, '2026-06-11': true } } },
      plans: { goals: [{ id: 'g', title: 'x', period: 'year', periodKey: '2026', mode: 'checkin', habitId: 'h', target: 100, unit: '次', current: 5, status: 'active',
        log: [
          { t: '2026-06-10T08:00:00', value: 1, note: '打卡', auto: true, d: '2026-06-10' },
          { t: '2026-06-11T08:00:00', value: 1, note: '打卡', auto: true, d: '2026-06-11' }
        ] }] }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    const before = M.planProgress(S.getDB(), S.getDB().plans.goals[0]).current; // 5+2=7
    assert(before === 7, '删前派生应 7，实为 ' + before);
    await S.removeHabitDef('h');
    await waitFor(function () { return (S.getDB().habits.defs || []).length === 0 ? true : null; }, { label: '习惯未删' });
    const g = S.getDB().plans.goals[0];
    assert(g.log.length === 0, '配对轨迹应一并删，实为 ' + JSON.stringify(g.log));
    const after = M.planProgress(S.getDB(), g).current;
    assert(after === 7, '总量折入基值不掉，实为 ' + after);
    console.log('PASS O8. ' + cur);
  }

  cur = 'O9 阶段窗口观察（含合成并入条目）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: '2026', mode: 'manual', target: 24, unit: '本', current: 12, status: 'active',
          log: [
            { t: '2026-05-02T10:00:00', value: 5, note: '', auto: false },
            { t: '2026-08-02T10:00:00', value: 4, note: '', auto: false }
          ] }],
        stages: [
          { id: 'sq2', goalId: 'gy', period: 'quarter', periodKey: '2026-Q2', title: '', target: 6, createdAt: 1, updatedAt: 1 },
          { id: 'sq3', goalId: 'gy', period: 'quarter', periodKey: '2026-Q3', title: '', target: 6, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    const M = w.Models, db = w.Storage.getDB();
    const gy = db.plans.goals[0];
    assert(M.planStageProgress(db, gy, db.plans.stages[0]).actual === 5, 'Q2 窗口=5');
    assert(M.planStageProgress(db, gy, db.plans.stages[1]).actual === 4, 'Q3 窗口=4');
    console.log('PASS O9. ' + cur);
  }

  cur = 'O10 排序：按进度 / 按名称';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [
          { id: 'ga', title: '乙目标', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 20, status: 'active' },
          { id: 'gb', title: '甲目标', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 80, status: 'active' }
        ]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-sort') ? true : null; }, { label: '排序下拉未渲染' });
    // 按进度
    const sel = doc.querySelector('#pl-sort');
    sel.value = 'pct';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () {
      const cards = doc.querySelectorAll('.pl-card');
      return cards.length === 2 && cards[0].querySelector('.pl-title').textContent === '甲目标' ? true : null;
    }, { label: '按进度排序错误' });
    // 按名称
    sel.value = 'name';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () {
      const cards = doc.querySelectorAll('.pl-card');
      return cards.length === 2 && cards[0].querySelector('.pl-title').textContent === '甲目标' ? true : null;
    }, { label: '按名称排序错误（甲在前）' });
    console.log('PASS O10. ' + cur);
  }

  cur = 'O11 上级徽章=图标钮（回到母目标）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '母目标', period: 'year', periodKey: String(y), mode: 'manual', target: 10, unit: '本', current: 1, status: 'active', log: [] }],
        stages: [{ id: 's1', goalId: 'gy', period: 'month', periodKey: monthKey(), title: '子窗口', target: 3, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-stage="s1"]') ? true : null; }, { label: '阶段卡未渲染' });
    const up = doc.querySelector('[data-stage="s1"] .pl-up-ic');
    assert(!!up, '应有上级图标钮');
    assert(up.querySelector('svg'), '图标钮内应为 svg 图标');
    assert(up.getAttribute('data-plan-goto') === 'gy', '点击应跳母目标');
    assert(up.getAttribute('title').indexOf('母目标') >= 0, '悬停应见母目标名');
    console.log('PASS O11. ' + cur);
  }

  cur = 'O12 挂接已有目标=内容并入+转阶段+删原目标';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [
          { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 2, status: 'active', log: [] },
          { id: 'gq', title: '季度冲刺', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 6, unit: '本', current: 4, status: 'active',
            log: [{ t: y + '-02-01T10:00:00', value: 2, note: '', auto: false }] }
        ]
      }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    await S.attachAsStage('gy', 'gq');
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = S.getDB();
    assert(db.plans.goals.length === 1, '原目标应删，goals=1，实为 ' + db.plans.goals.length);
    const gy = db.plans.goals[0];
    assert(gy.current === 6, '母 current=2+4 并入，实为 ' + gy.current);
    const stages = M.planStages(db, 'gy');
    assert(stages.length === 1 && stages[0].id === 'gq', 'gq 转为阶段视图');
    const sp = M.planStageProgress(db, gy, stages[0]);
    assert(sp.actual === 4, '挂接窗口观察=旧值 4，实为 ' + sp.actual);
    console.log('PASS O12. ' + cur);
  }

  cur = 'O13 归属窗：中间层基数合成条目不被更细窗口误吞';
  {
    // 真实数据形状：年→Q4→12月。迁移后 Q4 自身基数合成条目落在 12-31，
    // 若无 w 归属窗标记会被 12月窗口误吞（12月显 6≠旧值 2）。
    const w = makeWindow({ data: {
      plans: {
        goals: [
          { id: 'gy', title: '年', period: 'year', periodKey: '2026', mode: 'manual', target: 8, unit: '次', current: 0, status: 'active', log: [], createdAt: 1, updatedAt: 1 },
          { id: 'q4', parentId: 'gy', title: 'Q4', period: 'quarter', periodKey: '2026-Q4', mode: 'manual', target: 6, unit: '次', current: 4, status: 'active', log: [], createdAt: 1, updatedAt: 1 },
          { id: 'm12', parentId: 'q4', title: '12月', period: 'month', periodKey: '2026-12', mode: 'manual', target: 2, unit: '次', current: 2, status: 'active',
            log: [{ t: '2026-12-05T10:00:00', value: 2, note: '', auto: false }], createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    await waitFor(function () {
      return w.Storage.getDB().plans.stages.length >= 2 ? true : null;
    }, { label: '迁移未生成阶段视图' });
    const M = w.Models, db = w.Storage.getDB();
    assert(db.plans.goals.length === 1, '迁移后仅剩母目标');
    const gy = db.plans.goals[0];
    const sQ4 = db.plans.stages.filter(function (s) { return s.periodKey === '2026-Q4'; })[0];
    const sM12 = db.plans.stages.filter(function (s) { return s.periodKey === '2026-12'; })[0];
    assert(M.planStageProgress(db, gy, sM12).actual === 2, '12月窗应 2（Q4 基数不误吞），实为 ' + M.planStageProgress(db, gy, sM12).actual);
    assert(M.planStageProgress(db, gy, sQ4).actual === 6, 'Q4 窗应 6（自身4+12月2），实为 ' + M.planStageProgress(db, gy, sQ4).actual);
    assert(gy.current === 6, '母折入 4+2=6，实为 ' + gy.current);
    console.log('PASS O13. ' + cur);
  }

  cur = 'O14 v1.3.2 嵌套拆分：拆月自动归季 + 层级收纳 + 级联/限层删除';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 12, unit: '本', current: 0, status: 'active', log: [] }],
        stages: [
          { id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: 'Q1', target: 3, createdAt: 1, updatedAt: 1 },
          { id: 'q2', goalId: 'gy', period: 'quarter', periodKey: y + '-Q2', title: 'Q2', target: 3, createdAt: 1, updatedAt: 1 },
          { id: 'q3', goalId: 'gy', period: 'quarter', periodKey: y + '-Q3', title: 'Q3', target: 3, createdAt: 1, updatedAt: 1 },
          { id: 'q4', goalId: 'gy', period: 'quarter', periodKey: y + '-Q4', title: 'Q4', target: 3, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('[data-plan-edit="gy"]') ? true : null; }, { label: '年卡未渲染' });
    await waitFor(function () {
      return doc.querySelectorAll('.pl-card [data-st-jump]').length === 4 ? true : null;
    }, { label: '母卡顶层 chips 应 4' });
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
    // v1.3.2 多维拆分控件：勾选「月度」层级（关掉默认的季度）
    const lvQ = m.querySelector('[data-st-level="quarter"]');
    if (lvQ && lvQ.checked) { lvQ.checked = false; }
    const lvM = m.querySelector('[data-st-level="month"]');
    if (!lvM) throw new Error('缺月度层级勾选框');
    lvM.checked = true;
    lvM.dispatchEvent(new w.Event('change', { bubbles: true }));
    m.querySelector('[data-x=gen]').click();
    await waitFor(function () {
      return m.querySelectorAll('[data-st-title]').length === 12 ? true : null;
    }, { label: '应生成 12 个月窗' });
    m.querySelector('[data-x=create]').click();
    await waitNoModal(doc);
    const stages = w.Storage.getDB().plans.stages;
    assert(stages.length === 16, '合计 16 个阶段（4 季 + 12 月），实为 ' + stages.length);
    const byKey = {};
    stages.forEach(function (s) { byKey[s.periodKey] = s; });
    ['01', '02', '03'].forEach(function (mm) {
      assert(byKey[y + '-' + mm] && byKey[y + '-' + mm].parentStageId === 'q1', '第' + mm + '月应归 q1');
    });
    ['04', '05', '06'].forEach(function (mm) {
      assert(byKey[y + '-' + mm] && byKey[y + '-' + mm].parentStageId === 'q2', '第' + mm + '月应归 q2');
    });
    ['07', '08', '09'].forEach(function (mm) {
      assert(byKey[y + '-' + mm] && byKey[y + '-' + mm].parentStageId === 'q3', '第' + mm + '月应归 q3');
    });
    await waitFor(function () {
      return doc.querySelectorAll('.pl-card [data-st-jump]').length === 4 ? true : null;
    }, { label: '拆月后母卡仍应只显 4 顶层 chips' });
    doc.querySelector('[data-st-jump="q1"]').click();
    await waitFor(function () {
      const card = doc.querySelector('[data-stage="q1"]');
      return card && card.querySelectorAll('[data-st-jump]').length === 3 ? true : null;
    }, { label: 'q1 阶段卡应显 3 个子月 chips' });
    await w.Storage.removeStage('q1');
    await new Promise(function (r) { setTimeout(r, 300); });
    const s2 = w.Storage.getDB().plans.stages;
    assert(s2.length === 12, '级联移除 q1 应带走 3 子月（16-4=12），实为 ' + s2.length);
    assert(!s2.some(function (x) { return x.parentStageId === 'q1'; }), 'q1 子阶段不应残留');
    await w.Storage.cancelStages('gy', 'q2');
    await new Promise(function (r) { setTimeout(r, 300); });
    const s3 = w.Storage.getDB().plans.stages;
    assert(s3.length === 9, '限层取消应只删 q2 的 3 个子月（12-3=9），实为 ' + s3.length);
    assert(s3.some(function (x) { return x.id === 'q2'; }), 'q2 本身应保留');
    assert(!s3.some(function (x) { return x.parentStageId === 'q2'; }), 'q2 子阶段应清空');
    console.log('PASS O14. ' + cur);
  }

  cur = 'O15 v1.3.2 逐项打卡：勾选派生进度/划掉、全勾自动完成、取消回退';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gc', title: '清单目标', period: 'month', periodKey: monthKey(), mode: 'checklist', progress: 0, target: 0, unit: '', current: 0, status: 'active', log: [],
          items: [{ id: 'i1', text: '读完第一章', done: false }, { id: 'i2', text: '写读书笔记', done: false }] }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-item-toggle="i1"]') ? true : null; }, { label: '清单项未外显' });
    assert(doc.querySelectorAll('.pl-item').length === 2, '卡片应外显 2 个清单项');
    assert(doc.querySelector('[data-item-toggle="i1"]').textContent.indexOf('读完第一章') >= 0, '清单项应显文本');
    doc.querySelector('[data-item-toggle="i1"]').click();
    await waitFor(function () {
      return doc.querySelector('[data-item-toggle="i1"]').classList.contains('done') ? true : null;
    }, { label: '勾选后应带 done（划掉）' });
    assert(M15text(w).indexOf('1/2') >= 0, '进度应派生 1/2 项，实为 ' + M15text(w));
    assert(w.Storage.getDB().plans.goals[0].status === 'active', '未全勾不完成');
    doc.querySelector('[data-item-toggle="i2"]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].status === 'done' ? true : null;
    }, { label: '全勾应自动完成' });
    assert(w.Storage.getDB().plans.goals[0].doneAt > 0, '自动完成应带 doneAt 标记');
    await waitFor(function () {
      return M15text(w).indexOf('2/2') >= 0 ? true : null;
    }, { label: '进度应派生 2/2 项，实为 ' + M15text(w) });
    doc.querySelector('[data-item-toggle="i1"]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].status === 'active' ? true : null;
    }, { label: '取消勾选应撤销自动完成' });
    assert(w.Storage.getDB().plans.goals[0].doneAt === 0, '回退应清 doneAt');
    console.log('PASS O15. ' + cur);
  }

  cur = 'O16 v1.3.2 打卡单位自定义（卡片文案跟单位走）';
  {
    const w = makeWindow({ data: {
      habits: { defs: [{ id: 'h', name: '运动', type: 'check' }], log: { h: {} } },
      plans: {
        goals: [{ id: 'gu', title: '打卡目标', period: 'month', periodKey: monthKey(), mode: 'checkin', habitId: 'h', target: 15, unit: '个', current: 0, status: 'active', log: [] }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    const today = new Date();
    const tStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    await w.Storage.toggleHabit('h', tStr);
    await new Promise(function (r) { setTimeout(r, 300); });
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    const sub = doc.querySelector('.pl-card .pl-sub');
    assert(sub && sub.textContent.indexOf('1/15 个') >= 0, '打卡进度应按自定义单位显示 1/15 个，实为 ' + (sub && sub.textContent));
    console.log('PASS O16. ' + cur);
  }

  cur = 'O17 v1.3.2 persist 不丢 stages（P0 回归锁）';
  {
    const saved = {};
    const w = makeWindow({ saved: saved, data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 12, unit: '本', current: 1, status: 'active', log: [] }],
        stages: [{ id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: 'Q1', target: 3, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.savePlan(Object.assign({}, S.getDB().plans.goals[0], { current: 2, updatedAt: Date.now() }));
    await new Promise(function (r) { setTimeout(r, 300); });
    assert(saved.plans, '应有 plans 落盘载荷');
    assert(Array.isArray(saved.plans.stages) && saved.plans.stages.length === 1, 'persist 载荷必须带 stages，实为 ' + JSON.stringify(saved.plans.stages));
    assert(saved.plans.stages[0].id === 'q1', 'stages 内容应完整');
    await S.saveStage({ id: 'q2', goalId: 'gy', period: 'quarter', periodKey: y + '-Q2', title: 'Q2', target: 3, createdAt: 1, updatedAt: 1 });
    await S.savePlan(Object.assign({}, S.getDB().plans.goals[0], { current: 3, updatedAt: Date.now() }));
    await new Promise(function (r) { setTimeout(r, 300); });
    assert(saved.plans.stages.length === 2, 'saveStage 后 persist 仍应带全部 stages，实为 ' + saved.plans.stages.length);
    console.log('PASS O17. ' + cur);
  }

  cur = 'O18 v1.3.2 多维拆分（季+月一次拆自动归级）+ 阶段卡徽章瘦身';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 12, unit: '本', current: 0, status: 'active', log: [], catId: '' }],
        cats: [{ id: 'c1', name: '工作' }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('[data-plan-edit="gy"]') ? true : null; }, { label: '年卡未渲染' });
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
    // 多选：季度 + 月度一次生成
    const lvQ = m.querySelector('[data-st-level="quarter"]');
    const lvM = m.querySelector('[data-st-level="month"]');
    if (!lvQ.checked) lvQ.checked = true;
    lvM.checked = true;
    m.querySelector('#st-levels').dispatchEvent(new w.Event('change', { bubbles: true }));
    m.querySelector('[data-x=gen]').click();
    await waitFor(function () {
      return m.querySelectorAll('[data-st-title]').length === 16 ? true : null;
    }, { label: '季+月应生成 4+12=16 行，实为 ' + m.querySelectorAll('[data-st-title]').length });
    m.querySelector('[data-x=create]').click();
    await waitNoModal(doc);
    const stages = w.Storage.getDB().plans.stages;
    assert(stages.length === 16, '应创建 16 个阶段，实为 ' + stages.length);
    const byKey = {};
    stages.forEach(function (s) { byKey[s.periodKey] = s; });
    ['2027-Q1', '2027-Q2', '2027-Q3', '2027-Q4'].forEach(function (k) {
      assert(byKey[k] && !byKey[k].parentStageId, k + ' 应为顶层');
    });
    for (let mm = 1; mm <= 12; mm++) {
      const k = y + '-' + String(mm).padStart(2, '0');
      const qid = 'q-nope';
      const want = byKey[y + '-Q' + Math.ceil(mm / 3)];
      assert(byKey[k] && want && byKey[k].parentStageId === want.id, k + ' 应归 ' + want.periodKey + '，实为 ' + (byKey[k] && byKey[k].parentStageId));
    }
    // 阶段卡徽章瘦身：无分类徽章、无期次短标签（标题已含期次）
    doc.querySelector('[data-st-jump="' + byKey[y + '-Q1'].id + '"]').click();
    await waitFor(function () { return doc.querySelector('[data-stage="' + byKey[y + '-Q1'].id + '"]') ? true : null; }, { label: '季卡未渲染' });
    const cardEl = doc.querySelector('[data-stage="' + byKey[y + '-Q1'].id + '"]');
    const tagsHTML = cardEl.querySelector('.pl-tags').innerHTML;
    assert(tagsHTML.indexOf('工作') < 0, '阶段卡 tags 行不应显分类徽章');
    assert(tagsHTML.indexOf('<span') < 0, '阶段卡 tags 行不应有期次徽章（只留回母目标图标钮）');
    console.log('PASS O18. ' + cur);
  }

  cur = 'O19 v1.3.2 试用修正：清单目标不挂接 + 模式互转不丢清单';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [
          { id: 'gn', title: '普通目标', period: 'month', periodKey: monthKey(), mode: 'manual', target: 10, unit: '本', current: 0, status: 'active', log: [] },
          { id: 'gl', title: '清单目标', period: 'month', periodKey: monthKey(), mode: 'checklist', target: 0, unit: '', current: 0, status: 'active', log: [],
            items: [{ id: 'x1', text: '甲', done: false }, { id: 'x2', text: '乙', done: true }] }
        ],
        stages: []
      }
    } });
    await waitMain(w);
    const S = w.Storage, doc = w.document;
    // A) storage 守卫：挂接清单目标被拒
    let rejected = false;
    try { await S.attachAsStage('gn', 'gl'); } catch (e) { rejected = /逐项打卡/.test(String(e && e.message || e)); }
    assert(rejected, '挂接清单目标应被拒绝');
    assert(S.getDB().plans.goals.length === 2, '被拒后目标应原样保留');
    // B) 挂接候选排除清单目标
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-edit="gn"]').click();
    const em = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-split-btn') ? mm : null;
    }, { label: '编辑弹窗未开' });
    em.querySelector('#pl-split-btn').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#st-rows') ? mm : null;
    }, { label: '阶段弹窗未开' });
    assert(!m.querySelector('[data-st-cand="gl"]'), '清单目标不应出现在挂接候选');
    m.querySelector('[data-x=c]').click();
    await waitNoModal(doc);
    // C) 模式互转不丢清单：checklist→manual→checklist
    doc.querySelector('[data-plan-edit="gl"]').click();
    const em2 = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-mode') ? mm : null;
    }, { label: '清单目标编辑器未开' });
    const ms = em2.querySelector('#pl-mode');
    ms.value = 'manual';
    ms.dispatchEvent(new w.Event('change', { bubbles: true }));
    const tv = em2.querySelector('#pl-target');
    if (tv) tv.value = '5';
    em2.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    let g = S.getDB().plans.goals.find(function (x) { return x.id === 'gl'; });
    assert(g.mode === 'manual' && g.items.length === 2, '切 manual 保存后清单应保留，实为 ' + JSON.stringify(g.items));
    doc.querySelector('[data-plan-edit="gl"]').click();
    const em3 = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-mode') ? mm : null;
    }, { label: '编辑器未再开' });
    const ms2 = em3.querySelector('#pl-mode');
    ms2.value = 'checklist';
    ms2.dispatchEvent(new w.Event('change', { bubbles: true }));
    em3.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    g = S.getDB().plans.goals.find(function (x) { return x.id === 'gl'; });
    assert(g.mode === 'checklist' && g.items.length === 2 && g.items[1].done === true, '切回 checklist 清单应原样（含勾态），实为 ' + JSON.stringify(g.items));
    console.log('PASS O19. ' + cur);
  }

  console.log('========== v150-obs-model：19 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
