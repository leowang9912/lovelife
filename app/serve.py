# -*- coding: utf-8 -*-
"""lovelife / 人生管家 — 本地数据服务 v3

数据布局（账号隔离 + 根目录可迁移）：
  <app-config.json>            全局配置：数据根目录 dataRoot
  <dataRoot>/accounts.json     账号列表
  <dataRoot>/<accountId>/      各账号独立数据
      items.json outfits.json food.json events.json settings.json
      wallet.json habits.json todos.json
      images/
"""
import json
import math
import os
import re
import sys
import socket
import tarfile
import zipfile
import io
import time
import shutil
import subprocess
import threading
import urllib.parse
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ====== 进程/线程模型（动并发/锁相关代码前先读这段） ======
# 单进程：ThreadingHTTPServer 每个 HTTP 连接起一条线程跑 do_GET/do_POST，天然并发。
# 共享状态两把锁，语义不同、不可混用：
#   _lock（全局）——一切数据域"读改写"（load_db / _handle_save / 恢复 / 账号增删 /
#       数据根迁移 / 快照打包）全程持锁；排队执行，保证同一账号数据不会写花。
#   _update_lock——只护 UPDATE_STATE 更新进度状态机（后台下载线程写、HTTP 线程读）。
# _LAST_ACTIVITY / _CLIENT_GONE 是单元素 list（模块级可变容器）：GIL 下元素级简单读写
# 原子，不加锁；改它们的结构（如换成 dict 复合操作）就要重新评估竞态。
# 铁律：新增"写盘 / 读改写"接口必须裹 with _lock:；纯只读接口可不加，
#       但要接受可能读到别处写入的中间态。

# ===== 关窗空闲自动退出（v1.1.6）：消除任务管理器残留进程 =====
# 前端窗口关闭时发 /api/goodbye 信标 → 此后 10 分钟无任何请求自动退出；
# 期间有新请求（如用户重新双击 bat 秒开窗）则取消退出。挂机但窗口开着不发信标，不受影响。
# 数据即写即落盘，退出安全。
_LAST_ACTIVITY = [0.0]
_CLIENT_GONE = [False]
_IDLE_EXIT_SEC = 600


def _touch_activity(client_still_here=True):
    _LAST_ACTIVITY[0] = time.time()
    if client_still_here:
        _CLIENT_GONE[0] = False


def _idle_watchdog():
    while True:
        time.sleep(30)
        try:
            if _CLIENT_GONE[0] and _LAST_ACTIVITY[0] and (time.time() - _LAST_ACTIVITY[0]) > _IDLE_EXIT_SEC:
                os._exit(0)
        except Exception:
            pass

# ROOT = 安装/项目根目录（app-config.json / version.json / update-staging 都在这层）。
# 打包后（PyInstaller frozen）ROOT 取 exe 所在目录；源码运行取项目根（app/ 的上一级）。
# 后续所有路径都从 ROOT 拼——更新器 updater.cmd 也以它为工作目录，别改成 app/ 内相对路径。
if getattr(sys, "frozen", False):
    ROOT = os.path.dirname(os.path.abspath(sys.executable))
else:
    ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

APP_DIR = os.path.join(ROOT, "app")
CONFIG_FILE = os.path.join(ROOT, "app-config.json")
# bill_import 与本文件同目录（app/）：源码模式补搜索路径，打包后 PyInstaller 静态收集
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)
try:
    import bill_import
except ImportError:  # 模块缺失时导入功能降级，不影响其余服务
    bill_import = None
# bill_export 与 bill_import 同目录：导出模块缺失时仅导出接口降级报错，不影响其余服务
try:
    import bill_export
except ImportError:
    bill_export = None
SCHEMA_VERSION = 3
PORT = 8765
# 服务端构建版本（release.py 发版时与 version.json 同步）。
# 与 version.json 不一致 = 更新只换了 exe 没换 version.json（反之亦然），
# 设置页据此提示"更新未完整落地"。
SERVER_BUILD = "1.3.2"

# 全局数据锁（语义见上方进程/线程模型注释）
_lock = threading.Lock()


# ---------------- 全局配置（数据根目录） ----------------
# app-config.json 只存两件事：dataRoot（数据根目录，可迁移）+ lastAccountId（上次登录账号）。
# 它在 ROOT 下、不随数据根走——换电脑整包拷走时配置跟着安装目录，数据根失效会自动回退。
def read_app_config():
    try:
        with open(CONFIG_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"dataRoot": os.path.join(ROOT, "data"), "lastAccountId": ""}


def write_app_config(cfg):
    # 原子写（tmp+os.replace）：写一半断电/崩溃不会留下半截 JSON。
    # tmp 名带 pid+随机后缀：多线程/多实例并发写不互踩（os.replace 原子胜者全拿，绝不半截）。
    tmp = "%s.tmp-%d-%04x" % (CONFIG_FILE, os.getpid(), int.from_bytes(os.urandom(2), "little"))
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    os.replace(tmp, CONFIG_FILE)


def _find_chrome():
    """Windows 常见安装路径探测 Chrome（窗口切换/小窗启动用）"""
    for base in (os.environ.get("ProgramFiles") or r"C:\Program Files",
                 os.environ.get("ProgramFiles(x86)") or r"C:\Program Files (x86)",
                 os.environ.get("LocalAppData") or ""):
        if not base:
            continue
        p = os.path.join(base, "Google", "Chrome", "Application", "chrome.exe")
        if os.path.isfile(p):
            return p
    return ""


# 数据根目录解析：app-config.json 的 dataRoot，建不出来回退安装目录 data/。
# 每次调用都读配置（用户可在设置里改 dataRoot），不缓存——迁移后立即生效。
def data_root():
    cfg = read_app_config()
    root = cfg.get("dataRoot") or os.path.join(ROOT, "data")
    try:
        os.makedirs(root, exist_ok=True)
    except OSError:
        # 配置的绝对路径不可用（如整包拷到别的电脑后盘符不存在）：
        # 回退到安装目录下的 data，保证能启动且数据随文件夹走
        root = os.path.join(ROOT, "data")
        os.makedirs(root, exist_ok=True)
    return root


# ====== 物品分类树（服务端为准，v1.0.1 新分类） ======
# 结构：kind（digital/clothing/life）→ L1 大类 → L2 子类；L1 上挂 icon/lifeYears/
# residualRate/costModel（daily_dep=按日折旧 / per_title=按单品，游戏专用）/attachable。
# 铁律：分类树本身以服务端为准（load_db 合并时用户只可改枚举/标签/美食分类），
# 寿命/残值率用户改动走 settings.costModelOverrides 合并回来——别把整棵树开放给前端改，
# 否则多端漂移、旧版本数据洗新分类的事故会重演（v1.0.9 撞名键教训见 migrate_taxonomy）。
DEFAULT_CATEGORIES = {
    # ===== 数码（含游戏）：L1 大类 × L2 子类 =====
    "digital": [
        {"id": "host", "name": "主机类", "icon": "laptop", "lifeYears": 5, "residualRate": 0.10, "costModel": "daily_dep", "children": [
            {"id": "host_phone", "name": "手机"}, {"id": "host_tablet", "name": "平板"},
            {"id": "host_laptop", "name": "笔记本"}, {"id": "host_desktop", "name": "台式机"},
            {"id": "host_switch", "name": "Switch"}, {"id": "host_handheld", "name": "掌机"},
            {"id": "host_other", "name": "其他主机"},
        ]},
        {"id": "camera", "name": "影像类", "icon": "camera", "lifeYears": 6, "residualRate": 0.15, "costModel": "daily_dep", "children": [
            {"id": "cam_body", "name": "相机"}, {"id": "cam_lens", "name": "镜头"},
            {"id": "cam_flash", "name": "闪光灯"}, {"id": "cam_stab", "name": "稳定器"},
            {"id": "cam_other", "name": "其他"},
        ]},
        {"id": "audio", "name": "音频类", "icon": "headphones", "lifeYears": 4, "residualRate": 0.10, "costModel": "daily_dep", "children": [
            {"id": "aud_headphone", "name": "耳机"}, {"id": "aud_speaker", "name": "音箱"},
            {"id": "aud_player", "name": "播放器"}, {"id": "aud_mic", "name": "麦克风"},
            {"id": "aud_other", "name": "其他"},
        ]},
        {"id": "display", "name": "显示外设", "icon": "monitor", "lifeYears": 5, "residualRate": 0.10, "costModel": "daily_dep", "children": [
            {"id": "dsp_monitor", "name": "显示器"}, {"id": "dsp_projector", "name": "投影"},
            {"id": "dsp_other", "name": "其他"},
        ]},
        {"id": "storage", "name": "存储", "icon": "hard-drive", "lifeYears": 5, "residualRate": 0.10, "costModel": "daily_dep", "children": [
            {"id": "sto_ssd", "name": "固态"}, {"id": "sto_hdd", "name": "移动硬盘"},
            {"id": "sto_usb", "name": "U盘"}, {"id": "sto_card", "name": "存储卡"},
        ]},
        {"id": "acc", "name": "配件", "icon": "plug", "lifeYears": 3, "residualRate": 0.05, "costModel": "daily_dep", "attachable": True, "children": [
            {"id": "ac_charger", "name": "充电器"}, {"id": "ac_cable", "name": "线材"},
            {"id": "ac_hub", "name": "拓展坞"}, {"id": "ac_kbmouse", "name": "键鼠"},
            {"id": "ac_case", "name": "保护壳"}, {"id": "ac_battery", "name": "电池"},
            {"id": "ac_other", "name": "其他"},
        ]},
        {"id": "gadget", "name": "其他数码", "icon": "watch", "lifeYears": 4, "residualRate": 0.10, "costModel": "daily_dep", "children": [
            {"id": "gd_watch", "name": "手表"}, {"id": "gd_band", "name": "手环"},
            {"id": "gd_drone", "name": "无人机"}, {"id": "gd_reader", "name": "阅读器"},
            {"id": "gd_other", "name": "其他"},
        ]},
        {"id": "game", "name": "游戏", "icon": "gamepad-2", "costModel": "per_title", "children": [
            {"id": "gm_cartridge", "name": "卡带"}, {"id": "gm_disc", "name": "光盘"},
            {"id": "gm_digital", "name": "数字版"}, {"id": "gm_dlc", "name": "DLC/季票"},
            {"id": "gm_acc", "name": "游戏周边"},
        ]},
    ],
    # ===== 服饰 =====
    "clothing": [
        {"id": "top", "name": "上装", "icon": "shirt", "children": [
            {"id": "top_tee", "name": "T恤"}, {"id": "top_shirt", "name": "衬衫"},
            {"id": "top_hoodie", "name": "卫衣"}, {"id": "top_sweater", "name": "毛衣"},
            {"id": "top_other", "name": "其他上装"},
        ]},
        # v1.2.16.v1：外套独立成大类（含西装/冲锋衣），存量物品迁入后归大类无子分类
        {"id": "outerwear", "name": "外套", "icon": "shirt", "children": [
            {"id": "coat_down", "name": "羽绒服"}, {"id": "coat_wool", "name": "毛呢大衣"},
            {"id": "coat_wind", "name": "风衣"}, {"id": "coat_jacket", "name": "夹克"},
            {"id": "coat_jean", "name": "牛仔外套"}, {"id": "coat_suit", "name": "西装"},
            {"id": "coat_outdoor", "name": "冲锋衣"}, {"id": "coat_other", "name": "其他外套"},
        ]},
        {"id": "bottom", "name": "下装", "icon": "pants", "children": [
            {"id": "bt_pants", "name": "裤子"}, {"id": "bt_skirt", "name": "半裙"},
            {"id": "bt_dress", "name": "长裙"}, {"id": "bt_other", "name": "其他下装"},
        ]},
        {"id": "under", "name": "内衣家居", "icon": "house", "children": [
            {"id": "un_underwear", "name": "内衣"}, {"id": "un_socks", "name": "袜子"},
            {"id": "un_home", "name": "家居服"},
        ]},
        {"id": "shoes", "name": "鞋靴", "icon": "footprints", "children": [
            {"id": "sh_sneaker", "name": "运动鞋"}, {"id": "sh_leather", "name": "皮鞋"},
            {"id": "sh_heel", "name": "高跟鞋"}, {"id": "sh_sandal", "name": "凉鞋"},
            {"id": "sh_boot", "name": "靴子"}, {"id": "sh_slipper", "name": "拖鞋"},
        ]},
        {"id": "acc", "name": "配饰", "icon": "gem", "children": [
            {"id": "ac_hat", "name": "帽子"}, {"id": "ac_scarf", "name": "围巾"},
            {"id": "ac_belt", "name": "腰带"}, {"id": "ac_bag", "name": "包包"},
            {"id": "ac_sunglass", "name": "墨镜"}, {"id": "ac_jewelry", "name": "首饰"},
        ]},
        {"id": "formal", "name": "正装/礼服", "icon": "crown", "children": [
            {"id": "fm_suit", "name": "正装"}, {"id": "fm_dress", "name": "礼服"},
        ]},
        {"id": "sport", "name": "运动服饰", "icon": "dumbbell", "children": [
            {"id": "sp_top", "name": "运动上装"}, {"id": "sp_bottom", "name": "运动下装"},
            {"id": "sp_other", "name": "运动其他"},
        ]},
    ],
    # ===== 美妆生活 =====
    "life": [
        {"id": "skin", "name": "护肤", "icon": "droplets", "children": [
            {"id": "sk_toner", "name": "水"}, {"id": "sk_lotion", "name": "乳"},
            {"id": "sk_serum", "name": "精华"}, {"id": "sk_cream", "name": "面霜"},
            {"id": "sk_eye", "name": "眼霜"}, {"id": "sk_mask", "name": "面膜"},
            {"id": "sk_sun", "name": "防晒"}, {"id": "sk_clean", "name": "洁面"},
            {"id": "sk_remove", "name": "卸妆"}, {"id": "sk_other", "name": "其他"},
        ]},
        {"id": "makeup", "name": "彩妆", "icon": "palette", "children": [
            {"id": "mk_foundation", "name": "粉底"}, {"id": "mk_eyeshadow", "name": "眼影"},
            {"id": "mk_eyeliner", "name": "眼线"}, {"id": "mk_mascara", "name": "睫毛膏"},
            {"id": "mk_lip", "name": "口红"}, {"id": "mk_blush", "name": "腮红"},
            {"id": "mk_brow", "name": "眉笔"}, {"id": "mk_powder", "name": "散粉"},
            {"id": "mk_contour", "name": "修容高光"}, {"id": "mk_other", "name": "其他"},
        ]},
        {"id": "tool", "name": "工具", "icon": "brush", "children": [
            {"id": "tl_brush", "name": "化妆刷"}, {"id": "tl_puff", "name": "粉扑"},
            {"id": "tl_sponge", "name": "美妆蛋"}, {"id": "tl_curler", "name": "睫毛夹"},
            {"id": "tl_hairacc", "name": "发饰"},
            {"id": "tl_other", "name": "其他"},
        ]},
        {"id": "fragrance", "name": "香氛", "icon": "flower-2", "children": [
            {"id": "fg_perfume", "name": "香水"}, {"id": "fg_candle", "name": "香薰"},
            {"id": "fg_other", "name": "其他"},
        ]},
        {"id": "body", "name": "身体护理", "icon": "bath", "children": [
            {"id": "bd_shampoo", "name": "洗发水"}, {"id": "bd_conditioner", "name": "护发素"},
            {"id": "bd_hairmask", "name": "发膜"}, {"id": "bd_bath", "name": "沐浴露"},
            {"id": "bd_oil", "name": "精油"}, {"id": "bd_lotion", "name": "身体乳"},
            {"id": "bd_hand", "name": "护手霜"}, {"id": "bd_other", "name": "其他"},
        ]},
    ],
    "foodCuisine": [
        "中餐", "川菜", "粤菜", "湘菜", "鲁菜", "东北菜", "西北面食",
        "日料", "韩餐", "东南亚菜", "西餐", "快餐简餐", "火锅",
        "烧烤", "烘焙甜品", "咖啡饮品", "水果生鲜", "小吃饭", "其他"
    ],
    "foodType": ["主食", "肉菜", "素菜", "汤粥", "甜品", "小吃", "饮品", "水果", "其他"],
    "meal": ["早餐", "午餐", "晚餐", "加餐", "夜宵"],
    "foodTag": ["自制", "外卖", "餐厅", "聚餐", "零食"],
    "occasion": ["日常", "通勤", "运动", "正式", "居家", "约会", "旅行", "其他"],
    "season": ["春", "夏", "秋", "冬", "四季"],
    "tagPresets": ["贵重", "待清洗", "断舍离候选"],
    "condition": ["全新", "几乎全新", "9成新", "8成新", "有痕迹", "战损"],
    "remainLevel": ["满", "¾", "½", "¼", "空"],
    "sizeSystem": ["中国码", "美国码", "欧码", "均码", "其他"],
    "skinType": ["干皮", "油皮", "混干", "混油", "敏皮", "通用"],
    "usageFreq": ["天天用", "每周几次", "偶尔用", "低频"],
    "washMethod": ["干洗", "手洗", "机洗", "不可水洗", "其他"],
}

# ---------------- 钱袋（记账，v1.1.0） ----------------
# 记账分类树：精选主流记账分类体系。
# icon = 内置彩色分类图标文件名（app/vendor/cat-icons/）。
# id 一律 w_ 前缀，与物品分类（digital/clothing/life）命名空间隔离。
# 用户可增删自定义分类（存 wallet.cats），内置分类删除后仅隐藏不破坏历史账单。
DEFAULT_WALLET_CATS = {
    "expense": [
        {"id": "w_food", "name": "食品餐饮", "icon": "color_ic_parent_restaurant", "children": [
            {"id": "w_food_breakfast", "name": "早餐", "icon": "color_ic_restaurant_breakfast"},
            {"id": "w_food_lunch", "name": "午餐", "icon": "color_ic_restaurant_lunch"},
            {"id": "w_food_dinner", "name": "晚餐", "icon": "color_ic_restaurant_dinner"},
            {"id": "w_food_snack", "name": "休闲零食", "icon": "color_ic_restaurant_snacks"},
            {"id": "w_food_fresh", "name": "生鲜食品", "icon": "color_ic_restaurant_fresh"},
            {"id": "w_food_foodstuff", "name": "粮油调味", "icon": "color_ic_restaurant_foodstuff"},
            {"id": "w_food_treat", "name": "请客吃饭", "icon": "color_ic_restaurant_treat"},
            {"id": "w_food_wine", "name": "饮料酒水", "icon": "color_ic_restaurant_wine"},
            {"id": "w_food_other", "name": "其他", "icon": "color_ic_parent_restaurant"},
        ]},
        {"id": "w_shop", "name": "购物消费", "icon": "color_ic_parent_shopping", "children": [
            {"id": "w_shop_digital", "name": "手机数码", "icon": "color_ic_shopping_phone"},
            {"id": "w_shop_clothing", "name": "服饰运动", "icon": "color_ic_shopping_motion"},
            {"id": "w_shop_beauty", "name": "个护美妆", "icon": "color_ic_shopping_makeup"},
            {"id": "w_shop_watch", "name": "配饰腕表", "icon": "color_ic_shopping_watch"},
            {"id": "w_shop_appliance", "name": "生活电器", "icon": "color_ic_shopping_electric"},
            {"id": "w_shop_home", "name": "日常家居", "icon": "color_ic_shopping_home"},
            {"id": "w_shop_baby", "name": "母婴玩具", "icon": "color_ic_shopping_baby"},
            {"id": "w_shop_office", "name": "办公用品", "icon": "color_ic_shopping_office"},
            {"id": "w_shop_pets", "name": "宠物用品", "icon": "color_ic_shopping_pets"},
            {"id": "w_shop_virtual", "name": "虚拟充值", "icon": "color_ic_shopping_recharge"},
            {"id": "w_shop_renovation", "name": "装修装饰", "icon": "color_ic_shopping_renovation"},
            {"id": "w_shop_other", "name": "其他", "icon": "color_ic_parent_shopping"},
        ]},
        {"id": "w_traffic", "name": "出行交通", "icon": "color_ic_parent_traffic", "children": [
            {"id": "w_tf_taxi", "name": "打车", "icon": "color_ic_traffic_taxi"},
            {"id": "w_tf_public", "name": "公共交通", "icon": "color_ic_traffic_bus"},
            {"id": "w_tf_fuel", "name": "加油", "icon": "color_ic_traffic_oil"},
            {"id": "w_tf_park", "name": "停车费", "icon": "color_ic_traffic_parking"},
            {"id": "w_tf_maintain", "name": "保养修车", "icon": "color_ic_traffic_maintain"},
            {"id": "w_tf_train", "name": "火车", "icon": "color_ic_traffic_train"},
            {"id": "w_tf_flight", "name": "飞机", "icon": "color_ic_traffic_aircraft"},
            {"id": "w_tf_other", "name": "其他", "icon": "color_ic_parent_traffic"},
        ]},
        {"id": "w_home", "name": "居家生活", "icon": "color_ic_parent_home", "children": [
            {"id": "w_hm_rent", "name": "房租还贷", "icon": "color_ic_home_loan"},
            {"id": "w_hm_water", "name": "水费", "icon": "color_ic_home_water"},
            {"id": "w_hm_power", "name": "电费", "icon": "color_ic_home_electricity_fees"},
            {"id": "w_hm_gas", "name": "燃气费", "icon": "color_ic_home_gas"},
            {"id": "w_hm_property", "name": "物业费", "icon": "color_ic_home_property"},
            {"id": "w_hm_net", "name": "话费宽带", "icon": "color_ic_home_telephone_bill"},
            {"id": "w_hm_parking", "name": "车位费", "icon": "color_ic_home_parking_lot"},
            {"id": "w_hm_clean", "name": "家政清洁", "icon": "color_ic_home_husekeeping"},
            {"id": "w_hm_other", "name": "其他", "icon": "color_ic_parent_home"},
        ]},
        {"id": "w_fun", "name": "休闲娱乐", "icon": "color_ic_parent_game", "children": [
            {"id": "w_fn_travel", "name": "旅游度假", "icon": "color_ic_game_travel"},
            {"id": "w_fn_movie", "name": "电影唱歌", "icon": "color_ic_game_film"},
            {"id": "w_fn_sport", "name": "运动健身", "icon": "color_ic_game_keep_fit"},
            {"id": "w_fn_chess", "name": "棋牌桌游", "icon": "color_ic_game_chess"},
            {"id": "w_fn_show", "name": "演出", "icon": "color_ic_game_show"},
            {"id": "w_fn_bar", "name": "酒吧", "icon": "color_ic_game_bar"},
            {"id": "w_fn_bath", "name": "足浴按摩", "icon": "color_ic_game_foot_bath"},
            {"id": "w_fn_other", "name": "其他", "icon": "color_ic_parent_game"},
        ]},
        {"id": "w_edu", "name": "文化教育", "icon": "color_ic_parent_education", "children": [
            {"id": "w_ed_book", "name": "书报杂志", "icon": "color_ic_education_book"},
            {"id": "w_ed_train", "name": "培训考试", "icon": "color_ic_education_train"},
            {"id": "w_ed_tuition", "name": "学费", "icon": "color_ic_education_tuition"},
            {"id": "w_ed_other", "name": "其他", "icon": "color_ic_parent_education"},
        ]},
        {"id": "w_medical", "name": "健康医疗", "icon": "color_ic_parent_medical", "children": [
            {"id": "w_md_drug", "name": "买药", "icon": "color_ic_medical_medicine"},
            {"id": "w_md_hospital", "name": "医院", "icon": "color_ic_medical_hospital"},
            {"id": "w_md_care", "name": "滋补保健", "icon": "color_ic_medical_healthcare"},
            {"id": "w_md_other", "name": "其他", "icon": "color_ic_parent_medical"},
        ]},
        {"id": "w_gift", "name": "送礼人情", "icon": "color_ic_parent_gift", "children": [
            {"id": "w_gf_present", "name": "礼物", "icon": "color_ic_gift_gift"},
            {"id": "w_gf_redpacket", "name": "红包", "icon": "color_ic_gift_red_paper"},
            {"id": "w_gf_elder", "name": "孝敬长辈", "icon": "color_ic_gift_filial_piety"},
            {"id": "w_gf_reward", "name": "打赏", "icon": "color_ic_gift_reward"},
            {"id": "w_gf_lend", "name": "借出", "icon": "color_ic_gift_lend"},
            {"id": "w_gf_other", "name": "其他", "icon": "color_ic_parent_gift"},
        ]},
        {"id": "w_pet", "name": "宠物", "icon": "color_ic_shopping_pets", "children": [
            {"id": "w_pt_food", "name": "宠物食品", "icon": "color_ic_shopping_pets"},
            {"id": "w_pt_medical", "name": "宠物医疗", "icon": "color_ic_medical_medicine"},
            {"id": "w_pt_groom", "name": "宠物美容", "icon": "color_ic_shopping_pets"},
            {"id": "w_pt_other", "name": "其他", "icon": "color_ic_shopping_pets"},
        ]},
        {"id": "w_other_exp", "name": "其他支出", "icon": "color_ic_parent_other", "children": [
            {"id": "w_oe_charity", "name": "慈善捐助", "icon": "color_ic_other_charitable"},
            {"id": "w_oe_loss", "name": "罚款赔偿", "icon": "color_ic_other_fine"},
            {"id": "w_oe_invest", "name": "理财支出", "icon": "color_ic_stock_out"},
            {"id": "w_oe_other", "name": "其他", "icon": "color_ic_parent_other"},
        ]},
    ],
    # 收入：主流记账为单一「收入」大类下的二级（icon 用 income_* 系列）
    "income": [
        {"id": "w_in_wages", "name": "工资", "icon": "color_ic_income_wages", "children": []},
        {"id": "w_in_bonus", "name": "奖金", "icon": "color_ic_income_bonus", "children": []},
        {"id": "w_in_subsidy", "name": "补贴", "icon": "color_ic_income_subsidy", "children": []},
        {"id": "w_in_parttime", "name": "兼职外快", "icon": "color_ic_income_part_time_job", "children": []},
        {"id": "w_in_reimb", "name": "报销", "icon": "color_ic_income_reimbursement", "children": []},
        {"id": "w_in_gift", "name": "礼金人情", "icon": "color_ic_income_cash_gift", "children": []},
        {"id": "w_in_borrow", "name": "借入", "icon": "color_ic_income_borrow", "children": []},
        {"id": "w_in_resale", "name": "二手闲置", "icon": "color_ic_income_second_hand", "children": []},
        {"id": "w_in_finance", "name": "理财盈利", "icon": "color_ic_income_manager_money", "children": []},
        {"id": "w_in_winning", "name": "中奖", "icon": "color_ic_income_winning", "children": []},
        {"id": "w_in_other", "name": "其他", "icon": "color_ic_income_other", "children": []},
    ],
}

# 转账/退款等特殊类型图标（记账头部与流水行用）
WALLET_SPECIAL_ICONS = {
    "transfer": "color_ic_transfer_accounts",
    "transfer_in": "color_ic_transfer_in",
    "transfer_out": "color_ic_transfer_out",
    "refund": "color_ic_refund",
    "reimburse": "color_ic_data_baoxiao",
    "lend": "color_ic_data_jiechu",
    "borrow": "color_ic_data_jieru",
    "repay": "color_ic_data_repayment",
}

# 词条同步：记账分类 ↔ 物品域（数码/衣橱/生活）。账单命中这些分类时，
# 表单允许关联已有物品或顺手建档；名称/购买日期/购入金额三字段互通。
WALLET_SYNC_MAP = {
    "w_shop_digital": "digital",
    "w_shop_clothing": "clothing",
    "w_shop_watch": "clothing",
    "w_shop_beauty": "life",
    "w_shop_appliance": "life",
    "w_shop_home": "life",
}

DEFAULT_WALLET_ACCOUNTS = [
    {"id": "ac_cash", "name": "现金", "icon": "banknote", "type": "cash", "balance": 0, "note": ""},
    {"id": "ac_wechat", "name": "微信", "icon": "message-circle", "type": "wallet", "balance": 0, "note": ""},
    {"id": "ac_alipay", "name": "支付宝", "icon": "smartphone", "type": "wallet", "balance": 0, "note": ""},
    {"id": "ac_bank", "name": "银行卡", "icon": "credit-card", "type": "bank", "balance": 0, "note": ""},
    {"id": "ac_other", "name": "其他", "icon": "wallet", "type": "other", "balance": 0, "note": ""},
]


def default_wallet():
    """新账号/旧账号的钱袋初始数据（用户改过的 cats/accounts 不会被它覆盖）。"""
    return {
        "bills": [],
        "accounts": json.loads(json.dumps(DEFAULT_WALLET_ACCOUNTS)),
        "cats": json.loads(json.dumps(DEFAULT_WALLET_CATS)),
        "tags": [],
        "imports": [],
        "balances": [],
        "templates": [],
    }


# v1.1.0 主流记账分类树迁移：首版临时分类 id → 主流记账复刻版 id（账单 catId/subCatId 改写）
WALLET_CAT_MIGRATION = {
    # 食品餐饮
    "w_food_takeout": "w_food_other", "w_food_party": "w_food_treat", "w_food_drink": "w_food_wine",
    "w_food_snack": "w_food_snack", "w_food_fresh": "w_food_fresh",
    # 购物消费（id 未变，仅补新子类）
    # 出行交通
    "w_tf_public": "w_tf_public", "w_tf_fuel": "w_tf_fuel", "w_tf_park": "w_tf_park",
    # 居家生活
    # 休闲娱乐
    # 文化教育 / 健康医疗 / 宠物：id 未变
    # 送礼人情
    "w_gf_present": "w_gf_present",
    # 其他支出
    "w_oe_fee": "w_oe_other", "w_oe_loss": "w_oe_loss",
    # 收入重组（旧「工资」大类+子类 → 主流记账平铺）
    "w_in_salary": "w_in_wages", "w_in_base": "w_in_wages", "w_in_allowance": "w_in_subsidy",
    "w_in_interest": "w_in_finance", "w_in_dividend": "w_in_finance", "w_in_sell": "w_in_finance",
    "w_in_redpacket": "w_in_gift", "w_in_ceremony": "w_in_gift",
    "w_in_lottery": "w_in_winning", "w_in_misc": "w_in_other",
    "w_in_other": "w_in_other",
}


def migrate_wallet(wallet_raw):
    """旧分类 id → 新分类树 id（幂等；catsVersion=2 后不再迁移）。
    v1.2.0 修正：用户自定义分类**保留**（旧版整树覆盖导致自定义丢失、账单分类悬空），
    迁移只做两件事：①账单 catId/subCatId 改写；②默认树换新，用户自定义节点挂回。"""
    if wallet_raw.get("catsVersion", 0) >= 2:
        wallet_raw["catsVersion"] = 2
        return wallet_raw
    for b in wallet_raw.get("bills") or []:
        if not isinstance(b, dict):
            continue  # 元素级防御（P0-3）：脏元素不让 b.get() 炸掉整站
        if b.get("catId") in WALLET_CAT_MIGRATION:
            b["catId"] = WALLET_CAT_MIGRATION[b["catId"]]
        if b.get("subCatId") in WALLET_CAT_MIGRATION:
            b["subCatId"] = WALLET_CAT_MIGRATION[b["subCatId"]]

    new_cats = json.loads(json.dumps(DEFAULT_WALLET_CATS))
    default_ids = set()
    default_sub_ids = set()
    for kind_nodes in new_cats.values():
        for c in kind_nodes:
            default_ids.add(c.get("id"))
            for ch in c.get("children") or []:
                default_sub_ids.add(ch.get("id"))
    old_cats = wallet_raw.get("cats") or {}
    for kind in ("expense", "income"):
        for c in old_cats.get(kind) or []:
            if not isinstance(c, dict):
                continue
            if c.get("id") not in default_ids:
                new_cats[kind].append(c)  # 用户自定义一级分类：原样保留
                continue
            # 默认节点下可能挂着用户自定义二级：挂回新树对应父节点
            custom_children = [ch for ch in (c.get("children") or [])
                               if isinstance(ch, dict) and ch.get("id") not in default_sub_ids]
            if custom_children:
                for nc in new_cats[kind]:
                    if nc.get("id") == c.get("id"):
                        nc.setdefault("children", []).extend(custom_children)
                        break
    wallet_raw["cats"] = new_cats
    wallet_raw["catsVersion"] = 2
    return wallet_raw


DEFAULT_SETTINGS = {
    "idleWarnDays": 60,
    "currency": "¥",
    "theme": "light",
    "rememberAccount": False,
    "requiredFields": {
        "name": True, "category": True, "purchaseDate": True, "purchasePrice": True,
    },
    "budget": {"monthlyTotal": 0, "categories": {"clothing": 0, "life": 0, "food": 0, "digital": 0}},
    "customTags": [],
    "planSections": [
        {"id": "kpi", "enabled": True, "fixed": True},
        {"id": "composition", "enabled": True, "fixed": True},
        {"id": "monthly", "enabled": True},
        {"id": "budget", "enabled": True},
        {"id": "wTrend", "enabled": True},
        {"id": "wCatPie", "enabled": True},
        {"id": "expiry", "enabled": True},
        {"id": "idle", "enabled": True},
        {"id": "cpw", "enabled": True},
        {"id": "game", "enabled": True},
        {"id": "empty", "enabled": True},
        {"id": "valueTrend", "enabled": True},
        {"id": "foodStats", "enabled": True},
        {"id": "resale", "enabled": False},
        {"id": "seasonOccasion", "enabled": False},
        {"id": "wearTrend", "enabled": False},
        {"id": "deviceRank", "enabled": False},
    ],
    "makeupLooks": [],
}

# ---------------- 账号 ----------------
def read_accounts(root):
    path = os.path.join(root, "accounts.json")
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            raw = data if isinstance(data, list) else data.get("accounts", [])
    except (OSError, ValueError):
        return []
    # 元素级防御（P0-3）：非对象/缺 id 的脏元素不让它流进业务层（否则 a["id"] 直接炸掉 /api/db）
    return [a for a in (raw or []) if isinstance(a, dict) and a.get("id")]


def write_accounts(root, accounts):
    path = os.path.join(root, "accounts.json")
    # tmp 名带 pid+随机后缀（P1-7）：多线程同时写不互踩
    tmp = "%s.tmp-%d-%04x" % (path, os.getpid(), int.from_bytes(os.urandom(2), "little"))
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(accounts, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def acc_dir(root, acc_id):
    d = os.path.join(root, acc_id)
    os.makedirs(os.path.join(d, "images"), exist_ok=True)
    return d


def migrate_old_layout(root):
    """v2 平铺数据 → v3 账号子目录（迁入默认账号「我」）"""
    legacy = ["items.json", "outfits.json", "events.json", "settings.json"]
    has_legacy = any(os.path.isfile(os.path.join(root, n)) for n in legacy)
    accounts = read_accounts(root)
    if not accounts:
        default = {"id": "me", "name": "我", "icon": "😊", "createdAt": int(time.time())}
        accounts = [default]
        write_accounts(root, accounts)
        acc_dir(root, "me")
    if has_legacy:
        dest = acc_dir(root, accounts[0]["id"])
        for name in legacy:
            src = os.path.join(root, name)
            if os.path.isfile(src):
                d = os.path.join(dest, name)
                if os.path.exists(d):
                    # 账号目录里已有同名新数据：旧平铺文件改名留存，绝不覆盖
                    os.replace(src, src + ".legacy")
                else:
                    shutil.move(src, d)
        old_img = os.path.join(root, "images")
        new_img = os.path.join(dest, "images")
        if os.path.isdir(old_img):
            for fn in os.listdir(old_img):
                s = os.path.join(old_img, fn)
                d = os.path.join(new_img, fn)
                if os.path.isfile(s) and not os.path.exists(d):
                    shutil.move(s, d)
            try:
                os.rmdir(old_img)
            except OSError:
                pass
    return accounts


def ensure_default_data(d):
    os.makedirs(os.path.join(d, "images"), exist_ok=True)


# ====== 数据文件 IO 三件套：坏文件隔离 / 原子写 / .bak 轮转 ======
# 所有 *.json 数据文件的读写都必须走 _read_json / _write_json，不要裸 open：
#   _read_json  —— 坏文件先隔离（.corrupt-*）再回退默认值，绝不让坏数据静默变空；
#   _write_json —— tmp+os.replace 原子写 + 写前 .bak 滚动（误覆盖可回滚）；
#   _read_unisolated —— 隔离都失败的"改名不掉"坏文件登记禁写，_write_json 拒绝覆盖。
# 三者配合保证：损坏永远可手工修复（本体保留）、写入永远不半截、误清可回退（v1.2.4 数据事故后加）。

# 坏文件隔离失败（如被占用改不了名）的路径：禁止写入覆盖，防可手工修复的损坏变成不可恢复
_read_unisolated = set()


def _quarantine_corrupt(path):
    """坏文件改名隔离：<name>.json.corrupt-<时间戳>（本体保留，绝不删除）。

    同名隔离件已存在时加序号，不覆盖早前的隔离副本；改名失败返回 None。
    """
    ts = time.strftime("%Y%m%d-%H%M%S")
    dest = "%s.corrupt-%s" % (path, ts)
    n = 1
    while os.path.exists(dest):
        dest = "%s.corrupt-%s-%d" % (path, ts, n)
        n += 1
    try:
        os.replace(path, dest)
        return dest
    except OSError:
        return None


def _read_json(path, fallback, warnings=None):
    """读 JSON 数据文件（P0-2：坏文件绝不被后续 persist 静默覆盖成空）。

    - 解析失败 / 顶层不是对象：先把坏文件改名隔离（保留本体），再回退 fallback，
      并计入 warnings（load_db 下发前端 toast 提示用户去修）。
    - 隔离失败（文件被占用改不了名）：登记禁写，_write_json 拒绝覆盖该文件。
    - 文件不存在 / 空文件：正常回退，不隔离。
    """
    try:
        with open(path, "r", encoding="utf-8") as f:
            raw = f.read().strip()
    except FileNotFoundError:
        return fallback
    except OSError:
        _read_unisolated.add(path)
        if warnings is not None:
            warnings.append("%s 读取失败，已阻止写入以免覆盖原文件" % os.path.basename(path))
        return fallback
    if not raw:
        _read_unisolated.discard(path)
        return fallback
    data = None
    bad = ""
    try:
        data = json.loads(raw)
    except ValueError:
        bad = "JSON 解析失败"
    if not bad and not isinstance(data, dict):
        # 类型防御：null / 数组等非法顶层不让它流进业务层（同样算坏文件，隔离保本体）
        bad = "顶层不是对象"
    if bad:
        dest = _quarantine_corrupt(path)
        if dest is None:
            _read_unisolated.add(path)
        if warnings is not None:
            warnings.append(
                "%s %s，%s（原数据保留，可手工修复后放回）" % (
                    os.path.basename(path), bad,
                    "已隔离为 " + os.path.basename(dest) if dest else "隔离失败，已禁止写入该文件"))
        return fallback
    _read_unisolated.discard(path)  # 读成功即解除禁写（用户已手工修好）
    return data


def _write_json(path, obj):
    # 禁写拦截：坏文件隔离失败 = 本体还躺在原地，覆盖=把唯一可修复副本毁掉，直接抛错拒绝
    if path in _read_unisolated:
        raise OSError("%s 数据损坏且无法隔离，已阻止写入以免覆盖原文件（请先手工修复或改名该文件）"
                      % os.path.basename(path))
    # 写前滚动 .bak（保留 3 份）：任何误覆盖/空写可从 .bak.1 回滚（v1.2.4 数据事故防护）
    # 轮转方向：.bak.2→.bak.3、.bak.1→.bak.2、.bak→.bak.1，再把现文件 copy 成 .bak。
    # 用 copy2 而非 move——现文件必须留到下面 os.replace 才被替换，别动它。
    # 整段 try/except pass 是刻意的：备份失败不能阻断写入（写入成功 > 有备份）。
    try:
        if os.path.isfile(path):
            for i in range(3, 0, -1):
                src = path + (".bak" if i == 1 else ".bak.%d" % (i - 1))
                dst = path + ".bak.%d" % i
                if os.path.isfile(src):
                    os.replace(src, dst)
            shutil.copy2(path, path + ".bak")
    except Exception:
        pass
    # tmp 名带 pid+随机后缀：多线程/多实例不互踩。
    # 原子性关键在 os.replace：同卷上原子胜者全拿，读侧永远看到完整旧文件或完整新文件。
    tmp = "%s.tmp-%d-%04x" % (path, os.getpid(), int.from_bytes(os.urandom(2), "little"))
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


# ---------------- 戊2 读写边界规范化（进盘前 + 出盘前双侧） ----------------
# 只在读写边界做数据归一（金额 round2 / 日期 YYYY-MM-DD / 时间 HH:MM / type 枚举 / id 主键），
# 不动任何计算逻辑；一次归一随写盘/写回永久生效。accountId:''（不区分账户）是合法值，不剔除。
_BILL_TYPES = ("expense", "income", "transfer")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DATE_PARTS_RE = re.compile(r"^(\d{4})[./年\-](\d{1,2})[./月\-](\d{1,2})")
_DATE_COMPACT_RE = re.compile(r"^(\d{4})(\d{2})(\d{2})$")
_TIME_RE = re.compile(r"^(\d{2}):(\d{2})$")

# 各数据域的规范化字段集（只动列出的字段，其余一概不碰）：
#   amount_*：金额字段；date_*：YYYY-MM-DD 日期字段；time_*：HH:MM 时间字段
#   strict_amount：True=空值/非法金额一律置 0（账单/余额）；False='' /None 视为"未填"原样保留（items/food）
#   字段缺失一律不补键（不动）；只归一存在的值
_NORM_FIELDS = {
    "wallet.bills": {"amount": ["amount"], "date": ["date"], "time": ["time"],
                     "strict_amount": True, "bill_type": True},
    "wallet.balances": {"amount": ["balance"], "date": ["date"], "strict_amount": True},
    "items": {"amount": ["purchasePrice", "soldPrice"],
              "date": ["purchaseDate", "soldDate", "retiredAt", "openedDate", "emptyDate"],
              "strict_amount": False},
    "food": {"amount": ["price"], "date": ["date"], "strict_amount": False},
    "outfits": {"date": ["date"]},
    "plans.goals": {"date": ["deadline"]},  # v1.3.0 #15：deadline 随边界日期归一
}


# 已知边界（改它注意）：x*100 溢出成 inf 时 math.floor 抛 OverflowError——
# _norm_amount_value 只挡了 NaN/Inf 输入，挡不住 1e307 级"有限但巨大"的数（保存会 500）。
def _round2(x):
    """金额 round2：与前端 Math.round(x*100)/100 完全同语义（.5 向 +∞ 取整，非银行家舍入）。"""
    try:
        return math.floor(x * 100 + 0.5) / 100
    except (OverflowError, ValueError):
        # v1.3.2：~1e307 级有限大数 x*100 溢出 inf 会抛错致 /api/save 500——防御置 0（宁脏勿崩）
        return 0.0


def _norm_amount_value(raw, strict):
    """金额归一 → (新值, 是否改动, 是否计 warning)。

    - 数值：有限数强制 round2；NaN/Inf → 0 并警告
    - 字符串数字 → 数字（静默）；其他非数 → 0 并警告
    - 缺失键不补键；None/空串：strict（账单/余额）→ 0 并警告；非 strict（items/food）→ 原样保留（''=未填语义）
    """
    if raw is None or (isinstance(raw, str) and raw.strip() == ""):
        if strict:
            return 0, True, True
        return raw, False, False
    if isinstance(raw, bool):
        return 0, True, True
    val = None
    if isinstance(raw, (int, float)):
        val = float(raw)
    elif isinstance(raw, str):
        try:
            val = float(raw.strip())
        except ValueError:
            return 0, True, True
    if val is None or not math.isfinite(val):
        return 0, True, True
    nv = _round2(val)
    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and nv == raw:
        return raw, False, False  # 已是 round2 有限数：保持原对象（整数不改写成浮点）
    return nv, True, False


def _norm_date_value(raw):
    """日期归一 → (新值, 是否改动, 动作)；动作 ∈ ''/'norm'/'blank'。

    目标格式 ^\\d{4}-\\d{2}-\\d{2}$（并校验真实日历日期）；
    其他格式能解析则归一化为该格式（'norm'），不能解析置空（'blank'）。
    """
    if raw is None or raw == "":
        return raw, False, ""  # 空值=未填语义，保持原样；仅非空值参与归一
    s = str(raw).strip()
    if _DATE_RE.match(s):
        try:
            datetime.strptime(s, "%Y-%m-%d")
            return (s, False, "") if s == raw else (s, True, "")
        except ValueError:
            return "", True, "blank"
    m = _DATE_PARTS_RE.match(s) or _DATE_COMPACT_RE.match(s)
    if m:
        try:
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3))).strftime("%Y-%m-%d"), True, "norm"
        except ValueError:
            return "", True, "blank"
    return "", True, "blank"


def _norm_time_value(raw):
    """时间归一 → (新值, 是否改动, 动作)：^\\d{2}:\\d{2}$ 且 hh<24、mm<60，否则置空。"""
    if raw is None or raw == "":
        return raw, False, ""  # 空值=未填语义，保持原样；仅非空值参与归一
    s = str(raw).strip()
    m = _TIME_RE.match(s)
    if m and int(m.group(1)) < 24 and int(m.group(2)) < 60:
        return (s, False, "") if s == raw else (s, True, "")
    return "", True, "blank"


def normalize_records(records, label, warnings):
    """边界规范化一条记录列表（进盘前 _handle_save / 出盘前 load_db 双侧共用）。

    - id：必须非空字符串，否则剔除该条（沿用脏元素剔除语义）并计 warnings
    - type（仅账单）：expense/income/transfer 之外剔除该条并计 warnings
    - amount/date/time：按 _NORM_FIELDS 归一，非法值置 0/置空并计 warnings
    - accountId:''（不区分账户）是合法值，绝不动
    返回 (新列表, 是否有改动)。
    """
    spec = _NORM_FIELDS.get(label) or {}
    out = []
    changed = False
    for rec in records:
        if not isinstance(rec, dict):
            out.append(rec)  # 非 dict 元素由 _sanitize_list 负责剔除，此处不重复处理
            continue
        rid = rec.get("id")
        if not isinstance(rid, str) or rid == "":
            warnings.append("%s 记录 id 缺失或非法，已剔除该条" % label)
            changed = True
            continue
        if spec.get("bill_type") and rec.get("type") not in _BILL_TYPES:
            warnings.append("%s 账单 type 非法（%s），已剔除该条（id=%s）" % (label, rec.get("type"), rid))
            changed = True
            continue
        dirty = False
        for field in spec.get("amount") or []:
            if field not in rec:
                continue
            raw = rec[field]
            nv, ch, warn = _norm_amount_value(raw, spec.get("strict_amount"))
            if ch:
                rec[field] = nv
                dirty = True
            if warn:
                warnings.append("%s.%s 金额非法（%s），已置 0（id=%s）" % (label, field, raw, rid))
        for field in spec.get("date") or []:
            if field not in rec:
                continue
            nv, ch, act = _norm_date_value(rec[field])
            if ch:
                rec[field] = nv
                dirty = True
            if act == "norm":
                warnings.append("%s.%s 日期格式已归一化为 YYYY-MM-DD（id=%s）" % (label, field, rid))
            elif act == "blank":
                warnings.append("%s.%s 日期无法解析，已置空（id=%s）" % (label, field, rid))
        for field in spec.get("time") or []:
            if field not in rec:
                continue
            nv, ch, act = _norm_time_value(rec[field])
            if ch:
                rec[field] = nv
                dirty = True
            if act == "blank":
                warnings.append("%s.%s 时间非法，已置空（id=%s）" % (label, field, rid))
        if dirty:
            changed = True
        out.append(rec)
    return out, changed


def _write_back_normalized(path, obj, warnings):
    """归一化结果回写（一次归一永久生效）。

    隔离禁写（_read_unisolated）/IO 失败时只计 warnings 不阻断加载——
    加载永远优先保证可用，写回失败下次加载会再试。
    """
    try:
        _write_json(path, obj)
    except OSError as e:
        warnings.append("%s 归一化结果写回失败：%s" % (os.path.basename(path), e))


# ---------------- 戊6 变更日志（append-only changelog.jsonl） ----------------
# 每行 {ts, target, action: 'save'|'load', count}，只记元数据不记内容本体。
# 单文件超 5000 行时截断保留最近 4000 行（防膨胀）。按账号目录各记一份。
CHANGELOG_MAX_LINES = 5000
CHANGELOG_KEEP_LINES = 4000


def _log_change(d, target, action, count):
    path = os.path.join(d, "changelog.jsonl")
    try:
        line = json.dumps({"ts": time.strftime("%Y-%m-%d %H:%M:%S"), "target": target,
                           "action": action, "count": int(count or 0)}, ensure_ascii=False)
        with open(path, "a", encoding="utf-8") as f:
            f.write(line + "\n")
        with open(path, "r", encoding="utf-8") as f:
            lines = f.readlines()
        if len(lines) > CHANGELOG_MAX_LINES:
            with open(path, "w", encoding="utf-8") as f:
                f.writelines(lines[-CHANGELOG_KEEP_LINES:])
    except OSError:
        pass  # 变更日志失败不阻断正常读写


# ---------------- 戊5 备份 manifest + 快照轮转 ----------------
def _backup_counts(d):
    """备份 manifest 的 totals：各主集合记录数（坏文件按 0 计，不阻断打包）。"""
    totals = {"items": 0, "outfits": 0, "food": 0, "events": 0,
              "bills": 0, "balances": 0, "templates": 0, "accounts": 0, "habits": 0, "todos": 0}
    wallet = None

    def _len_of(obj, key):
        v = obj.get(key) if isinstance(obj, dict) else None
        return len(v) if isinstance(v, list) else 0

    def _load(fn):
        try:
            with open(os.path.join(d, fn), "r", encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    totals["items"] = _len_of(_load("items.json"), "items")
    totals["outfits"] = _len_of(_load("outfits.json"), "outfits")
    totals["food"] = _len_of(_load("food.json"), "records")
    totals["events"] = _len_of(_load("events.json"), "events")
    wallet = _load("wallet.json")
    totals["bills"] = _len_of(wallet, "bills")
    totals["balances"] = _len_of(wallet, "balances")
    totals["templates"] = _len_of(wallet, "templates")
    totals["accounts"] = _len_of(wallet, "accounts")
    totals["habits"] = _len_of(_load("habits.json"), "defs")
    totals["todos"] = _len_of(_load("todos.json"), "defs")
    return totals


def _backup_count_of(rel, counts):
    """manifest.files[*].count：数据文件记主集合记录数；其他文件不记。"""
    return {"items.json": counts.get("items"), "outfits.json": counts.get("outfits"),
            "food.json": counts.get("food"), "events.json": counts.get("events"),
            "wallet.json": counts.get("bills"), "habits.json": counts.get("habits"),
            "todos.json": counts.get("todos")}.get(rel)


def _rotate_snapshots(root, acc_id, keep=5):
    """恢复前快照轮转（戊5）：同类快照（<acc>_restore_bak_*）只保留最近 keep 份，更旧自动清理。"""
    prefix = acc_id + "_restore_bak_"
    try:
        names = sorted(nm for nm in os.listdir(root) if nm.startswith(prefix))
        for nm in names[:-keep] if keep > 0 else names:
            shutil.rmtree(os.path.join(root, nm), ignore_errors=True)
    except OSError:
        pass


def _auto_snapshot(root, acc_id, tag, keep=5):
    """危险操作前自动备份钩子（甲17）：账号数据整目录复制到 root/backups/<acc>_<tag>_<ts>，
    同类快照只保留最近 keep 份。返回快照目录名（失败抛异常，由调用方决定是否继续）。"""
    d = acc_dir(root, acc_id)
    bdir = os.path.join(root, "backups")
    os.makedirs(bdir, exist_ok=True)
    ts = time.strftime("%Y%m%d-%H%M%S")
    snap = os.path.join(bdir, "%s_%s_%s" % (acc_id, tag, ts))
    n = 1
    while os.path.exists(snap):
        snap = os.path.join(bdir, "%s_%s_%s-%d" % (acc_id, tag, ts, n))
        n += 1
    shutil.copytree(d, snap)
    prefix = "%s_%s_" % (acc_id, tag)
    try:
        names = sorted(nm for nm in os.listdir(bdir) if nm.startswith(prefix))
        for nm in names[:-keep] if keep > 0 else names:
            shutil.rmtree(os.path.join(bdir, nm), ignore_errors=True)
    except OSError:
        pass  # 轮转失败不阻断（新快照已生成）
    return os.path.basename(snap)


# ---------------- 戊6 数据体检（/api/health，只统计不修） ----------------
def _health_list(obj, key):
    v = obj.get(key) if isinstance(obj, dict) else None
    return v if isinstance(v, list) else []


def _health_refs(v):
    return v if isinstance(v, list) else []


def _health_integrity(loaded):
    """引用完整性计数（只统计不修；修复仍走前端 repairData）。

    - danglingItemId：bills.itemId / events.itemId / items.parentItemId /
      outfits.itemIds、cosmeticIds、cosmeticQty 键 / settings 组合成员 itemIds
    - danglingFoodId：bills.foodId
    - danglingAccountId：bills.accountId、toAccountId（''=不区分账户，合法不计）/
      balances.accountId（缺失/空=旧数据，不计）
    - danglingBillId：items/food 的 linkedBillIds / wallet.imports.billIds
    """
    items = _health_list(loaded.get("items.json"), "items")
    food = _health_list(loaded.get("food.json"), "records")
    events = _health_list(loaded.get("events.json"), "events")
    outfits = _health_list(loaded.get("outfits.json"), "outfits")
    wallet = loaded.get("wallet.json") if isinstance(loaded.get("wallet.json"), dict) else {}
    bills = _health_list(wallet, "bills")
    balances = _health_list(wallet, "balances")
    imports = _health_list(wallet, "imports")
    settings = loaded.get("settings.json") if isinstance(loaded.get("settings.json"), dict) else {}

    item_ids = {i.get("id") for i in items if isinstance(i, dict) and i.get("id")}
    food_ids = {f.get("id") for f in food if isinstance(f, dict) and f.get("id")}
    bill_ids = {b.get("id") for b in bills if isinstance(b, dict) and b.get("id")}
    acc_ids = {a.get("id") for a in _health_list(wallet, "accounts")
               if isinstance(a, dict) and a.get("id")}

    d_item = d_food = d_acc = d_bill = 0
    for b in bills:
        if not isinstance(b, dict):
            continue
        if b.get("itemId") and b.get("itemId") not in item_ids:
            d_item += 1
        if b.get("foodId") and b.get("foodId") not in food_ids:
            d_food += 1
        if b.get("accountId") and b.get("accountId") not in acc_ids:
            d_acc += 1
        if b.get("toAccountId") and b.get("toAccountId") not in acc_ids:
            d_acc += 1
    for e in events:
        if isinstance(e, dict) and e.get("itemId") and e.get("itemId") not in item_ids:
            d_item += 1
    for i in items:
        if not isinstance(i, dict):
            continue
        if i.get("parentItemId") and i.get("parentItemId") not in item_ids:
            d_item += 1
        d_bill += sum(1 for x in _health_refs(i.get("linkedBillIds")) if x not in bill_ids)
    for f in food:
        if isinstance(f, dict):
            d_bill += sum(1 for x in _health_refs(f.get("linkedBillIds")) if x not in bill_ids)
    for o in outfits:
        if not isinstance(o, dict):
            continue
        for key in ("itemIds", "cosmeticIds"):
            d_item += sum(1 for x in _health_refs(o.get(key)) if x not in item_ids)
        qty = o.get("cosmeticQty")
        if isinstance(qty, dict):
            d_item += sum(1 for x in qty if x not in item_ids)
    for r in balances:
        if isinstance(r, dict) and r.get("accountId") and r.get("accountId") not in acc_ids:
            d_acc += 1
    for im in imports:
        if isinstance(im, dict):
            d_bill += sum(1 for x in _health_refs(im.get("billIds")) if x not in bill_ids)
    for key in ("makeupLooks", "outfitLooks"):
        for c in _health_refs(settings.get(key)):
            if isinstance(c, dict):
                d_item += sum(1 for x in _health_refs(c.get("itemIds")) if x not in item_ids)
    return {"danglingItemId": d_item, "danglingFoodId": d_food,
            "danglingAccountId": d_acc, "danglingBillId": d_bill}


# 旧分类 → 新分类树（自动迁移；映射不到的归入对应大类其他并标记待整理）
CATEGORY_MAP = {
    # 旧 device
    "console": ("device", "host", ""), "handheld": ("device", "host", "host_handheld"),
    "pc": ("device", "host", "host_laptop"), "display": ("device", "display", "dsp_monitor"),
    "phone": ("device", "host", "host_phone"), "accessory": ("device", "acc", ""),
    "collectible": ("device", "gadget", "gd_other"),
    # 旧 game
    "physical": ("game", "game", "gm_cartridge"), "digital": ("game", "game", "gm_digital"),
    "dlc": ("game", "game", "gm_dlc"), "game_acc": ("game", "game", "gm_acc"),
    # 旧 clothing
    "top": ("clothing", "top", ""), "outer": ("clothing", "outerwear", ""),
    "bottom": ("clothing", "bottom", ""), "dress": ("clothing", "formal", "fm_dress"),
    "shoes": ("clothing", "shoes", ""), "bag": ("clothing", "acc", "ac_bag"),
    "acc": ("clothing", "acc", ""),
    # 旧 life
    "skin": ("life", "skin", ""), "skin_clean": ("life", "skin", "sk_clean"),
    "skin_toner": ("life", "skin", "sk_toner"), "skin_serum": ("life", "skin", "sk_serum"),
    "skin_lotion": ("life", "skin", "sk_lotion"), "skin_cream": ("life", "skin", "sk_cream"),
    "skin_eye": ("life", "skin", "sk_eye"), "skin_sun": ("life", "skin", "sk_sun"),
    "skin_mask": ("life", "skin", "sk_mask"), "skin_exfol": ("life", "skin", "sk_other"),
    "makeup": ("life", "makeup", ""), "mk_base": ("life", "makeup", "mk_foundation"),
    "mk_conceal": ("life", "makeup", "mk_foundation"), "mk_powder": ("life", "makeup", "mk_powder"),
    "mk_brow": ("life", "makeup", "mk_brow"), "mk_eye": ("life", "makeup", "mk_eyeshadow"),
    "mk_lip": ("life", "makeup", "mk_lip"), "mk_blush": ("life", "makeup", "mk_blush"),
    "mk_contour": ("life", "makeup", "mk_other"),
    "fragrance": ("life", "fragrance", ""), "fg_perfume": ("life", "fragrance", "fg_perfume"),
    "fg_mist": ("life", "fragrance", "fg_other"),
    "tool": ("life", "tool", ""), "tl_brush": ("life", "tool", "tl_brush"),
    "tl_sponge": ("life", "tool", "tl_sponge"), "tl_other": ("life", "tool", "tl_other"),
    "body": ("life", "body", ""), "bd_lotion": ("life", "body", "bd_lotion"),
    "bd_bath": ("life", "body", "bd_bath"), "bd_hand": ("life", "body", "bd_hand"),
    "hair": ("life", "body", "bd_other"), "hr_shampoo": ("life", "body", "bd_other"),
    "hr_conditioner": ("life", "body", "bd_other"), "hr_oil": ("life", "body", "bd_other"),
    "sample": ("life", "makeup", "mk_other"), "daily": ("life", "body", "bd_other"),
    "dl_paper": ("life", "body", "bd_other"), "dl_clean": ("life", "body", "bd_other"),
    "dl_other": ("life", "body", "bd_other"),
}
# 新分类树的兜底「其他」
FALLBACK = {"device": ("gadget", "gd_other"), "game": ("game", "gm_acc"),
            "clothing": ("top", "top_other"), "life": ("body", "bd_other")}


# 新分类体系的合法 id 集合（区分"旧数据待迁移"与"新数据被误迁移"，v1.0.9 修复）
NEW_L1_IDS = {n["id"] for k in ("digital", "clothing", "life") for n in DEFAULT_CATEGORIES[k]}
NEW_SUB_IDS = {c["id"] for k in ("digital", "clothing", "life") for n in DEFAULT_CATEGORIES[k]
               for c in (n.get("children") or [])}


def migrate_taxonomy(items):
    """旧 categoryId/subCategoryId → 新分类树；映射不到的标记 needsReview
    跳过规则（v1.0.9）：①已盖 taxonomy=2 一律跳过（防 mk_contour 等撞名键被改写）
    ②id 看起来就是新体系（L1 合法 + 子类合法/空）也跳过并盖章（防新建物品被当旧数据洗）"""
    for it in items:
        if not isinstance(it, dict):
            continue  # 元素级防御（P0-3）：脏元素不让 it.get() 炸掉整站
        if it.get("taxonomy") == 2:
            continue
        old_sub0 = it.get("subCategoryId") or ""
        old0 = it.get("categoryId") or ""
        if old0 in NEW_L1_IDS and (not old_sub0 or old_sub0 in NEW_SUB_IDS):
            it["taxonomy"] = 2
            continue
        old = it.get("categoryId") or ""
        mapped = CATEGORY_MAP.get(old)
        if mapped:
            kind, l1, l2 = mapped
            it["kind"] = kind
            it["categoryId"] = l1
            if l2:
                it["subCategoryId"] = l2
            it.pop("needsReview", None)
        else:
            fb = FALLBACK.get(it.get("kind") or "device", ("gadget", "gd_other"))
            it["categoryId"] = fb[0]
            it["subCategoryId"] = fb[1]
            it["needsReview"] = True
        # 子分类旧 ID 也要重映射（如 skin_exfol → sk_other）
        sub = it.get("subCategoryId") or ""
        if sub in CATEGORY_MAP:
            mapped_sub = CATEGORY_MAP[sub]
            it["subCategoryId"] = mapped_sub[2] or None
        # 旧状态映射到新枚举
        st = it.get("status")
        if st == "collected":
            it["status"] = "in_use"
        elif st == "dropped":
            it["status"] = "broken"
        elif st == "empty":
            it["status"] = "idle"
            it.setdefault("remainLevel", "空")
        it["taxonomy"] = 2
    return items


# v1.2.16.v1 衣橱分类重构：外套/西装/冲锋衣独立成「外套」大类。
# 存量迁移口径（铁律：不丢数据）：仅改分类字段，统一归大类、无子分类（用户日后可手动补）；
# 幂等——条件即"子类还在旧位"，迁移后自然不再命中，每次加载都可安全执行
OUTERWEAR_MOVERS = {"top_coat", "top_suit", "top_jacket"}


def migrate_outerwear(items):
    for it in items or []:
        if not isinstance(it, dict):
            continue
        if it.get("kind") == "clothing" and it.get("subCategoryId") in OUTERWEAR_MOVERS:
            it["categoryId"] = "outerwear"
            it["subCategoryId"] = ""
    return items


# ====== 各域读取侧 sanitize（类型防御 + 主键归一 + 已知键收口） ======
# 统一模式（_sanitize_habits/todos/timeline/plans/tickets 全家族照此办理）：
#   ① 顶层不是 dict → 按空数据结构加载（只影响内存，绝不动盘）；
#   ② 列表元素必须 dict（_sanitize_list），id 主键必须非空字符串（normalize_records 剔脏）；
#   ③ 逐字段强制类型/枚举（str()/bool()/枚举白名单回退默认值）；
#   ④ "只保留已知键"= 输出是新 dict 逐键拼装，不是 dict(raw) 透传——
#      allowEmpty 之类的请求辅助字段绝不能跟着进盘（_sanitize_todos 有专门教训注释）。
# 新增字段时：这四处都要收口（漏收=字段被静默洗掉，doneAt 的教训见 _sanitize_plans），
# 并同步 load_db 下发结构与前端 persist 白名单。

def _sanitize_list(value, label, warnings):
    """读取侧元素级过滤（P0-3）：必须 list 且元素是 dict，脏元素剔除并计 warnings。

    None（字段缺失）静默按空列表；非列表结构给 warning 后回退 []。
    """
    if value is None:
        return []
    if not isinstance(value, list):
        warnings.append("%s 数据结构异常（不是列表），已按空集合加载" % label)
        return []
    good = [x for x in value if isinstance(x, dict)]
    if len(good) != len(value):
        warnings.append("%s 含 %d 条非对象记录，已剔除" % (label, len(value) - len(good)))
    return good


def _sanitize_habits(raw, warnings):
    """热力打卡域（habits.json）类型防御（与 _sanitize_list 同级）+ 主键归一。

    - defs 必须 list 且元素 dict，元素 id 必须非空字符串（脏元素剔除计 warnings）
    - log 必须 dict，且每个习惯的打卡映射必须 dict（键=YYYY-MM-DD → true）
    - 顶层非 dict 按空数据 {defs:[], log:{}} 加载（读侧内存兜底，不覆盖原盘）
    """
    if not isinstance(raw, dict):
        if raw is not None:
            warnings.append("habits.json 数据结构异常，已按空数据加载")
        return {"defs": [], "log": {}}
    defs = _sanitize_list(raw.get("defs"), "habits.defs", warnings)
    defs, _ = normalize_records(defs, "habits.defs", warnings)  # id 主键剔除脏条目
    log = raw.get("log")
    if log is None:
        log = {}
    elif not isinstance(log, dict):
        warnings.append("habits.log 数据结构异常（不是对象），已按空对象加载")
        log = {}
    else:
        clean = {}
        dropped = 0
        for hid, days in log.items():
            if not isinstance(hid, str) or not hid or not isinstance(days, dict):
                dropped += 1
                continue
            # 值清洗（v1.1.5 计数习惯）：true（二值打卡）与 ≥1 整数（次数）保留原值、非法剔除
            daymap = {}
            for k, v in days.items():
                if not isinstance(k, str):
                    continue
                if v is True:
                    daymap[k] = True
                elif isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 1:
                    daymap[k] = int(v)
            clean[hid] = daymap
        if dropped:
            warnings.append("habits.log 含 %d 条非法记录，已剔除" % dropped)
        log = clean
    out = dict(raw)
    out["defs"] = defs
    out["log"] = log
    return out


def _time_ok(v, default):
    """HH:MM 归一（timeline/todos 共用，曾嵌套在 _sanitize_timeline 致 todos 保存 NameError）"""
    sv = str(v or "")
    if len(sv) == 5 and sv[2] == ":" and sv[:2].isdigit() and sv[3:].isdigit():
        hh, mm = int(sv[:2]), int(sv[3:])
        if 0 <= hh <= 24 and 0 <= mm <= 59 and not (hh == 24 and mm != 0):  # 24:30 非法（仅 24:00 合法）
            return sv
    return default


def _sanitize_todos(raw, warnings):
    """待办域（todos.json）类型防御 + 主键归一（v1.2.0，与 _sanitize_habits 同级）"""
    if raw is None:
        return {"defs": [], "done": {}}
    if not isinstance(raw, dict):
        warnings.append("todos.json 数据结构异常，已按空数据加载")
        return {"defs": [], "done": {}}
    defs = _sanitize_list(raw.get("defs"), "todos.defs", warnings)
    defs, _ = normalize_records(defs, "todos.defs", warnings)
    cleaned = []
    repeats = ("none", "daily", "weekly", "monthly", "ndays", "workday")
    for d in defs:
        d = dict(d)
        d["name"] = str(d.get("name") or "未命名")
        d["date"] = str(d.get("date") or "")
        d["due"] = str(d.get("due") or "23:59")
        rp = str(d.get("repeat") or "none")
        d["repeat"] = rp if rp in repeats else "none"
        ro = d.get("repeatOn")
        if d["repeat"] == "weekly":
            d["repeatOn"] = [int(x) for x in (ro or []) if isinstance(x, (int, float)) and 0 <= int(x) <= 6] or [0]
        elif d["repeat"] == "monthly":
            try:
                d["repeatOn"] = max(1, min(31, int(ro or 1)))
            except (TypeError, ValueError):
                d["repeatOn"] = 1
        else:
            d["repeatOn"] = []
        try:
            d["interval"] = max(1, int(d.get("interval") or 1))
        except (TypeError, ValueError):
            d["interval"] = 1
        try:
            d["remindBefore"] = max(0, int(d.get("remindBefore") or 0))
        except (TypeError, ValueError):
            d["remindBefore"] = 0
        d["linkHabitId"] = str(d.get("linkHabitId") or "")
        d["repeatUntil"] = str(d.get("repeatUntil") or "")
        d["dueDate"] = str(d.get("dueDate") or "")  # 到达日期（v1.2.6 跨天，票行程待办用）
        d["location"] = str(d.get("location") or "")
        d["start"] = _time_ok(d.get("start"), "") if d.get("start") else ""
        pr = str(d.get("priority") or "mid")
        d["priority"] = pr if pr in ("high", "mid", "low") else "mid"
        d["archived"] = bool(d.get("archived"))
        cleaned.append(d)
    done = raw.get("done")
    if done is not None and not isinstance(done, dict):
        warnings.append("todos.done 数据结构异常（不是对象），已按空对象")
        done = {}
    out = {"defs": cleaned, "done": done or {}}  # 只保留已知键（allowEmpty 等不得进盘）
    return out


def _sanitize_timeline(raw, warnings):
    """时间日历域（timeline.json）类型防御 + 主键归一（v1.2.01，与 _sanitize_todos 同级）"""
    empty = {"blocks": [], "points": [], "types": [], "timer": None}
    if raw is None:
        return empty
    if not isinstance(raw, dict):
        warnings.append("timeline.json 数据结构异常，已按空数据加载")
        return empty
    out = dict(empty)

    blocks, _ = normalize_records(_sanitize_list(raw.get("blocks"), "timeline.blocks", warnings),
                                  "timeline.blocks", warnings)
    cleaned_b = []
    for b in blocks:
        b = dict(b)
        b["gid"] = str(b.get("gid") or "")
        b["date"] = str(b.get("date") or "")
        b["start"] = _time_ok(b.get("start"), "00:00")
        b["end"] = _time_ok(b.get("end"), "00:00")
        b["typeId"] = str(b.get("typeId") or "other")
        b["note"] = str(b.get("note") or "")
        b["location"] = str(b.get("location") or "")
        b["todoId"] = str(b.get("todoId") or "")
        b["linkHabitId"] = str(b.get("linkHabitId") or "")
        b["habitSynced"] = bool(b.get("habitSynced"))
        b["source"] = "timer" if b.get("source") == "timer" else "manual"
        cleaned_b.append(b)
    out["blocks"] = cleaned_b

    points, _ = normalize_records(_sanitize_list(raw.get("points"), "timeline.points", warnings),
                                  "timeline.points", warnings)
    cleaned_p = []
    for p in points:
        p = dict(p)
        p["date"] = str(p.get("date") or "")
        p["time"] = _time_ok(p.get("time"), "00:00")
        p["typeId"] = str(p.get("typeId") or "pt_water")
        p["name"] = str(p.get("name") or "时间点")
        p["location"] = str(p.get("location") or "")
        p["note"] = str(p.get("note") or "")
        p["linkHabitId"] = str(p.get("linkHabitId") or "")
        p["habitSynced"] = bool(p.get("habitSynced"))
        cleaned_p.append(p)
    out["points"] = cleaned_p

    types, _ = normalize_records(_sanitize_list(raw.get("types"), "timeline.types", warnings),
                                 "timeline.types", warnings)
    cleaned_t = []
    for t in types:
        t = dict(t)
        t["name"] = str(t.get("name") or "未命名")
        t["icon"] = str(t.get("icon") or "circle")
        t["color"] = str(t.get("color") or "#aeaeb2")
        t["kind"] = "point" if t.get("kind") == "point" else "block"
        t["linkHabitId"] = str(t.get("linkHabitId") or "")
        cleaned_t.append(t)
    out["types"] = cleaned_t

    timer = raw.get("timer")
    if isinstance(timer, dict) and timer.get("startedAt"):
        try:
            started = float(timer.get("startedAt"))
        except (TypeError, ValueError):
            started = 0
        if started > 0:
            out["timer"] = {
                "typeId": str(timer.get("typeId") or "other"),
                "startedAt": started,
                "note": str(timer.get("note") or ""),
            }
    return out


# ====== plans 域白名单契约（v1.3.x 数据结构，改 _sanitize_plans 前必读） ======
# 输出 {goals, cats, stages} 三键固定；goals 内逐键拼装（白名单重建），多塞的键一律洗掉。
#
# goals（目标）逐键语义：
#   mode ∈ percent / manual / checkin / checklist（进度四模式，非法回退 percent）：
#     percent=百分比进度；manual=数值目标（current/target）；checkin=打卡计数——绑 habitId，
#     进度=current 基值 + 周期内习惯打卡数（前端 planHabitCount 按 period/periodKey 汇总）；
#     checklist=逐项勾选，进度=items 已勾/总数。
#   log（进度轨迹，数组，逐条防御）——每条 {t, value, note, auto, hidden, d, w}：
#     t      时间戳字符串（**无 t 的空壳条目剔除**——t 同时是排序/窗口归属的锚点）；
#     value  数值（非法回 0）；note 文本；
#     auto   True=习惯打卡自动生成的镜像条目（观察视图汇总时跳过，防与打卡数双计）；
#     hidden True=不显示在轨迹里（保数据不删）；
#     d      打卡配对日期 YYYY-MM-DD（v1.3.1）：auto 镜像条目与 habits.log 当天打卡一一配对，
#            取消打卡时前端按 d 找镜像条目删掉——改名/丢键会留"取消打卡删不掉"的孤儿轨迹；
#     w      归属窗标记 "period|periodKey"（如 "month|2025-01"，v1.3.1）：阶段观察视图
#            （planStageProgress）把轨迹归到该窗口求和，防更细窗口（月）误吞更粗窗口（季）的
#            基数；空串=按 t 自动归属"最窄的包含它的阶段窗"。键格式改了两边要同步。
#   items（v1.3.2 checklist 逐项，mode=checklist 时用）——每条 {id, text, done}：
#     非 dict / text 空白的条目剔除；done 强制 bool（防 0/1 数值混入）。
#   parentId  ''=独立目标，非空=挂到某阶段（增强）；catId ''=未分类。
#   doneAt/createdAt/updatedAt 时间戳统一压 int（客户端按整数毫秒读写，str/float 脏值回 0）。
#   progress 只钳下限 0（二期拍板：超额完成如实存 >100%），别改成 min(100, ...)。
# stages（观察视图阶段，v1.3.1）——阶段=母目标轨迹在某时间窗上的**视图**（不持有进度内容）：
#   {id, goalId, parentStageId, period, periodKey, title, target, createdAt, updatedAt}；
#   goalId 缺失的条目直接剔除（没有母目标的阶段无意义）；
#   parentStageId ''=顶层，非空=父阶段 id（v1.3.2 嵌套拆分）——别压成 bool 或丢键，
#   前端 planTopStages/planSubStages 靠它分层。
# cats（类别自定义，增强）——[{id, name}]，缺 id 剔除。
def _sanitize_plans(raw, warnings):
    """人生计划域（plans.json）类型防御+归一（v1.3.0，结构对齐 _sanitize_tickets）。
    只保留已知键；goals 内 log 轨迹逐条防御。cats=类别自定义（增强）"""
    empty = {"goals": [], "cats": [], "stages": []}
    if raw is None:
        return empty
    if not isinstance(raw, dict):
        warnings.append("plans.json 数据结构异常（不是对象），已按空计划加载")
        return empty
    goals, _ = normalize_records(_sanitize_list(raw.get("goals"), "plans.goals", warnings), "plans.goals", warnings)
    # 类别（增强）：[{id,name}] 只留已知键；缺 id 的条目剔除
    cats_out = []
    for c in (raw.get("cats") or []):
        if not isinstance(c, dict) or not c.get("id"):
            continue
        cats_out.append({"id": str(c.get("id")), "name": str(c.get("name") or "未命名")})
    out = {"goals": [], "cats": cats_out}
    # 数值兜底（v1.3.1 提出循环外：goals 为空时 stages 归一仍要用）
    def _num(x):
        try:
            return float(x or 0)
        except (TypeError, ValueError):
            return 0

    def _int(x):
        # 时间戳压 int（#13）：客户端按整数毫秒读写，str/float 脏值回 0 而不是原样放行
        try:
            return int(float(x or 0))
        except (TypeError, ValueError):
            return 0
    for g in goals:
        mode = str(g.get("mode") or "percent")
        period = str(g.get("period") or "month")
        status = str(g.get("status") or "active")
        log_out = []
        for l in (g.get("log") or []):
            if not isinstance(l, dict) or not l.get("t"):
                continue  # 无时间戳的空壳条目剔除（脏数据防御）
            try:
                lv = float(l.get("value") or 0)
            except (TypeError, ValueError):
                lv = 0
            log_out.append({"t": str(l.get("t") or ""), "value": lv, "note": str(l.get("note") or ""),
                            "auto": bool(l.get("auto")), "hidden": bool(l.get("hidden")),
                            "d": str(l.get("d") or ""), "w": str(l.get("w") or "")})  # 打卡配对日期（v1.3.1）
        # 逐项打卡清单（v1.3.2 checklist）：{id,text,done}——剔非 dict/空文本，done 布尔化
        items_out = []
        for x in (g.get("items") or []):
            if not isinstance(x, dict) or not str(x.get("text") or "").strip():
                continue
            items_out.append({"id": str(x.get("id") or ""), "text": str(x.get("text") or "").strip(),
                              "done": bool(x.get("done"))})
        out["goals"].append({
            "id": str(g.get("id") or ""), "title": str(g.get("title") or "目标"), "note": str(g.get("note") or ""),
            "catId": str(g.get("catId") or ""),  # 类别（增强，''=未分类）
            "parentId": str(g.get("parentId") or ""),  # 阶段挂接（增强，''=独立目标）
            "period": period if period in ("year", "quarter", "month", "week", "day") else "month",
            "periodKey": str(g.get("periodKey") or ""),
            "mode": mode if mode in ("percent", "manual", "checkin", "checklist") else "percent",
            "progress": max(0.0, _num(g.get("progress"))),  # 只钳下限（二期：超 100% 如实存）
            "target": _num(g.get("target")), "unit": str(g.get("unit") or ""), "current": _num(g.get("current")),
            "habitId": str(g.get("habitId") or ""),
            "deadline": str(g.get("deadline") or ""),
            "status": status if status in ("active", "done", "abandoned") else "active",
            "doneAt": _int(g.get("doneAt")),  # 自动完成标记（已知键收口必须含它，否则被洗掉）
            "log": log_out, "items": items_out,
            "createdAt": _int(g.get("createdAt")), "updatedAt": _int(g.get("updatedAt")),
        })
    # 观察视图阶段（v1.3.1）：{id,goalId,period,periodKey,title,target,parentStageId}——只留已知键
    stages_out = []
    for s in (raw.get("stages") or []):
        if not isinstance(s, dict) or not s.get("goalId"):
            continue
        sper = str(s.get("period") or "month")
        stages_out.append({
            "id": str(s.get("id") or ""), "goalId": str(s.get("goalId") or ""),
            "parentStageId": str(s.get("parentStageId") or ""),  # v1.3.2 嵌套拆分（''=顶层）
            "period": sper if sper in ("year", "quarter", "month", "week", "day") else "month",
            "periodKey": str(s.get("periodKey") or ""),
            "title": str(s.get("title") or ""), "target": _num(s.get("target")),
            "createdAt": _int(s.get("createdAt")), "updatedAt": _int(s.get("updatedAt")),
        })
    out["stages"] = stages_out
    return out


def _sanitize_tickets(raw, warnings):
    """票据域（tickets.json）类型防御 + 主键归一（v1.2.5，与 _sanitize_timeline 同级）"""
    empty = {"items": [], "types": []}
    if raw is None:
        return empty
    if not isinstance(raw, dict):
        warnings.append("tickets.json 数据结构异常，已按空数据加载")
        return empty
    out = dict(empty)
    items, _ = normalize_records(_sanitize_list(raw.get("items"), "tickets.items", warnings),
                                 "tickets.items", warnings)
    cleaned = []
    for x in items:
        x = dict(x)
        x["type"] = str(x.get("type") or "other")
        x["name"] = str(x.get("name") or "未命名")
        x["date"] = str(x.get("date") or "")
        x["arriveDate"] = str(x.get("arriveDate") or x.get("date") or "")  # 到达日期（v1.2.6 跨天）
        x["time"] = _time_ok(x.get("time"), "")
        x["endTime"] = _time_ok(x.get("endTime"), "")
        x["location"] = str(x.get("location") or "")
        x["seat"] = str(x.get("seat") or "")
        try:
            x["price"] = float(x.get("price") or 0)
        except (TypeError, ValueError):
            x["price"] = 0
        x["ticketNo"] = str(x.get("ticketNo") or "")
        x["note"] = str(x.get("note") or "")
        # v1.2.6：已用/未用状态移除（拍板 5，旧 status 不再下发）；费用性质 none/pending/settled
        x.pop("status", None)
        rb = str(x.get("reimb") or "none")
        x["reimb"] = rb if rb in ("pending", "settled") else "none"
        imgs = x.get("images")
        x["images"] = imgs if isinstance(imgs, list) else []
        x["buyDate"] = str(x.get("buyDate") or "")
        x["billId"] = str(x.get("billId") or "")
        x["todoId"] = str(x.get("todoId") or "")
        ext = x.get("ext")
        x["ext"] = ext if isinstance(ext, dict) else {}
        cleaned.append(x)
    out["items"] = cleaned
    types, _ = normalize_records(_sanitize_list(raw.get("types"), "tickets.types", warnings),
                                 "tickets.types", warnings)
    ct = []
    for t in types:
        t = dict(t)
        t["name"] = str(t.get("name") or "未命名")
        t["icon"] = str(t.get("icon") or "ticket")
        t["cat"] = str(t.get("cat") or "w_other_exp")
        ct.append(t)
    out["types"] = ct
    return out


# ====== load_db：全量加载 + 出盘前清洗（/api/db 的唯一数据装配入口） ======
# 流程（顺序有意，别乱调）：
#   ① migrate_old_layout —— v2 平铺数据迁 v3 账号子目录 + 账号表兜底；
#   ② _read_json 逐域读盘 —— 坏文件隔离 + 回退空结构，计 warnings；
#   ③ _sanitize_* + normalize_records —— 类型防御/主键/金额/日期归一，有改动即回写盘
#     （一次归一永久生效，_write_back_normalized 写失败只计 warnings 不阻断加载）；
#   ④ 分类迁移（migrate_taxonomy/migrate_outerwear）只在内存做，不主动改盘上分类字段；
#   ⑤ settings/categories 合并：DEFAULT 打底、用户字段覆盖；物品分类树以服务端为准，
#     成本模型（寿命/残值率）从 settings.costModelOverrides 按 kind:id 键合并回树；
#   ⑥ wallet 组装：默认钱包打底逐键填用户数据——**漏发键=前端 persist 写回 [] 把用户数据洗掉**
#     （templates 的教训就写在下面），新钱包字段务必同步这里 + 前端；
#   ⑦ 变更日志逐域记一行（元数据）。
# 返回值即 /api/db 响应体；warnings 下发前端 toast。
# 调用约定：全在 _lock 内跑（/api/db、导出、导入去重、体检）——锁内别再加锁/别做网络 IO。
def load_db(acc_id):
    warnings = []
    root = data_root()
    accounts = migrate_old_layout(root)
    # 元素级防御（P0-3）：脏账号元素不让 a["id"] 炸掉整站
    accounts = [a for a in accounts if isinstance(a, dict) and a.get("id")]
    if not accounts:
        accounts = [{"id": "me", "name": "我", "icon": "😊", "createdAt": int(time.time())}]
    if not acc_id:
        cfg = read_app_config()
        acc_id = cfg.get("lastAccountId") or accounts[0]["id"]
    acc = next((a for a in accounts if a["id"] == acc_id), accounts[0])
    d = acc_dir(root, acc["id"])
    ensure_default_data(d)

    items = _read_json(os.path.join(d, "items.json"), {"schemaVersion": SCHEMA_VERSION, "items": []}, warnings)
    outfits = _read_json(os.path.join(d, "outfits.json"), {"schemaVersion": SCHEMA_VERSION, "outfits": []}, warnings)
    food = _read_json(os.path.join(d, "food.json"), {"schemaVersion": SCHEMA_VERSION, "records": []}, warnings)
    events = _read_json(os.path.join(d, "events.json"), {"schemaVersion": SCHEMA_VERSION, "events": []}, warnings)
    settings = _read_json(os.path.join(d, "settings.json"), {}, warnings)
    wallet_raw = _read_json(os.path.join(d, "wallet.json"), {}, warnings)
    habits_raw = _read_json(os.path.join(d, "habits.json"),
                            {"schemaVersion": SCHEMA_VERSION, "defs": [], "log": {}}, warnings)
    # 读取侧类型防御（P0-3 元素级过滤）+ 出盘前边界归一化（戊2）：
    # 脏元素剔除 + 金额/日期/时间/枚举/主键归一；归一化结果回写（一次归一永久生效）
    items_list = _sanitize_list(items.get("items"), "items.json", warnings)
    items_list, _chg = normalize_records(items_list, "items", warnings)
    if _chg:
        _write_back_normalized(os.path.join(d, "items.json"),
                               {"schemaVersion": SCHEMA_VERSION, "items": items_list}, warnings)
    outfits_list = _sanitize_list(outfits.get("outfits"), "outfits.json", warnings)
    outfits_list, _chg = normalize_records(outfits_list, "outfits", warnings)
    if _chg:
        _write_back_normalized(os.path.join(d, "outfits.json"),
                               {"schemaVersion": SCHEMA_VERSION, "outfits": outfits_list}, warnings)
    food_list = _sanitize_list(food.get("records"), "food.json", warnings)
    food_list, _chg = normalize_records(food_list, "food", warnings)
    if _chg:
        _write_back_normalized(os.path.join(d, "food.json"),
                               {"schemaVersion": SCHEMA_VERSION, "records": food_list}, warnings)
    events["events"] = _sanitize_list(events.get("events"), "events.json", warnings)
    # 热力打卡（habits 域，v1.1.7）：defs 元素级过滤 + id 主键剔除 + log 结构防御（P0-3 同款）
    habits = _sanitize_habits(habits_raw, warnings)
    # 注意口径差异：todos/timeline/tickets/plans 四处 _read_json 没传 warnings——坏文件
    # 照样隔离（.corrupt-* 保留本体），但前端收不到 toast 提示。改此处时评估是否补齐。
    todos_raw = _read_json(os.path.join(d, "todos.json"), None)
    todos = _sanitize_todos(todos_raw, warnings)
    timeline_raw = _read_json(os.path.join(d, "timeline.json"), None)
    timeline = _sanitize_timeline(timeline_raw, warnings)
    tickets_raw = _read_json(os.path.join(d, "tickets.json"), None)
    tickets = _sanitize_tickets(tickets_raw, warnings)

    plans_raw = _read_json(os.path.join(d, "plans.json"), None)

    plans = _sanitize_plans(plans_raw, warnings)
    # 分类迁移只在内存做（与既有口径一致：不主动改写磁盘上的分类字段）
    items["items"] = migrate_outerwear(migrate_taxonomy(items_list))
    outfits["outfits"] = outfits_list
    food["records"] = food_list

    # settings.settings 必须是对象（P0-3）：非 dict 直接忽略，防 merged_settings.update 抛异常
    raw_user_settings = settings.get("settings")
    if raw_user_settings is None:
        user_settings = {}
    elif isinstance(raw_user_settings, dict):
        user_settings = raw_user_settings
    else:
        user_settings = {}
        warnings.append("settings.json 的 settings 字段不是对象，已忽略")

    merged_settings = json.loads(json.dumps(DEFAULT_SETTINGS))
    merged_settings.update(user_settings)
    if "planSections" not in user_settings:
        merged_settings["planSections"] = DEFAULT_SETTINGS["planSections"]
    merged_cats = json.loads(json.dumps(DEFAULT_CATEGORIES))
    user_cats = settings.get("categories") or {}
    if not isinstance(user_cats, dict):
        warnings.append("settings.json 的 categories 字段不是对象，已忽略")
        user_cats = {}
    # 物品分类树以服务端为准（v1.0.1 新分类）；用户可改的是枚举/标签/美食分类
    user_editable = ("foodCuisine", "foodType", "meal", "foodTag", "occasion", "season",
                     "condition", "remainLevel", "sizeSystem", "skinType",
                     "usageFreq", "washMethod")
    for key in user_editable:
        if key in user_cats and user_cats[key]:
            merged_cats[key] = user_cats[key]
    # v1.0.7：预设标签以服务端为准（精简为 3 个），老预设不再回填干扰；
    # 物品上已打的标签仍保留在物品上，个人标签库（customTags）由用户自主增删
    # 成本模型（寿命/残值率）：用户改动存 settings.costModelOverrides，
    # 加载时合并回分类树（分类树本身以服务端为准，防漂移）
    overrides = user_settings.get("costModelOverrides") or {}
    if not isinstance(overrides, dict):
        overrides = {}

    def _apply_cost_overrides(nodes, kind):
        for n in nodes:
            # v1.0.9：键带 kind 前缀（防 digital「配件」与 clothing「配饰」同 id 'acc' 互相覆盖）；
            # 兼容旧的裸 id 键
            ov = overrides.get(kind + ":" + str(n.get("id"))) or overrides.get(n.get("id"))
            if ov:
                if ov.get("lifeYears"):
                    n["lifeYears"] = ov["lifeYears"]
                if ov.get("residualRate") is not None:
                    n["residualRate"] = ov["residualRate"]
            if n.get("children"):
                _apply_cost_overrides(n["children"], kind)

    for k in ("digital", "clothing", "life"):
        _apply_cost_overrides(merged_cats.get(k) or [], k)

    # 钱袋：bills/imports/tags 全量归用户；cats/accounts 用户可改，但缺字段时用默认补全
    # 键级+元素级防御（P0-3/P1-5）：必须 list 且元素是 dict，否则回退 []
    for _key in ("bills", "tags", "imports", "balances", "templates", "accounts"):
        wallet_raw[_key] = _sanitize_list(wallet_raw.get(_key), "wallet." + _key, warnings)
    if isinstance(wallet_raw.get("cats"), dict):
        for _kind in ("expense", "income"):
            wallet_raw["cats"][_kind] = _sanitize_list(wallet_raw["cats"].get(_kind),
                                                      "wallet.cats." + _kind, warnings)
    elif wallet_raw.get("cats") is not None:
        warnings.append("wallet.cats 数据结构异常，已按默认分类加载")
        wallet_raw["cats"] = None
    # 账单/余额边界归一化（戊2，出盘前）：金额 round2/日期 YYYY-MM-DD/时间 HH:MM/type 枚举/id 主键。
    # 进盘前（_handle_save）已归一，此处兜底旧数据/手工改动；有改动即回写，一次归一永久生效
    wallet_raw["bills"], _chg_b = normalize_records(wallet_raw["bills"], "wallet.bills", warnings)
    wallet_raw["balances"], _chg_bal = normalize_records(wallet_raw["balances"], "wallet.balances", warnings)
    if _chg_b or _chg_bal:
        _write_back_normalized(os.path.join(d, "wallet.json"),
                               {**wallet_raw, "schemaVersion": SCHEMA_VERSION}, warnings)
    wallet_raw = migrate_wallet(wallet_raw)
    wallet = default_wallet()
    wallet["bills"] = wallet_raw.get("bills") or []
    wallet["tags"] = wallet_raw.get("tags") or []
    wallet["imports"] = wallet_raw.get("imports") or []
    wallet["balances"] = wallet_raw.get("balances") or []
    # 模板账单（wallet.templates）必须随读随下发：漏掉它前端 persist 会写回 []，把用户模板洗掉
    wallet["templates"] = wallet_raw.get("templates") or []
    if wallet_raw.get("accounts"):
        wallet["accounts"] = wallet_raw["accounts"]
    if wallet_raw.get("cats"):
        wallet["cats"] = wallet_raw["cats"]
    # 词条同步映射单一下发，前端不再复制一份（防两处漂移）
    wallet["syncMap"] = dict(WALLET_SYNC_MAP)

    # 变更日志（戊6）：每次加载按数据域各记一行（只记元数据，不记内容本体）
    for _t, _n in (("items", len(items.get("items", []))), ("outfits", len(outfits.get("outfits", []))),
                   ("food", len(food.get("records", []))), ("events", len(events.get("events", []))),
                   ("settings", 1), ("wallet", len(wallet.get("bills", []))),
                   ("habits", len(habits.get("defs", []))),
                   ("timeline", len(timeline.get("blocks", [])) + len(timeline.get("points", []))),
                   ("tickets", len(tickets.get("items", []))), ("plans", len(plans.get("goals", [])))):
        _log_change(d, _t, "load", _n)

    return {
        "schemaVersion": SCHEMA_VERSION,
        "account": acc,
        "accounts": accounts,
        "items": items.get("items", []),
        "outfits": outfits.get("outfits", []),
        "food": food.get("records", []),
        "events": events.get("events", []),
        "settings": merged_settings,
        "categories": merged_cats,
        "wallet": wallet,
        # 热力打卡（habits 域）：{defs: [{id,name,color}], log: {habitId: {date: true}}}
        "habits": {"defs": habits.get("defs", []), "log": habits.get("log", {})},
        "todos": {"defs": todos.get("defs", []), "done": todos.get("done", {})},
        "timeline": {
            "blocks": timeline.get("blocks", []),
            "points": timeline.get("points", []),
            "types": timeline.get("types", []),
            "timer": timeline.get("timer"),
        },
        "tickets": {"items": tickets.get("items", []), "types": tickets.get("types", [])},
        "plans": {"goals": plans.get("goals", []), "cats": plans.get("cats", []), "stages": plans.get("stages", [])},
        "dataRoot": root,
        # 读取侧数据体检提示（P0-2/P0-3）：坏文件隔离/脏元素剔除等，前端 toast 提醒
        "warnings": warnings,
    }


def _resolve_acc_id(acc_id, accounts, fallback=True):
    """账号解析（P1-2）：显式 acc 不在账号表 → 返回错误文案（调用方回 409，防静默写错账号）。

    acc 为空时才走 fallback 链（lastAccountId → accounts[0]）。
    返回 (acc_id, err)；err 非空串时 acc_id 为 None。
    """
    if acc_id:
        if any(a.get("id") == acc_id for a in accounts):
            return acc_id, None
        return None, "账号已删除或已切换，请刷新页面"
    if fallback:
        cand = read_app_config().get("lastAccountId") or accounts[0].get("id")
        if any(a.get("id") == cand for a in accounts):
            return cand, None
        return accounts[0].get("id"), None
    return None, "缺少账号参数"


# ---------------- HTTP ----------------
# ====== 跨源防护（本机服务的安全底线，改动前先想清楚绕过面） ======
# 威胁模型：服务只听 127.0.0.1，但浏览器里的**任意恶意网页**都能对 127.0.0.1:8765 发请求
# （no-cors 的 text/plain POST 会真实送达）。没有这层校验，/api/save（清数据）、
# /api/update/apply（装任意代码）都会被打穿。校验两条腿：
#   Host 必须是回环（防 DNS rebinding：evil.com DNS 解析到 127.0.0.1 后同"源"直连）；
#   Origin 存在时必须同源（同回环主机 + 同端口），"null"（沙箱/本地文件）拒绝。
# 无 Origin 的非浏览器客户端（curl/测试/updater.cmd）放行——本地工具链靠这个。
# 实现细节：Host 可能带端口，用 urlsplit("//...") 只取 hostname；Origin 缺端口时按
# scheme 补默认端口（https→443/http→80）再与监听端口比对，防默认端口绕过。
def _origin_allowed(headers, port):
    """跨源请求判定（P1 安全，纯函数便于单测）：
    · Host 必须是本机回环（127.0.0.1/localhost/::1）——防 DNS rebinding（evil.com 解析到 127.0.0.1）
    · Origin 存在时必须与自身同源（同回环主机+同端口）；"null"（沙箱/本地文件）拒绝
    · 无 Origin 的非浏览器客户端（curl/测试/本机工具）放行
    恶意网页可以 no-cors 发出 text/plain POST 并真实送达——没有这层校验，
    /api/save（清数据）、/api/update/apply（装任意代码）都会被打穿。"""
    try:
        host = (urllib.parse.urlsplit("//" + (headers.get("Host") or "").strip()).hostname or "").lower()
    except Exception:
        return False
    if host not in ("127.0.0.1", "localhost", "::1"):
        return False
    origin = (headers.get("Origin") or "").strip()
    if not origin:
        return True
    if origin == "null":
        return False
    try:
        o = urllib.parse.urlparse(origin)
    except Exception:
        return False
    if (o.hostname or "").lower() not in ("127.0.0.1", "localhost", "::1"):
        return False
    try:
        oport = o.port or (443 if o.scheme == "https" else 80)
    except ValueError:
        return False
    return oport == port


# ====== HTTP 路由层（Handler） ======
# 约定：HTTP/1.1 + 每响应带 Content-Length（keep-alive 下前端不粘包）；Cache-Control: no-store
# （数据接口永远不缓存）；do_GET/do_POST 顶层兜底——任何异常回 JSON 500，绝不裸断连接
# （前端只见 network error 无法定位）。每请求先 _touch_activity（心跳）+ 跨源校验。
# 新增接口注意三件安全事：①写接口裹 _lock；②用户可控路径拼文件名前过 basename/normpath
# （参考 _send_static/_send_image）；③下载/更新类只信白名单源（_update_url_allowed）。
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _cross_origin_ok(self):
        """跨源防护（P1 安全）：Host 必须是本机回环（防 DNS rebinding），Origin 存在时必须
        与自身同源。恶意网页一条 fetch 即可打本机接口（清数据/装更新）——一律 403。
        无 Origin 的非浏览器客户端（curl/测试/更新器）放行。"""
        return _origin_allowed(self.headers, self.server.server_address[1])

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra:
            for k, v in extra.items():
                self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def _read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length else b""

    def _handle_window_switch(self):
        """窗口互斥切换（v1.2.2）：mode='widget' 开桌面小窗关主窗；mode='main' 开主窗关小窗。
        关窗走 FindWindow+WM_CLOSE（Chrome 多进程下 Get-Process 的 MainWindowTitle 只有首个窗口，不可靠）；
        widget 窗追加置顶悬浮；主窗尺寸记忆与 lovelife.bat 同款（默认 1480x940）。"""
        payload = json.loads((self._read_body() or b"{}").decode("utf-8") or "{}")
        mode = payload.get("mode") or ""
        if mode not in ("widget", "main"):
            return self._json({"error": "bad mode"}, 400)
        chrome = _find_chrome()
        if not chrome:
            return self._json({"error": "chrome not found"}, 400)
        close_title = "人生管家 · lovelife" if mode == "widget" else "今日待办"
        # FindWindow 按精确标题找窗口 → WM_CLOSE（不杀进程/服务）
        ps_close = (
            "$sig='[DllImport(\"user32.dll\")] public static extern IntPtr FindWindow(string c,string n);"
            "[DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);';"
            "$t=Add-Type -MemberDefinition $sig -Name U -PassThru;"
            "$h=$t::FindWindow($null, '%s');"
            "if ($h -ne [IntPtr]::Zero) { $t::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }" % close_title
        )
        subprocess.Popen(["powershell", "-NoProfile", "-Command", ps_close],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if mode == "widget":
            subprocess.Popen([chrome, "--app=http://127.0.0.1:8765/widget.html",
                              "--window-size=320,430", "--window-position=1240,80"],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False)
            # 等小窗起来后置顶（同样按标题句柄，不依赖进程 MainWindow）
            ps_top = (
                "$sig='[DllImport(\"user32.dll\")] public static extern IntPtr FindWindow(string c,string n);"
                "[DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int cx,int cy,uint f);';"
                "$t=Add-Type -MemberDefinition $sig -Name U -PassThru;"
                "Start-Sleep -Seconds 2;"
                "$h=$t::FindWindow($null, '今日待办');"
                "if ($h -ne [IntPtr]::Zero) { $t::SetWindowPos($h, [IntPtr](-1), 0,0,0,0, 3) | Out-Null }"
            )
            subprocess.Popen(["powershell", "-NoProfile", "-Command", ps_top],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        else:
            # 主窗尺寸记忆（默认 1480x940，与 lovelife.bat 同款）
            ww, wh = "1480", "940"
            try:
                with open(os.path.join(ROOT, "window-size.txt"), encoding="ascii") as f:
                    m = re.match(r"^(\d+)x(\d+)$", (f.read() or "").strip())
                    if m:
                        ww, wh = m.group(1), m.group(2)
            except Exception:
                pass
            subprocess.Popen([chrome, "--app=http://127.0.0.1:8765/index.html",
                              "--window-size=%s,%s" % (ww, wh)],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False)
        return self._json({"ok": True})

    def _handle_window_size(self):
        """窗口尺寸记忆（v1.1.4）：--app 窗口关闭前的大小存 window-size.txt（与 exe 同目录），
        启动脚本读取后传给 --window-size。格式 "宽x高"。最小 1024x700 钳制防窗口畸形。"""
        fpath = os.path.join(ROOT, "window-size.txt")
        if self.command == "GET":
            try:
                with open(fpath, encoding="ascii") as f:
                    v = f.read().strip()
                m = re.match(r"^(\d{3,5})x(\d{3,5})$", v)
                if m:
                    return self._json({"ok": True, "width": int(m.group(1)), "height": int(m.group(2))})
            except OSError:
                pass
            return self._json({"ok": True, "width": 1480, "height": 940})
        # POST：保存当前窗口大小（钳制到合法范围，低于下限=窗口畸形，强制抬高）
        try:
            data = json.loads(self._read_body().decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            return self._json({"error": "bad json"}, 400)
        try:
            w = int(data.get("width") or 0)
            h = int(data.get("height") or 0)
        except (TypeError, ValueError):
            return self._json({"error": "bad size"}, 400)
        if w < 1024 or h < 700:
            return self._json({"error": "size below minimum 1024x700"}, 400)
        if w > 10000 or h > 10000:
            w, h = min(w, 10000), min(h, 10000)
        try:
            with open(fpath, "w", encoding="ascii") as f:
                f.write("%dx%d" % (w, h))
        except OSError:
            return self._json({"error": "cannot persist window size"}, 500)
        return self._json({"ok": True})

    def _acc(self, parsed):
        return urllib.parse.parse_qs(parsed.query).get("acc", [""])[0]

    def do_GET(self):
        # 与 do_POST 对齐：任何异常回 JSON 500，不让连接裸断（前端只能看到 network error）
        _touch_activity()  # 任何请求=客户端还在，取消关窗退出倒计时
        if not self._cross_origin_ok():
            return self._json({"error": "forbidden: cross-origin"}, 403)
        try:
            self._do_GET_impl()
        except Exception as e:
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass

    def _do_GET_impl(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/goodbye":
            # 关窗信标（v1.1.6）：前端窗口关闭时 sendBeacon；此后 10 分钟无请求自动退出
            _LAST_ACTIVITY[0] = time.time()
            _CLIENT_GONE[0] = True
            return self._json({"ok": True})
        if path == "/api/ping":
            return self._json({"ok": True, "schemaVersion": SCHEMA_VERSION, "root": ROOT})
        if path == "/api/session":
            root = data_root()
            accounts = migrate_old_layout(root)
            cfg = read_app_config()
            return self._json({"ok": True, "accounts": accounts,
                               "lastAccountId": cfg.get("lastAccountId", ""),
                               "dataRoot": root, "schemaVersion": SCHEMA_VERSION})
        if path == "/api/db":
            with _lock:
                return self._json(load_db(self._acc(parsed)))
        if path == "/api/health":
            return self._handle_health(self._acc(parsed))
        if path == "/api/window-size":
            return self._handle_window_size()
        if path == "/api/backup":
            # 自动备份钩子（甲17）：?snapshot=1 → 只做服务端快照到 backups/ 并回 JSON，不触发下载
            qs = urllib.parse.parse_qs(parsed.query)
            if (qs.get("snapshot") or [""])[0]:
                return self._handle_backup_snapshot(self._acc(parsed))
            return self._send_backup(self._acc(parsed))
        if path == "/api/version":
            manifest = read_version_manifest()
            manifest["serverBuild"] = SERVER_BUILD
            return self._json(manifest)
        if path == "/api/update/check":
            result = check_update()
            result["checkedAt"] = int(time.time())
            return self._json(result)
        if path == "/api/update/status":
            return self._handle_update_status()
        # 账单导出 CSV：文件体带 BOM、响应带附件头，浏览器直接下载且 Excel 打开不乱码
        # 可选筛选 query：from/to（YYYY-MM-DD 含边界）、catId（匹配一级或二级）、type（expense/income/transfer）
        if path == "/api/export/bills":
            if bill_export is None:
                return self._json({"error": "export module unavailable"}, 500)
            qs = urllib.parse.parse_qs(parsed.query)
            acc_id = self._acc(parsed)
            with _lock:
                db = load_db(acc_id)
            wallet = db.get("wallet") or {}
            bills = bill_export.filter_bills(
                wallet.get("bills") or [],
                date_from=(qs.get("from") or [""])[0],
                date_to=(qs.get("to") or [""])[0],
                cat_id=(qs.get("catId") or [""])[0],
                bill_type=(qs.get("type") or [""])[0],
                account_id=(qs.get("accountId") or [""])[0],
                q=(qs.get("q") or [""])[0],
                cats=wallet.get("cats") or {},
            )
            body = bill_export.build_bills_csv(
                bills,
                wallet.get("cats") or {},
                accounts=wallet.get("accounts") or [],
                tags=wallet.get("tags") or []
            ).encode("utf-8")
            return self._send(200, body, "text/csv; charset=utf-8",
                              {"Content-Disposition": 'attachment; filename="lovelife-bills.csv"'})
        if path == "/api/import/template":
            if bill_import is None:
                return self._json({"error": "import module unavailable"}, 500)
            body = bill_import.build_template_csv().encode("utf-8")
            return self._send(200, body, "text/csv; charset=utf-8",
                              {"Content-Disposition": 'attachment; filename="lovelife-bill-template.csv"'})
        if path.startswith("/api/images/"):
            rest = path[len("/api/images/"):]
            return self._send_image(rest)
        return self._send_static(path)

    def do_POST(self):
        _touch_activity()  # 任何请求=客户端还在
        if not self._cross_origin_ok():
            return self._json({"error": "forbidden: cross-origin"}, 403)
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            if path == "/api/goodbye":
                # 关窗信标（v1.1.7 修复）：sendBeacon 永远发 POST，必须与 GET 双注册——
                # 曾只挂 GET 分支导致信标 404、10 分钟自动退出从未生效（任务管理器残留根因）
                _LAST_ACTIVITY[0] = time.time()
                _CLIENT_GONE[0] = True
                return self._json({"ok": True})
            if path == "/api/save":
                # 请求体上限（对齐 /api/import/parse）：异常大的保存请求直接 413
                if int(self.headers.get("Content-Length") or 0) > 20 * 1024 * 1024:
                    return self._json({"error": "保存内容过大（超过 20MB）"}, 413)
                return self._handle_save()
            if path == "/api/upload":
                return self._handle_upload(self._acc(parsed))
            if path == "/api/restore":
                return self._handle_restore(self._acc(parsed))
            if path == "/api/account":
                return self._handle_account()
            if path == "/api/data-root":
                return self._handle_data_root()
            if path == "/api/update/check":
                return self._handle_update_check()
            if path == "/api/update/apply":
                return self._handle_update_apply()
            if path == "/api/update/clear-done":
                return self._handle_update_clear_done()
            if path == "/api/desktop-shortcut":
                return self._handle_desktop_shortcut()
            if path == "/api/window-switch":
                return self._handle_window_switch()
            if path == "/api/window-size":
                return self._handle_window_size()
            if path == "/api/ocr":
                # 票面识别（v1.2.6 拍板 Q3）：Windows 本地 OCR（WinRT），离线不出机
                return self._handle_ocr()
            if path == "/api/import/parse":
                if bill_import is None:
                    return self._json({"error": "import module unavailable"}, 500)
                # 大小限制 ~20MB（P2-14）：超限直接 413，不让超大 body 挤爆内存
                if int(self.headers.get("Content-Length") or 0) > 20 * 1024 * 1024:
                    return self._json({"error": "导入内容过大（超过 20MB），请拆分文件后重试"}, 413)
                payload = json.loads(self._read_body().decode("utf-8"))
                fname = payload.get("filename") or ""
                raw = payload.get("text")
                if raw is None:
                    raw = payload.get("content") or ""
                # parse_any：str/bytes 皆收（bytes 走 decode_bytes 兼容 GBK），fmt 按文件名探测
                out = bill_import.parse_any(fname, raw)
                # 与当前账号已有账单去重（含文件内互查）：逐条带 dup/matchNote，dups 为重复笔数
                acc_id = payload.get("acc") or self._acc(parsed)
                with _lock:
                    db = load_db(acc_id)
                plan = bill_import.build_import_plan(
                    out.get("bills") or [],
                    ((db.get("wallet") or {}).get("bills") or []))
                out["bills"] = plan["bills"]
                out["dups"] = plan["dups"]
                out["ok"] = True
                return self._json(out)
        except Exception as e:
            return self._json({"error": str(e)}, 500)
        return self._json({"error": "not found"}, 404)

    # ---------- 静态 ----------
    def _send_static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        rel = urllib.parse.unquote(path).lstrip("/")
        full = os.path.normpath(os.path.join(APP_DIR, rel))
        # 路径穿越拦截：normpath 折叠 ../ 后必须仍落在 APP_DIR 内（+os.sep 防 app-evil 前缀误放行）
        if not full.startswith(os.path.normpath(APP_DIR) + os.sep):
            return self._json({"error": "forbidden"}, 403)
        if not os.path.isfile(full):
            return self._json({"error": "not found"}, 404)
        ctype = {
            ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
            ".mjs": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
            ".ico": "image/x-icon", ".onnx": "application/octet-stream",
            ".wasm": "application/wasm", ".json": "application/json",
        }.get(os.path.splitext(full)[1].lower(), "application/octet-stream")
        extra = {}
        if full.lower().endswith(".html"):
            # 防止更新后浏览器沿用旧版 JS/CSS 缓存（"半更新"假象的另一个来源）
            extra["Clear-Site-Data"] = '"cache"'
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype, extra)

    # ---------- 数据 ----------
    # ---- 票面 OCR（v1.2.6 拍板 Q3）：Windows 本地 OCR（WinRT Windows.Media.Ocr）----
    # 免安装免打包（系统自带引擎，中文 Windows 默认有语言包）、全程离线；
    # 前端传 PNG dataURL（canvas 统一重编码，避开 webp 解码差异）；识别结果供表单预填人工核对
    _OCR_PS = r'''
param([string]$ImagePath)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
function Await($Task, $Type) {
  $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]
  $t = $m.MakeGenericMethod($Type).Invoke($null, @($Task))
  $t.Wait(-1) | Out-Null
  $t.Result
}
try {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $eng) { Write-Output '__OCR_NO_ENGINE__'; exit 0 }
  $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  Write-Output $res.Text
} catch {
  Write-Output ('__OCR_ERR__' + $_.Exception.Message)
}
'''

    def _run_windows_ocr(self, png_path):
        """本地调 WinRT OCR 返回文本；失败抛异常（调用方转 JSON）。"""
        import subprocess
        import tempfile
        if os.name != "nt":
            raise RuntimeError("OCR 仅支持 Windows")
        td = tempfile.mkdtemp(prefix="ll-ocr-")
        ps1 = os.path.join(td, "ocr.ps1")
        with open(ps1, "w", encoding="utf-8") as f:
            f.write(self._OCR_PS)
        try:
            p = subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1, png_path],
                capture_output=True, timeout=60)
        except subprocess.TimeoutExpired:
            raise RuntimeError("OCR 超时")
        out = (p.stdout or b"").decode("utf-8", "replace").strip()
        if "__OCR_ERR__" in out:
            raise RuntimeError(out.replace("__OCR_ERR__", "") or "OCR 失败")
        if "__OCR_NO_ENGINE__" in out:
            raise RuntimeError("系统 OCR 引擎不可用（需 Windows 10+ 中文语言包）")
        return out

    def _handle_ocr(self):
        try:
            if int(self.headers.get("Content-Length") or 0) > 20 * 1024 * 1024:
                return self._json({"ok": False, "error": "图片过大"}, 413)
            import base64
            import tempfile
            payload = json.loads(self._read_body().decode("utf-8"))
            b64 = str(payload.get("b64") or "")
            if "," in b64[:64]:
                b64 = b64.split(",", 1)[1]
            raw = base64.b64decode(b64)
            if not raw:
                return self._json({"ok": False, "error": "空图片"}, 400)
            td = tempfile.mkdtemp(prefix="ll-ocr-")
            png = os.path.join(td, "in.png")
            with open(png, "wb") as f:
                f.write(raw)
            text = self._run_windows_ocr(png)
            return self._json({"ok": True, "text": text})
        except Exception as e:
            return self._json({"ok": False, "error": str(e)}, 200)

    def _handle_save(self):
        # ===== /api/save：全站唯一写盘入口（前端 persist 的落地点） =====
        # target 白名单两组：list 域（items/outfits/food/events）+ dict 域（settings/wallet/
        # habits/todos/timeline/tickets/plans），类型不符直接 400（脏数据不进盘，防下次加载炸）。
        # 各域进盘前清洗口径不一（历史演进）：todos/timeline/tickets/plans 有已知键收口；
        # items/outfits/food 只做 normalize_records；events/wallet/settings/habits 基本透传
        # {**data, "schemaVersion"}——改数据结构时注意这条差异（详见下方各分支注释）。
        # 空覆盖保护（allowEmpty，409）目前只覆盖 todos/plans 两域（v1.2.4/v1.3.0），其余域
        # 误清空只能靠 .bak 回滚——新增集合域建议照 todos 分支补上同款保护。
        payload = json.loads(self._read_body().decode("utf-8"))
        target = payload.get("target")
        data = payload.get("data")
        # 类型防御：脏数据不让进盘（否则下次加载 /api/db 直接 500 全站不可用）
        if target in ("items", "outfits", "food", "events") and not isinstance(data, list):
            return self._json({"error": "data must be a list"}, 400)
        if target in ("settings", "wallet", "habits", "todos", "timeline", "tickets", "plans") and not isinstance(data, dict):
            return self._json({"error": "data must be an object"}, 400)
        root = data_root()
        accounts = migrate_old_layout(root)
        acc_id, err = _resolve_acc_id(payload.get("acc") or "", accounts)
        if err:
            return self._json({"error": err}, 409)
        d = acc_dir(root, acc_id)
        # 进盘前边界归一化（戊2）：金额 round2 / 日期 YYYY-MM-DD / 时间 HH:MM / type 枚举 / id 主键；
        # 非法值置 0/置空/剔除并计 warnings（随响应下发）；只在边界归一，不动计算逻辑
        norm_warnings = []
        count = 0
        with _lock:
            if target in ("items", "outfits", "food"):
                data, _ = normalize_records(data, target, norm_warnings)
                key = {"items": "items", "outfits": "outfits", "food": "records"}[target]
                _write_json(os.path.join(d, target + ".json"), {"schemaVersion": SCHEMA_VERSION, key: data})
                count = len(data)
            elif target == "events":
                _write_json(os.path.join(d, "events.json"), {"schemaVersion": SCHEMA_VERSION, "events": data})
                count = len(data)
            elif target == "settings":
                # schemaVersion 放 **data 之后：data 里的同名键不得覆盖服务端版本（P2-6）
                _write_json(os.path.join(d, "settings.json"), {**data, "schemaVersion": SCHEMA_VERSION})
                count = 1
            elif target == "wallet":
                # 注意：钱包分支不做已知键收口，{**data} 全键透传进盘（含 payload 里的辅助字段），
                # 读侧 load_db 只认已知键所以不炸，但盘上会攒脏键——动钱包结构时顺手评估是否收口
                if isinstance(data.get("bills"), list):
                    data["bills"], _ = normalize_records(data["bills"], "wallet.bills", norm_warnings)
                if isinstance(data.get("balances"), list):
                    data["balances"], _ = normalize_records(data["balances"], "wallet.balances", norm_warnings)
                _write_json(os.path.join(d, "wallet.json"), {**data, "schemaVersion": SCHEMA_VERSION})
                count = len(data.get("bills") or [])
            elif target == "habits":
                # 热力打卡（habits 域）：defs 元素级过滤 + id 主键归一 + log 结构防御（进盘前，与读侧同语义）
                data = _sanitize_habits(data, norm_warnings)
                _write_json(os.path.join(d, "habits.json"), {**data, "schemaVersion": SCHEMA_VERSION})
                count = len(data.get("defs") or [])
            elif target == "todos":
                # 待办事项（todos 域，v1.2.0）：进盘前类型防御 + 主键归一
                data = _sanitize_todos(data, norm_warnings)
                # 空覆盖保护（v1.2.4 数据事故）：defs 空但现盘非空 → 409（除非显式 allowEmpty）
                _tpath = os.path.join(d, "todos.json")
                _cur = _read_json(_tpath, {})
                _cur_n = len((_cur.get("defs") if isinstance(_cur, dict) else []) or [])
                _new_n = len(data.get("defs") or [])
                if _new_n == 0 and _cur_n > 0 and not payload.get("allowEmpty"):
                    return self._json({"error": "todos defs 空与现盘 %d 条冲突，已拒绝（防误清；如确要清空请勾选确认）" % _cur_n}, 409)
                _write_json(_tpath, {**data, "schemaVersion": SCHEMA_VERSION})
                count = _new_n
            elif target == "timeline":
                # 时间日历（timeline 域，v1.2.01）：进盘前类型防御 + 主键归一
                data = _sanitize_timeline(data, norm_warnings)
                _write_json(os.path.join(d, "timeline.json"), {**data, "schemaVersion": SCHEMA_VERSION})
                count = len(data.get("blocks") or []) + len(data.get("points") or [])
            elif target == "plans":
                data = _sanitize_plans(data, norm_warnings)
                # 空覆盖保护（v1.3.0 #14，与 todos 同口径）：goals 空但现盘非空 → 409（除非显式 allowEmpty）
                _ppath = os.path.join(d, "plans.json")
                _cur = _read_json(_ppath, {})
                _cur_n = len((_cur.get("goals") if isinstance(_cur, dict) else []) or [])
                _new_n = len(data.get("goals") or [])
                if _new_n == 0 and _cur_n > 0 and not payload.get("allowEmpty"):
                    return self._json({"error": "plans goals 空与现盘 %d 条冲突，已拒绝（防误清；如确要清空请勾选确认）" % _cur_n}, 409)
                _write_json(_ppath, {**data, "schemaVersion": SCHEMA_VERSION})
                count = _new_n
            elif target == "tickets":
                # 我的票据（tickets 域，v1.2.5）
                data = _sanitize_tickets(data, norm_warnings)
                _write_json(os.path.join(d, "tickets.json"), {**data, "schemaVersion": SCHEMA_VERSION})
                count = len(data.get("items") or [])
            else:
                return self._json({"error": "bad target"}, 400)
            _log_change(d, target, "save", count)
        return self._json({"ok": True, "warnings": norm_warnings})

    def _handle_upload(self, acc_id):
        root = data_root()
        accounts = migrate_old_layout(root)
        acc_id, err = _resolve_acc_id(acc_id or "", accounts)
        if err:
            return self._json({"error": err}, 409)
        d = acc_dir(root, acc_id)
        ctype = self.headers.get("Content-Type", "")
        m = re.search(r'boundary="?([^";]+)"?', ctype)
        if not m:
            return self._json({"error": "no boundary"}, 400)
        boundary = m.group(1).encode()
        body = self._read_body()
        for part in body.split(b"--" + boundary):
            if b"Content-Disposition" not in part:
                continue
            header_blob, _, content = part.partition(b"\r\n\r\n")
            if b'name="file"' not in header_blob:
                continue
            # ---- 手写 multipart 解析（改它前先读，不用 cgi 是为免打包体积）----
            # 按 boundary 切分取 name="file" 段；下面两行剥离逻辑是细活，语义见原注释。
            # 边角提醒：末行 "--" 启发式只该处理"结束边界残留"，但按规范残留其实落不到内容段，
            # 所以它更常命中的反而是"文件内容恰以 -- 结尾"的场景（会被裁掉 2 字节）。
            # 按 multipart 规范精确剥离：按 boundary 切分后，正文尾部恰好多一个
            # 分隔 CRLF；不能 rstrip 全剥——文件合法尾部的 \r\n / "--" 会被吃掉
            if content.endswith(b"\r\n"):
                content = content[:-2]
            if content.endswith(b"--") and not content.endswith(b"\r\n--"):
                content = content[:-2]
            ext = ".png" if b"image/png" in header_blob else ".webp"
            fm = re.search(r'filename="([^"]*)"', header_blob.decode("utf-8", "ignore"))
            if fm and "." in fm.group(1):
                ext = os.path.splitext(fm.group(1))[1].lower() or ext
            name = "img-%d-%04x%04x%s" % (int(time.time() * 1000), os.getpid() & 0xFFFF,
                                          int.from_bytes(os.urandom(2), "little"), ext)
            with open(os.path.join(d, "images", name), "wb") as f:
                f.write(content)
            return self._json({"ok": True, "path": "images/" + name})
        return self._json({"error": "no file part"}, 400)

    def _send_image(self, rest):
        parts = urllib.parse.unquote(rest).split("/", 1)
        if len(parts) == 2:
            acc_in, name = parts
        else:
            acc_in, name = "", parts[0]
        name = os.path.basename(name)
        root = data_root()
        accounts = migrate_old_layout(root)
        # 显式 acc 不存在 → 409（P1-2）；不带 acc 的老链接走 fallback（与 /api/db 读侧口径一致）
        acc_id, err = _resolve_acc_id(acc_in, accounts)
        if err:
            return self._json({"error": err}, 409)
        full = os.path.join(acc_dir(root, acc_id), "images", name)
        if not os.path.isfile(full):
            return self._json({"error": "not found"}, 404)
        ctype = ("image/png" if name.endswith(".png") else
                 "image/jpeg" if name.lower().endswith((".jpg", ".jpeg")) else "image/webp")
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype)

    # ---------- 账号 ----------
    def _handle_account(self):
        payload = json.loads(self._read_body().decode("utf-8"))
        action = payload.get("action")
        root = data_root()
        # 全程持锁（P1-7）：防并发增删账号时 read-modify-write 互相覆盖
        with _lock:
            accounts = migrate_old_layout(root)
            if action == "create":
                name = (payload.get("name") or "").strip()
                if not name:
                    return self._json({"error": "name required"}, 400)
                acc = {"id": "acc-" + str(int(time.time() * 1000)), "name": name,
                       "icon": payload.get("icon") or "😊", "createdAt": int(time.time())}
                accounts.append(acc)
                write_accounts(root, accounts)
                acc_dir(root, acc["id"])
                return self._json({"ok": True, "account": acc, "accounts": accounts})
            if action == "rename":
                for a in accounts:
                    if a["id"] == payload.get("id"):
                        a["name"] = payload.get("name") or a["name"]
                        a["icon"] = payload.get("icon") or a["icon"]
                write_accounts(root, accounts)
                return self._json({"ok": True, "accounts": accounts})
            if action == "delete":
                target = payload.get("id")
                if len(accounts) <= 1:
                    return self._json({"error": "至少保留一个账号"}, 400)
                # 只允许删除真实存在的账号，且 id 不得含路径字符（防 ".." 穿越删目录）
                if not target or any(ch in target for ch in ("/", "\\", "..")):
                    return self._json({"error": "非法账号 id"}, 400)
                if not any(a["id"] == target for a in accounts):
                    return self._json({"error": "账号不存在"}, 404)
                accounts = [a for a in accounts if a["id"] != target]
                write_accounts(root, accounts)
                if payload.get("purge"):
                    d = acc_dir(root, target)
                    if os.path.isdir(d):
                        shutil.rmtree(d, ignore_errors=True)
                return self._json({"ok": True, "accounts": accounts})
            if action == "select":
                cfg = read_app_config()
                cfg["lastAccountId"] = payload.get("id") or ""
                write_app_config(cfg)
                return self._json({"ok": True})
        return self._json({"error": "bad action"}, 400)

    # ---------- 数据根目录 ----------
    def _handle_data_root(self):
        payload = json.loads(self._read_body().decode("utf-8"))
        new_root = payload.get("path") or ""
        if not new_root:
            return self._json({"error": "path required"}, 400)
        new_root = os.path.abspath(new_root)
        cfg = read_app_config()
        old_root = os.path.abspath(data_root())
        # 防护：新根位于旧根内部时 copytree 会递归复制自身直到磁盘写满，直接拒绝
        if new_root == old_root or new_root.startswith(old_root + os.sep):
            return self._json({"error": "新目录不能位于当前数据目录内部"}, 400)
        os.makedirs(new_root, exist_ok=True)
        # 迁移全程持锁：防迁移期间的保存写进旧根目录后丢失
        with _lock:
            if os.path.abspath(old_root) != new_root and payload.get("move"):
                for fn in os.listdir(old_root):
                    s = os.path.join(old_root, fn)
                    d = os.path.join(new_root, fn)
                    if os.path.isdir(s):
                        shutil.copytree(s, d, dirs_exist_ok=True)
                    else:
                        if not os.path.exists(d):
                            shutil.copy2(s, d)
            cfg["dataRoot"] = new_root
            write_app_config(cfg)
        return self._json({"ok": True, "dataRoot": new_root})

    # ---------- 桌面快捷方式 ----------
    def _handle_desktop_shortcut(self):
        """在用户桌面创建指向 lovelife.bat 的快捷方式（.lnk，带应用图标）

        实现：PowerShell WScript.Shell COM 建 .lnk（内联 -Command，纯 ASCII 脚本
        规避编码与脚本策略问题），建好后 Python 重命名为中文名。
        """
        bat = os.path.join(ROOT, "lovelife.bat")
        if not os.path.isfile(bat):
            return self._json({"ok": False, "error": "未找到 lovelife.bat，无法创建快捷方式"}, 400)
        ico = os.path.join(APP_DIR, "favicon.ico")
        if not os.path.isfile(ico):
            ico = os.path.join(APP_DIR, "icon-256.png")

        def ps_quote(s):
            # PowerShell 单引号字符串：' → ''，其余原样
            return "'" + str(s).replace("'", "''") + "'"

        tmp_name = "lovelife-shortcut.tmp.lnk"
        ps = (
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
            "$desktop = [Environment]::GetFolderPath('Desktop'); "
            "$ws = New-Object -ComObject WScript.Shell; "
            "$lnk = $ws.CreateShortcut((Join-Path $desktop {name})); "
            "$lnk.TargetPath = {bat}; "
            "$lnk.WorkingDirectory = {root}; "
            "$lnk.IconLocation = {ico}; "
            "$lnk.Description = {desc}; "
            "$lnk.Save(); "
            "Write-Output $lnk.FullName"
        ).format(name=ps_quote(tmp_name), bat=ps_quote(bat), root=ps_quote(ROOT),
                 ico=ps_quote(ico), desc=ps_quote("lovelife - life keeper"))
        try:
            r = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                capture_output=True, timeout=30,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            # PowerShell 重定向输出默认 UTF-16LE，PS 端已强制 UTF-8，这里双解码兜底
            raw = r.stdout or b""
            out = (raw.decode("utf-16-le", "ignore") if b"\x00" in raw[:32]
                   else raw.decode("utf-8", "ignore")).strip()
            if r.returncode != 0:
                err = (r.stderr or b"").decode("gbk", "ignore").strip() or out
                return self._json({"ok": False, "error": "创建失败：%s" % err[:200]}, 500)
            tmp_path = out.splitlines()[-1] if out else ""
            if not tmp_path or not os.path.isfile(tmp_path):
                return self._json({"ok": False, "error": "创建失败：未生成快捷方式"}, 500)
            # 纯 ASCII 脚本生成后重命名为中文名（同名存在则覆盖）
            final = os.path.join(os.path.dirname(tmp_path), "人生管家.lnk")
            os.replace(tmp_path, final)
            return self._json({"ok": True, "path": final, "name": "人生管家"})
        except (OSError, subprocess.SubprocessError) as e:
            return self._json({"ok": False, "error": "创建失败：%s" % e}, 500)

    # ---------- 应用内更新（异步下载 + 进度状态机） ----------
    def _handle_update_check(self):
        result = check_update()
        result["checkedAt"] = int(time.time())
        return self._json(result)

    def _handle_update_apply(self):
        payload = json.loads(self._read_body().decode("utf-8"))
        url = payload.get("url") or ""
        if not url:
            return self._json({"ok": False, "error": "缺少下载地址"}, 400)
        if not _update_url_allowed(url):
            return self._json({"ok": False, "error": "下载地址不在白名单内，已拒绝"}, 400)
        with _update_lock:
            if UPDATE_STATE["state"] == "downloading":
                return self._json({"ok": True, "state": "downloading", "message": "更新正在下载中"})
            if UPDATE_STATE["state"] == "done":
                return self._json({"ok": True, "state": "done", "message": "更新已完成，等待重启"})
            start_update_job(url, payload.get("sha256"))
        return self._json({"ok": True, "state": "downloading", "message": "下载已开始"})

    def _handle_update_status(self):
        with _update_lock:
            snap = dict(UPDATE_STATE)
        snap["percent"] = round(snap["downloaded"] / snap["total"] * 100, 1) if snap.get("total") else 0
        # 重启后内存状态归零，但落盘的 update-done.json 还在：让前端永远能观测到"更新完成"，
        # 不再因错过 done 瞬间而无法自动刷新（v1.0.7）
        if snap.get("state") in ("idle", ""):
            flag = _read_update_done_flag()
            if flag:
                snap.update(state="done", phase="installed", version=flag.get("version", ""))
        return self._json(snap)

    def _handle_update_clear_done(self):
        flag_path = os.path.join(ROOT, "update-done.json")
        try:
            if os.path.isfile(flag_path):
                os.remove(flag_path)
        except OSError:
            pass
        return self._json({"ok": True})

    def _handle_health(self, acc_id):
        """数据体检（戊6，GET 只读不修）：每数据文件解析状态 + 隔离件 + 引用完整性计数 + warnings。

        - 解析失败的坏文件只报告不隔离（隔离发生在 load 路径），引用只计数不修（修复走前端 repairData）
        - 状态枚举：ok / corrupt-isolated / missing
        """
        root = data_root()
        accounts = migrate_old_layout(root)
        acc_id, err = _resolve_acc_id(acc_id or "", accounts, fallback=True)
        if err:
            return self._json({"error": err}, 409)
        acc = next((a for a in accounts if a.get("id") == acc_id), accounts[0])
        d = acc_dir(root, acc["id"])
        warnings = []
        data_files = [
            ("items.json", "items"), ("outfits.json", "outfits"), ("food.json", "records"),
            ("events.json", "events"), ("settings.json", None), ("wallet.json", "bills"),
            ("habits.json", "defs"),
            ("plans.json", "goals"),
        ]
        files = {}
        loaded = {}
        with _lock:
            for fn, key in data_files:
                p = os.path.join(d, fn)
                try:
                    empty = (not os.path.isfile(p)) or os.path.getsize(p) == 0
                except OSError:
                    empty = True
                if empty:
                    files[fn] = {"status": "missing", "records": 0}
                    continue
                try:
                    with open(p, "r", encoding="utf-8") as f:
                        obj = json.load(f)
                    if not isinstance(obj, dict):
                        raise ValueError("top level not object")
                except (OSError, ValueError):
                    files[fn] = {"status": "corrupt-isolated", "records": 0}
                    warnings.append("%s 解析失败（坏文件，加载时会隔离为 .corrupt-* 保留本体）" % fn)
                    continue
                loaded[fn] = obj
                n = len(obj.get(key)) if key and isinstance(obj.get(key), list) else (1 if key is None else 0)
                files[fn] = {"status": "ok", "records": n}
            isolated = sorted(nm for nm in os.listdir(d) if ".corrupt-" in nm)
            integrity = _health_integrity(loaded)
        return self._json({
            "ok": True,
            "serverBuild": SERVER_BUILD,
            "account": {"id": acc.get("id"), "name": acc.get("name", "")},
            "files": files,
            "isolated": isolated,
            "integrity": integrity,
            "warnings": warnings,
        })

    def _handle_backup_snapshot(self, acc_id):
        """自动备份钩子（甲17）：危险操作（清空数据/恢复备份）前把账号数据快照到 backups/。"""
        root = data_root()
        accounts = migrate_old_layout(root)
        acc_id, err = _resolve_acc_id(acc_id or "", accounts)
        if err:
            return self._json({"error": err}, 409)
        with _lock:
            name = _auto_snapshot(root, acc_id, "autosnap")
        return self._json({"ok": True, "snapshot": name})

    def _send_backup(self, acc_id):
        root = data_root()
        accounts = migrate_old_layout(root)
        acc_id, err = _resolve_acc_id(acc_id or "", accounts)
        if err:
            return self._json({"error": err}, 409)
        d = acc_dir(root, acc_id)
        buf = io.BytesIO()
        # 全程持锁（戊5/P2-8）：walk 与打包同一临界区，保证各文件时间点一致。
        # 排除 *.tmp 临时文件（半成品不进备份）；.corrupt-* 隔离件保留（用户可能想连坏文件一起留档）
        with _lock:
            files_info, members = {}, []
            for dirpath, _, filenames in os.walk(d):
                for fn in sorted(filenames):
                    if fn.endswith(".tmp") or ".tmp-" in fn:
                        continue
                    full = os.path.join(dirpath, fn)
                    rel = os.path.relpath(full, d).replace("\\", "/")
                    if rel == "manifest.json":
                        continue  # 旧 manifest 不进包：本次打包生成的新 manifest 取而代之
                    try:
                        files_info[rel] = {"size": os.path.getsize(full)}
                    except OSError:
                        continue
                    members.append((full, os.path.relpath(full, root).replace("\\", "/")))
            counts = _backup_counts(d)
            for rel, info in files_info.items():
                cnt = _backup_count_of(rel, counts)
                if cnt is not None:
                    info["count"] = cnt
            manifest = {"version": SERVER_BUILD, "createdAt": int(time.time()), "account": acc_id,
                        "files": files_info, "totals": counts}
            with tarfile.open(fileobj=buf, mode="w:gz") as tar:
                for full, arc in members:
                    tar.add(full, arcname=arc)
                blob = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
                minfo = tarfile.TarInfo(acc_id + "/manifest.json")
                minfo.size = len(blob)
                tar.addfile(minfo, io.BytesIO(blob))
        fname = "lovelife-backup-%s-%s.tar.gz" % (acc_id, time.strftime("%Y%m%d"))
        self._send(200, buf.getvalue(), "application/gzip",
                   {"Content-Disposition": 'attachment; filename="%s"' % fname})

    def _handle_restore(self, acc_id):
        # ===== /api/restore：备份包恢复（两段式，安全关键） =====
        # 第一段（无锁、不动盘）：tar 解包进内存逐成员校验——路径穿越过滤、JSON 可解析性、
        #   schema 版本不能比当前 exe 新、manifest 成员齐全性。任一不过 → 400，现网数据零改动。
        # 第二段（持 _lock）：恢复前整目录快照（copytree 到 <acc>_restore_bak_*，可回滚）→
        #   tmp+os.replace 原子落盘。写失败回 500 并提示快照位置。
        # tar 穿越防护三道（改这里别拆掉任何一道）：①".." 段过滤（x/../.. 形态也拦）；
        #   ②dest=os.path.realpath 后必须落在账号目录内（symlink 逃逸也挡）；
        #   ③member 必须是普通文件（isfile，链接/设备文件不进）。
        root = data_root()
        accounts = migrate_old_layout(root)
        if not acc_id:
            acc_id = accounts[0].get("id")
        # 与其他接口对齐：只允许恢复到真实账号，且 id 不得含路径字符
        if not acc_id or any(ch in acc_id for ch in ("/", "\\", "..")):
            return self._json({"error": "非法账号 id"}, 400)
        if not any(a.get("id") == acc_id for a in accounts):
            return self._json({"error": "账号不存在"}, 404)
        d = acc_dir(root, acc_id)
        body = self._read_body()
        base = os.path.realpath(d)
        # ---- 第一步：解包到内存并全量校验（不动盘；坏包/新版本备份直接拒绝）----
        entries = []  # [(rel_parts, bytes)]
        manifest = None  # 戊5：备份 manifest（无 manifest 的旧备份照常恢复）
        try:
            tar = tarfile.open(fileobj=io.BytesIO(body), mode="r:gz")
        except (tarfile.TarError, OSError, EOFError):
            # 英文底层异常不透传（A16）：映射为固定中文提示，指导用户确认来源
            return self._json({"error": "备份文件无法读取，请确认是本软件导出的 .tar.gz"}, 400)
        with tar:
            for member in tar.getmembers():
                if not member.isfile():
                    continue
                name = member.name.replace("\\", "/")
                rel = name.split("/", 1)[1] if "/" in name else name
                rel = rel.split("/", 1)[1] if rel.startswith(acc_id + "/") else rel
                # 逐段过滤路径穿越（x/../.. 形态也要拦）
                parts = [p for p in rel.split("/") if p not in ("", ".", "..")]
                if not parts:
                    continue
                dest = os.path.realpath(os.path.join(d, *parts))
                if not (dest == base or dest.startswith(base + os.sep)):
                    continue
                src = tar.extractfile(member)
                if src is None:
                    continue
                data = src.read()
                # JSON 成员先校验：坏包中止恢复，现网数据一个字节都不动
                if parts[-1].lower().endswith(".json"):
                    try:
                        parsed = json.loads(data.decode("utf-8"))
                    except (ValueError, UnicodeDecodeError):
                        return self._json({"error": "备份内 %s 数据损坏，已中止恢复（当前数据未改动）"
                                          % "/".join(parts)}, 400)
                    # schema 版本校验：备份版本比当前 exe 新 → 拒绝，给明确文案
                    if parts == ["version.json"] and isinstance(parsed, dict):
                        bver = str(parsed.get("version") or "")
                        if bver and semver_tuple(bver) > semver_tuple(SERVER_BUILD):
                            return self._json({"error": "备份来自更新版本（v%s），当前版本 v%s 不支持恢复，请先升级应用"
                                              % (bver, SERVER_BUILD)}, 400)
                    if parts == ["manifest.json"] and isinstance(parsed, dict):
                        manifest = parsed
                entries.append((parts, data))
        # ---- 备份完整性校验（戊5）：有 manifest 必须成员齐全；缺文件明确报错"备份不完整" ----
        if isinstance(manifest, dict) and isinstance(manifest.get("files"), dict):
            have = {"/".join(p) for p, _ in entries}
            missing = [n for n in manifest["files"] if n not in have]
            if missing:
                return self._json({"error": "备份不完整：清单标记的 %s 等 %d 个文件未打包，已中止恢复（当前数据未改动）"
                                  % (missing[0], len(missing))}, 400)
        # ---- 第二步起全程持锁（P1-4）：快照 + tmp/os.replace 原子替换落盘 ----
        with _lock:
            # 恢复前整目录快照（写失败可回滚）；同秒冲突加序号（copytree 不覆盖已存在目录）
            ts = time.strftime("%Y%m%d-%H%M%S")
            snap = os.path.join(root, "%s_restore_bak_%s" % (acc_id, ts))
            _n = 1
            while os.path.exists(snap):
                snap = os.path.join(root, "%s_restore_bak_%s-%d" % (acc_id, ts, _n))
                _n += 1
            try:
                shutil.copytree(d, snap)
            except OSError as e:
                return self._json({"error": "无法创建恢复前快照，已中止恢复：%s" % e}, 500)
            # 快照轮转（戊5）：同类快照只保留最近 5 份，更旧自动清理（成功/失败都执行，最新 5 份均可用）
            _rotate_snapshots(root, acc_id, keep=5)
            try:
                for parts, data in entries:
                    dest = os.path.join(d, *parts)
                    parent = os.path.dirname(dest)
                    if parent:
                        os.makedirs(parent, exist_ok=True)
                    tmp = "%s.tmp-%d-%04x" % (dest, os.getpid(),
                                              int.from_bytes(os.urandom(2), "little"))
                    with open(tmp, "wb") as f:
                        f.write(data)
                    os.replace(tmp, dest)
            except OSError as e:
                return self._json({"error": "恢复写入失败：%s（恢复前快照保留在 %s）"
                                  % (e, os.path.basename(snap))}, 500)
        return self._json({"ok": True, "snapshot": os.path.basename(snap)})


# 单实例判定：connect 成功=端口已被占（多半是软件已在跑）→ 让位。
# 已知边角（可接受）：探测与 bind 之间存在竞态窗口（TOCTOU），极小概率双实例抢端口；
# connect 超时/被防火墙吞包的极端网络环境下判据会失真——本地回环场景实际无碍。
def port_free(p):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.connect(("127.0.0.1", p))
        return False
    except OSError:
        return True
    finally:
        s.close()


# ---------------- 版本与应用内更新 ----------------
def read_version_manifest():
    path = os.path.join(ROOT, "version.json")
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"version": "0.0.0", "minSchema": SCHEMA_VERSION, "changelog": []}


def semver_tuple(v):
    """版本比较键（v1.2.16.v1 四段支持，v1.2.x 三段兼容）：
    取全部数字段补齐 4 位——.vN 尾段的数字参与比较，否则 1.2.16.v1→v2 会被当同版本漏掉更新。
    三段版本自动补 (x,y,z,0)；顺带修复 "1.2" < "1.2.0" 的旧比较偏差"""
    try:
        nums = [int(x) for x in re.findall(r"\d+", str(v))[:4]]
    except ValueError:
        return (0, 0, 0, 0)
    while len(nums) < 4:
        nums.append(0)
    return tuple(nums)


def fetch_url(url, timeout=20):
    """urllib 下载（供更新检查/下载使用）"""
    req = urllib.request.Request(url, headers={"User-Agent": "lovelife-updater/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


# 国内可用性较好的镜像前缀（会与 version.json 中的源合并去重）
GH_RAW_PREFIXES = [
    "https://ghfast.top/https://raw.githubusercontent.com/",
    "https://cdn.jsdmirror.com/gh/",
    "https://gh-proxy.com/https://raw.githubusercontent.com/",
    "https://mirror.ghproxy.com/https://raw.githubusercontent.com/",
    "https://raw.githubusercontent.com/",
]


def build_manifest_urls(local):
    """合并 version.json 的 updateManifest + 根据 repo 生成的镜像链"""
    urls = list(local.get("updateManifest") or [])
    repo = local.get("repo") or ""
    if repo and "/" in repo:
        owner, name = repo.split("/", 1)
        raw_path = "%s/%s/main/version.json" % (owner, name)
        for p in GH_RAW_PREFIXES:
            if p.endswith("/gh/"):
                urls.append(p + owner + "/" + name + "@main/version.json")
            else:
                urls.append(p + raw_path)
    # 去重 + 可靠源优先（jsdmirror/ghfast 实测国内可达率高）
    seen, out = set(), []
    def score(u):
        return 0 if ("jsdmirror" in u or "ghfast" in u or "jsdelivr" in u) else 1
    for u in sorted(urls, key=score):
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


def _manifest_fetch(base):
    """取 version.json：先带 cache-buster 穿透 CDN 缓存，失败退回原 URL"""
    sep = "&" if "?" in base else "?"
    for u in (base + sep + "t=%d" % int(time.time()), base):
        try:
            data = json.loads(fetch_url(u, timeout=8).decode("utf-8"))
            if isinstance(data, dict) and data.get("version"):
                return data
        except Exception:
            continue
    return None


# 改它注意（版本比较语义）：最终 hasUpdate 判定在双方都有 versionCode 时**只比 code**，
# 语义版本不参与——四段版本 x.y.z.vN 每加一个 N 都必须人工提 versionCode（release.py
# 的自动公式只算前三段），否则 v1→v2 会因 code 相同被判"已是最新"。若要放宽，
# 改成 code 相等时回退 semver 比较（key 的选取逻辑已经是 code 优先、semver 兜底）。
def check_update():
    """遍历全部镜像源、取版本号最高者。

    不再"第一个源成功就采纳"——CDN（jsdelivr/jsdmirror）可能压着旧
    version.json 缓存（stale-while-revalidate 可达 24h），单源命中缓存
    会把真实新版误报成"已是最新"。cache-buster 逐源穿透缓存；只要任一
    源报出更高版本即认定有更新；全部失败才算"检测失败"（≠无更新）。
    v1.3.1：优先 versionCode 整数比较（对 1.2.16.v1 式怪异版本串免疫，
    杜绝"解析炸→误报无更新"）；两侧缺 code 时回退语义版本比较。
    """
    local = read_version_manifest()
    local_ver = semver_tuple(local.get("version", "0"))
    try:
        local_code = int(local.get("versionCode") or 0)
    except (TypeError, ValueError):
        local_code = 0

    def _vcode(d):
        try:
            return int(d.get("versionCode") or 0)
        except (TypeError, ValueError):
            return 0

    best, best_key, used = None, (0, 0, 0, 0), ""
    errors = []
    for base in build_manifest_urls(local):
        data = _manifest_fetch(base)
        if not data:
            errors.append("%s: unreachable" % base[:50])
            continue
        used = base
        rc = _vcode(data)
        ver = semver_tuple(data.get("version", "0"))
        # 比较键：versionCode 优先（两段拼接——code 存在时主导，相等再比语义串）
        key = ((rc if rc else -1),) + tuple(ver)
        if best is None or key > best_key:
            best, best_key = data, key
        if local_code and rc and rc > local_code:
            break  # 已确认有新版，无需再问其它源
        if (not (local_code and rc)) and ver > local_ver:
            break
    if not best:
        return {"ok": False, "error": "无法连接更新源", "details": errors[:3]}
    rc = _vcode(best)
    if local_code and rc:
        # v1.3.2 试用修正：code 相等再比语义版本——四段版本 vN 递增若忘手动提 code，更新仍可见
        has = rc > local_code or (rc == local_code and semver_tuple(best.get("version", "0")) > local_ver)
    else:
        has = semver_tuple(best.get("version", "0")) > local_ver
    return {
        "ok": True,
        "localVersion": local.get("version"),
        "remoteVersion": best.get("version"),
        "hasUpdate": has,
        "changelog": best.get("changelog") or [],
        "assets": best.get("assets") or {},
        "source": used,
    }



# ====== 应用内更新状态机（下载 → 校验 → 安装，后台线程 + 轮询观测） ======
# 流程：/api/update/apply 收 URL（白名单校验）→ start_update_job 起后台线程 →
#   _download_with_progress（直连+镜像兜底，逐源试）→ _verify_zip（zip-slip/CRC/结构校验，
#   不过关绝不碰现网文件）→ _stage_and_install（解压 update-staging + 先备份数据 + 写
#   pending 标记 + 生成 updater.cmd 拉起替换）→ 约 0.8s 后 os._exit 让出文件句柄。
# 前端 /api/update/status 轮询 UPDATE_STATE（percent 由 downloaded/total 算，total 为 0 时归 0）。
# UPDATE_STATE 由 _update_lock 保护（下载线程写 / HTTP 线程读）——与全局 _lock 分开，
# 避免下载全程占着数据锁。state 枚举：idle/downloading/failed/done。
UPDATE_STATE = {
    "state": "idle",
    "downloaded": 0,
    "total": 0,
    "source": "",
    "error": "",
    "phase": "",
}
_update_lock = threading.Lock()


def _read_update_done_flag():
    """读取更新完成标记（24 小时内有效）；文件随安装目录存在，跨进程重启有效"""
    flag_path = os.path.join(ROOT, "update-done.json")
    try:
        if not os.path.isfile(flag_path):
            return None
        with open(flag_path, "r", encoding="utf-8") as f:
            flag = json.load(f)
        if not isinstance(flag, dict):
            return None
        ts = float(flag.get("time") or 0)
        if ts and (time.time() - ts) > 24 * 3600:
            return None
        return flag
    except (OSError, ValueError):
        return None


def _update_url_allowed(url):
    """更新下载地址白名单（P1 安全/供应链）：仅 https + 官方源/既有镜像；
    镜像包裹（ghfast/gh-proxy/mirror.ghproxy）的内层地址也必须是官方源。
    没有这层校验，/api/update/apply 会下载任意 URL 的 zip 并覆盖安装（RCE）。"""
    try:
        u = urllib.parse.urlparse(url)
    except Exception:
        return False
    if u.scheme != "https":
        return False
    for prefix in ("https://ghfast.top/", "https://gh-proxy.com/", "https://mirror.ghproxy.com/"):
        if url.startswith(prefix):
            return _update_url_allowed(url[len(prefix):])
    host = (u.hostname or "").lower()
    return host in ("github.com", "objects.githubusercontent.com", "raw.githubusercontent.com", "cdn.jsdmirror.com")


def start_update_job(url, sha256=None):
    """后台线程执行 下载 -> 校验 -> 安装；HTTP 请求立即返回"""
    UPDATE_STATE.update(state="downloading", downloaded=0, total=0, source="", error="", phase="downloading")
    threading.Thread(target=_update_job, args=(url, sha256), daemon=True).start()


def _update_job(url, sha256=None):
    try:
        data = _download_with_progress(url)
        if data is None:
            with _update_lock:
                UPDATE_STATE.update(state="failed", phase="", error=UPDATE_STATE["error"] or "下载失败，请检查网络")
            return
        if sha256:
            import hashlib
            digest = hashlib.sha256(data).hexdigest()
            if digest.lower() != str(sha256).strip().lower():
                with _update_lock:
                    UPDATE_STATE.update(state="failed", phase="", error="更新包校验和不匹配（%s）" % digest[:12])
                return
        with _update_lock:
            UPDATE_STATE["phase"] = "verifying"
        if not _verify_zip(data):
            return
        with _update_lock:
            UPDATE_STATE["phase"] = "installing"
        if not _stage_and_install(data):
            return
        with _update_lock:
            UPDATE_STATE.update(state="done", phase="installing")
        threading.Timer(0.8, lambda: os._exit(0)).start()
    except Exception as e:
        with _update_lock:
            UPDATE_STATE.update(state="failed", phase="", error=str(e))


def _download_with_progress(url):
    """候选源依次下载（直连在前、镜像兜底，不设优先级），每 256KB 回报进度"""
    candidates = [url]
    for prefix in ("https://ghfast.top/", "https://gh-proxy.com/", "https://mirror.ghproxy.com/"):
        if url.startswith("https://github.com/") or url.startswith("https://objects.githubusercontent.com/"):
            candidates.append(prefix + url)
    last_err = ""
    for u in candidates:
        try:
            with _update_lock:
                UPDATE_STATE.update(source=u, downloaded=0, total=0, error="")
            req = urllib.request.Request(u, headers={"User-Agent": "lovelife-updater/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                total = int(resp.headers.get("Content-Length") or 0)
                with _update_lock:
                    UPDATE_STATE["total"] = total
                buf = io.BytesIO()
                while True:
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    buf.write(chunk)
                    with _update_lock:
                        UPDATE_STATE["downloaded"] = buf.tell()
                if total and buf.tell() < total:
                    raise IOError("download incomplete %d/%d" % (buf.tell(), total))
                return buf.getvalue()
        except Exception as e:
            last_err = "%s: %s" % (u[:60], e)
            with _update_lock:
                UPDATE_STATE["error"] = last_err
            continue
    with _update_lock:
        UPDATE_STATE["error"] = last_err or "all sources failed"
    return None


def _verify_zip(data):
    """完整校验更新包，不通过绝不触碰现网文件"""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
        bad = zf.testzip()
        if bad is not None:
            raise IOError("corrupt entry: %s" % bad)
        # 反斜杠统一成 / 再切段（Windows 打包的 zip 可能用 \）——先归一再判穿越，防绕过
        names = [n.replace(chr(92), "/") for n in zf.namelist()]
        for n in names:
            segs = n.split("/")
            # zip-slip 拦截三条件：绝对路径（/ 开头）/ ".." 段 / 首段带盘符（C: 形态）。
            # 任一命中即整包拒绝（不是跳过单条）——更新包里出现这类成员只可能是攻击或损坏。
            if n.startswith("/") or ".." in segs or (segs and ":" in segs[0]):
                raise IOError("unsafe entry: %s" % n)  # zip-slip：绝对路径/盘符/.. 一律拒绝
        if not any(n.endswith("app/serve.py") for n in names):
            raise IOError("missing app/serve.py")
        return True
    except Exception as e:
        with _update_lock:
            UPDATE_STATE.update(state="failed", phase="", error="zip verify failed: %s" % e)
        return False


def _updater_cmd_lines(new_ver=""):
    """updater.cmd 内容（纯函数，便于测试断言）：替换文件 → 静默重启服务 → 自删除。

    v1.2.8 弹窗治理（"更新后弹窗多 + 要手动重启"长年问题）：
    - 静默重启：call lovelife.bat --update 继承本脚本的隐藏控制台（CREATE_NO_WINDOW 拉起），
      全程零弹窗；--update 模式下 bat 不开新浏览器窗、报错不 pause 挂住
    - 原地刷新：旧应用窗不关不新开，服务回来后前端自动刷新（updater.js waitRestart）
    - update-done.json 在**文件替换成功后**才落定（先前置写入会"装失败也报完成"）；
      仍走 bat 标准入口（清 _MEI/杀僵尸重试/端口校验），updater 不自行拉 exe
      （自行 RESTART 是 Fatal error 弹窗叠罗汉的主源，v1.1.6 五连弹事故）"""
    return [
        "@echo off",
        "setlocal",
        'cd /d "%~dp0"',
        "ping -n 4 127.0.0.1 >nul",
        'taskkill /f /im lovelife-server.exe >nul 2>&1',
        # 等进程真正消失（v1.1.6）：残留进程占着 exe/解压目录会导致 copy 失败、
        # 旧 exe 被启动、DLL 加载冲突——这正是更新报错与弹窗的帮凶
        'set /a wt=0',
        ':WAITDEAD',
        'set /a wt+=1',
        'tasklist /fi "imagename eq lovelife-server.exe" | findstr /c:"lovelife-server.exe" >nul 2>&1',
        'if %errorlevel% GTR 0 goto DEAD',
        'if %wt% GEQ 10 goto DEAD',
        'ping -n 2 127.0.0.1 >nul',
        'goto WAITDEAD',
        ':DEAD',
        r'if exist "update-staging\app" robocopy "update-staging\app" "app" /E /PURGE >nul',
        # exe 替换重试 3 次（v1.1.6）：旧进程未死透时文件被占用，copy 失败会导致启动的还是旧 exe
        'set /a cpy=0',
        ':COPYEXE',
        'set /a cpy+=1',
        r'copy /y "update-staging\lovelife-server.exe" "lovelife-server.exe" >nul 2>&1',
        'if not errorlevel 1 goto COPY_OK',
        'if %cpy% LSS 3 (ping -n 3 127.0.0.1 >nul & goto COPYEXE)',
        'echo copy exe failed (old exe may be reused)>>"%~dp0update-restart.log"',
        # 改它注意：三次拷贝全失败只记 update-restart.log 就落到 :COPY_OK 继续走——
        # 下面的完成标记 rename 照常执行、bat 照常重启（此时 exe 还是旧的）。
        # "复制失败不落 done"目前只靠 v1.2.8 的"先替换后落定"顺序保证，未拦这条失败分支。
        ':COPY_OK',
        r'if exist "update-staging\lovelife.bat" copy /y "update-staging\lovelife.bat" "lovelife.bat" >nul',
        r'if exist "update-staging\version.json" copy /y "update-staging\version.json" "version.json" >nul',
        r'if exist "update-staging\README.md" copy /y "update-staging\README.md" "README.md" >nul',
        r'if exist "update-staging\CHANGELOG.md" copy /y "update-staging\CHANGELOG.md" "CHANGELOG.md" >nul',
        r'if exist "update-staging\LICENSE" copy /y "update-staging\LICENSE" "LICENSE" >nul',
        r'for %%f in ("update-staging\*.txt") do copy /y "%%f" "%%~nxf" >nul',
        # 完成标记：替换全部成功才落定（pending 由 serve 端预写、此处 rename）——
        # 先写后装会让"复制失败"也谎报更新完成（v1.2.8 修正）
        r'if exist "%~dp0update-done.pending.json" move /y "%~dp0update-done.pending.json" "%~dp0update-done.json" >nul',
        'rmdir /s /q "update-staging" >nul 2>&1',
        'if not exist "runtime" mkdir "runtime"',
        # 清残留解压目录（残留被杀软锁住会导致新解压创建失败/加载坏文件）
        r'for /d %%d in ("%~dp0runtime\_MEI*") do rd /s /q "%%d" >nul 2>&1',
        # v1.2.8 静默重启：call 进同一隐藏控制台（updater.cmd 由 CREATE_NO_WINDOW 拉起），
        # bat --update 模式不开浏览器窗（旧窗原地刷新）、报错不 pause 挂住隐藏进程
        'call "%~dp0lovelife.bat" --update',
        'ping -n 3 127.0.0.1 >nul',
        'del /q "%~f0"',
    ]


def _backup_data_root(tag):
    """更新前把 dataRoot 全量备份到 <dataRoot>/backups/pre-<tag>-<ts>（v1.2.4 数据安全：
    任何更新/换设备动作前数据先落一份；zip 不含 data/，但手动误删目录时这是唯一退路）"""
    try:
        root = data_root()
        # 备份目标放程序目录 backups/（与 dataRoot 平级）：目标在源内部会 copytree 递归
        bdir = os.path.join(ROOT, "backups")
        os.makedirs(bdir, exist_ok=True)
        snap = os.path.join(bdir, "data-pre-%s-%d" % (tag, int(time.time())))
        shutil.copytree(root, snap, ignore=shutil.ignore_patterns("backups"))
        # 轮转：data-pre-* 只留 5 份
        pres = sorted([n for n in os.listdir(bdir) if n.startswith("data-pre-")])
        for nm in pres[:-5]:
            shutil.rmtree(os.path.join(bdir, nm), ignore_errors=True)
        return snap
    except Exception:
        return ""


# 改它注意（安装时序契约）：现网文件在 updater.cmd 跑起来之前一个字节都不动——
# 解压只进 update-staging/（失败整目录删掉重来）；update-done 先写 pending、
# updater.cmd 全部替换成功后才 rename 落定。乱序（先落 done 再替换）会"装失败也报完成"。
# 更新前 _backup_data_root 把数据根整份拷到 backups/（zip 不含 data/，这是误删唯一退路）。
def _stage_and_install(data):
    """解压到 update-staging，校验通过后交给 updater.cmd 做替换（现网文件不动到最后一刻）"""
    _backup_data_root("update")
    staging = os.path.join(ROOT, "update-staging")
    if os.path.isdir(staging):
        shutil.rmtree(staging, ignore_errors=True)
    os.makedirs(staging, exist_ok=True)
    try:
        zpath = os.path.join(staging, "update.zip")
        with open(zpath, "wb") as f:
            f.write(data)
        with zipfile.ZipFile(zpath, "r") as z:
            z.extractall(staging)
        os.remove(zpath)
        inner = os.path.join(staging, "lovelife")
        if os.path.isdir(inner):
            for name in os.listdir(inner):
                shutil.move(os.path.join(inner, name), os.path.join(staging, name))
            shutil.rmtree(inner, ignore_errors=True)
        if not os.path.isfile(os.path.join(staging, "app", "serve.py")):
            raise IOError("bad package layout")
    except Exception as e:
        with _update_lock:
            UPDATE_STATE.update(state="failed", phase="", error=str(e))
        return False

    # 更新完成标记（v1.2.8 时序修正）：先写 pending，updater.cmd 在文件替换全部成功后
    # rename 落定 update-done.json——此前安装前就落 done，复制失败也谎报"更新完成"
    new_ver = ""
    try:
        with open(os.path.join(staging, "version.json"), "r", encoding="utf-8") as f:
            new_ver = str((json.load(f) or {}).get("version") or "")
    except (OSError, ValueError):
        pass
    try:
        with open(os.path.join(ROOT, "update-done.pending.json"), "w", encoding="utf-8") as f:
            json.dump({"version": new_ver, "time": time.time()}, f)
    except OSError:
        pass
    bat_lines = _updater_cmd_lines(new_ver)

    updater = os.path.join(ROOT, "updater.cmd")
    with open(updater, "w", encoding="ascii", newline="") as f:
        f.write("\r\n".join(bat_lines) + "\r\n")
    subprocess.Popen(["cmd", "/c", updater], cwd=ROOT,
                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return True


def _cleanup_runtime_dirs():
    """清理历史运行时释放目录（v1.0.9：--runtime-tmpdir 在安装目录；强退后会残留）"""
    try:
        own = getattr(sys, "_MEIPASS", None)
        rt = os.path.join(ROOT, "runtime")
        if not os.path.isdir(rt):
            return
        for name in os.listdir(rt):
            if not name.startswith("_MEI"):
                continue
            p = os.path.join(rt, name)
            if own and os.path.abspath(p) == os.path.abspath(own):
                continue  # 当前进程正在用的不删
            shutil.rmtree(p, ignore_errors=True)
    except Exception:
        pass


# 启动顺序有意：端口占用检查 → 清理残留 runtime/_MEI 目录 → 确保数据根存在 →
# 起空闲退出看门狗线程 → ThreadingHTTPServer 永久服务。改启动流程时保持
# "数据根先建好再对外服务"，否则第一个请求可能撞上未初始化目录。
def main():
    if not port_free(PORT):
        # 端口被占：多半是软件已在运行；静默退出（bat 侧会直接开窗）
        # 若是被第三方占用，写日志便于排查而不是无声消失
        try:
            with open(os.path.join(ROOT, "port-busy.log"), "a", encoding="utf-8") as f:
                f.write("%s port %d busy, exit\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), PORT))
        except OSError:
            pass
        return
    _cleanup_runtime_dirs()
    data_root()
    threading.Thread(target=_idle_watchdog, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
