/* v135-group-edit.test.js — 时间日历组编辑数据保全（P0 修复回归）
   铁律：任何修改不允许丢失用户已录入数据。
   1) 3 日行程组编辑中间段 → 首/尾段逐字段保留（P0 核心）
   2) 3 日行程组编辑首段原样保存 → 其余段保留
   3) 跨夜对（旧数据无溯源）编辑头段保持跨夜 → 对完整、不重复
   4) 跨夜对收起为当日 → 尾段随编辑意图消失、头段更新
   5) 新建跨夜对从尾段打开 → 合并表单（头段起、尾段止）整块编辑
   6) 2 日计时组（跨度>24h）编辑首段原样保存 → 次日段保留（铁律）
   7) 3 段计时组删除中间段 → 只删该段
   8) 待办物化跨夜对带尾段溯源 → 编辑头段整块保留 */
'use strict';
const { makeWindow, waitFor, waitMain, lastModal, waitNoModal, assert } = require('./helpers/harness');

let cur = '';

function ymd(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addDays(ds, n) {
  const p = ds.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2] + n);
  return ymd(d);
}
/* 周一（保证测试块都落在当前周视图内可点击） */
function mondayStr() {
  const d = new Date();
  const off = (d.getDay() + 6) % 7;
  return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - off));
}
function snap(b) {
  return [b.id, b.date, b.start, b.end, b.typeId, b.note, b.gid, b.todoId || '', b.source].join('|');
}

async function openEditor(doc, id) {
  const el = await waitFor(function () {
    return doc.querySelector('[data-tl-block="' + id + '"]');
  }, { label: '块未渲染: ' + id });
  el.click();
  return waitFor(function () {
    const m = lastModal(doc);
    return m && m.querySelector('#tl-start') ? m : null;
  }, { label: '编辑弹窗未出现' });
}

async function main() {
  const D = mondayStr();

  cur = '1. 3 日行程组编辑中间段 → 首/尾段逐字段保留';
  {
    const w = makeWindow({
      data: {
        timeline: {
          blocks: [
            { id: 'b1', gid: 'g1', todoId: 't1', date: D, start: '08:00', end: '24:00', typeId: 'other', note: 'day1', linkHabitId: '', habitSynced: false, source: 'manual' },
            { id: 'b2', gid: 'g1', todoId: 't1', date: addDays(D, 1), start: '00:00', end: '24:00', typeId: 'other', note: 'day2', linkHabitId: '', habitSynced: false, source: 'manual' },
            { id: 'b3', gid: 'g1', todoId: 't1', date: addDays(D, 2), start: '00:00', end: '20:00', typeId: 'other', note: 'day3', linkHabitId: '', habitSynced: false, source: 'manual' }
          ],
          points: [], types: [], timer: null
        },
        todos: { defs: [{ id: 't1', name: '行程', date: D, start: '08:00', due: '20:00', dueDate: addDays(D, 2), repeat: 'none', repeatOn: [], interval: 1, remindBefore: 0, linkHabitId: '', priority: 'mid', archived: false }], done: { t1: {} } }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    const before = {};
    S.timeline().blocks.forEach(function (b) { before[b.id] = snap(b); });
    const m = await openEditor(doc, 'b2');
    m.querySelector('#tl-end').value = '22:00';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const bs = S.timeline().blocks;
    assert(bs.length === 3, '编辑中间段后应仍为 3 段（其余段被删=丢数据），实为 ' + bs.length + ': ' + JSON.stringify(bs.map(snap)));
    const by = {};
    bs.forEach(function (b) { by[b.id] = b; });
    assert(by.b1 && snap(by.b1) === before.b1, 'b1 应逐字段保留');
    assert(by.b3 && snap(by.b3) === before.b3, 'b3 应逐字段保留');
    assert(by.b2 && by.b2.end === '22:00', 'b2 应更新为 22:00');
    console.log('PASS 1. ' + cur);
  }

  cur = '2. 3 日行程组编辑首段原样保存 → 其余段保留';
  {
    const w = makeWindow({
      data: {
        timeline: {
          blocks: [
            { id: 'b1', gid: 'g1', date: D, start: '08:00', end: '24:00', typeId: 'other', note: 'day1', linkHabitId: '', habitSynced: false, source: 'manual' },
            { id: 'b2', gid: 'g1', date: addDays(D, 1), start: '00:00', end: '24:00', typeId: 'other', note: 'day2', linkHabitId: '', habitSynced: false, source: 'manual' },
            { id: 'b3', gid: 'g1', date: addDays(D, 2), start: '00:00', end: '20:00', typeId: 'other', note: 'day3', linkHabitId: '', habitSynced: false, source: 'manual' }
          ],
          points: [], types: [], timer: null
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    const before = {};
    S.timeline().blocks.forEach(function (b) { before[b.id] = snap(b); });
    const m = await openEditor(doc, 'b1');
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const bs = S.timeline().blocks;
    assert(bs.length === 3, '原样保存不得删其余段，实为 ' + bs.length);
    assert(snap(bs.filter(function (b) { return b.id === 'b2'; })[0]) === before.b2, 'b2 应逐字段保留');
    assert(snap(bs.filter(function (b) { return b.id === 'b3'; })[0]) === before.b3, 'b3 应逐字段保留');
    console.log('PASS 2. ' + cur);
  }

  cur = '3. 跨夜对（旧数据）编辑头段保持跨夜 → 对完整不重复';
  {
    const w = makeWindow({
      data: {
        timeline: {
          blocks: [
            { id: 'h1', gid: 'g2', date: D, start: '22:00', end: '24:00', typeId: 'other', note: '夜', linkHabitId: '', habitSynced: false, source: 'manual' },
            { id: 't1', gid: 'g2', date: addDays(D, 1), start: '00:00', end: '07:00', typeId: 'other', note: '夜', linkHabitId: '', habitSynced: false, source: 'manual' }
          ],
          points: [], types: [], timer: null
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    const m = await openEditor(doc, 'h1');
    // 合并表单应显示整块止（07:00）；原样保存
    assert(m.querySelector('#tl-end').value === '07:00', '合并表单应显示尾段止 07:00，实为 ' + m.querySelector('#tl-end').value);
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const bs = S.timeline().blocks;
    assert(bs.length === 2, '跨夜对应仍为 2 段（不丢不重），实为 ' + bs.length + ': ' + JSON.stringify(bs.map(snap)));
    const head = bs.filter(function (b) { return b.date === D; })[0];
    const tail = bs.filter(function (b) { return b.date === addDays(D, 1); })[0];
    assert(head && head.start === '22:00' && head.end === '24:00', '头段应 22:00-24:00');
    assert(tail && tail.start === '00:00' && tail.end === '07:00', '尾段应 00:00-07:00');
    console.log('PASS 3. ' + cur);
  }

  cur = '4. 跨夜对收起为当日 → 尾段随编辑意图消失、头段更新';
  {
    const w = makeWindow({
      data: {
        timeline: {
          blocks: [
            { id: 'h1', gid: 'g2', date: D, start: '22:00', end: '24:00', typeId: 'other', note: '夜', linkHabitId: '', habitSynced: false, source: 'manual' },
            { id: 't1', gid: 'g2', date: addDays(D, 1), start: '00:00', end: '07:00', typeId: 'other', note: '夜', linkHabitId: '', habitSynced: false, source: 'manual' }
          ],
          points: [], types: [], timer: null
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    const m = await openEditor(doc, 'h1');
    m.querySelector('#tl-end').value = '23:00';
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const bs = S.timeline().blocks;
    assert(bs.length === 1, '收起为当日应只剩头段，实为 ' + bs.length + ': ' + JSON.stringify(bs.map(snap)));
    assert(bs[0].start === '22:00' && bs[0].end === '23:00', '头段应 22:00-23:00');
    console.log('PASS 4. ' + cur);
  }

  cur = '5. 新建跨夜对从尾段打开 → 合并表单整块编辑';
  {
    const w = makeWindow({ data: { timeline: { blocks: [], points: [], types: [], timer: null } } });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    await waitFor(function () { return doc.getElementById('tl-add-block') ? true : null; }, { label: '卡头未渲染' });
    doc.getElementById('tl-add-block').click();
    const m1 = await waitFor(function () {
      const m = lastModal(doc);
      return m && m.querySelector('#tl-start') ? m : null;
    }, { label: '录入弹窗未出现' });
    m1.querySelector('#tl-date').value = D;
    m1.querySelector('#tl-start').value = '22:00';
    m1.querySelector('#tl-end').value = '07:00';
    m1.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    let bs = S.timeline().blocks;
    assert(bs.length === 2, '跨夜应拆 2 段，实为 ' + bs.length);
    const tail0 = bs.filter(function (b) { return b.date === addDays(D, 1); })[0];
    assert(tail0 && tail0.tailOf, '新建尾段应带溯源 tailOf');
    // 从尾段打开 → 合并表单（头段起22:00、尾段止07:00）改备注保存
    const m2 = await openEditor(doc, tail0.id);
    assert(m2.querySelector('#tl-date').value === D, '合并表单日期应为头段日 ' + D + '，实为 ' + m2.querySelector('#tl-date').value);
    assert(m2.querySelector('#tl-start').value === '22:00', '合并表单应显示头段起 22:00');
    assert(m2.querySelector('#tl-end').value === '07:00', '合并表单应显示尾段止 07:00');
    m2.querySelector('#tl-note').value = '改备注';
    m2.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    bs = S.timeline().blocks;
    assert(bs.length === 2, '整块编辑后应仍为 2 段，实为 ' + bs.length + ': ' + JSON.stringify(bs.map(snap)));
    const head = bs.filter(function (b) { return b.date === D; })[0];
    const tail = bs.filter(function (b) { return b.date === addDays(D, 1); })[0];
    assert(head && head.start === '22:00' && head.end === '24:00' && head.note === '改备注', '头段应更新备注、时长不变');
    assert(tail && tail.start === '00:00' && tail.end === '07:00', '尾段应保留 00:00-07:00');
    console.log('PASS 5. ' + cur);
  }

  cur = '6. 2 日计时组（跨度>24h）编辑首段原样保存 → 次日段保留（铁律）';
  {
    const w = makeWindow({
      data: {
        timeline: {
          blocks: [
            { id: 'v1', gid: 'g3', date: D, start: '08:00', end: '24:00', typeId: 'other', note: '计时', linkHabitId: '', habitSynced: false, source: 'timer' },
            { id: 'v2', gid: 'g3', date: addDays(D, 1), start: '00:00', end: '20:00', typeId: 'other', note: '计时', linkHabitId: '', habitSynced: false, source: 'timer' }
          ],
          points: [], types: [], timer: null
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    const before = {};
    S.timeline().blocks.forEach(function (b) { before[b.id] = snap(b); });
    const m = await openEditor(doc, 'v1');
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    const bs = S.timeline().blocks;
    assert(bs.length === 2, '次日段被删=丢数据，实为 ' + bs.length + ': ' + JSON.stringify(bs.map(snap)));
    assert(snap(bs.filter(function (b) { return b.id === 'v2'; })[0]) === before.v2, 'v2 应逐字段保留');
    console.log('PASS 6. ' + cur);
  }

  cur = '7. 3 段计时组删除中间段 → 只删该段';
  {
    const w = makeWindow({
      data: {
        timeline: {
          blocks: [
            { id: 'v1', gid: 'g4', date: D, start: '08:00', end: '24:00', typeId: 'other', note: '', linkHabitId: '', habitSynced: false, source: 'timer' },
            { id: 'v2', gid: 'g4', date: addDays(D, 1), start: '00:00', end: '24:00', typeId: 'other', note: '', linkHabitId: '', habitSynced: false, source: 'timer' },
            { id: 'v3', gid: 'g4', date: addDays(D, 2), start: '00:00', end: '12:00', typeId: 'other', note: '', linkHabitId: '', habitSynced: false, source: 'timer' }
          ],
          points: [], types: [], timer: null
        }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    const m = await openEditor(doc, 'v2');
    m.querySelector('[data-x=del]').click();
    const cf = await waitFor(function () {
      const mm = lastModal(doc);
      return mm && mm.querySelector('[data-act=yes]') ? mm : null;
    }, { label: '删除确认未出现' });
    cf.querySelector('[data-act=yes]').click();
    await waitNoModal(doc);
    const ids = S.timeline().blocks.map(function (b) { return b.id; }).sort();
    assert(ids.join(',') === 'v1,v3', '应只删 v2，实为 ' + ids.join(','));
    console.log('PASS 7. ' + cur);
  }

  cur = '8. 待办物化跨夜对带尾段溯源 → 编辑头段整块保留';
  {
    const w = makeWindow({
      data: {
        todos: {
          defs: [{ id: 't1', name: '夜班', date: D, start: '22:00', due: '07:00', repeat: 'none', repeatOn: [], interval: 1, remindBefore: 0, linkHabitId: '', priority: 'mid', archived: false }],
          done: {}
        },
        timeline: { blocks: [], points: [], types: [], timer: null }
      }
    });
    if (!(await waitMain(w))) throw new Error('no main');
    const S = w.Storage;
    const doc = w.document;
    w.App.go('timeline');
    await S.setTodoDone('t1', D, 'done');
    let bs = S.timeline().blocks;
    assert(bs.length === 2, '物化跨夜对应拆 2 段，实为 ' + bs.length);
    const tail0 = bs.filter(function (b) { return b.date === addDays(D, 1); })[0];
    assert(tail0 && tail0.tailOf, '物化尾段应带溯源 tailOf');
    w.App.go('timeline'); // 物化后重绘周视图（直接调 Storage 不触发渲染）
    const m = await openEditor(doc, bs.filter(function (b) { return b.date === D; })[0].id);
    m.querySelector('[data-x=s]').click();
    await waitNoModal(doc);
    bs = S.timeline().blocks;
    assert(bs.length === 2, '物化对应整块保留，实为 ' + bs.length + ': ' + JSON.stringify(bs.map(snap)));
    const head = bs.filter(function (b) { return b.date === D; })[0];
    const tail = bs.filter(function (b) { return b.date === addDays(D, 1); })[0];
    assert(head && head.start === '22:00' && head.end === '24:00', '头段应保留');
    assert(tail && tail.start === '00:00' && tail.end === '07:00', '尾段应保留');
    console.log('PASS 8. ' + cur);
  }

  console.log('========== v135-group-edit：8 项全部通过 ==========');
}

main().catch(function (e) {
  console.log('FAIL: ' + (cur ? cur + ' — ' : '') + (e && e.message || e));
  process.exit(1);
});
