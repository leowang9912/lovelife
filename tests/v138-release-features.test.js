/* v138-release-features.test.js — v1.2.7 功能回归
   1) 首页五大快捷按钮（一行 5 个）+ 「记票据」直开添加弹窗
   2) 记餐饮新建默认 菜系=中餐、品类=主食
   3) 票据排序：日期倒序 + 同日时间倒序（晚的在前）
   4) 时间同步：电影票支持散场时间；跨零点票（22:30→00:30）时间块完整不塌成 1 分钟
   5) 票据统计：城市足迹（站点名自动提取城市 + 年度足迹 🆕） */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, assert } = require('./helpers/harness');

let cur = '';

function ymd(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addDays(ds, n) {
  const p = ds.split('-').map(Number);
  return ymd(new Date(p[0], p[1] - 1, p[2] + n));
}

async function main() {
  const today = ymd(new Date());

  cur = '1. 首页五快捷 + 记票据直开添加弹窗';
  {
    const w = makeWindow({});
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    const qs = doc.querySelectorAll('.home-quick');
    assert(qs.length === 5, '应 5 个快捷按钮，实为 ' + qs.length);
    const gridStyle = w.getComputedStyle ? w.getComputedStyle(doc.querySelector('.home-quick-grid')).gridTemplateColumns : '';
    assert(doc.getElementById('hq-ticket'), '缺记票据按钮');
    doc.getElementById('hq-ticket').click();
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('#tk-type') ? mm : null;
    }, { label: '添加票据弹窗未开' });
    const headText = (m.closest('.modal') || m).textContent || '';
    assert(headText.indexOf('添加票据') >= 0, '应直开添加票据弹窗，实为: ' + headText.slice(0, 30));
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 记餐饮新建默认：菜系=中餐、品类=主食';
  {
    const w = makeWindow({
      data: {
        categories: {
          foodCuisine: ['中餐', '川菜', '其他'], foodType: ['主食', '肉菜', '其他'],
          meal: ['早餐', '午餐', '晚餐', '加餐'], foodTag: []
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.FoodView.openFoodEditor(today, null);
    const m = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[name=foodCuisine]') ? mm : null;
    }, { label: '美食编辑器未开' });
    assert(m.querySelector('[name=foodCuisine]').value === '中餐', '菜系默认应中餐，实为 ' + m.querySelector('[name=foodCuisine]').value);
    assert(m.querySelector('[name=foodType]').value === '主食', '品类默认应主食，实为 ' + m.querySelector('[name=foodType]').value);
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 票据排序：日期倒序 + 同日时间倒序（晚的在前）';
  {
    const w = makeWindow({
      data: {
        tickets: {
          items: [
            { id: 'k1', type: 'movie', name: '早场', date: today, time: '09:00', price: 40, buyDate: today, reimb: 'none', billId: '', todoId: '', ext: {}, createdAt: 1 },
            { id: 'k2', type: 'movie', name: '晚场', date: today, time: '20:00', price: 40, buyDate: today, reimb: 'none', billId: '', todoId: '', ext: {}, createdAt: 2 },
            { id: 'k3', type: 'movie', name: '昨天', date: addDays(today, -1), time: '10:00', price: 40, buyDate: today, reimb: 'none', billId: '', todoId: '', ext: {}, createdAt: 3 }
          ],
          types: []
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('tickets');
    await waitFor(function () { return doc.querySelectorAll('.tk-card').length === 3 ? true : null; }, { label: '票墙未渲染' });
    const names = Array.prototype.map.call(doc.querySelectorAll('.tk-card'), function (c) {
      return c.textContent.indexOf('晚场') >= 0 ? '晚场' : c.textContent.indexOf('早场') >= 0 ? '早场' : '昨天';
    });
    assert(names.join(',') === '晚场,早场,昨天', '排序应为 晚场→早场→昨天（同日时间倒序、日期倒序），实为 ' + names.join(','));
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 时间同步：电影散场时间 + 跨零点完整时长';
  {
    const w = makeWindow({
      data: { tickets: { items: [], types: [] }, timeline: { blocks: [], points: [], types: [], timer: null } }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    // 跨零点电影：22:30 场 → 00:30 散场（未填到达日期）
    await S.saveTicket({ type: 'movie', name: '午夜场', date: today, time: '22:30', endTime: '00:30', buyDate: today, price: 50, reimb: 'none' });
    let blocks = S.timeline().blocks;
    const totalMin = blocks.reduce(function (s, b) {
      const p = function (t) { const a = t.split(':'); return Number(a[0]) * 60 + Number(a[1]); };
      return s + Math.min(p(b.end), 1440) - p(b.start);
    }, 0);
    assert(blocks.length === 2, '跨零点应拆 2 段（22:30-24:00 + 00:00-00:30），实为 ' + blocks.length + ': ' + JSON.stringify(blocks.map(function (b) { return b.date + ' ' + b.start + '-' + b.end; })));
    assert(totalMin === 120, '跨零点时长应 120 分钟，实为 ' + totalMin);
    // 同日电影：14:00 场 → 16:30 散场（新增散场字段）
    await S.saveTicket({ type: 'movie', name: '下午场', date: addDays(today, 1), time: '14:00', endTime: '16:30', buyDate: today, price: 50, reimb: 'none' });
    blocks = S.timeline().blocks.filter(function (b) { return b.date === addDays(today, 1); });
    assert(blocks.some(function (b) { return b.start === '14:00' && b.end === '16:30'; }),
      '同日场次应含 14:00-16:30 块，实为 ' + JSON.stringify(blocks.map(function (b) { return b.start + '-' + b.end; })));
    console.log('PASS 4. ' + cur);
  }

  cur = '5. 城市足迹：站点提取 + 年度足迹 🆕';
  {
    const w = makeWindow({
      data: {
        tickets: {
          items: [
            { id: 'k1', type: 'train', name: '北京→上海', date: '2025-03-05', time: '09:00', price: 553, buyDate: '2025-03-01', reimb: 'none', billId: '', todoId: '', ext: { from: '北京南', to: '上海虹桥' }, createdAt: 1 },
            { id: 'k2', type: 'train', name: '上海→北京', date: '2026-01-10', time: '10:00', price: 553, buyDate: '2026-01-05', reimb: 'none', billId: '', todoId: '', ext: { from: '上海虹桥', to: '北京南' }, createdAt: 2 },
            { id: 'k3', type: 'flight', name: 'CA123', date: '2026-02-02', time: '08:00', price: 900, buyDate: '2026-01-20', reimb: 'none', billId: '', todoId: '', ext: { from: '首都T3', to: '萧山T3' }, createdAt: 3 }
          ],
          types: []
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const doc = w.document;
    w.App.go('plan');
    await waitFor(function () { return doc.querySelector('[data-id=ticketCities]') ? true : null; }, { label: '城市足迹栏未渲染' });
    const html = doc.querySelector('[data-id=ticketCities]').innerHTML;
    assert(html.indexOf('北京') >= 0 && html.indexOf('上海') >= 0, '应含北京/上海');
    assert(html.indexOf('杭州') >= 0, '萧山T3 应提取出杭州，实为: ' + html.slice(0, 300));
    assert(html.indexOf('共 3 城') >= 0, '应共 3 城');
    assert(html.indexOf('2026 · 3 城') >= 0, '2026 足迹应 3 城（京沪杭），实为: ' + html.slice(0, 400));
    assert(html.indexOf('2025 · 2 城') >= 0, '2025 足迹应 2 城');
    console.log('PASS 5. ' + cur);
  }

  console.log('========== v138-release-features：5 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
