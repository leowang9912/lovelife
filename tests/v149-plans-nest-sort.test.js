/* v149-plans-nest-sort.test.js — v1.3.0 六期：自动嵌套 / 中文标签 / 类别排序
   N1  季+月窗口共存 → 更新月窗口全链同步（v1.3.1 观察视图）
   N2  periodShort 全中文（2季度/第22周/29日）
   N3  详情弹窗无说明备注 + 创建时间为 YYYY-MM-DD HH:MM
   N4  类别排序上下移（顺序=分组顺序=下拉顺序）
   N5  挂接月目标 → 转观察窗口（v1.3.1）
   N6  月窗口更新→年详情可见（v1.3.1） */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, assert } = require('./helpers/harness');

let cur = '';

function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const y = new Date().getFullYear();

  cur = 'N1 季+月阶段共存 → 更新月窗口，全链同步（内容在母目标）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 3, status: 'active', log: [] }],
        stages: [
          { id: 'sq4', goalId: 'gy', period: 'quarter', periodKey: y + '-Q4', title: '', target: 6, createdAt: 1, updatedAt: 1 },
          { id: 'sm12', goalId: 'gy', period: 'month', periodKey: y + '-12', title: '', target: 3, createdAt: 1, updatedAt: 1 }
        ]
      }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    // 更新 12 月窗口 +5 → 记母目标轨迹（时间在 12 月窗内）
    const gy0 = S.getDB().plans.goals[0];
    await S.savePlan(Object.assign({}, gy0, { current: gy0.current + 5 }), { t: y + '-12-15T10:00:00', value: 5, note: '月更', auto: false });
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = S.getDB();
    const gy = db.plans.goals[0];
    // 全链同步：母目标、季窗口、月窗口三处一致可见
    assert(M.planProgress(db, gy).current === 8, '母目标应 8，实为 ' + M.planProgress(db, gy).current);
    assert(M.planStageProgress(db, gy, db.plans.stages[0]).actual === 5, 'Q4 窗口应 5（全链同步），实为 ' + M.planStageProgress(db, gy, db.plans.stages[0]).actual);
    assert(M.planStageProgress(db, gy, db.plans.stages[1]).actual === 5, '12月 窗口应 5，实为 ' + M.planStageProgress(db, gy, db.plans.stages[1]).actual);
    console.log('PASS N1. ' + cur);
  }

  cur = 'N2 periodShort 全中文';
  {
    const w = makeWindow({});
    await waitMain(w);
    const U = w.Utils;
    assert(U.periodShort('quarter', '2026-Q2') === '2季度', '季短标签应 2季度，实为 ' + U.periodShort('quarter', '2026-Q2'));
    assert(U.periodShort('week', '2026-W22') === '第22周', '周短标签应 第22周，实为 ' + U.periodShort('week', '2026-W22'));
    assert(U.periodShort('day', '2026-06-29') === '29日', '日短标签应 29日，实为 ' + U.periodShort('day', '2026-06-29'));
    assert(U.periodShort('month', '2026-06') === '6月', '月短标签应 6月');
    assert(U.periodShort('year', '2026') === '2026年', '年短标签应 2026年');
    console.log('PASS N2. ' + cur);
  }

  cur = 'N3 详情无备注 + 创建时间格式';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 30, status: 'active',
        createdAt: 1767000000000, log: [{ t: '2026-06-01T08:00:00', value: 3, note: 'n', auto: false }] }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    doc.querySelector('.pl-card').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#lg-list') ? mm : null;
    }, { label: '详情弹窗未开' });
    assert(m.textContent.indexOf('轨迹只记') < 0, '无用备注应删除');
    const created = m.textContent;
    assert(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(created), '创建时间应 YYYY-MM-DD HH:MM 格式，实为 ' + created.slice(0, 60));
    assert(created.indexOf('Dec') < 0 && created.indexOf('Wed') < 0, '不得出现英文日期');
    console.log('PASS N3. ' + cur);
  }

  cur = 'N4 类别排序（上下移）';
  {
    const w = makeWindow({ data: {
      plans: {
        cats: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }, { id: 'c', name: '丙' }],
        goals: [
          { id: 'g1', title: '丙目标', catId: 'c', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 1, status: 'active' },
          { id: 'g2', title: '甲目标', catId: 'a', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 2, status: 'active' }
        ]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.movePlanCat('c', -1); // 丙上移
    await S.movePlanCat('c', -1); // 再上移
    const names = S.getDB().plans.cats.map(function (c) { return c.name; });
    assert(names.join(',') === '丙,甲,乙', '排序应 丙,甲,乙，实为 ' + names.join(','));
    // 卡片分组顺序跟随类别顺序
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelectorAll('.pl-group').length === 2 ? true : null; }, { label: '分组未渲染' });
    const labels = Array.from(doc.querySelectorAll('.pl-group')).map(function (gr) { return gr.firstElementChild.textContent; });
    assert(labels[0].indexOf('丙') >= 0 && labels[1].indexOf('甲') >= 0, '分组顺序应跟类别序，实为 ' + labels.join('|'));
    console.log('PASS N4. ' + cur);
  }

  cur = 'N5 挂接月目标 → 转观察窗口（有季共存，窗口独立）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [
          { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 0, status: 'active', log: [] },
          { id: 'm9', title: '月9', period: 'month', periodKey: y + '-09', mode: 'manual', target: 3, unit: '本', current: 2, status: 'active', log: [] }
        ],
        stages: [{ id: 'sq3', goalId: 'gy', period: 'quarter', periodKey: y + '-Q3', title: '', target: 6, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    await S.attachAsStage('gy', 'm9');
    await new Promise(function (r) { setTimeout(r, 300); });
    const db = S.getDB();
    assert(db.plans.goals.length === 1, '原目标删除（内容并入）');
    const gy = db.plans.goals[0];
    assert(M.planProgress(db, gy).current === 2, '母目标并入 2');
    const stages = M.planStages(db, 'gy');
    assert(stages.length === 2, '月+季两窗口共存，实为 ' + stages.length);
    const m9 = stages.filter(function (s) { return s.period === 'month'; })[0];
    assert(M.planStageProgress(db, gy, m9).actual === 2, '月窗口观察=2');
    const sq = stages.filter(function (s) { return s.period === 'quarter'; })[0];
    assert(M.planStageProgress(db, gy, sq).actual === 2, '季窗口观察=2（含月内容，不双计）');
    console.log('PASS N5. ' + cur);
  }

  cur = 'N6 月窗口更新 → 年详情可见（内容全在母目标）';
  {
    const mk = monthKey();
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 24, unit: '本', current: 0, status: 'active', log: [] }],
        stages: [{ id: 'sm', goalId: 'gy', period: 'month', periodKey: mk, title: '月', target: 3, createdAt: 1, updatedAt: 1 }]
      }
    } });
    await waitMain(w);
    const S = w.Storage;
    const gy0 = S.getDB().plans.goals[0];
    await S.savePlan(Object.assign({}, gy0, { current: 5 }), { t: mk + '-15T10:00:00', value: 5, note: '读5本', auto: false });
    await new Promise(function (r) { setTimeout(r, 300); });
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('[data-plan-edit="gy"]') ? true : null; }, { label: '年卡未渲染' });
    doc.querySelector('[data-plan-edit="gy"]').closest('.pl-card').querySelector('.pl-title').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#lg-list') ? mm : null;
    }, { label: '详情弹窗未开' });
    const txt = m.querySelector('#lg-list').textContent;
    assert(txt.indexOf('读5本') >= 0, '月窗口更新应记入母目标轨迹（年详情可见），实为 ' + txt.slice(0, 80));
    console.log('PASS N6. ' + cur);
  }

  console.log('========== v149-plans-nest-sort：6 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
