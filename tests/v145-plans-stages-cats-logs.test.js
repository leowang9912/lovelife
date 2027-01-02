/* v145-plans-stages-cats-logs.test.js — v1.3.0 增强：阶段拆分 / 计划类别 / 轨迹管理
   S1  年目标拆 4 季：生成观察视图（键/均分/不建子目标）——v1.3.1
   S2  阶段窗口观察（内容全在母目标）——v1.3.1
   S3  挂接并入（attachAsStage：内容并入+转阶段+删原）——v1.3.1
   S4  移除阶段不合并（怪合并拔除）——v1.3.1
   S5  删母目标：阶段视图随删——v1.3.1
   S6  旧子目标迁移折入后删（铁律不丢）——v1.3.1
   S7  防环：挂接自身被拒——v1.3.1
   S8  类别徽章 + 筛选 + 删除归「未分类」
   S9  类别自定义：添加/改名
   S10 轨迹隐藏：卡片不显示、查看全部可见可恢复
   S11 轨迹删除：目标进度数值不变
   S12 percent 型父目标汇总=子 pct 平均 */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const today = new Date();
  const y = today.getFullYear();

  cur = 'S1 年目标拆 4 季（生成观察视图/均分/不建子目标）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'gy', title: '读 50 本书', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    // 二期：阶段入口收进编辑器页脚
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
    // v1.3.1：拆分=观察视图，不建子目标
    assert(db.plans.goals.length === 1, '不建子目标，goals 应 1，实为 ' + db.plans.goals.length);
    const stages = w.Models.planStages(db, 'gy');
    assert(stages.length === 4, '应生成 4 个阶段视图，实为 ' + stages.length);
    const keys = stages.map(function (s) { return s.periodKey; }).sort();
    assert(keys.join(',') === [y + '-Q1', y + '-Q2', y + '-Q3', y + '-Q4'].join(','), '季键应正确，实为 ' + keys.join(','));
    const targets = stages.map(function (s) { return s.target; });
    assert(targets.reduce(function (a, b) { return a + b; }, 0) === 50, '计划值合计应 50，实为 ' + targets.join('+'));
    assert(targets.indexOf(12.5) < 0, '应整数均分不出现 12.5，实为 ' + targets.join(','));
    console.log('PASS S1. ' + cur);
  }

  cur = 'S2 阶段窗口观察（内容全在母目标）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 18, status: 'active',
          log: [
            { t: y + '-02-10T10:00:00', value: 10, note: '', auto: false },
            { t: y + '-05-10T10:00:00', value: 5, note: '', auto: false }
          ] }],
        stages: [
          { id: 's1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 13, createdAt: 1, updatedAt: 1 },
          { id: 's2', goalId: 'gy', period: 'quarter', periodKey: y + '-Q2', title: '', target: 13, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    const db = w.Storage.getDB();
    const gy = db.plans.goals[0];
    const p = w.Models.planProgress(db, gy);
    assert(p.current === 18, '母目标当前值=18，实为 ' + p.current);
    assert(w.Models.planStageProgress(db, gy, db.plans.stages[0]).actual === 10, 'Q1 窗口=10');
    assert(w.Models.planStageProgress(db, gy, db.plans.stages[1]).actual === 5, 'Q2 窗口=5');
    console.log('PASS S2. ' + cur);
  }

  cur = 'S3 低级计划挂接并入（attachAsStage）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active', log: [] },
        { id: 'gm', title: '已有月目标', period: 'month', periodKey: monthKey(), mode: 'manual', target: 10, unit: '本', current: 7, status: 'active', log: [] }
      ] }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.attachAsStage('gy', 'gm');
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = S.getDB();
    assert(db.plans.goals.length === 1, '原目标应删（内容并入），实为 ' + db.plans.goals.length);
    const p = w.Models.planProgress(db, db.plans.goals[0]);
    assert(p.current === 7, '母目标应并入 7，实为 ' + p.current);
    const stages = w.Models.planStages(db, 'gy');
    assert(stages.length === 1 && stages[0].id === 'gm', 'gm 应转为观察阶段');
    assert(w.Models.planStageProgress(db, db.plans.goals[0], stages[0]).actual === 7, '窗口观察应 7');
    console.log('PASS S3. ' + cur);
  }

  cur = 'S4 移除阶段不合并（怪合并拔除）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 12, status: 'active',
          log: [{ t: y + '-02-10T10:00:00', value: 10, note: '', auto: false }] }],
        stages: [{ id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 13, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.removeStage('q1');
    await new Promise(function (r) { setTimeout(r, 300); });
    const g = S.getDB().plans.goals[0];
    assert(g.current === 12, '母目标 current 不变（不折入不缩水），实为 ' + g.current);
    assert(g.target === 50, '母目标 target 不变，实为 ' + g.target);
    assert(S.getDB().plans.stages.length === 0, '阶段视图应删');
    console.log('PASS S4. ' + cur);
  }

  cur = 'S5 删母目标：阶段视图随删、内容随删（显式意图）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 8, status: 'active', log: [] }],
        stages: [{ id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 13, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.removePlan('gy');
    await new Promise(function (r) { setTimeout(r, 300); });
    assert(S.getDB().plans.goals.length === 0, '目标应删');
    assert(S.getDB().plans.stages.length === 0, '阶段视图应随删（先合并再删：内容本就在母目标）');
    console.log('PASS S5. ' + cur);
  }

  cur = 'S6 删母目标：旧子目标内容折入后删（迁移兼容，铁律不丢）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active', log: [] },
        { id: 'q1', parentId: 'gy', title: 'Q1', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 13, unit: '本', current: 8, status: 'active', log: [] },
        { id: 'q2', parentId: 'gy', title: 'Q2', period: 'quarter', periodKey: y + '-Q2', mode: 'manual', target: 13, unit: '本', current: 3, status: 'active', log: [] }
      ] }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    await S.reconcilePlans(); // 触发迁移
    await new Promise(function (r) { setTimeout(r, 300); });
    const g = S.getDB().plans.goals[0];
    assert(g.current === 11, '迁移后母 current=0+8+3=11，实为 ' + g.current);
    await S.removePlan('gy');
    await new Promise(function (r) { setTimeout(r, 300); });
    assert(S.getDB().plans.goals.length === 0 && S.getDB().plans.stages.length === 0, '应全部删除（显式意图）');
    console.log('PASS S6. ' + cur);
  }

  cur = 'S7 防环：挂接自身被拒';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active', log: [] }
      ] }
    } });
    await waitMain(w);
    const S = w.Storage;
    let rejected = false;
    await S.attachAsStage('gy', 'gy').catch(function () { rejected = true; });
    assert(rejected, '挂接自身应被拒');
    assert(S.getDB().plans.goals.length === 1, '数据不动');
    console.log('PASS S7. ' + cur);
  }

  cur = 'S8 类别徽章 + 筛选 + 删除归未分类';
  {
    const w = makeWindow({ data: {
      plans: {
        cats: [{ id: 'c_work', name: '工作' }, { id: 'c_fun', name: '娱乐' }],
        goals: [
          { id: 'g1', title: '工作目标', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 10, status: 'active' },
          { id: 'g2', title: '娱乐目标', catId: 'c_fun', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 20, status: 'active' }
        ]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelectorAll('.pl-card').length === 2 ? true : null; }, { label: '卡片未渲染' });
    assert(doc.body.textContent.indexOf('工作') >= 0 && doc.body.textContent.indexOf('娱乐') >= 0, '类别徽章应显示');
    // 筛选
    const sel = doc.querySelector('#pl-cat-filter');
    sel.value = 'c_work';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () {
      return doc.querySelectorAll('.pl-card').length === 1 &&
        doc.querySelector('.pl-card').textContent.indexOf('工作目标') >= 0 ? true : null;
    }, { label: '筛选后应只剩工作目标' });
    // 删类别 → 目标归未分类
    await w.Storage.removePlanCat('c_work');
    assert(w.Storage.getDB().plans.goals.filter(function (g) { return g.id === 'g1'; })[0].catId === '', '引用目标应归未分类');
    assert(w.Storage.getDB().plans.goals.length === 2, '目标不得丢（铁律）');
    console.log('PASS S8. ' + cur);
  }

  cur = 'S9 类别自定义：添加/改名';
  {
    const w = makeWindow({ data: { plans: { goals: [] } } });
    await waitMain(w);
    const S = w.Storage;
    const rec = await S.savePlanCat({ name: '副业' });
    assert(rec.id && rec.name === '副业', '应添加成功');
    await S.savePlanCat({ id: rec.id, name: '副业搞钱' });
    const c = S.getDB().plans.cats.filter(function (x) { return x.id === rec.id; })[0];
    assert(c && c.name === '副业搞钱', '应改名成功，实为 ' + (c && c.name));
    console.log('PASS S9. ' + cur);
  }

  cur = 'S10 轨迹隐藏：详情不显示、可展开恢复';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'manual', target: 10, unit: '本', current: 5, status: 'active',
        log: [
          { t: '2026-06-01T08:00:00', value: 1, note: '第一条', auto: false, hidden: false },
          { t: '2026-06-02T08:00:00', value: 5, note: '第二条', auto: false, hidden: true }
        ] }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    const card = doc.querySelector('.pl-card');
    // 五期：轨迹不外显卡片
    assert(card.textContent.indexOf('第一条') < 0 && card.textContent.indexOf('第二条') < 0, '卡片不应外显轨迹');
    // 点卡片开详情：hidden 条目默认不显示
    card.click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#lg-list') ? mm : null;
    }, { label: '详情弹窗未开' });
    assert(m.textContent.indexOf('第一条') >= 0, '可见条应显示');
    assert(m.textContent.indexOf('第二条') < 0, 'hidden 条目默认不显示');
    // 展开已隐藏 → 第二条出现（标注已隐藏）
    m.querySelector('#lg-show-hidden').click();
    await waitFor(function () {
      return m.textContent.indexOf('第二条') >= 0 ? true : null;
    }, { label: '展开已隐藏未生效' });
    assert(m.textContent.indexOf('已隐藏') >= 0, '展开后应标注已隐藏');
    // 恢复显示（复合键 目标id:原数组下标）
    m.querySelector('[data-lg-toggle="g:1"]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log[1].hidden === false ? true : null;
    }, { label: '恢复显示未生效' });
    assert(m.textContent.indexOf('第二条') >= 0, '恢复后详情应显示');
    console.log('PASS S10. ' + cur);
  }

  cur = 'S11 轨迹删除不动进度';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'manual', target: 10, unit: '本', current: 5, status: 'active',
        log: [
          { t: '2026-06-01T08:00:00', value: 1, note: 'a', auto: false },
          { t: '2026-06-02T08:00:00', value: 5, note: 'b', auto: false }
        ] }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    doc.querySelector('.pl-card').click(); // 五期：点卡片开详情（轨迹在详情里）
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#lg-list') ? mm : null;
    }, { label: '轨迹弹窗未开' });
    m.querySelector('[data-lg-del="g:0"]').click();
    const cf = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-act=yes]') ? mm : null;
    }, { label: '删除确认未出现' });
    cf.querySelector('[data-act=yes]').click();
    await waitFor(function () {
      return w.Storage.getDB().plans.goals[0].log.length === 1 ? true : null;
    }, { label: '删除未生效' });
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.current === 5 && g.target === 10, '进度数值不得被轨迹删除改动，实为 ' + g.current + '/' + g.target);
    console.log('PASS S11. ' + cur);
  }

  cur = 'S12 percent 型父目标汇总=子 pct 平均';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'percent', progress: 0, status: 'active' },
        { id: 'q1', title: 'Q1', parentId: 'gy', period: 'quarter', periodKey: y + '-Q1', mode: 'percent', progress: 60, status: 'active' },
        { id: 'q2', title: 'Q2', parentId: 'gy', period: 'quarter', periodKey: y + '-Q2', mode: 'percent', progress: 80, status: 'active' }
      ] }
    } });
    await waitMain(w);
    const p = w.Models.planProgress(w.Storage.getDB(), w.Storage.getDB().plans.goals[0]);
    assert(p.pct === 70, '父 pct 应=平均(60,80)=70，实为 ' + p.pct);
    console.log('PASS S12. ' + cur);
  }

  console.log('========== v145-plans-stages-cats-logs：12 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
