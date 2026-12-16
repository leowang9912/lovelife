/* v141-release.test.js — v1.2.16.v1 功能回归
   1) 车票席别/机票舱位下拉（默认二等座；旧值保留为选项不丢）
   2) 城市统计扩容：中小城市（上饶/张掖）识别；未识别站点清单提示
   3) 弹窗方向键：纯 ↑↓ 在文本框间切换（日期段/时间框不抢）
   4) 票据工具行规格统一（去 btn-sm、类型管理带文字）+ 三页顶部常驻 class */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

async function main() {
  cur = '1. 席别/舱位下拉（默认二等座，旧值兜底）';
  {
    const w = makeWindow({
      data: {
        tickets: {
          items: [{ id: 'k1', type: 'train', name: '旧票', date: '2026-11-01', time: '09:00', price: 100, buyDate: '2026-10-30', reimb: 'none', billId: '', todoId: '', ext: { sub: '帆布躺椅', from: '甲站', to: '乙站' }, createdAt: 1 }],
          types: []
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.getElementById('tk-add') ? true : null; }, { label: '卡头未渲染' });
    doc.getElementById('tk-add').click();
    let m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-fld=sub]') ? mm : null;
    }, { label: '编辑器未开' });
    const sub = m.querySelector('[data-fld=sub]');
    assert(sub.tagName === 'SELECT', '席别应为下拉');
    assert(sub.value === '二等座', '新建火车票席别默认二等座，实为 ' + sub.value);
    // 切飞机 → 舱位下拉
    const sel = m.querySelector('#tk-type');
    sel.value = 'flight';
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    const cab = m.querySelector('[data-fld=sub]');
    assert(cab.tagName === 'SELECT', '舱位应为下拉');
    assert(cab.value === '经济舱', '飞机舱位默认经济舱（不得残留二等座），实为 ' + cab.value);
    assert(!Array.prototype.some.call(cab.options, function (o) { return o.value === '二等座'; }), '舱位选项不得含火车席别');
    m.querySelector('[data-x=c]').click();
    await waitNoModal(doc);
    // 编辑旧票（自定义席别）→ 原值保留为选项
    await waitFor(function () { return doc.querySelector('.tk-card') ? true : null; }, { label: '票墙未渲染' });
    doc.querySelector('.tk-card').click();
    await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-x=e]') ? mm : null;
    }, { label: '详情未开' });
    lastModal(doc).querySelector('[data-x=e]').click();
    m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-fld=sub]') ? mm : null;
    }, { label: '编辑器未开' });
    const sub2 = m.querySelector('[data-fld=sub]');
    assert(sub2.tagName === 'SELECT', '编辑态席别应为下拉');
    assert(sub2.value === '帆布躺椅', '旧自定义席别应保留为选中项，实为 ' + sub2.value);
    const optVals = Array.prototype.map.call(sub2.querySelectorAll('option'), function (o) { return o.value; });
    assert(optVals.indexOf('二等座') >= 0 && optVals.indexOf('帆布躺椅') >= 0, '选项应含预设与旧值');
    console.log('PASS 1. ' + cur);
  }

  cur = '1b. 席别默认值不回填旧记录（空值保持空）';
  {
    const w2 = makeWindow({
      data: {
        tickets: {
          items: [{ id: 'k2', type: 'train', name: '旧票2', date: '2026-11-02', time: '09:00', endTime: '11:00', price: 50, buyDate: '2026-11-01', reimb: 'none', billId: '', todoId: '', ext: { no: 'G2', sub: '', from: '甲站', to: '乙站' }, createdAt: 1 }],
          types: []
        }
      }
    });
    if (!(await waitMain(w2))) throw new Error('no main');
    const doc2 = w2.document;
    w2.App.go('tickets');
    await waitFor(function () { return doc2.querySelector('.tk-card') ? true : null; }, { label: '票墙未渲染' });
    doc2.querySelector('.tk-card').click();
    await waitFor(function () {
      const mm = lastModal(doc2);
      return mm && mm.querySelector('[data-x=e]') ? mm : null;
    }, { label: '详情未开' });
    lastModal(doc2).querySelector('[data-x=e]').click();
    const m3 = await waitFor(function () {
      const mm = lastModal(doc2);
      return mm && mm.querySelector('[data-fld=sub]') ? mm : null;
    }, { label: '编辑器未开' });
    assert(m3.querySelector('[data-fld=sub]').value === '', '旧记录空席别不得被默认值回填，实为 ' + m3.querySelector('[data-fld=sub]').value);
    m3.querySelector('[data-x=s]').click();
    await waitNoModal(doc2);
    const saved = w2.Storage.tickets().items[0];
    assert(saved.ext.sub === '' || saved.ext.sub == null, '保存后空席别不得变成二等座，实为 ' + saved.ext.sub);
    console.log('PASS 1b. ' + cur);
  }

  cur = '2. 城市统计扩容：中小城市识别 + 未识别清单';
  {
    const w = makeWindow({
      data: {
        tickets: {
          items: [
            { id: 'k1', type: 'train', name: '沪→饶', date: '2026-03-05', time: '09:00', price: 200, buyDate: '2026-03-01', reimb: 'none', billId: '', todoId: '', ext: { from: '上海虹桥', to: '上饶站' }, createdAt: 1 },
            { id: 'k2', type: 'train', name: '张掖游', date: '2026-04-05', time: '10:00', price: 100, buyDate: '2026-04-01', reimb: 'none', billId: '', todoId: '', ext: { from: '张掖西', to: '兰州西' }, createdAt: 2 },
            { id: 'k3', type: 'other', name: '神秘活动', date: '2026-05-05', time: '', price: 0, buyDate: '2026-05-01', reimb: 'none', billId: '', todoId: '', ext: { from: '神秘谷站' }, location: '' , createdAt: 3 }
          ],
          types: []
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plan');
    await waitFor(function () {
      return doc.querySelector('[data-id=ticketCities]') ? true : null;
    }, { label: '城市足迹未渲染' });
    const html = doc.querySelector('[data-id=ticketCities]').innerHTML;
    assert(html.indexOf('上饶') >= 0, '上饶站应识别出上饶（后缀剥离）');
    assert(html.indexOf('张掖') >= 0, '张掖西应识别出张掖（扩容）');
    assert(html.indexOf('兰州') >= 0, '兰州西应识别出兰州');
    assert(html.indexOf('未识别站点 1 个') >= 0, '应有未识别站点提示，实为: ' + html.slice(0, 300));
    assert(html.indexOf('神秘谷站') >= 0, '未识别清单应含神秘谷站');
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 弹窗方向键：文本框间切换（日期/时间不抢）';
  {
    const w = makeWindow({ data: { tickets: { items: [], types: [] } } });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.getElementById('tk-add') ? true : null; }, { label: '卡头未渲染' });
    doc.getElementById('tk-add').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-fld=no]') ? mm : null;
    }, { label: '编辑器未开' });
    const noInp = m.querySelector('[data-fld=no]');
    noInp.focus();
    noInp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await new Promise(function (r) { setTimeout(r, 50); });
    let ae = doc.activeElement;
    assert(ae && ae.getAttribute('data-fld') === 'from', '↓ 应跳到下一文本框（出发站），实为 ' + (ae && ae.getAttribute('data-fld')));
    // 从 to 按 ↓：日期三段视为一框 → 停靠日期组首段（年）
    const toInp = m.querySelector('[data-fld=to]');
    toInp.focus();
    toInp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await new Promise(function (r) { setTimeout(r, 50); });
    ae = doc.activeElement;
    assert(ae && ae.getAttribute('data-seg') === 'y', '↓ 下一框应为日期组（首段），实为 ' + (ae && (ae.getAttribute('data-fld') || ae.getAttribute('data-seg') || ae.className)));
    // 日期段内方向键也是跳框（微调已按用户拍板移除）：↑ 应离焦跳到上一框
    const segY = m.querySelector('[data-fld=date]')._dpSeg.querySelector('[data-seg=y]');
    segY.focus();
    const yBefore = segY.value;
    segY.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    await new Promise(function (r) { setTimeout(r, 50); });
    assert(segY.value === yBefore, '日期段不得再微调');
    assert(doc.activeElement !== segY, '日期段内方向键应跳框');
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 工具行统一 + 三页顶部常驻 class';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.getElementById('tk-types') ? true : null; }, { label: '票据页未渲染' });
    const head = doc.querySelector('.page-head');
    assert(head.classList.contains('head-fixed'), '票据页头应带常驻 class');
    assert(!/btn-sm/.test(doc.getElementById('tk-add').className), '添加按钮不应再 btn-sm（与其他模块一致）');
    assert(doc.getElementById('tk-types').textContent.indexOf('类型管理') >= 0, '类型管理按钮应带文字');
    w.App.go('life');
    await waitFor(function () { return doc.getElementById('btn-add-life') ? true : null; }, { label: '生活页未渲染' });
    assert(doc.querySelector('.page-head').classList.contains('head-fixed'), '生活页头应常驻');
    w.App.go('clothing');
    await waitFor(function () { return doc.getElementById('btn-add-item') ? true : null; }, { label: '衣橱页未渲染' });
    assert(doc.querySelector('.page-head').classList.contains('head-fixed'), '衣橱页头应常驻');
    assert(doc.querySelector('.page-head.head-fixed + .filter-bar'), '衣橱筛选行应紧跟页头（吸顶配套）');
    console.log('PASS 4. ' + cur);
  }

  console.log('========== v141-release：4 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
