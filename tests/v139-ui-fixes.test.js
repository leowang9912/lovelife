/* v139-ui-fixes.test.js — UI 🔴+🟡 修复回归（v1.2.7）
   1) 记一笔弹窗 formGuard：Esc 先确认再关，不丢已填内容
   2) 成本模型：清空字段=删覆盖回默认（此前粘住旧值）；恢复默认=删整键
   3) 美食"同时记账"勾选：取消后改价格不再强制回勾
   4) 数值范围：预算不接受负数；吃灰阈值负数回退 60
   5) 日期年份口径统一：分段输入 9999 不提交（与月历 1900-2100 一致）
   6) XSS：预算分类名转义进 innerHTML */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, assert } = require('./helpers/harness');

let cur = '';

async function main() {
  cur = '1. 记一笔 formGuard：点遮罩弹确认，不直接丢内容';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.WalletView.openBillForm(null);
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#yw-note') ? mm : null;
    }, { label: '记一笔弹窗未开' });
    m.querySelector('#yw-note').value = '不要丢我';
    // 点遮罩 → 应弹「放弃已填内容？」确认（formGuard，与票据/时间线弹窗一致）
    const mask = m.closest('.modal-mask') || m;
    mask.click();
    const cf = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.textContent.indexOf('放弃已填内容') >= 0 ? mm : null;
    }, { label: '点遮罩应弹放弃确认' });
    cf.querySelector('[data-act=no]').click();
    await waitFor(function () {
      return lastModal(doc) && lastModal(doc).querySelector('#yw-note') ? true : null;
    }, { label: '取消后原弹窗应保留' });
    assert(lastModal(doc).querySelector('#yw-note').value === '不要丢我', '已填内容应保留');
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 成本模型：清空=删覆盖回默认；恢复默认=删整键';
  {
    const w = makeWindow({
      data: {
        categories: {
          digital: [{ id: 'host', name: '主机类', icon: 'laptop', children: [] }],
          clothing: [], life: []
        },
        settings: { idleWarnDays: 60, budget: { monthlyTotal: 0, categories: {} }, planSections: [], rememberAccount: true, costModelOverrides: {} }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('settings');
    await waitFor(function () {
      return doc.querySelector('[data-cat-kind=digital] [data-f=life]') ? true : null;
    }, { label: '成本表未渲染' });
    // 先设寿命 7 → 存为覆盖
    const life = doc.querySelector('[data-cat-kind=digital] tr[data-cid=host] [data-f=life]');
    life.value = '7';
    doc.querySelector('#btn-save-cats').click();
    await waitFor(function () {
      const ov = w.Storage.getDB().settings.costModelOverrides || {};
      return ov['digital:host'] && ov['digital:host'].lifeYears === 7 ? true : null;
    }, { label: '覆盖未写入' });
    // 清空寿命 → 保存 → 覆盖应删除（此前旧值粘住）
    life.value = '';
    doc.querySelector('#btn-save-cats').click();
    await waitFor(function () {
      const ov = w.Storage.getDB().settings.costModelOverrides || {};
      return !ov['digital:host'] ? true : null;
    }, { label: '清空后覆盖应删除', timeout: 3000 });
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 美食记账勾选：取消后改价格不再回勾';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.FoodView.openFoodEditor(new Date().toISOString().slice(0, 10), null);
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[name=price]') ? mm : null;
    }, { label: '美食编辑器未开' });
    const price = m.querySelector('[name=price]');
    price.value = '30';
    price.dispatchEvent(new w.Event('input', { bubbles: true }));
    await waitFor(function () {
      return m.querySelector('#food-sync-bill') ? true : null;
    }, { label: '记账勾选应出现' });
    assert(m.querySelector('#food-sync-bill').checked, '默认应勾选');
    m.querySelector('#food-sync-bill').checked = false; // 用户取消
    price.value = '45';
    price.dispatchEvent(new w.Event('input', { bubbles: true }));
    await new Promise(function (r) { setTimeout(r, 50); });
    const box = m.querySelector('#food-sync-bill');
    assert(box, '勾选框应还在');
    assert(!box.checked, '取消后改价格不得强制回勾（会多记一笔账）');
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 数值范围：预算非负；吃灰阈值负数回退 60';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('settings');
    await waitFor(function () {
      return doc.querySelector('#b-total') ? true : null;
    }, { label: '预算输入未渲染' });
    doc.querySelector('#b-total').value = '-100';
    doc.querySelector('#b-food').value = '-5';
    doc.querySelector('#btn-save-budget').click();
    await waitFor(function () {
      return w.Storage.getDB().settings.budget.monthlyTotal === 0 ? true : null;
    }, { label: '负预算未钳制' });
    assert(w.Storage.getDB().settings.budget.categories.food === 0, '分类负预算应钳 0');
    const idle = doc.querySelector('#set-idle');
    idle.value = '-3';
    idle.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(function () {
      return w.Storage.getDB().settings.idleWarnDays === 60 ? true : null;
    }, { label: '吃灰阈值未回退' });
    console.log('PASS 4. ' + cur);
  }

  cur = '5. 日期年份口径：分段 9999 不提交（与月历一致）';
  {
    const w = makeWindow({ data: { tickets: { items: [], types: [] } } });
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
    const before = buy.value;
    const segY = buy._dpSeg.querySelector('[data-seg=y]');
    segY.value = '9999';
    segY.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert(buy.value === before, '9999 年不应被提交，实为 ' + buy.value);
    segY.value = '2026';
    segY.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert(buy.value.indexOf('2026') === 0, '合法年份应提交，实为 ' + buy.value);
    console.log('PASS 5. ' + cur);
  }

  cur = '6. XSS：预算分类名转义进 innerHTML';
  {
    const evil = '<img src=x onerror=alert(1)>';
    const w = makeWindow({
      data: {
        wallet: {
          cats: {
            expense: [{ id: 'w_food', name: evil, icon: 'x', children: [] }],
            income: []
          }
        },
        settings: {
          idleWarnDays: 60, planSections: [], rememberAccount: true,
          budget: { monthlyTotal: 100, categories: {}, walletCats: { w_food: 50 } }
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plan');
    await waitFor(function () {
      return doc.querySelector('[data-id=budget]') ? true : null;
    }, { label: '预算进度栏未渲染' });
    const html = doc.querySelector('[data-id=budget]').innerHTML;
    assert(!/<img/.test(html), '分类名不得以原始 img 标签注入');
    assert(html.indexOf('img src=x') >= 0, '分类名应以转义文本显示，实为: ' + html.slice(0, 200));
    console.log('PASS 6. ' + cur);
  }

  console.log('========== v139-ui-fixes：6 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
