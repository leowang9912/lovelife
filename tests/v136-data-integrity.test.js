/* v136-data-integrity.test.js — 数据完整性修复回归（批次 3，铁律：不丢/不错用户数据）
   1) 编辑票务账单丢 ticketId → 删账单不解绑、存票复活重复账单（继承修复）
   2) 票据转报销删账单不回滚账户余额 → 余额错账（回滚修复）
   3) 二手回血缺 syncOff/状态保护 → 编辑账单覆盖用户恢复的物品状态/售价（守卫修复）
   4) 「清空全部数据」残留票据/时间日历（resetAll 补清）
   5) saveBill 失败回滚与保存队列竞态 → 旧内存态覆盖磁盘新数据（排空后回读）
   6) repairData 对 outfits/events/settings 的引用修复不落盘（补 persist） */
'use strict';
const { makeWindow, waitMain, assert } = require('./helpers/harness');

let cur = '';

function ymd(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const today = ymd(new Date());

async function main() {
  cur = '1. 编辑票务账单保留 ticketId（防复活重复账单）';
  {
    const w = makeWindow({
      data: {
        wallet: {
          bills: [{ id: 'b1', type: 'expense', amount: 100, date: today, catId: 'w_food', subCatId: '', accountId: '', note: '车票', tagIds: [], source: 'manual', ticketId: 'tk1', createdAt: '2026-01-01T00:00:00Z' }]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    // 模拟编辑表单重建 rec（不含 ticketId——旧行为会丢）
    await S.saveBill({ id: 'b1', type: 'expense', amount: 150, date: today, catId: 'w_food', subCatId: '', accountId: '', note: '车票改', tagIds: [], source: 'manual' });
    const b = S.getDB().wallet.bills.filter(function (x) { return x.id === 'b1'; })[0];
    assert(b, '账单应还在');
    assert(b.ticketId === 'tk1', 'ticketId 应随编辑继承，实为 ' + JSON.stringify(b.ticketId));
    // 再存同票 → 幂等复用该账单，不新建
    await S.saveTicket({ id: 'tk1', type: 'rail', name: '车票', price: 150, date: '', time: '', buyDate: today, reimb: 'none', billId: '' });
    const linked = S.getDB().wallet.bills.filter(function (x) { return x.ticketId === 'tk1'; });
    assert(linked.length === 1, '同票幂等：应只有 1 张关联账单，实为 ' + linked.length);
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 票据转报销删账单回滚账户余额';
  {
    const w = makeWindow({
      data: {
        wallet: {
          accounts: [{ id: 'a1', name: '现金', icon: 'x', balance: 500 }],
          bills: []
        },
        tickets: {
          items: [{ id: 'tk1', type: 'rail', name: '车票', price: 100, date: '', time: '', buyDate: today, reimb: 'none', billId: '', todoId: '', createdAt: Date.now() }],
          types: []
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    await S.saveBill({ type: 'expense', amount: 100, date: today, catId: 'w_food', subCatId: '', accountId: 'a1', note: '车票', tagIds: [], source: 'manual', ticketId: 'tk1' });
    let acc = S.getDB().wallet.accounts.filter(function (a) { return a.id === 'a1'; })[0];
    assert(acc.balance === 400, '记账后余额应 400，实为 ' + acc.balance);
    // 转报销 → 自动回收账单，余额必须回到 500
    await S.saveTicket({ id: 'tk1', type: 'rail', name: '车票', price: 100, date: '', time: '', buyDate: today, reimb: 'pending', billId: '' });
    assert(S.getDB().wallet.bills.length === 0, '报销票账单应被回收');
    acc = S.getDB().wallet.accounts.filter(function (a) { return a.id === 'a1'; })[0];
    assert(acc.balance === 500, '转报销删账单应把余额回滚到 500，实为 ' + acc.balance);
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 二手回血：编辑账单不覆盖用户恢复的物品状态/售价';
  {
    const w = makeWindow({
      data: {
        items: [{ id: 'i1', name: '旧手机', kind: 'digital', status: 'in_use', soldPrice: 1200, soldDate: '2026-01-01', purchasePrice: 3000, purchaseDate: '2025-01-01' }],
        wallet: {
          bills: [{ id: 'b1', type: 'income', amount: 1500, date: today, catId: 'w_in_resale', subCatId: '', accountId: '', note: '旧手机', tagIds: [], source: 'manual', createdAt: '2026-01-01T00:00:00Z' }]
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    // 编辑该入账（改金额）→ 物品已恢复在用，不得被重新标已售/覆盖售价
    await S.saveBill({ id: 'b1', type: 'income', amount: 1800, date: today, catId: 'w_in_resale', subCatId: '', accountId: '', note: '旧手机', tagIds: [], source: 'manual' });
    const it = S.getDB().items.filter(function (x) { return x.id === 'i1'; })[0];
    assert(it.status === 'in_use', '用户恢复的在用状态不得被覆盖，实为 ' + it.status);
    assert(it.soldPrice === 1200, '售出价不得被账单覆盖，实为 ' + it.soldPrice);
    assert(it.soldDate === '2026-01-01', '售出日不得被账单覆盖，实为 ' + it.soldDate);
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 清空全部数据：票据/时间日历一并清空';
  {
    const w = makeWindow({
      data: {
        items: [{ id: 'i1', name: '手机', kind: 'digital', status: 'in_use' }],
        tickets: {
          items: [{ id: 'tk1', type: 'rail', name: '车票', price: 100, date: today, time: '', buyDate: today, reimb: 'none', billId: '', todoId: '', createdAt: Date.now() }],
          types: []
        },
        timeline: {
          blocks: [{ id: 'b1', gid: '', date: today, start: '08:00', end: '09:00', typeId: 'other', note: '', linkHabitId: '', habitSynced: false, source: 'manual' }],
          points: [], types: [], timer: null
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    await S.resetAll();
    const db = S.getDB();
    assert(!db.tickets.items.length, '清空后票据应为空，实为 ' + db.tickets.items.length);
    assert(!db.timeline.blocks.length, '清空后时间日历块应为空，实为 ' + db.timeline.blocks.length);
    assert(!db.items.length, '清空后物品应为空');
    console.log('PASS 4. ' + cur);
  }

  cur = '5. saveBill 失败回滚：内存与磁盘一致，不残留半成品';
  {
    let failWallet = true;
    const w = makeWindow({
      data: {
        wallet: {
          accounts: [{ id: 'a1', name: '现金', icon: 'x', balance: 500 }],
          bills: [{ id: 'b0', type: 'expense', amount: 50, date: today, catId: 'w_food', subCatId: '', accountId: 'a1', note: '旧账', tagIds: [], source: 'manual', createdAt: '2026-01-01T00:00:00Z' }]
        }
      },
      routes: {
        '/api/save': function (o) {
          if (failWallet && o.body && o.body.target === 'wallet') return o.fail({ ok: false, error: 'disk full' }, 500);
          return undefined;
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    let threw = false;
    await S.saveBill({ type: 'expense', amount: 100, date: today, catId: 'w_food', subCatId: '', accountId: 'a1', note: '新账', tagIds: [], source: 'manual' })
      .catch(function () { threw = true; });
    assert(threw, '失败应抛回给调用方');
    const bills = S.getDB().wallet.bills;
    assert(bills.length === 1 && bills[0].id === 'b0', '失败回滚后不得残留新账单，实为 ' + JSON.stringify(bills.map(function (b) { return b.id; })));
    const acc = S.getDB().wallet.accounts.filter(function (a) { return a.id === 'a1'; })[0];
    assert(acc.balance === 500, '余额应回滚为磁盘态 500，实为 ' + acc.balance);
    failWallet = false;
    console.log('PASS 5. ' + cur);
  }

  cur = '6. repairData：outfits/settings 悬空引用修复要落盘';
  {
    const savedTargets = [];
    const w = makeWindow({
      data: {
        items: [{ id: 'i1', name: 'T恤', kind: 'clothing', status: 'in_use' }],
        outfits: [{ id: 'o1', date: today, itemIds: ['i1', 'ghost'], cosmeticIds: [], cosmeticQty: {}, note: '' }],
        settings: {
          idleWarnDays: 60, budget: { monthlyTotal: 0, categories: {} }, planSections: [], rememberAccount: true,
          makeupLooks: [{ id: 'l1', name: '妆', itemIds: ['ghost', 'i1'] }], outfitLooks: []
        }
      },
      onSave: function (target) { savedTargets.push(target); }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    await S.repairData();
    const o = S.getDB().outfits.filter(function (x) { return x.id === 'o1'; })[0];
    assert(o.itemIds.join(',') === 'i1', '穿搭悬空引用应被摘除，实为 ' + JSON.stringify(o.itemIds));
    const lk = (S.getDB().settings.makeupLooks || []).filter(function (x) { return x.id === 'l1'; })[0];
    assert(lk.itemIds.join(',') === 'i1', '妆容悬空引用应被摘除，实为 ' + JSON.stringify(lk.itemIds));
    assert(savedTargets.indexOf('outfits') >= 0, 'outfits 修复应落盘（persist），落盘集合: ' + savedTargets.join(','));
    assert(savedTargets.indexOf('settings') >= 0, 'settings 修复应落盘（persist），落盘集合: ' + savedTargets.join(','));
    assert(savedTargets.indexOf('events') >= 0, 'events 应一并落盘，落盘集合: ' + savedTargets.join(','));
    console.log('PASS 6. ' + cur);
  }

  console.log('========== v136-data-integrity：6 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
