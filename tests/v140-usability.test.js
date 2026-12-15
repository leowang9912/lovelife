/* v140-usability.test.js — v1.2.9 易用性批次回归
   1) 弹窗跨页残留治理：导航时普通弹窗静默关；带表单弹窗先确认（取消=留在原页）
   2) 全局搜索覆盖票据/待办/倒计时（此前搜"电影"零结果），票据命中直达详情
   3) 票据类型管理「恢复预设」：缺失内置票种一键找回
   4) 记账表单「最近使用」快捷行：跨类一步直达
   5) 今日概览打卡文案：✗ → 明确「未打卡」
   6) 天气失败态按钮带文字标签（重试/重定位/手动温度）
   7) 美食日历年份范围扩大（±10） */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

async function main() {
  cur = '1. 弹窗跨页收口：formGuard 先确认；取消留在原页';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.WalletView.openBillForm(null); // 带 formGuard
    await waitFor(function () {
      const m = lastModal(doc);
      return m && m.querySelector('#yw-note') ? m : null;
    }, { label: '记一笔弹窗未开' });
    // 点侧栏导航 → 弹「离开当前页面？」确认
    doc.querySelector('[data-nav="tickets"]').click();
    const cf = await waitFor(function () {
      const m = lastModal(doc);
      return m && m.textContent.indexOf('离开当前页面') >= 0 ? m : null;
    }, { label: '导航应弹离开确认' });
    cf.querySelector('[data-act=no]').click();
    await waitFor(function () {
      return !doc.querySelector('.modal-mask .confirm-text');
    }, { label: '取消后确认框应关' });
    // 取消=留在原页（未切到票据）且原弹窗仍在
    assert(lastModal(doc) && lastModal(doc).querySelector('#yw-note'), '取消离开后记账弹窗应保留');
    assert(doc.getElementById('main-content').innerHTML.indexOf('我的票据') < 0, '取消后不应切页');
    // 再导航并确认 → 弹窗关 + 切页
    doc.querySelector('[data-nav="tickets"]').click();
    const cf2 = await waitFor(function () {
      const m = lastModal(doc);
      return m && m.textContent.indexOf('离开当前页面') >= 0 ? m : null;
    }, { label: '二次离开确认' });
    cf2.querySelector('[data-act=yes]').click();
    await waitNoModal(doc);
    await waitFor(function () {
      return doc.getElementById('main-content').innerHTML.indexOf('我的票据') >= 0 ? true : null;
    }, { label: '确认后应切到票据页' });
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 全局搜索覆盖票据/待办/倒计时 + 票据直达';
  {
    const w = makeWindow({
      data: {
        tickets: {
          items: [{ id: 'tk9', type: 'movie', name: '星际穿越', date: '2026-11-23', time: '14:00', price: 45, buyDate: '2026-11-20', reimb: 'none', billId: '', todoId: '', ext: { cinema: '万达' }, createdAt: 1 }],
          types: []
        },
        todos: { defs: [{ id: 'td1', name: '买电影票', date: '2026-11-20', due: '10:00', repeat: 'none', remindBefore: 0, linkHabitId: '', priority: 'mid', archived: false }], done: {} },
        events: [{ id: 'e1', name: '电影首映', date: '2027-01-01', repeat: 'none' }]
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    const inp = doc.getElementById('global-search');
    assert(inp, '搜索框应存在');
    inp.value = '电影';
    inp.dispatchEvent(new w.Event('input', { bubbles: true }));
    await waitFor(function () {
      const box = doc.getElementById('search-results');
      return box && box.classList.contains('show') && box.textContent.indexOf('没有找到') < 0 ? true : null;
    }, { label: '搜"电影"应有结果', timeout: 4000 });
    const html = doc.getElementById('search-results').innerHTML;
    assert(html.indexOf('星际穿越') >= 0, '应命中票据（此前搜索不含票据）');
    assert(html.indexOf('买电影票') >= 0, '应命中待办');
    assert(html.indexOf('电影首映') >= 0, '应命中倒计时');
    assert(html.indexOf('data-tkid="tk9"') >= 0, '票据行应带详情直达 id');
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 票据类型「恢复预设」找回缺失票种';
  {
    const w = makeWindow({
      data: { tickets: { items: [], types: [{ id: 'train', name: '火车票', icon: 'train-front', cat: 'w_traffic' }] } }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.getElementById('tk-types') ? true : null; }, { label: '卡头未渲染' });
    doc.getElementById('tk-types').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#tt-list') ? mm : null;
    }, { label: '类型管理未开' });
    assert(m.querySelector('[data-x=restore]'), '应有恢复预设按钮');
    m.querySelector('[data-x=restore]').click();
    await waitFor(function () {
      return w.Storage.tickets().types.length === 8 ? true : null;
    }, { label: '恢复后应 8 种内置', timeout: 3000 });
    const names = w.Storage.tickets().types.map(function (t) { return t.id; });
    assert(names.indexOf('attraction') >= 0, '应含景点门票');
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 记账表单「最近使用」快捷行跨类直达';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.WalletView.openBillForm(null);
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#yw-cats') ? mm : null;
    }, { label: '记账弹窗未开' });
    // 先记一笔（午餐），使 recentCats 有记录
    m.querySelector('#yw-amt').value = '25';
    m.querySelector('[data-sub="w_food_lunch"]').click();
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    // 再开 → 应出现「最近：」快捷行且包含午餐
    w.WalletView.openBillForm(null);
    const m2 = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#yw-cats') ? mm : null;
    }, { label: '二次记账弹窗未开' });
    const recent = m2.querySelector('.yw-cat-recent');
    assert(recent, '应有最近使用快捷行');
    assert(recent.textContent.indexOf('午餐') >= 0, '快捷行应含午餐');
    assert(m2.querySelector('[data-recent="w_food_lunch"]'), '应有午餐快捷 chip');
    console.log('PASS 4. ' + cur);
  }

  cur = '5. 概览打卡文案明确（未打卡）+ 天气失败态按钮带文字';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    await waitFor(function () {
      return doc.getElementById('home-overview') ? true : null;
    }, { label: '概览未渲染' });
    const ov = doc.getElementById('home-overview').textContent;
    assert(doc.querySelectorAll('#home-overview .ck-pill').length === 2, '打卡应为两枚状态徽章（穿搭/美食）');
    assert(ov.indexOf('✗') < 0, '不再用含义不明的 ✗');
    assert(doc.querySelector('#home-overview .ck-pill.on') === null, '未打卡徽章应为灰色态（无 .on）');
    assert(doc.querySelector('#home-overview .ck-pill.on') === null, '未打卡徽章应为灰色态（无 .on）');
    // 天气失败态（jsdom 无定位）：按钮应带文字标签
    await waitFor(function () {
      const wc = doc.getElementById('home-weather');
      return wc && wc.querySelector('#w-manual') ? true : null;
    }, { label: '天气卡未渲染' });
    const manBtn = doc.querySelector('#w-manual');
    assert(manBtn.textContent.indexOf('手动温度') >= 0, '失败态手动按钮应带文字标签');
    const refBtn = doc.querySelector('#w-refresh');
    assert(refBtn.textContent.indexOf('重试') >= 0, '失败态刷新按钮应带文字标签');
    console.log('PASS 5. ' + cur);
  }

  cur = '6. 美食日历年份范围 ±10';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('food');
    await waitFor(function () { return doc.getElementById('food-year') ? true : null; }, { label: '美食日历未渲染' });
    const opts = doc.getElementById('food-year').querySelectorAll('option');
    assert(opts.length >= 21, '年份选项应 ≥21（当年±10），实为 ' + opts.length);
    const y = new Date().getFullYear();
    const vals = Array.prototype.map.call(opts, function (o) { return Number(o.value); });
    assert(vals.indexOf(y - 10) >= 0 && vals.indexOf(y + 10) >= 0, '应覆盖 ±10 年');
    console.log('PASS 6. ' + cur);
  }

  console.log('========== v140-usability：6 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
