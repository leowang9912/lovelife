# -*- coding: utf-8 -*-
"""build_exe.py — 构建 lovelife-server.exe（带版本资源，降低杀软误报）

用法：python build_exe.py
产出：build-exe/lovelife-server.exe → 拷贝到项目根目录
"""
# 发版顺序（见 release.py 头部）：release.py <ver> 先同步版本号 → 本脚本重建 exe →
# 再跑一次 release.py 打包。直接跑本脚本 = 版本资源沿用 exe-version-info.txt 当前内容
# （若版本号没先同步，exe 里嵌的还是旧版本号）。
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "build-exe")

cmd = [
    sys.executable, "-m", "PyInstaller",
    "--onefile", "--noconsole",
    "--name", "lovelife-server",
    "--version-file", os.path.join(ROOT, "exe-version-info.txt"),
    # DLL 释放到安装目录下 runtime\（而非 %TEMP%\_MEI）：
    # 避开杀软临时目录扫描/清理工具的干扰，消除 python313.dll 偶发加载失败弹窗（v1.0.9）
    "--runtime-tmpdir", "runtime",
    "--distpath", DIST,
    "-y",
    os.path.join(ROOT, "app", "serve.py"),
]
print("building:", " ".join(cmd[3:]))
subprocess.run(cmd, check=True, cwd=ROOT)

src = os.path.join(DIST, "lovelife-server.exe")
dst = os.path.join(ROOT, "lovelife-server.exe")
# 坑：lovelife-server.exe 若正被运行实例占着（服务在跑/窗口开着），Windows 文件锁会让
# copy2 抛 PermissionError 且无友好提示——构建后拷贝前先退出正在运行的服务。
shutil.copy2(src, dst)
print("OK lovelife-server.exe -> %s (%.1f MB)" % (dst, os.path.getsize(dst) / 1048576))
