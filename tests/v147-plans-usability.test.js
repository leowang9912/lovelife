/* v147-plans-usability.test.js — v1.3.0 三期：类别分组 / 截止日移除 / 易用性
   U1  卡片按类别分大组（cats 顺序 + 未分类残尾）
   U2  组内排序：进行中在前、已完成/搁置沉底
   U3  类别筛选切换：只显示该组
   U4  卡片不显示截止日（数据保留）
   U5  空态筛选感知（「该类别下暂无目标」）
   U6  删类别后筛选不悬空（自动清空，列表不全空）
   U7  编辑器字段恒可编辑（有阶段不派生）——v1.3.1
   U8  手选「进行中」保存 100% 目标不被翻回 done
   U9  父卡轨迹取「父+子」最近一条
   U10 空态新建自动带当前筛选类别 */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

function monthKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function main() {
  const y = new Date().getFullYear();

  cur = 'U1 卡片按类别分大组';
  {
    const w = makeWindow({ data: {
      plans: {
        cats: [{ id: 'c_work', name: '工作' }, { id: 'c_fun', name: '娱乐' }],
        goals: [
          { id: 'g1', title: '工作目标A', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 10, status: 'active' },
          { id: 'g2', title: '娱乐目标B', catId: 'c_fun', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 20, status: 'active' },
          { id: 'g3', title: '散目标C', catId: '', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 30, status: 'active' }
        ]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelectorAll('.pl-group').length === 3 ? true : null; }, { label: '应按类别分 3 组' });
    const labels = Array.from(doc.querySelectorAll('.pl-group')).map(function (gr) { return gr.firstElementChild.textContent; });
    assert(labels[0].indexOf('工作') >= 0 && labels[1].indexOf('娱乐') >= 0 && labels[2].indexOf('未分类') >= 0,
      '组顺序应 工作/娱乐/未分类，实为 ' + labels.join('|'));
    console.log('PASS U1. ' + cur);
  }

  cur = 'U2 组内排序：进行中在前、完成沉底';
  {
    const w = makeWindow({ data: {
      plans: {
        cats: [{ id: 'c_work', name: '工作' }],
        goals: [
          { id: 'g1', title: '完成的', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 100, status: 'done', doneAt: 1 },
          { id: 'g2', title: '进行中', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 30, status: 'active' },
          { id: 'g3', title: '搁置的', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 10, status: 'abandoned' }
        ]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelectorAll('.pl-card').length === 3 ? true : null; }, { label: '卡片未渲染' });
    const titles = Array.from(doc.querySelectorAll('.pl-card .pl-title')).map(function (t) { return t.textContent; });
    assert(titles[0] === '进行中', '进行中应排最前，实为 ' + titles.join('|'));
    assert(titles[2] === '搁置的', '搁置应沉底，实为 ' + titles.join('|'));
    console.log('PASS U2. ' + cur);
  }

  cur = 'U3 类别筛选只显示该组';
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
    const sel = doc.querySelector('#pl-cat-filter');
    sel.value = 'c_fun';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () {
      return doc.querySelectorAll('.pl-card').length === 1 &&
        doc.querySelector('.pl-card').textContent.indexOf('娱乐目标') >= 0 ? true : null;
    }, { label: '筛选未生效' });
    console.log('PASS U3. ' + cur);
  }

  cur = 'U4 卡片不显示截止日（数据保留）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: '读书目标', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 50, status: 'active', deadline: '2026-12-31' }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    const card = doc.querySelector('.pl-card');
    assert(card.textContent.indexOf('12-31') < 0 && card.textContent.indexOf('截止') < 0, '卡片不应显截止日');
    assert(w.Storage.getDB().plans.goals[0].deadline === '2026-12-31', '截止日数据应保留');
    console.log('PASS U4. ' + cur);
  }

  cur = 'U5 空态筛选感知';
  {
    const w = makeWindow({ data: {
      plans: {
        cats: [{ id: 'c_work', name: '工作' }, { id: 'c_fun', name: '娱乐' }],
        goals: [{ id: 'g1', title: '工作目标', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 10, status: 'active' }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('#pl-cat-filter') ? true : null; }, { label: '计划页未渲染' });
    const sel = doc.querySelector('#pl-cat-filter');
    sel.value = 'c_fun';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () {
      return doc.body.textContent.indexOf('娱乐') >= 0 && doc.querySelector('#pl-empty-add') ? true : null;
    }, { label: '空态未出' });
    assert(doc.body.textContent.indexOf('暂无目标') >= 0, '空态应提示该类别暂无目标');
    console.log('PASS U5. ' + cur);
  }

  cur = 'U6 删类别后筛选不悬空';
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
    // 筛到娱乐 → 删娱乐类别 → 重渲后应自动清筛选、两卡都在
    const sel = doc.querySelector('#pl-cat-filter');
    sel.value = 'c_fun';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () { return doc.querySelectorAll('.pl-card').length === 1 ? true : null; }, { label: '筛选未生效' });
    await w.Storage.removePlanCat('c_fun');
    w.App.refresh();
    await waitFor(function () {
      return doc.querySelectorAll('.pl-card').length === 2 ? true : null;
    }, { label: '删类别后列表应恢复全量（筛选悬空修复）' });
    assert(w.Storage.getDB().plans.goals.filter(function (g) { return g.id === 'g2'; })[0].catId === '', '引用目标应归未分类');
    console.log('PASS U6. ' + cur);
  }

  cur = 'U7 编辑器字段恒可编辑（有阶段不派生）';
  {
    const w = makeWindow({ data: {
      plans: {
        goals: [{ id: 'gy', title: '父', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 3, status: 'active', log: [] }],
        stages: [{ id: 'q1', goalId: 'gy', period: 'quarter', periodKey: y + '-Q1', title: '', target: 13, createdAt: 1, updatedAt: 1 }]
      }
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
      return mm && mm.querySelector('#pl-target') ? mm : null;
    }, { label: '编辑弹窗未开' });
    assert(!m.querySelector('#pl-target').disabled, '目标值应可编辑（内容在母目标）');
    assert(!m.querySelector('#pl-current').disabled, '当前值应可编辑');
    assert(m.querySelector('#pl-target').value === '50', '目标值应显存值 50');
    console.log('PASS U7. ' + cur);
  }

  cur = 'U8 手选「进行中」保存 100% 目标不翻回';
  {
    const w = makeWindow({ data: {
      plans: { goals: [{ id: 'g', title: 'x', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 100, status: 'done', doneAt: 1 }] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('[data-plan-edit="g"]') ? true : null; }, { label: '编辑按钮未渲染' });
    doc.querySelector('[data-plan-edit="g"]').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-status') ? mm : null;
    }, { label: '编辑弹窗未开' });
    m.querySelector('#pl-status').value = 'active';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    await new Promise(function (r) { setTimeout(r, 300); });
    assert(w.Storage.getDB().plans.goals[0].status === 'active', '手选进行中应生效不被翻回，实为 ' + w.Storage.getDB().plans.goals[0].status);
    console.log('PASS U8. ' + cur);
  }

  cur = 'U9 详情弹窗合并父+子轨迹（标注来源）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'gy', title: '父', period: 'year', periodKey: String(y), mode: 'manual', target: 50, unit: '本', current: 0, status: 'active',
          log: [{ t: '2026-01-01T08:00:00', value: 1, note: '父旧轨迹', auto: false }] },
        { id: 'q1', parentId: 'gy', title: '子', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 13, unit: '本', current: 3, status: 'active',
          log: [{ t: '2026-06-01T08:00:00', value: 3, note: '子新轨迹', auto: false }] }
      ] }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.getElementById('pl-add') ? true : null; }, { label: '计划页未渲染' });
    doc.querySelector('[data-plan-period="year"]').click();
    await waitFor(function () { return doc.querySelector('.pl-card') ? true : null; }, { label: '卡片未渲染' });
    // 五期：轨迹不外显卡上，点卡片开详情看合并轨迹
    const card = doc.querySelector('.pl-card');
    assert(card.textContent.indexOf('父旧轨迹') < 0 && card.textContent.indexOf('子新轨迹') < 0, '卡片不应外显轨迹');
    card.click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#lg-list') ? mm : null;
    }, { label: '详情弹窗未开' });
    const txt = m.querySelector('#lg-list').textContent;
    assert(txt.indexOf('子新轨迹') >= 0 && txt.indexOf('父旧轨迹') >= 0, '详情应含父+子轨迹，实为 ' + txt);
    assert(txt.indexOf('子新轨迹') < txt.indexOf('父旧轨迹'), '新轨迹应在前（倒序）');
    assert(m.textContent.indexOf('· 子') >= 0, '子条目应标注来源');
    console.log('PASS U9. ' + cur);
  }

  cur = 'U10 空态新建带当前筛选类别';
  {
    const w = makeWindow({ data: {
      plans: {
        cats: [{ id: 'c_work', name: '工作' }, { id: 'c_fun', name: '娱乐' }],
        goals: [{ id: 'g1', title: '工作目标', catId: 'c_work', period: 'month', periodKey: monthKey(), mode: 'percent', progress: 10, status: 'active' }]
      }
    } });
    await waitMain(w);
    const doc = w.document;
    w.App.go('plans');
    await waitFor(function () { return doc.querySelector('#pl-cat-filter') ? true : null; }, { label: '计划页未渲染' });
    const sel = doc.querySelector('#pl-cat-filter');
    sel.value = 'c_fun';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () { return doc.querySelector('#pl-empty-add') ? true : null; }, { label: '空态未出' });
    doc.querySelector('#pl-empty-add').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#pl-title') ? mm : null;
    }, { label: '添加弹窗未开' });
    assert(m.querySelector('#pl-cat').value === 'c_fun', '新建应自动带当前筛选类别，实为 ' + m.querySelector('#pl-cat').value);
    m.querySelector('#pl-title').value = '娱乐新目标';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    // 筛选还开着（娱乐）→ 新目标应可见
    await waitFor(function () {
      return doc.body.textContent.indexOf('娱乐新目标') >= 0 ? true : null;
    }, { label: '筛选下新建后应可见' });
    console.log('PASS U10. ' + cur);
  }

  cur = 'U11 挂接合并后不双计（再挂同一目标被拒）';
  {
    const w = makeWindow({ data: {
      plans: { goals: [
        { id: 'pa', title: '父A', period: 'year', periodKey: String(y), mode: 'manual', target: 30, unit: '本', current: 0, status: 'active', log: [] },
        { id: 'pb', title: '父B', period: 'year', periodKey: String(y), mode: 'manual', target: 30, unit: '本', current: 0, status: 'active', log: [] },
        { id: 'ca', title: '子', period: 'quarter', periodKey: y + '-Q1', mode: 'manual', target: 10, unit: '本', current: 4, status: 'active', log: [] }
      ] }
    } });
    await waitMain(w);
    const S = w.Storage, M = w.Models;
    const pOf = id => S.getDB().plans.goals.filter(g => g.id === id)[0];
    const total = id => { const p = pOf(id); return p ? M.planProgress(S.getDB(), p).current : null; };
    await S.attachAsStage('pa', 'ca'); // 内容并入 A → ca 删除
    await new Promise(r => setTimeout(r, 300));
    assert(total('pa') === 4, 'A 应 4，实为 ' + total('pa'));
    assert(total('pb') === 0, 'B 不动，实为 ' + total('pb'));
    // ca 已删：再挂到 B 应失败（防双计：同一内容不得进两个母目标）
    let rejected = false;
    await S.attachAsStage('pb', 'ca').catch(() => { rejected = true; });
    assert(rejected, '再挂同一目标应被拒');
    assert(total('pb') === 0, 'B 仍 0（不双计），实为 ' + total('pb'));
    assert(total('pa') === 4, 'A 仍 4，实为 ' + total('pa'));
    console.log('PASS U11. ' + cur);
  }

  console.log('========== v147-plans-usability：11 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
