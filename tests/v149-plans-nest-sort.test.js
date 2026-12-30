/* v149-plans-nest-sort.test.js — v1.3.0 六期：自动嵌套 / 中文标签 / 类别排序
   N1  季+月混挂年下 → 月自动挂进所属季（全链同步：月→季→年）
   N2  periodShort 全中文（2季度/第22周/29日）
   N3  详情弹窗无说明备注 + 创建时间为 YYYY-MM-DD HH:MM
   N4  类别排序上下移（顺序=分组顺序=下拉顺序）
   N5  挂接也触发嵌套（月挂到有季的年下 → 进所属季）
   N6  孙级轨迹合并：年→季→月三层，月轨迹进年详情（标注来源） */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, assert } = require('./helpers/harness');

let cur = '';

function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const y = new Date().getFullYear();

  cur = 'N1 季+月混挂 → 月进季，全链同步';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 100, unit: '本', current: 0, status: 'active' },
        { id: 'q1', parentId: 'gy', title: '季1', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 25, unit: '本', current: 0, status: 'active' },
        { id: 'm1', parentId: 'gy', title: '月1', period: 'month', periodKey: y + '-01', mode: 'manual', target: 8, unit: '本', current: 5, status: 'active' }
      ] }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    w.App.go('plans'); // 触发 reconcile 自愈嵌套
    await waitFor(function () {
      return S.getDB().plans.goals.filter(function (g) { return g.id === 'm1'; })[0].parentId === 'q1' ? true : null;
    }, { label: '月未自动挂进季' });
    // 更新月进度 → 季 + 年 同步
    const m1 = S.getDB().plans.goals.filter(function (g) { return g.id === 'm1'; })[0];
    await S.savePlan(Object.assign({}, m1, { current: 8 }), { value: 3, note: '', auto: false });
    const db = S.getDB();
    const q1 = db.plans.goals.filter(function (g) { return g.id === 'q1'; })[0];
    const gy = db.plans.goals.filter(function (g) { return g.id === 'gy'; })[0];
    assert(M.planProgress(db, q1).current === 8, '季应同步 8，实为 ' + M.planProgress(db, q1).current);
    assert(M.planProgress(db, gy).current === 8, '年应同步 8（不双计），实为 ' + M.planProgress(db, gy).current);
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

  cur = 'N5 挂接触发嵌套（月挂进有季的年下）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 100, unit: '本', current: 0, status: 'active' },
        { id: 'q3', parentId: 'gy', title: '季3', period: 'quarter', periodKey: y + '-Q3', mode: 'manual', target: 25, unit: '本', current: 0, status: 'active' },
        { id: 'm9', title: '月9', period: 'month', periodKey: y + '-09', mode: 'manual', target: 8, unit: '本', current: 2, status: 'active' }
      ] }
    } });
    await waitMain(w);
    const S = w.Storage;
    await S.attachStage('gy', 'm9'); // 挂到年下
    const m9 = S.getDB().plans.goals.filter(function (g) { return g.id === 'm9'; })[0];
    assert(m9.parentId === 'q3', '月应自动嵌进所属季（Q3），实为 ' + m9.parentId);
    console.log('PASS N5. ' + cur);
  }

  cur = 'N6 孙级轨迹合并（月轨迹进年详情）';
  {
    const mk = monthKey(); // 当前月（视图渲染需命中当前期次键）
    const qk = y + '-Q' + (Math.floor(new Date().getMonth() / 3) + 1);
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '年', period: 'year', periodKey: String(y), mode: 'manual', target: 100, unit: '本', current: 0, status: 'active', log: [] },
        { id: 'q2', parentId: 'gy', title: '季', period: 'quarter', periodKey: qk, mode: 'manual', target: 25, unit: '本', current: 0, status: 'active', log: [] },
        { id: 'm5', parentId: 'q2', title: '月', period: 'month', periodKey: mk, mode: 'manual', target: 8, unit: '本', current: 5, status: 'active',
          log: [{ t: mk + '-02T10:00:00', value: 5, note: '读5本', auto: false }] }
      ] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click(); // 切年签看年目标
    await waitFor(function () {
      return doc.querySelector('[data-plan-edit="gy"]') ? true : null;
    }, { label: '年卡片未渲染' });
    doc.querySelector('[data-plan-edit="gy"]').closest('.pl-card').querySelector('.pl-title').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#lg-list') ? mm : null;
    }, { label: '详情弹窗未开' });
    const txt = m.querySelector('#lg-list').textContent;
    assert(txt.indexOf('读5本') >= 0, '月（孙级）轨迹应合并进年详情，实为 ' + txt.slice(0, 80));
    assert(txt.indexOf('月') >= 0, '应标注来源目标名（月）');
    console.log('PASS N6. ' + cur);
  }

  console.log('========== v149-plans-nest-sort：6 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
