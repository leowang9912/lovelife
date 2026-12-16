/* v137-behavior-fixes.test.js — 批次 4 行为修复回归
   1) 美食评分均值：0 星计入分母，未评分不计（[0,5]→2.5 而非 5.0）
   2) 日期三段式同步提交：改完立即读值/保存不再读到旧日期（blur 异步竞态）
   3) 票据「保存并再录」：失败保留弹窗输入；成功显式新建模式续录（不再断链）
   4) 统计环比：日均/资产走势对比不再恒「—」（对比点窗口外按净影响倒推） */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

function ymd(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addMonths(ds, n) {
  const p = ds.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1 + n, p[2]);
  return ymd(d);
}

async function main() {
  const today = ymd(new Date());

  cur = '1. 评分均值：0 星计入、未评分不计';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const st = w.Models.foodStats({ food: [
      { date: today, rating: 0, price: 0, calories: 0, meal: '', foodType: '', foodCuisine: '', tags: [] },
      { date: today, rating: 5, price: 0, calories: 0, meal: '', foodType: '', foodCuisine: '', tags: [] },
      { date: today, price: 0, calories: 0, meal: '', foodType: '', foodCuisine: '', tags: [] }
    ] });
    assert(Math.abs(st.avgRating - 2.5) < 1e-9, '[0,5] 均值应 2.5，实为 ' + st.avgRating);
    const st2 = w.Models.foodStats({ food: [{ date: today, rating: 0, price: 0, calories: 0, meal: '', foodType: '', foodCuisine: '', tags: [] }] });
    assert(st2.avgRating === 0, '仅 0 星时均值应 0，实为 ' + st2.avgRating);
    const st3 = w.Models.foodStats({ food: [{ date: today, price: 0, calories: 0, meal: '', foodType: '', foodCuisine: '', tags: [] }] });
    assert(st3.avgRating === 0, '无评分时均值应 0，实为 ' + st3.avgRating);
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 日期三段式同步提交（改完立即可读，不等 blur）';
  {
    const w = makeWindow({
      data: { tickets: { items: [], types: [] } }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.getElementById('tk-add') ? true : null; }, { label: '卡头未渲染' });
    doc.getElementById('tk-add').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#tk-buy') ? mm : null;
    }, { label: '编辑器未开' });
    const buy = m.querySelector('#tk-buy');
    const segs = buy._dpSeg;
    assert(segs, '日期三段应已生成');
    const segY = segs.querySelector('[data-seg=y]'), segM = segs.querySelector('[data-seg=m]'), segD = segs.querySelector('[data-seg=d]');
    segY.value = '2026'; segY.dispatchEvent(new w.Event('input', { bubbles: true }));
    segM.value = '05'; segM.dispatchEvent(new w.Event('input', { bubbles: true }));
    segD.value = '20'; segD.dispatchEvent(new w.Event('input', { bubbles: true }));
    // 不触发 blur、不点别处——保存路径读到的必须是新日期（旧实现存旧值）
    assert(buy.value === '2026-05-20', '同步提交后值应为 2026-05-20，实为 ' + buy.value);
    // v1.2.16.v1 二稿：弹窗内方向键=框间跳转，日期段微调已按用户拍板移除
    segD.focus();
    segD.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    assert(buy.value === '2026-05-20', '弹窗内 ↑ 不再微调日期段，实为 ' + buy.value);
    lastModal(doc).querySelector('[data-x=c]').click();
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 票据保存并再录：失败保留输入；成功新建模式续录';
  {
    const w = makeWindow({
      data: { tickets: { items: [], types: [] } }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.getElementById('tk-add') ? true : null; }, { label: '卡头未渲染' });
    doc.getElementById('tk-add').click();
    let m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#tk-price') ? mm : null;
    }, { label: '编辑器未开' });
    // 失败场景：价格为空点「保存并再录」→ 弹窗保留、输入不丢
    m.querySelector('[data-fld=no]').value = 'G1234';
    m.querySelector('[data-x=again]').click();
    await new Promise(function (r) { setTimeout(r, 200); });
    const m2 = lastModal(doc);
    assert(m2 && m2.querySelector('#tk-price'), '校验失败不得关弹窗（输入全丢=丢数据）');
    assert(m2.querySelector('[data-fld=no]').value === 'G1234', '已填内容应保留');
    // 成功场景：填全（train 必填：车次/出发站/到达站/日期/开车/到达时间）→ 保存并再录 → 新建模式
    m2.querySelector('#tk-price').value = '55';
    m2.querySelector('[data-fld=from]').value = '上海虹桥';
    m2.querySelector('[data-fld=to]').value = '北京南';
    m2.querySelector('[data-fld=endTime]').value = '13:00';
    const dInp = m2.querySelector('[data-fld=date]');
    if (dInp && !dInp.value) dInp.value = today;
    m2.querySelector('[data-x=again]').click();
    await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#tk-price') && mm.querySelector('.modal-title, h3, .modal-head') ? mm : null;
    }, { label: '续录弹窗未开' });
    await new Promise(function (r) { setTimeout(r, 100); });
    const m3 = lastModal(doc);
    assert(m3.querySelector('#tk-price') !== m2.querySelector('#tk-price'), '应是新弹窗');
    const headText = m3.closest('.modal').textContent || '';
    assert(headText.indexOf('添加票据') >= 0 && headText.indexOf('编辑票据') < 0, '续录应为新建模式（旧实现误入编辑模式断链），实为: ' + headText.slice(0, 40));
    assert(w.Storage.tickets().items.length === 1, '第一张应已落库');
    assert(m3.querySelector('[data-x=again]'), '续录弹窗应继续提供「保存并再录」');
    lastModal(doc).querySelector('[data-x=c]').click();
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 统计环比：日均/资产对比不再恒「—」';
  {
    const prevDay1 = addMonths(today, -1).slice(0, 8) + '01';
    const w = makeWindow({
      data: {
        wallet: {
          accounts: [{ id: 'a1', name: '现金', icon: 'x', balance: 1000 }],
          bills: [
            { id: 'b1', type: 'expense', amount: 100, date: prevDay1, catId: 'w_food', subCatId: '', accountId: 'a1', note: '上月', tagIds: [], source: 'manual', createdAt: '2026-01-01T00:00:00Z' },
            { id: 'b2', type: 'expense', amount: 200, date: today, catId: 'w_food', subCatId: '', accountId: 'a1', note: '本月', tagIds: [], source: 'manual', createdAt: '2026-01-02T00:00:00Z' }
          ]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plan');
    await waitFor(function () {
      return doc.querySelector('[data-id=wDaily]') && doc.querySelector('[data-id=wAssets]') ? true : null;
    }, { label: '统计栏未渲染' });
    const dailyHTML = doc.querySelector('[data-id=wDaily]').innerHTML;
    const assetsHTML = doc.querySelector('[data-id=wAssets]').innerHTML;
    assert(dailyHTML.indexOf('stat-delta none') < 0, '日均环比不应再恒「—」: ' + dailyHTML.slice(0, 200));
    assert(assetsHTML.indexOf('stat-delta none') < 0, '资产环比不应再恒「—」: ' + assetsHTML.slice(0, 200));
    assert(dailyHTML.indexOf('较上月') >= 0, '日均应带对比词');
    console.log('PASS 4. ' + cur);
  }

  console.log('========== v137-behavior-fixes：4 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
