# -*- coding: utf-8 -*-
"""plans-domain.test.py — v1.3.0 人生计划域（plans.json）服务端管道回归
   1) _sanitize_plans 类型防御 + 已知键收口 + 枚举钳制
   2) save → 磁盘 → load_db 往返不丢字段（铁律）
   3) /api/health 域清单含 plans.json
   4) 脏数据（坏 log / 坏数值 / 脏目标）不炸且不进盘 """
import io, json, os, sys, tempfile

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app'))
import serve

_CUR = {"n": 0, "name": ""}


def case(n, name):
    _CUR["n"], _CUR["name"] = n, name


def ok(n):
    print("PASS %d. %s" % (n, _CUR["name"]))


def _fail_hook(tp, val, tb):
    print("FAIL %d. %s: %s" % (_CUR["n"], _CUR["name"], val))
    sys.exit(1)


sys.excepthook = _fail_hook

root = tempfile.mkdtemp()
serve.data_root = lambda: root
serve.migrate_old_layout = lambda r: [{"id": "me", "name": "Me", "icon": "x"}]
d = serve.acc_dir(root, "me")
os.makedirs(d, exist_ok=True)

# ---------- 1) 归一与防御 ----------
case(1, "_sanitize_plans：类型防御 + 已知键收口 + 枚举钳制")
w = []
out = serve._sanitize_plans(None, w)
assert out == {"goals": [], "cats": [], "stages": []}, "None 应回空，实为 %r" % (out,)
out = serve._sanitize_plans("bad", w)
assert out == {"goals": [], "cats": [], "stages": []} and w, "非 dict 应回空并告警"
w2 = []
g = {
    "id": "g1", "title": "读书", "note": "n", "period": "decade", "periodKey": "2026",
    "mode": "hack", "progress": 150, "target": "20", "unit": "本", "current": "8",
    "habitId": "h1", "deadline": "2026-12-31", "status": "weird",
    "log": [{"t": "2026-01-01", "value": "3", "note": "x", "auto": 1}, "junk", {"bad": True}],
    "createdAt": 1, "updatedAt": 2, "evilKey": "x",
}
out = serve._sanitize_plans({"goals": [g, "junk"]}, w2)
goal = out["goals"][0]
assert goal["period"] == "month", "未知周期应回默认 month，实为 %r" % goal["period"]
assert goal["mode"] == "percent", "未知模式应回默认 percent"
assert goal["status"] == "active", "未知状态应回默认 active"
assert goal["progress"] == 150, "progress 只钳下限（二期：超 100% 如实保留），实为 %r" % goal["progress"]
assert goal["target"] == 20 and goal["current"] == 8, "数值应转 float"
assert len(out["goals"]) == 1, "脏元素应剔除"
assert "evilKey" not in goal, "未知键不得进盘"
assert len(goal["log"]) == 1 and goal["log"][0]["value"] == 3 and goal["log"][0]["auto"] is True, "log 应防御归一"
ok(1)

# ---------- 2) save → 磁盘 → load_db 往返 ----------
case(2, "save→load_db 往返：目标与轨迹不丢字段")


class H:
    def _json(self, obj, code=200):
        self.resp = (code, obj)
        return self.resp

    def _read_body(self):
        return self.body


h = H()
payload = {"target": "plans", "acc": "me", "data": {"goals": [{
    "id": "g9", "title": "晨跑", "note": "", "period": "week", "periodKey": "2026-W22",
    "mode": "checkin", "progress": 0, "target": 5, "unit": "次", "current": 1,
    "habitId": "h1", "deadline": "", "status": "active",
    "log": [{"t": "2026-05-25T08:00:00", "value": 1, "note": "打卡 +1", "auto": True}],
    "createdAt": 5, "updatedAt": 6}]}}
h.body = json.dumps(payload).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 200, "save 应成功: %r" % (r,)
db = serve.load_db("me")
goals = (db.get("plans") or {}).get("goals") or []
assert len(goals) == 1, "往返后应 1 个目标，实为 %d" % len(goals)
g2 = goals[0]
assert g2["id"] == "g9" and g2["title"] == "晨跑", "目标字段应保留"
assert g2["mode"] == "checkin" and g2["habitId"] == "h1" and g2["target"] == 5, "打卡联动字段应保留"
assert g2["log"] and g2["log"][0]["auto"] is True and g2["log"][0]["note"] == "打卡 +1", "轨迹应保留"
assert g2["periodKey"] == "2026-W22", "周期键应保留"
ok(2)

# ---------- 3) health 域清单 ----------
case(3, "/api/health 域清单含 plans.json")
src = io.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'serve.py'), encoding='utf-8').read()
assert '("plans.json", "goals")' in src, "health data_files 应含 plans.json"
ok(3)

# ---------- 4) save 型别守卫 ----------
case(4, "/api/save 对 plans 拒绝非对象载荷")
h.body = json.dumps({"target": "plans", "acc": "me", "data": [1, 2]}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 400, "list 载荷应 400，实为 %r" % (r,)
ok(4)

# ---------- 5) doneAt 标记 + 时间戳 int 归一（#2/#13） ----------
case(5, "_sanitize_plans：doneAt 保留 + createdAt/updatedAt 压 int")
w5 = []
g5 = {"id": "g5", "title": "t", "period": "month", "periodKey": "2026-06", "mode": "percent",
      "progress": 50, "target": 0, "unit": "", "current": 0, "habitId": "", "deadline": "",
      "status": "done", "doneAt": 12345, "log": [],
      "createdAt": "1719999999999.7", "updatedAt": None, "evilKey": "x"}
out = serve._sanitize_plans({"goals": [g5]}, w5)
goal = out["goals"][0]
assert goal["doneAt"] == 12345, "doneAt 应保留（自动完成标记不得被已知键收口洗掉），实为 %r" % goal["doneAt"]
assert goal["createdAt"] == 1719999999999 and isinstance(goal["createdAt"], int), "createdAt 应压 int，实为 %r" % goal["createdAt"]
assert goal["updatedAt"] == 0, "脏 updatedAt 应回 0，实为 %r" % goal["updatedAt"]
assert "evilKey" not in goal, "未知键不得进盘"
ok(5)

# ---------- 6) 空覆盖保护（#14，与 todos 同口径） ----------
case(6, "plans 空覆盖保护：goals 空与现盘冲突 → 409，allowEmpty 放行")
h.body = json.dumps({"target": "plans", "acc": "me", "data": {"goals": [{
    "id": "g6", "title": "现盘目标", "period": "month", "periodKey": "2026-06", "mode": "percent",
    "progress": 1, "target": 0, "unit": "", "current": 0, "habitId": "", "deadline": "",
    "status": "active", "log": [], "createdAt": 1, "updatedAt": 1}]}}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 200, "先写入一条，应成功: %r" % (r,)
h.body = json.dumps({"target": "plans", "acc": "me", "data": {"goals": []}}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 409, "空覆盖现盘非空应 409，实为 %r" % (r,)
h.body = json.dumps({"target": "plans", "acc": "me", "data": {"goals": []}, "allowEmpty": True}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 200, "allowEmpty 应放行，实为 %r" % (r,)
db = serve.load_db("me")
assert (db.get("plans") or {}).get("goals") == [], "清空后应为空"
ok(6)

# ---------- 7) 增强字段往返：catId/parentId/log.hidden/cats（铁律：不丢） ----------
case(7, "增强字段往返：catId/parentId/hidden/cats 不丢")
h.body = json.dumps({"target": "plans", "acc": "me", "data": {
    "goals": [{"id": "g7", "title": "t", "catId": "c_work", "parentId": "gp",
               "period": "quarter", "periodKey": "2026-Q1", "mode": "manual",
               "progress": 0, "target": 5, "unit": "本", "current": 2,
               "habitId": "", "deadline": "2026-03-31", "status": "active",
               "log": [{"t": "2026-01-01T08:00:00", "value": 2, "note": "x", "auto": False, "hidden": True}],
               "createdAt": 1, "updatedAt": 1}],
    "cats": [{"id": "c_work", "name": "工作"}, "junk", {"name": "无id"}, {"id": "c_x"}]}}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 200, "应成功: %r" % (r,)
db = serve.load_db("me")
plans = db.get("plans") or {}
goals = plans.get("goals") or []
assert len(goals) == 1, "应 1 个目标"
g = goals[0]
assert g["catId"] == "c_work" and g["parentId"] == "gp", "catId/parentId 应保留，实为 %r" % ((g["catId"], g["parentId"]),)
assert g["log"][0]["hidden"] is True, "log.hidden 应保留"
cats = plans.get("cats") or []
assert [c["id"] for c in cats] == ["c_work", "c_x"], "cats 应剔非 dict/无 id 保留其余，实为 %r" % cats
assert cats[0]["name"] == "工作" and cats[1]["name"] == "未命名", "cat name 应保留/兜底"
ok(7)

# ---------- 8) stages 观察视图服务端往返（v1.3.1：不被剥掉） ----------
case(8, "stages 往返：已知键收口 + 不丢")
h = H()
h.body = json.dumps({"target": "plans", "acc": "me", "data": {
    "goals": [{"id": "gy", "title": "年", "period": "year", "periodKey": "2026",
               "mode": "manual", "progress": 0, "target": 24, "unit": "本", "current": 5,
               "habitId": "", "deadline": "", "status": "active", "log": [
                   {"t": "2026-05-02T10:00:00", "value": 5, "note": "n", "auto": False, "hidden": False, "d": "2026-05-02", "w": "quarter|2026-Q2"}],
               "createdAt": 1, "updatedAt": 1}],
    "stages": [
        {"id": "s1", "goalId": "gy", "period": "quarter", "periodKey": "2026-Q2", "title": "Q2", "target": 6, "createdAt": 1, "updatedAt": 1, "junk": "x"},
        {"id": "s2", "goalId": "", "period": "bad", "periodKey": "k"},
        {"id": "s3", "goalId": "gy", "period": "month", "periodKey": "2026-05", "title": "", "target": "3"}
    ]}}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 200, "应成功: %r" % (r,)
db = serve.load_db("me")
plans = db.get("plans") or {}
stages = plans.get("stages") or []
assert len(stages) == 2, "无 goalId 的脏条目应剔除，实为 %r" % stages
assert stages[0]["id"] == "s1" and stages[0]["target"] == 6 and "junk" not in stages[0], "已知键收口，实为 %r" % stages[0]
assert stages[1]["period"] == "month" and stages[1]["target"] == 3, "period 钳制/数值化，实为 %r" % stages[1]
assert plans["goals"][0]["log"][0]["d"] == "2026-05-02", "log.d 配对日期应保留"
assert plans["goals"][0]["log"][0]["w"] == "quarter|2026-Q2", "log.w 归属窗标记应保留，实为 %r" % plans["goals"][0]["log"][0].get("w")
ok(8)

# ---------- 9) v1.3.2：parentStageId 嵌套 + items 逐项打卡清单往返 ----------
case(9, "v1.3.2 往返：stages.parentStageId + goals.items 不丢（junk 收口/布尔化）")
h = H()
h.body = json.dumps({"target": "plans", "acc": "me", "data": {
    "goals": [{"id": "gz", "title": "清单目标", "period": "year", "periodKey": "2027",
               "mode": "checklist", "progress": 0, "target": 0, "unit": "", "current": 0,
               "habitId": "", "deadline": "", "status": "active",
               "log": [], "createdAt": 1, "updatedAt": 1,
               "items": [
                   {"id": "it1", "text": "读完第一章", "done": True, "junk": "x"},
                   {"id": "it2", "text": "写读书笔记", "done": 1},
                   {"id": "it3", "text": "   "},
                   "bad"]}],
    "stages": [
        {"id": "sp", "goalId": "gz", "parentStageId": "", "period": "quarter", "periodKey": "2027-Q1", "title": "Q1", "target": 4},
        {"id": "sc", "goalId": "gz", "parentStageId": "sp", "period": "month", "periodKey": "2027-01", "title": "1月", "target": 2},
        {"id": "sx", "goalId": "gz", "parentStageId": "no-such-id", "period": "month", "periodKey": "2027-02", "title": "2月", "target": 2}
    ]}}).encode("utf-8")
r = serve.Handler._handle_save(h)
assert r[0] == 200, "应成功: %r" % (r,)
db = serve.load_db("me")
plans = db.get("plans") or {}
g = plans["goals"][0]
assert g["mode"] == "checklist", "checklist 模式应保留"
assert len(g["items"]) == 2, "空文本/非 dict 清单项应剔除，实为 %r" % g["items"]
assert g["items"][0]["id"] == "it1" and g["items"][0]["done"] is True and "junk" not in g["items"][0], "items 已知键收口+布尔化"
assert g["items"][1]["done"] is True, "done=1 应布尔化 True"
st = plans["stages"]
assert len(st) == 3, "stages 应 3 条"
assert st[0]["parentStageId"] == "" and st[1]["parentStageId"] == "sp", "parentStageId 应保留"
assert st[2]["parentStageId"] == "no-such-id", "指向缺失 id 的脏值照存字符串（归一不裁）"
ok(9)

print("========== plans-domain：9 项全部通过 ==========")
