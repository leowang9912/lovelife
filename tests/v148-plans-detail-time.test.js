/* v148-plans-detail-time.test.js — v1.3.0 五期：详情弹窗 / 轨迹只记增加 / 时间编辑
   W1  更新进度可改时间（补录到指定时刻）
   W2  只记增加：减少/持平不入轨迹，增加记增量
   W3  新建目标不记轨迹（创建时间单独展示）
   W4  详情弹窗：卡片点击打开 + 操作按钮可用（删除/编辑）
   W5  编辑器轨迹区：头部不重叠 + 合并子轨迹显示 */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const y = new Date().getFullYear();

  cur = 'W1 更新进度可改时间（补录）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '读书', period: 'month', periodKey: monthKey(), mode: 'manual', target: 20, unit: '本', current: 2, status: 'active' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-prog="g"]') ? true : null; }, { label: '更新按钮未渲染' });
    doc.querySelector('[data-plan-prog="g"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pg-time') ? mm : null;
    }, { label: '更新弹窗未开（缺时间输入）' });
    m.querySelector('#pg-val').value = '5';
    m.querySelector('#pg-time').value = '2026-06-15T22:30';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.log.length === 1, '应记一条轨迹，实为 ' + g.log.length);
    assert(g.log[0].t.indexOf('2026-06-15T22:30') === 0, '轨迹时间应=设定值，实为 ' + g.log[0].t);
    assert(g.log[0].value === 3, '增量应 3（2→5），实为 ' + g.log[0].value);
    console.log('PASS W1. ' + cur);
  }

  cur = 'W2 只记增加（减少不入轨迹）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'manual', target: 20, unit: '本', current: 5, status: 'active',
        log: [{ t: '2026-06-01T08:00:00', value: 5, note: '旧', auto: false }] }] }
    } });
    await waitMain(w);
    const S = w.Storage;
    // 5 → 3（减少）：不入轨迹
    await S.savePlan(Object.assign({}, S.getDB().plans.goals[0], { current: 3 }), { value: -2, note: '改小', auto: false });
    // 直接 savePlan 传负增量会入轨迹——语义在调用方；用编辑器路径验（UI 层拦负增量）
    let g = S.getDB().plans.goals[0];
    assert(g.log.length === 1, '负增量调用方不应传入（此处置换语义仍 1 条），实为 ' + g.log.length);
    // UI 路径：编辑器把 3 → 2（减少）不记；2 → 8 记 +6
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-edit="g"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="g"]').click();
    let m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-current') ? mm : null;
    }, { label: '编辑弹窗未开' });
    m.querySelector('#pl-current').value = '2';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    g = S.getDB().plans.goals[0];
    assert(g.log.length === 1, '减少不应入轨迹，实为 ' + g.log.length);
    doc.querySelector('[data-plan-edit="g"]').click();
    m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-current') ? mm : null;
    }, { label: '编辑弹窗未开' });
    m.querySelector('#pl-current').value = '8';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    g = S.getDB().plans.goals[0];
    assert(g.log.length === 2, '增加应入 1 条，实为 ' + g.log.length);
    assert(g.log[1].value === 6, '增量应 6（2→8），实为 ' + g.log[1].value);
    console.log('PASS W2. ' + cur);
  }

  cur = 'W3 新建目标不记轨迹';
  {
    const w = makeWindow({ data: { plans: { goals: [] } } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.getElementById('pl-add').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-title') ? mm : null;
    }, { label: '添加弹窗未开' });
    m.querySelector('#pl-title').value = '新目标';
    m.querySelector('#pl-mode').value = 'manual';
    m.querySelector('#pl-mode').dispatchEvent(new w.Event('change', { bubbles: true }));
    m.querySelector('#pl-target').value = '10';
    m.querySelector('#pl-current').value = '4';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const g = w.Storage.getDB().plans.goals[0];
    assert(g.log.length === 0, '新建不应记轨迹，实为 ' + JSON.stringify(g.log));
    assert(g.createdAt > 0, '创建时间应记录');
    console.log('PASS W3. ' + cur);
  }

  cur = 'W4 详情弹窗：卡片点击 + 操作可用';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '详情目标', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 40, status: 'active',
        deadline: '2026-12-31', createdAt: 1600000000000, log: [{ t: '2026-06-01T08:00:00', value: 4, note: '进度', auto: false }] }] }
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
    const t = m.textContent;
    assert(t.indexOf('2026-12-31') >= 0, '详情应含截止日');
    assert(t.indexOf('创建于') >= 0, '详情应含创建时间');
    assert(t.indexOf('进度') >= 0, '详情应含进度');
    assert(m.querySelector('#d-del') && m.querySelector('#d-edit') && m.querySelector('#d-prog'), '操作按钮应齐（删除/编辑/更新）');
    assert(m.querySelector('#lg-list').textContent.indexOf('进度') >= 0, '轨迹应在详情里');
    // 编辑按钮可开编辑器
    m.querySelector('#d-edit').click();
    await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-title') ? mm : null;
    }, { label: '编辑器未开' });
    console.log('PASS W4. ' + cur);
  }

  cur = 'W5 编辑器轨迹区：头部不重叠 + 合并子轨迹';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '父', period: 'year', periodKey: String(y), mode: 'manual', target: 30, unit: '本', current: 0, status: 'active',
          log: [{ t: '2026-01-01T08:00:00', value: 1, note: '父条', auto: false }] },
        { id: 'q1', parentId: 'gy', title: '子', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 10, unit: '本', current: 2, status: 'active',
          log: [{ t: '2026-02-01T08:00:00', value: 2, note: '子条', auto: false }] }
      ] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('[data-plan-edit="gy"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="gy"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('.pl-log-head') ? mm : null;
    }, { label: '编辑弹窗轨迹区未渲染' });
    // 头部结构：label 与按钮是兄弟（不叠压）
    const head = m.querySelector('.pl-log-head');
    assert(head.querySelector('.f-label') && head.querySelector('#pl-log-all'), '头部应含标题与按钮');
    // 合并显示子条目（标注来源）
    const logTxt = m.querySelector('.pl-log').textContent;
    assert(logTxt.indexOf('子条') >= 0 && logTxt.indexOf('父条') >= 0, '编辑器轨迹应合并父+子，实为 ' + logTxt);
    assert(logTxt.indexOf('· 子') >= 0, '子条目应标注来源');
    // 新轨迹格式：时间 +增量
    assert(/\+\d/.test(logTxt), '轨迹应显示 +增量，实为 ' + logTxt);
    console.log('PASS W5. ' + cur);
  }

  console.log('========== v148-plans-detail-time：5 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
