/* models.js — 数据模型、默认分类、成本计算引擎 v3 */
window.Models = (function () {
  const U = window.Utils;

  /* 默认分类树：每次调用返回新字面量（调用方可安全改写，不污染全局）；
     __DEFAULT_CATEGORIES__ 为打包注入的完整树，缺失时回退全空骨架 */
  function defaultCategories() {
    return window.__DEFAULT_CATEGORIES__ || {
      digital: [], clothing: [], life: [],
      foodCuisine: [], foodType: [], meal: [], foodTag: [],
      occasion: [], season: [], tagPresets: [], condition: [],
      remainLevel: [], sizeSystem: [], skinType: [], usageFreq: [], washMethod: []
    };
  }

  /* 钱袋分类兜底：服务端未下发 wallet.cats 时（如旧 exe 未重编译），前端仍可用完整主流记账分类树 */
  function defaultWalletCats() {
    const P = function (id, name, icon, children) {
      return { id: id, name: name, icon: icon, children: children || [] };
    };
    const C = function (id, name, icon) { return { id: id, name: name, icon: icon }; };
    return {
      expense: [
        P('w_food', '食品餐饮', 'color_ic_parent_restaurant', [
          C('w_food_breakfast', '早餐', 'color_ic_restaurant_breakfast'), C('w_food_lunch', '午餐', 'color_ic_restaurant_lunch'),
          C('w_food_dinner', '晚餐', 'color_ic_restaurant_dinner'), C('w_food_snack', '休闲零食', 'color_ic_restaurant_snacks'),
          C('w_food_fresh', '生鲜食品', 'color_ic_restaurant_fresh'), C('w_food_foodstuff', '粮油调味', 'color_ic_restaurant_foodstuff'),
          C('w_food_treat', '请客吃饭', 'color_ic_restaurant_treat'), C('w_food_wine', '饮料酒水', 'color_ic_restaurant_wine'),
          C('w_food_other', '其他', 'color_ic_parent_restaurant')]),
        P('w_shop', '购物消费', 'color_ic_parent_shopping', [
          C('w_shop_digital', '手机数码', 'color_ic_shopping_phone'), C('w_shop_clothing', '服饰运动', 'color_ic_shopping_motion'),
          C('w_shop_beauty', '个护美妆', 'color_ic_shopping_makeup'), C('w_shop_watch', '配饰腕表', 'color_ic_shopping_watch'),
          C('w_shop_appliance', '生活电器', 'color_ic_shopping_electric'), C('w_shop_home', '日常家居', 'color_ic_shopping_home'),
          C('w_shop_baby', '母婴玩具', 'color_ic_shopping_baby'), C('w_shop_office', '办公用品', 'color_ic_shopping_office'),
          C('w_shop_pets', '宠物用品', 'color_ic_shopping_pets'), C('w_shop_virtual', '虚拟充值', 'color_ic_shopping_recharge'),
          C('w_shop_renovation', '装修装饰', 'color_ic_shopping_renovation'), C('w_shop_other', '其他', 'color_ic_parent_shopping')]),
        P('w_traffic', '出行交通', 'color_ic_parent_traffic', [
          C('w_tf_taxi', '打车', 'color_ic_traffic_taxi'), C('w_tf_public', '公共交通', 'color_ic_traffic_bus'),
          C('w_tf_fuel', '加油', 'color_ic_traffic_oil'), C('w_tf_park', '停车费', 'color_ic_traffic_parking'),
          C('w_tf_maintain', '保养修车', 'color_ic_traffic_maintain'), C('w_tf_train', '火车', 'color_ic_traffic_train'),
          C('w_tf_flight', '飞机', 'color_ic_traffic_aircraft'), C('w_tf_other', '其他', 'color_ic_parent_traffic')]),
        P('w_home', '居家生活', 'color_ic_parent_home', [
          C('w_hm_rent', '房租还贷', 'color_ic_home_loan'), C('w_hm_water', '水费', 'color_ic_home_water'),
          C('w_hm_power', '电费', 'color_ic_home_electricity_fees'), C('w_hm_gas', '燃气费', 'color_ic_home_gas'),
          C('w_hm_property', '物业费', 'color_ic_home_property'), C('w_hm_net', '话费宽带', 'color_ic_home_telephone_bill'),
          C('w_hm_parking', '车位费', 'color_ic_home_parking_lot'), C('w_hm_clean', '家政清洁', 'color_ic_home_husekeeping'),
          C('w_hm_other', '其他', 'color_ic_parent_home')]),
        P('w_fun', '休闲娱乐', 'color_ic_parent_game', [
          C('w_fn_travel', '旅游度假', 'color_ic_game_travel'), C('w_fn_movie', '电影唱歌', 'color_ic_game_film'),
          C('w_fn_sport', '运动健身', 'color_ic_game_keep_fit'), C('w_fn_chess', '棋牌桌游', 'color_ic_game_chess'),
          C('w_fn_show', '演出', 'color_ic_game_show'), C('w_fn_bar', '酒吧', 'color_ic_game_bar'),
          C('w_fn_bath', '足浴按摩', 'color_ic_game_foot_bath'), C('w_fn_other', '其他', 'color_ic_parent_game')]),
        P('w_edu', '文化教育', 'color_ic_parent_education', [
          C('w_ed_book', '书报杂志', 'color_ic_education_book'), C('w_ed_train', '培训考试', 'color_ic_education_train'),
          C('w_ed_tuition', '学费', 'color_ic_education_tuition'), C('w_ed_other', '其他', 'color_ic_parent_education')]),
        P('w_medical', '健康医疗', 'color_ic_parent_medical', [
          C('w_md_drug', '买药', 'color_ic_medical_medicine'), C('w_md_hospital', '医院', 'color_ic_medical_hospital'),
          C('w_md_care', '滋补保健', 'color_ic_medical_healthcare'), C('w_md_other', '其他', 'color_ic_parent_medical')]),
        P('w_gift', '送礼人情', 'color_ic_parent_gift', [
          C('w_gf_present', '礼物', 'color_ic_gift_gift'), C('w_gf_redpacket', '红包', 'color_ic_gift_red_paper'),
          C('w_gf_elder', '孝敬长辈', 'color_ic_gift_filial_piety'), C('w_gf_reward', '打赏', 'color_ic_gift_reward'),
          C('w_gf_lend', '借出', 'color_ic_gift_lend'), C('w_gf_other', '其他', 'color_ic_parent_gift')]),
        P('w_pet', '宠物', 'color_ic_shopping_pets', [
          C('w_pt_food', '宠物食品', 'color_ic_shopping_pets'), C('w_pt_medical', '宠物医疗', 'color_ic_medical_medicine'),
          C('w_pt_groom', '宠物美容', 'color_ic_shopping_pets'), C('w_pt_other', '其他', 'color_ic_shopping_pets')]),
        P('w_other_exp', '其他支出', 'color_ic_parent_other', [
          C('w_oe_charity', '慈善捐助', 'color_ic_other_charitable'), C('w_oe_loss', '罚款赔偿', 'color_ic_other_fine'),
          C('w_oe_invest', '理财支出', 'color_ic_stock_out'), C('w_oe_other', '其他', 'color_ic_parent_other')])
      ],
      income: [
        C('w_in_wages', '工资', 'color_ic_income_wages'), C('w_in_bonus', '奖金', 'color_ic_income_bonus'),
        C('w_in_subsidy', '补贴', 'color_ic_income_subsidy'), C('w_in_parttime', '兼职外快', 'color_ic_income_part_time_job'),
        C('w_in_reimb', '报销', 'color_ic_income_reimbursement'), C('w_in_gift', '礼金人情', 'color_ic_income_cash_gift'),
        C('w_in_borrow', '借入', 'color_ic_income_borrow'), C('w_in_resale', '二手闲置', 'color_ic_income_second_hand'),
        C('w_in_finance', '理财盈利', 'color_ic_income_manager_money'), C('w_in_winning', '中奖', 'color_ic_income_winning'),
        C('w_in_other', '其他', 'color_ic_income_other')
      ]
    };
  }

  /* 默认设置（Storage.loadAll 以 Object.assign 与盘上设置浅合并）：注意 requiredFields/budget/
     planSections 是整体替换语义——盘上只带部分键时不会与默认值逐键合并 */
  function defaultSettings() {
    return {
      idleWarnDays: 60, currency: '¥', theme: 'light', rememberAccount: false,
      requiredFields: { name: true, category: true, purchaseDate: true, purchasePrice: true },
      budget: { monthlyTotal: 0, categories: { clothing: 0, life: 0, food: 0, digital: 0 } },
      planSections: [
        { id: 'kpi', enabled: true, fixed: true },
        { id: 'composition', enabled: true, fixed: true },
        { id: 'monthly', enabled: true },
        { id: 'budget', enabled: true },
        { id: 'wTrend', enabled: true },
        { id: 'wCatPie', enabled: true },
        { id: 'expiry', enabled: true },
        { id: 'idle', enabled: true },
        { id: 'cpw', enabled: true },
        { id: 'game', enabled: true },
        { id: 'empty', enabled: true },
        { id: 'valueTrend', enabled: true },
        { id: 'foodStats', enabled: true },
        { id: 'resale', enabled: false },
        { id: 'seasonOccasion', enabled: false },
        { id: 'wearTrend', enabled: false },
        { id: 'deviceRank', enabled: false }
      ],
      makeupLooks: [], customTags: []
    };
  }

  /* 空库骨架（schema version 3）：仅新建/初始化场景用，实际加载走 Storage.loadAll 组装 */
  function emptyDB() {
    return {
      version: 3, items: [], outfits: [], food: [], events: [],
      categories: defaultCategories(), settings: defaultSettings()
    };
  }

  /* ---------- 分类（v1.0.1：数码=device/game 共用 digital 树） ---------- */
  function catList(db, kind) {
    if (kind === 'device' || kind === 'game' || kind === 'digital') return db.categories.digital || [];
    return db.categories[kind] || [];
  }

  function findCategory(db, item) {
    const list = catList(db, item.kind);
    return list.find(function (c) { return c.id === item.categoryId; }) || null;
  }

  function findSubCategory(db, item) {
    const l1 = findCategory(db, item);
    if (!l1 || !l1.children) return null;
    return l1.children.find(function (c) { return c.id === item.subCategoryId; }) || null;
  }

  function isGameItem(item) {
    return item.categoryId === 'game' || String(item.subCategoryId || '').indexOf('gm_') === 0;
  }

  /* ---------- 成本 ---------- */
  /* ownInvested 自身投入 = 购入价 + 维修流水（type='repair'）。
     负购入价按 0 处理：负投入会把日均/次均打成负数（脏数据兜底）。 */
  function ownInvested(db, item) {
    let sum = Math.max(0, Number(item.purchasePrice) || 0);
    db.events.forEach(function (e) {
      if (e.itemId === item.id && e.type === 'repair') sum += Number(e.cost) || 0;
    });
    return sum;
  }

  /* 维修流水逐条（成本审计用） */
  function repairEventsOf(db, item) {
    return db.events.filter(function (e) {
      return e.itemId === item.id && e.type === 'repair';
    }).map(function (e) {
      return { id: e.id, date: e.date || '', cost: Number(e.cost) || 0, note: e.note || '' };
    });
  }

  /* 从 startId 沿 parentItemId 向上走，是否能到达 targetId（循环挂靠检测用，50 层封顶防脏数据死循环） */
  function parentChainReaches(db, startId, targetId) {
    let cur = startId, n = 0;
    while (cur && n++ < 50) {
      if (cur === targetId) return true;
      const p = (db.items || []).find(function (x) { return x && x.id === cur; });
      cur = p ? (p.parentItemId || '') : '';
    }
    return false;
  }

  /* 挂靠配件（parentItemId 指向本机的子物品）：只挂一层，孙配件不再递归。
     循环挂靠防御（A↔B 互挂/自挂等脏数据）：若本机自己又挂在该"配件"名下（父链回环），
     该"配件"实为本机的祖先/自身，不得计入本机总投入（防互相重复计价/自身价格算两遍） */
  function accessoryItemsOf(db, item) {
    return db.items.filter(function (i) {
      return i && i.parentItemId === item.id && !parentChainReaches(db, item.id, i.id);
    });
  }

  /* totalInvested 总投入（TCO）= 自身投入 + 挂靠配件各自投入（配件挂靠 TCO，设计口径） */
  function totalInvested(db, item) {
    let sum = ownInvested(db, item);
    accessoryItemsOf(db, item).forEach(function (i) {
      sum += ownInvested(db, i);
    });
    return sum;
  }

  /* 使用周期截止日：已售出(soldDate) > 状态非在用(retiredAt) > 现在。
     物品一旦非在用，日均使用成本/使用天数/吃灰/开封时长等使用类指标全部冻结为固定值，
     不再随时间刷新（v1.1.0 用户要求）。 */
  function useEndDate(item, now) {
    return U.parseDate(item.soldDate) || U.parseDate(item.retiredAt) || (now || new Date());
  }

  /* 数值归一：null/undefined/''/NaN → null（空=未填），其余转 Number */
  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return isNaN(n) ? null : n;
  }

  /* 单物品成本核算（返回值带 breakdown 审计明细）：持有天数≥1（当日购入按 1 天，防除零）、
     寿命/残值率 item→分类→默认三级回退、负购入价按 0（防日均/次均为负的脏数据） */
  function calcItemCost(db, item, now) {
    now = now || new Date();
    const cat = findCategory(db, item) || {};
    const pDate = U.parseDate(item.purchaseDate) || now;
    const soldDate = U.parseDate(item.soldDate);
    const retiredAt = U.parseDate(item.retiredAt);
    const endDate = useEndDate(item, now);
    const heldDays = Math.max(1, U.daysBetween(pDate, endDate));

    // 总投入构成（可审计）：购入价 + 维修流水 + 配件挂靠（与 totalInvested 同口径，拆开算便于出 breakdown）
    const base = Math.max(0, Number(item.purchasePrice) || 0);
    const repairs = repairEventsOf(db, item);
    const repairCost = repairs.reduce(function (a, b) { return a + b.cost; }, 0);
    const accessories = accessoryItemsOf(db, item).map(function (i) {
      return { id: i.id, name: i.name || '', amount: ownInvested(db, i) };
    });
    const accessoriesTotal = accessories.reduce(function (a, b) { return a + b.amount; }, 0);
    const invested = base + repairCost + accessoriesTotal;

    // 寿命：item 优先（空/0/负数=未填，落到分类），分类空/0/负数落到默认 5 年
    const lyItem = numOrNull(item.estimatedLifeYears);
    const lyCat = numOrNull(cat.lifeYears);
    const lifeYears = (lyItem !== null && lyItem > 0) ? lyItem : ((lyCat !== null && lyCat > 0) ? lyCat : 5);
    // 残值率：item 优先（空=未填），再分类（显式 0 是合法值，不得被 0.1 默认吞掉），再默认 0.1
    let residualRate = numOrNull(item.residualRate);
    if (residualRate === null) residualRate = numOrNull(cat.residualRate);
    if (residualRate === null) residualRate = 0.1;
    const usedRatio = Math.min(1, heldDays / (lifeYears * 365));
    const value = base * (residualRate + (1 - residualRate) * (1 - usedRatio));
    const dailyCost = invested / heldDays;

    // 使用次数：手动累计（life/clothing/digital 通用）
    const useCount = Number(item.useCount) || 0;
    const wearCount = totalWearCount(db, item);
    const playHours = Number(item.playHours) || 0;

    // 次均成本分母（不重复计）：
    // - clothing：穿着次数 = 穿搭自动(autoWearMap) + 手动(manualWearCount)；usageLog 是台账与 manualWearCount 同步，不叠加
    // - life/数码/游戏：useCount（与 usageLog 同步的总数）；0 次 → null
    // - clothing 分母只认穿着次数，历史脏数据里的 useCount 不得混入（v117 修正）
    let costPerUse = null, perUse = null;
    if (item.kind === 'clothing') {
      if (wearCount > 0) {
        costPerUse = invested / wearCount;
        perUse = {
          denominator: 'wear', count: wearCount,
          auto: autoWearMap(db)[item.id] || 0, manual: Number(item.manualWearCount) || 0
        };
      }
    } else if (useCount > 0) {
      costPerUse = invested / useCount;
      perUse = { denominator: 'use', count: useCount };
    }

    const costPerHour = playHours > 0 ? invested / playHours : null;
    // 售出回血（甲4）：只要填了售出价就算净成本/回血率（售出日期缺失也不挡展示）；
    // ''/null/undefined 视为未填
    let netCost = null, recoveryRate = null;
    const sp = item.soldPrice;
    if (sp !== null && sp !== undefined && sp !== '' && !isNaN(Number(sp))) {
      netCost = invested - (Number(sp) || 0);
      recoveryRate = invested > 0 ? (Number(sp) || 0) / invested : null;
    }
    return {
      heldDays: heldDays, invested: invested, dailyCost: dailyCost,
      monthlyCost: dailyCost * 30, currentValue: value, usedRatio: usedRatio,
      lifeYears: lifeYears, costPerUse: costPerUse, costPerHour: costPerHour,
      netCost: netCost, recoveryRate: recoveryRate,
      /* breakdown：成本构成审计（v117）——总投入/天数/次均分母每一步可复核 */
      breakdown: {
        formula: '总投入 = 购入价 + 维修流水 + 配件挂靠',
        invested: invested, purchase: base,
        repairCost: repairCost, repairs: repairs,
        accessories: accessories, accessoriesTotal: accessoriesTotal,
        heldDays: {
          purchaseDate: item.purchaseDate || '',
          from: U.todayStr(pDate), to: U.todayStr(endDate),
          source: soldDate ? 'soldDate' : (retiredAt ? 'retiredAt' : 'now'),
          days: heldDays
        },
        perUse: perUse,
        perHour: playHours > 0 ? { hours: playHours } : null
      }
    };
  }

  /* ---------- 使用流水（所有物品通用） ---------- */
  /**
   * usageLog: [{id, date, delta, source:'manual'|'outfit'|'edit', note}]
   * useCount = 与流水保持同步（增删流水时联动）
   */
  function logSum(item) {
    return (item.usageLog || []).reduce(function (a, b) { return a + (Number(b.delta) || 0); }, 0);
  }

  /* 追加使用流水并同步总数：clothing 记入手动穿着 manualWearCount，其余记入 useCount。
     增/删必须成对走 appendUsageLog/removeUsageLogEntry，直接改总数会与流水对不上 */
  function appendUsageLog(item, delta, source, note, refId, date) {
    if (!item.usageLog) item.usageLog = [];
    item.usageLog.push({
      id: U.uid(), date: date || U.todayStr(), delta: delta,
      source: source || 'manual', note: note || '', refId: refId || '',
      at: new Date().toISOString()
    });
    // 同步总数：衣服计入手动部分，其他计入 useCount
    if (item.kind === 'clothing') {
      item.manualWearCount = Math.max(0, (Number(item.manualWearCount) || 0) + delta); // 钳 0 与 remove 对称（防负值穿底）
    } else {
      item.useCount = Math.max(0, (Number(item.useCount) || 0) + delta);
    }
    return item;
  }

  /* 按流水 id 删除并回退总数（与 appendUsageLog 对称；总数下限钳 0） */
  function removeUsageLogEntry(item, logId) {
    const idx = (item.usageLog || []).findIndex(function (l) { return l.id === logId; });
    if (idx < 0) return item;
    const entry = item.usageLog[idx];
    item.usageLog.splice(idx, 1);
    const d = Number(entry.delta) || 0;
    if (item.kind === 'clothing') {
      item.manualWearCount = Math.max(0, (Number(item.manualWearCount) || 0) - d);
    } else {
      item.useCount = Math.max(0, (Number(item.useCount) || 0) - d);
    }
    return item;
  }

  /* ---------- 穿着次数：自动（穿搭打卡）+ 手动 ---------- */
  function autoWearMap(db) {
    const map = {};
    db.outfits.forEach(function (o) {
      (o.itemIds || []).forEach(function (id) {
        map[id] = (map[id] || 0) + 1;
      });
    });
    return map;
  }

  /* 穿着/使用次数口径：clothing=穿搭自动(autoWearMap)+手动；life 直接用 useCount（美妆不走穿搭） */
  function totalWearCount(db, item) {
    if (item.kind === 'life') return Number(item.useCount) || 0;
    const auto = autoWearMap(db)[item.id] || 0;
    return auto + (Number(item.manualWearCount) || 0);
  }

  /* 只读展示模型：克隆物品并附 autoWear/manualWear/wearCount/cost 计算字段，绝不改库内对象 */
  function itemsWithComputed(db) {
    return db.items.map(function (it) {
      const clone = Object.assign({}, it);
      clone.autoWear = autoWearMap(db)[clone.id] || 0;
      clone.manualWear = Number(clone.manualWearCount) || 0;
      clone.wearCount = totalWearCount(db, clone);
      clone.cost = calcItemCost(db, clone);
      return clone;
    });
  }

  /* ---------- 化妆品：开封/PAO/临期 ---------- */
  function lifeStatus(item, now) {
    now = now || new Date();
    // 非在用物品：开封时长等使用类指标冻结在截止日（PAO 到期日本身客观不变）
    const end = useEndDate(item, now);
    const opened = U.parseDate(item.openedDate);
    const pao = Number(item.paoMonths) || 0;
    let paoExpiry = null, daysLeft = null, state = 'ok';
    if (opened && pao > 0) {
      const exp = new Date(opened);
      // PAO 到期=开封日+N 月：先归 1 号再加月、日期夹回目标月最后一天（防 1/31+1 月滚到 3/3）
      const _day = exp.getDate();
      exp.setDate(1);
      exp.setMonth(exp.getMonth() + pao);
      exp.setDate(Math.min(_day, new Date(exp.getFullYear(), exp.getMonth() + 1, 0).getDate()));
      paoExpiry = U.todayStr(exp);
      daysLeft = U.daysBetween(now, exp);
      if (daysLeft < 0) state = 'expired';
      else if (daysLeft <= 30) state = 'near';
    }
    return {
      openedDays: opened ? U.daysBetween(opened, end) : null,
      paoExpiry: paoExpiry, paoDaysLeft: daysLeft, paoState: state,
      isEmptied: item.status === 'empty' || item.remainLevel === '空',
      emptyDate: item.emptyDate || '',
      repurchase: !!item.repurchase
    };
  }

  function expiryList(db, now) {
    now = now || new Date();
    const out = [];
    db.items.forEach(function (it) {
      // 已离开（售出/转赠/报废）的物品不再提醒临期与保修
      if (it.status === 'sold' || it.status === 'gifted' || it.status === 'broken') return;
      if (it.kind === 'life') {
        const s = lifeStatus(it, now);
        if (s.paoState === 'near' || s.paoState === 'expired') {
          out.push({ item: it, daysLeft: s.paoDaysLeft, kind: 'pao', label: s.paoState === 'expired' ? '已过期' : '临期' });
        }
      }
      if (it.warrantyEnd) {
        const w = U.parseDate(it.warrantyEnd);
        if (w) {
          const d = U.daysBetween(now, w);
          if (d < 0) out.push({ item: it, daysLeft: d, kind: 'warranty', label: '保修已过' });
          else if (d <= 30) out.push({ item: it, daysLeft: d, kind: 'warranty', label: '保修临期' });
        }
      }
    });
    return out.sort(function (a, b) { return a.daysLeft - b.daysLeft; });
  }

  function emptyList(db) {
    return db.items.filter(function (i) {
      return i.kind === 'life' && (i.status === 'empty' || i.remainLevel === '空' || i.repurchase);
    });
  }

  /* ---------- 美食统计 ---------- */
  function foodStats(db) {
    const recs = db.food.slice();
    const now = new Date();
    const mk = U.monthKey(U.todayStr(now));
    const month = recs.filter(function (r) { return U.monthKey(r.date) === mk; });
    function sum(arr, f) { return arr.reduce(function (a, b) { return a + (f(b) || 0); }, 0); }
    const byMeal = {}, byType = {}, byTag = {}, byCuisine = {};
    recs.forEach(function (r) {
      byMeal[r.meal || '其他'] = (byMeal[r.meal || '其他'] || 0) + 1;
      byType[r.foodType || '其他'] = (byType[r.foodType || '其他'] || 0) + 1;
      byCuisine[r.foodCuisine || '其他'] = (byCuisine[r.foodCuisine || '其他'] || 0) + 1;
      (r.tags || []).forEach(function (t) { byTag[t] = (byTag[t] || 0) + 1; });
    });
    return {
      total: recs.length,
      monthCount: month.length,
      monthSpend: sum(month, function (r) { return Number(r.price) || 0; }),
      totalSpend: sum(recs, function (r) { return Number(r.price) || 0; }),
      monthCalories: sum(month, function (r) { return Number(r.calories) || 0; }),
      // 评分均值只统计「有评分」的记录（0 星是有效评分要计入；未评分不计）——
      // 此前用 truthy 过滤分母，[0,5] 会算成 5.0（0 星被双双漏掉）
      avgRating: (function () {
        const rated = recs.filter(function (r) { return r.rating != null && r.rating !== ''; });
        return rated.length ? rated.reduce(function (s, r) { return s + (Number(r.rating) || 0); }, 0) / rated.length : 0;
      })(),
      byMeal: byMeal, byType: byType, byTag: byTag, byCuisine: byCuisine
    };
  }

  /* 吃灰天数（距上次使用的天数）：取 手动lastUsedDate / 穿搭流水 / 使用流水 三者最近一天，
     都没有才按购入日起算（v1.0.9 修正：美妆/数码此前只看购入日，天天在用也显示吃灰） */
  function idleDaysOf(db, i, now) {
    now = now || new Date();
    // 非在用物品：吃灰天数冻结在截止日，不再随时间增长
    const end = useEndDate(i, now);
    const d0 = function (s) {
      const d = U.daysBetween(U.parseDate(s), end);
      return d == null ? 0 : d;
    };
    let last = i.lastUsedDate || '';
    if (i.kind === 'clothing') {
      const w = lastWearDate(db, i.id);
      if (w && w > last) last = w;
    }
    (i.usageLog || []).forEach(function (l) {
      if (l && l.date && l.date > last) last = l.date;
    });
    return last ? d0(last) : d0(i.purchaseDate);
  }

  /* ---------- 汇总 ---------- */
  // 钱袋（记账）统计：与物品/美食合并时，已关联物品的账单金额只算一次
  // （账单里算过、物品购入里也有 → 差值扣除），未记账的物品购入照常计。
  function walletStats(db) {
    const bills = ((db.wallet || {}).bills) || [];
    const monthExpense = {}, monthIncome = {}, monthLinked = {};
    let curExp = 0, curInc = 0, curLinked = 0;
    const byCat = {};
    const mk = U.monthKey(U.todayStr());
    bills.forEach(function (b) {
      const k = U.monthKey(b.date || '');
      const a = Math.abs(Number(b.amount) || 0);
      if (b.type === 'income') {
        monthIncome[k] = (monthIncome[k] || 0) + a;
        if (k === mk) curInc += a;
      } else if (b.type === 'expense') {
        monthExpense[k] = (monthExpense[k] || 0) + a;
        // 已关联物品词条或美食条目的账单，在合并口径里不再重复计（P0 修复：正餐账单曾被算两遍）
        const linked = b.itemId || b.foodId;
        if (linked) monthLinked[k] = (monthLinked[k] || 0) + a;
        if (k === mk) {
          curExp += a;
          if (linked) curLinked += a;
          const key = b.subCatId || b.catId || 'other';
          byCat[key] = (byCat[key] || 0) + a;
        }
      }
    });
    return {
      monthExpense: curExp, monthIncome: curInc,
      monthUnlinkedExpense: Math.max(0, curExp - curLinked), monthLinkedExpense: curLinked,
      monthlyExpense: monthExpense, monthlyIncome: monthIncome, monthlyLinkedExpense: monthLinked,
      byCat: byCat, billCount: bills.length
    };
  }

  /* 总览汇总：口径混用需留意——totalInvest 含全部物品（含已售），activeInvest/bookValue/idle
     等只算在用（剔除已售/已赠）；combinedMonthSpend=账单支出+物品购入+美食−已关联账单（防重复计） */
  function summary(db, now) {
    now = now || new Date();
    const list = itemsWithComputed(db);
    const active = list.filter(function (i) { return i.status !== 'sold' && i.status !== 'gifted'; });
    const devices = active.filter(function (i) { return i.kind === 'device'; });
    const games = active.filter(function (i) { return i.kind === 'game'; });
    const clothes = active.filter(function (i) { return i.kind === 'clothing'; });
    const lifes = active.filter(function (i) { return i.kind === 'life'; });

    function sum(arr, f) { return arr.reduce(function (a, b) { return a + (f(b) || 0); }, 0); }

    const totalInvest = sum(list, function (i) { return ownInvested(db, i); });
    const activeInvest = sum(active, function (i) { return ownInvested(db, i); });
    const bookValue = sum(active, function (i) { return i.cost.currentValue; });
    const resalePotential = sum(active, function (i) { return Number(i.estimatedResalePrice) || 0; });

    const mk = U.monthKey(U.todayStr(now));
    const monthNew = list.filter(function (i) { return U.monthKey(i.purchaseDate) === mk; });
    const monthSpend = sum(monthNew, function (i) { return Number(i.purchasePrice) || 0; });

    const idleDays = function (i) { return idleDaysOf(db, i, now); };
    const idleList = active.map(function (i) { return { item: i, idle: idleDays(i) }; })
      .sort(function (a, b) { return b.idle - a.idle; });

    const gameStatusCount = { unopened: 0, playing: 0, finished: 0, dropped: 0 };
    games.forEach(function (g) {
      const s = g.gameStatus || 'unopened';
      if (gameStatusCount[s] !== undefined) gameStatusCount[s]++;
    });

    const monthly = {};
    list.forEach(function (i) {
      const k = U.monthKey(i.purchaseDate);
      monthly[k] = (monthly[k] || 0) + (Number(i.purchasePrice) || 0);
    });

    const cpwList = clothes.map(function (c) {
      return { item: c, cpw: c.cost.costPerUse, wear: c.wearCount };
    }).sort(function (a, b) { return (a.cpw === null ? 9e9 : a.cpw) - (b.cpw === null ? 9e9 : b.cpw); });

    const lifeUseList = lifes.map(function (c) {
      return { item: c, cpw: c.cost.costPerUse, uses: c.useCount };
    }).sort(function (a, b) { return (a.cpw === null ? 9e9 : a.cpw) - (b.cpw === null ? 9e9 : b.cpw); });

    // 本月消费分类（预算用）
    const catSpend = { digital: 0, clothing: 0, life: 0, food: 0 };
    list.forEach(function (i) {
      if (U.monthKey(i.purchaseDate) !== mk) return;
      const k = i.kind === 'device' || i.kind === 'game' ? 'digital' : i.kind;
      if (catSpend[k] !== undefined) catSpend[k] += Number(i.purchasePrice) || 0;
    });
    // v1.2.9 性能：foodStats 原三连调合并为一次（同一 db 内是纯函数，结果一致）
    const fstat = foodStats(db);
    catSpend.food = fstat.monthSpend;

    // 估值趋势（近 12 月账面估值简化：当前值 + 未过折旧部分）
    const wstat = walletStats(db);
    // 综合花费（合并口径）：账单支出 + 物品购入 + 美食 − 已关联物品的账单（防重复计）
    const combinedMonthSpend = wstat.monthExpense + monthSpend + (fstat.monthSpend || 0) - wstat.monthLinkedExpense;
    return {
      items: list,
      counts: { all: list.length, device: devices.length, game: games.length, clothing: clothes.length, life: lifes.length },
      totalInvest: totalInvest, activeInvest: activeInvest, bookValue: bookValue,
      resalePotential: resalePotential, monthSpend: monthSpend, monthNewCount: monthNew.length,
      idleList: idleList, gameStatusCount: gameStatusCount, monthlySpend: monthly,
      cpwList: cpwList, lifeUseList: lifeUseList,
      dailyCostTotal: sum(active, function (i) { return ownInvested(db, i) / i.cost.heldDays; }),
      expiry: expiryList(db, now), empties: emptyList(db),
      food: fstat, catSpend: catSpend,
      wallet: wstat, combinedMonthSpend: combinedMonthSpend
    };
  }

  function lastWearDate(db, itemId) {
    let last = null;
    db.outfits.forEach(function (o) {
      if ((o.itemIds || []).indexOf(itemId) >= 0) {
        if (!last || o.date > last) last = o.date;
      }
    });
    return last;
  }

  function validateItem(db, item) {
    const req = db.settings.requiredFields || {};
    const errs = [];
    if (req.name !== false && !String(item.name || '').trim()) errs.push('名称必填');
    if (req.category !== false && !item.categoryId) errs.push('种类必填');
    if (req.purchaseDate !== false && !item.purchaseDate) errs.push('购买日期必填');
    if (req.purchasePrice !== false && (item.purchasePrice === '' || item.purchasePrice === null || item.purchasePrice === undefined || isNaN(Number(item.purchasePrice)))) {
      errs.push('购买价格必填');
    }
    return errs;
  }

  function validateFood(rec) {
    const errs = [];
    // 菜系必填：手动新建必须填；账单同步来源（fromBill）豁免——
    // 自动建档菜系预填「其他」，这里兜底保证补评分/图片永远能存上（甲1）
    if (!rec.foodCuisine && !rec.fromBill) errs.push('菜系必填');
    if (!rec.meal) errs.push('餐别必填');
    if (rec.price === '' || rec.price === null || rec.price === undefined || isNaN(Number(rec.price))) {
      errs.push('价格必填');
    } else if (Number(rec.price) < 0) {
      errs.push('价格不能为负'); // 甲10 范围校验：价格 ≥ 0
    }
    // 甲10 范围校验：评分/饱腹感 0~5、热量 ≥ 0；空值=未填不拦
    function inRange(val, min, max, label) {
      if (val === '' || val === null || val === undefined) return;
      const n = Number(val);
      if (isNaN(n) || n < min || n > max) errs.push(label + '需在 ' + min + '~' + max + ' 之间');
    }
    inRange(rec.rating, 0, 5, '评分');
    inRange(rec.fullness, 0, 5, '饱腹感');
    if (rec.calories !== '' && rec.calories !== null && rec.calories !== undefined) {
      const cal = Number(rec.calories);
      if (isNaN(cal) || cal < 0) errs.push('热量不能为负');
    }
    return errs;
  }


  /* ===== 人生计划（v1.3.0）：目标进度推导（含打卡联动/阶段汇总）=====
     打卡计数模式的 current=手动基值(goal.current)+周期内打卡数（实时推导）：
     check 型=打卡天数、count 型=次数求和；撤销打卡自动回落，无需回滚。
     习惯删除/换绑不影响推导（找不到习惯按 0 计，展示层提示）。
     阶段汇总（v1.3.0 增强）：有子目标（parentId 挂接）时，父进度=基值+Σ子目标当前值
     （percent 型父=子目标 pct 平均）；父自身 habitId/progress 推导停用防双计。 */
  /* 注：上文「阶段汇总/父子聚合」是 v1.3.0 旧行为——v1.3.1 起聚合分支已从 planProgress 移除；
     旧父子结构由 storage.migratePlans 幂等迁移为阶段观察视图（进度只存母目标）。 */
  function planChildren(db, goal) {
    if (!goal || !goal.id) return [];
    return (((db || {}).plans || {}).goals || []).filter(function (g) { return g && g.parentId === goal.id; });
  }
  // 全部后代（递归）：年→季→月三层时轨迹合并要含孙级（六期：月轨迹须进年详情）
  function planDescendants(db, goal, _depth) {
    const depth = _depth || 0;
    if (depth >= 10 || !goal || !goal.id) return []; // 防脏数据成环
    const out = [];
    planChildren(db, goal).forEach(function (k) {
      out.push(k);
      planDescendants(db, k, depth + 1).forEach(function (x) { out.push(x); });
    });
    return out;
  }
  function planParent(db, goal) {
    const pid = goal && goal.parentId;
    if (!pid) return null;
    return (((db || {}).plans || {}).goals || []).filter(function (g) { return g && g.id === pid; })[0] || null;
  }
  /* 目标周期窗内的打卡数（实时从 habits.log 推导，撤销打卡自然回落，无需回滚）：
     check 型=打卡天数、count 型=次数求和；习惯/窗口缺失按 0 计（不抛错，展示层提示） */
  function planHabitCount(db, goal) {
    const hab = (goal && goal.habitId) || '';
    if (!hab) return 0;
    const log = (((db || {}).habits || {}).log || {})[hab];
    if (!log) return 0;
    const r = U.periodRange(goal.period, goal.periodKey);
    if (!r) return 0;
    const def = (((db || {}).habits || {}).defs || []).filter(function (h) { return h && h.id === hab; })[0];
    const isCount = def && def.type === 'count';
    let n = 0;
    Object.keys(log).forEach(function (d) {
      const t = U.parseDate(d);
      if (!t || t < r.start || t > r.end) return;
      const v = log[d];
      n += isCount ? (typeof v === 'number' ? v : (v ? 1 : 0)) : (v ? 1 : 0);
    });
    return n;
  }
  /* 四模式速查（改前必读）：percent=progress 直存（target 恒 100）；manual=current/target 手填；
     checkin=current 手动基值+周期内打卡数（planHabitCount 实时推导）；checklist=已勾数/总项数
     （v1.3.2，全勾派生完成）。非 percent 模式统一兜底：target=0 不做除法，pct=(cur>0 ? 100 : 0)，
     但 planDone 另要求 target>0——零目标可能显示 100% 却永不自动完成；pct 只钳下限，超额如实显示 */
  /* 统一取进度：{ pct, current, target, unit, text, habitCount }
     v1.3.0 二期：pct 只钳下限——超额完成如实显示（120%），不截 100
     v1.3.1：拆分改观察视图模型——阶段是母目标轨迹的时间窗视图，
     进度只存在于母目标（planStageProgress 按窗口汇总），父子聚合分支整体移除 */
  function planProgress(db, goal, _depth) {
    const g = goal || {};
    const mode = g.mode || 'percent';
    if (mode === 'percent') {
      const pct = Math.max(0, Number(g.progress) || 0);
      return { pct: pct, current: pct, target: 100, unit: '%', text: Math.round(pct) + '%', habitCount: 0, base: 0 };
    }
    const target = Number(g.target) || 0;
    if (mode === 'checkin') {
      const hc = planHabitCount(db, g);
      const cur = (Number(g.current) || 0) + hc;
      const pct = target > 0 ? Math.max(0, cur / target * 100) : (cur > 0 ? 100 : 0);
      return { pct: pct, current: cur, target: target, unit: g.unit || '次', text: cur + '/' + target + ' ' + (g.unit || '次'), habitCount: hc, base: Number(g.current) || 0 };
    }
    if (mode === 'checklist') {
      // 逐项打卡（v1.3.2）：进度=已勾/总项，全勾派生完成（planDone 通用生效）
      const items = Array.isArray(g.items) ? g.items : [];
      const cur = items.filter(function (x) { return x && x.done; }).length;
      const total = items.length;
      const pct = total > 0 ? Math.max(0, cur / total * 100) : (cur > 0 ? 100 : 0);
      return { pct: pct, current: cur, target: total, unit: g.unit || '项', text: cur + '/' + total + ' ' + (g.unit || '项'), habitCount: 0, base: 0, items: items };
    }
    const cur = Number(g.current) || 0;
    const pct = target > 0 ? Math.max(0, cur / target * 100) : (cur > 0 ? 100 : 0);
    return { pct: pct, current: cur, target: target, unit: g.unit || '', text: cur + '/' + target + ' ' + (g.unit || ''), habitCount: 0, base: 0 };
  }
  /* 完成判定（全模式通用）：target>0 且 current≥target——percent 看 pct≥100、checklist 看全勾 */
  function planDone(p) { return !!(p && p.target > 0 && p.current >= p.target); }

  /* 某目标的全部阶段观察视图（v1.3.1） */
  function planStages(db, goalId) {
    return (((db || {}).plans || {}).stages || []).filter(function (s) { return s && s.goalId === goalId; });
  }
  /* 顶层阶段（v1.3.2 嵌套拆分）：无 parentStageId——母卡 chips 只显这层 */
  function planTopStages(db, goalId) {
    return planStages(db, goalId).filter(function (s) { return !s.parentStageId; });
  }
  /* 某阶段的直接子阶段（v1.3.2）——阶段卡上的子 chips */
  function planSubStages(db, stageId) {
    return (((db || {}).plans || {}).stages || []).filter(function (s) { return s && s.parentStageId === stageId; });
  }
  /* 新期次的自动归属父级（v1.3.2）：within 限定候选必须是其子窗（阶段卡拆分时传父窗），
     在候选里选「最窄包含新窗」的阶段；都含不了回 ''（顶层）。与归属窗选举同思路 */
  function planNestStage(db, goalId, period, periodKey, within) {
    const r = U.periodRange(period, periodKey);
    if (!r) return '';
    const wr = within ? U.periodRange(within.period, within.periodKey) : null;
    let best = '', bestSpan = Infinity;
    planStages(db, goalId).forEach(function (s) {
      const w2 = U.periodRange(s.period, s.periodKey);
      if (!w2) return;
      if (wr && !(w2.start >= wr.start && w2.end <= wr.end)) return; // 只在指定父窗内选
      if (w2.start <= r.start && w2.end >= r.end) {
        const span = w2.end - w2.start;
        if (span < bestSpan) { best = s.id; bestSpan = span; }
      }
    });
    return best;
  }

  /* ===== 观察视图（v1.3.1 拆分模型重构）=====
     阶段=母目标进度/轨迹在某时间窗上的**视图**（不持有内容）。
     归属窗语义：每条轨迹归属到「最窄的包含它的阶段窗」（合成条目带 w 窗口标记），
     观察值=归属窗⊆本窗的条目之和——重叠窗（季⊃月）下各窗观察值与旧派生口径一致，
     中间层基数不会被更细窗口误吞。打卡型另加窗口内打卡数（习惯记录为准，自动轨迹=镜像不计）。
     更新阶段=往母目标记一条带窗口时间的轨迹（openStageProgress）。 */
  /* 口径速查（改动前必读）：归属窗 ① w='period|periodKey' 显式标记（迁移合成条目）优先；
     ② 无 w 按 t 选「最窄包含窗」（候选=本目标全部阶段，含嵌套子阶段）；③ 无窗可归=点归属（仅 t∈本窗计）。
     计入规则=归属窗⊆本窗（子窗上卷父窗，父窗基数不被更细窗口误吞，观察值与旧派生口径一致）。
     checkin 防双计：auto 镜像条目跳过，打卡数另按窗从 habits.log 重算——两处口径必须成对改 */
  function planStageProgress(db, goal, stage) {
    const g = goal || {};
    const st = stage || {};
    const target = Number(st.target) || 0;
    const unit = g.unit || ((g.mode || 'percent') === 'checklist' ? '项' : '');
    const r = U.periodRange(st.period, st.periodKey);
    if (!r) return { actual: 0, target: target, pct: 0, unit: unit, text: '—' };
    const wins = planStages(db, g.id);
    const isCheckin = (g.mode || 'percent') === 'checkin';
    const inWin = function (t) {
      const d = U.parseDate(String(t === undefined || t === null ? '' : t).slice(0, 10));
      return !!(d && d >= r.start && d <= r.end);
    };
    let logSum = 0;
    ((g.log) || []).forEach(function (l) {
      if (!l) return;
      if (isCheckin && l.auto) return; // 打卡镜像条目——窗口打卡数已计，防双计
      // 归属窗：w 标记优先；否则=包含 t 的最窄阶段窗；无窗可归=点归属（按 t 直接判）
      let cw = null;
      if (l.w) {
        const pr = String(l.w).split('|');
        const wr = U.periodRange(pr[0], pr[1]);
        if (wr) cw = wr;
      }
      if (!cw) {
        const t = U.parseDate(String(l.t || '').slice(0, 10));
        if (!t) return;
        let best = null, bestSpan = Infinity;
        wins.forEach(function (s2) {
          const wr = U.periodRange(s2.period, s2.periodKey);
          if (!wr) return;
          if (t >= wr.start && t <= wr.end) {
            const span = wr.end - wr.start;
            if (span < bestSpan) { best = wr; bestSpan = span; }
          }
        });
        if (best) cw = best;
        else {
          if (t >= r.start && t <= r.end) logSum += Number(l.value) || 0; // 点归属
          return;
        }
      }
      // 归属窗 ⊆ 本窗 → 计入（子窗内容上卷到父窗）
      if (cw.start >= r.start && cw.end <= r.end) logSum += Number(l.value) || 0;
    });
    let actual = logSum;
    if (isCheckin) {
      // 打卡数以习惯记录为准（自动轨迹=镜像已跳过）
      let hc = 0;
      const hab = g.habitId;
      const log = (((db || {}).habits || {}).log || {})[hab];
      if (log) {
        const def = (((db || {}).habits || {}).defs || []).filter(function (h) { return h && h.id === hab; })[0];
        const isCount = def && def.type === 'count';
        Object.keys(log).forEach(function (d) {
          if (!inWin(d)) return;
          const v = log[d];
          hc += isCount ? (typeof v === 'number' ? v : (v ? 1 : 0)) : (v ? 1 : 0);
        });
      }
      actual += hc;
    }
    const pct = target > 0 ? Math.max(0, actual / target * 100) : (actual > 0 ? 100 : 0);
    return {
      actual: actual, target: target, pct: pct, unit: unit,
      text: target > 0 ? (round2(actual) + '/' + target + ' ' + unit) : (round2(actual) + ' ' + unit)
    };
  }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

  return {
    defaultCategories: defaultCategories, defaultSettings: defaultSettings, emptyDB: emptyDB,
    defaultWalletCats: defaultWalletCats,
    findCategory: findCategory, findSubCategory: findSubCategory,
    catList: catList, isGameItem: isGameItem,
    ownInvested: ownInvested, totalInvested: totalInvested, calcItemCost: calcItemCost,
    accessoryItemsOf: accessoryItemsOf, parentChainReaches: parentChainReaches,
    autoWearMap: autoWearMap, totalWearCount: totalWearCount, itemsWithComputed: itemsWithComputed,
    logSum: logSum, appendUsageLog: appendUsageLog, removeUsageLogEntry: removeUsageLogEntry,
    lifeStatus: lifeStatus, expiryList: expiryList, emptyList: emptyList, foodStats: foodStats, idleDaysOf: idleDaysOf,
    walletStats: walletStats, useEndDate: useEndDate,
    summary: summary, lastWearDate: lastWearDate,
    planHabitCount: planHabitCount, planProgress: planProgress, planDone: planDone,
    planStageProgress: planStageProgress, planStages: planStages,
    planTopStages: planTopStages, planSubStages: planSubStages, planNestStage: planNestStage,
    planChildren: planChildren, planParent: planParent, planDescendants: planDescendants,
    validateItem: validateItem, validateFood: validateFood
  };
})();
