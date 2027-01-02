# -*- coding: utf-8 -*-
"""release.py — 打包发布 zip（上传到 GitHub Release）

用法：
  python release.py            # 打包 dist/lovelife-v<version>-win64.zip
  python release.py 1.1.0      # 指定版本号（同步写入 version.json）

zip 内容 = app 全套 + bat + exe + README/LICENSE/version.json
不含 data（个人数据永不打包）。
"""
import json
import os
import re
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "dist")
VERSION_FILE = os.path.join(ROOT, "version.json")

# ====== 发版顺序（顺序错了 zip 里就是旧产物，先读这段再动手） ======
# 本脚本"版本同步 + 打包"一步完成，但 exe 是**上一次构建**的产物（INCLUDE 打包的是
# 项目根的 lovelife-server.exe）。带版本号发版的正确顺序：
#   ① python release.py X.Y.Z   —— 同步版本号到 version.json / app/serve.py（SERVER_BUILD）/
#      app/js/app.js（FRONTEND_VERSION）/ exe-version-info.txt（exe 版本资源）；
#   ② python build_exe.py       —— 用新 exe-version-info.txt 重建 exe（版本资源嵌进去）；
#   ③ python release.py         —— 不带参数再跑一次，此时 zip 里才是新 exe。
# 只改代码不改版本：直接 ③ 即可（但 serve.py 的代码是打进 exe 的，仍要走 ②③）。
# 铁律：data/ 永不打包（个人数据不进发布物）；EXCLUDE_DIRS/点开头文件一律排除。
INCLUDE = ["app", "lovelife.bat", "lovelife-widget.bat", "lovelife-server.exe", "README.md", "LICENSE", "CHANGELOG.md", "version.json", "首次使用说明.txt", "NON-COMMERCIAL.md"]
EXCLUDE_DIRS = {"__pycache__", ".browser-profile", "update-staging"}


def read_version():
    with open(VERSION_FILE, encoding="utf-8") as f:
        return json.load(f)


def write_version(manifest):
    with open(VERSION_FILE, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)


def iter_files(base, rel=""):
    full = os.path.join(base, rel) if rel else base
    for name in sorted(os.listdir(full)):
        if name in EXCLUDE_DIRS or name.startswith("."):
            continue
        path = os.path.join(full, name)
        r = os.path.join(rel, name) if rel else name
        if os.path.isdir(path):
            yield from iter_files(base, r)
        else:
            yield r, path


def main():
    manifest = read_version()
    if len(sys.argv) > 1:
        new_ver = sys.argv[1].lstrip("v")
        if not re.match(r"^\d+\.\d+\.\d+(\.\w+)?$", new_ver):
            print("版本号需符合 x.y.z 或 x.y.z.vN（如 1.1.0 / 1.2.16.v1）")
            sys.exit(1)
        old = manifest.get("version")
        manifest["version"] = new_ver
        # versionCode：单调递增整数（v1.3.1 更新识别加固——旧解析器炸版本串时的兑底比较键）
        # 约定：主*10000+次*100+修；四段版本（x.y.z.vN）取前三段（N 递增不改 code，发版时手动提）
        # ⚠ 踩坑提醒：serve.py check_update 在双方都有 code 时**只比 code**——发 x.y.z.vN
        # 递增 N 时若忘了手动把 versionCode 提上去，老用户会被判"已是最新"收不到更新。
        # 发四段版本的 checklist：跑完本脚本后手工把 version.json 的 versionCode +1 再打包。
        _m3 = re.match(r"^(\d+)\.(\d+)\.(\d+)", new_ver)
        if _m3:
            manifest["versionCode"] = int(_m3.group(1)) * 10000 + int(_m3.group(2)) * 100 + int(_m3.group(3))
        # 同步下载地址中的版本号（v1.2.16.v1 四段也要整体替换）
        for k, v in list((manifest.get("assets") or {}).items()):
            manifest["assets"][k] = re.sub(r"v\d+(?:\.\d+)+(?:\.v\d+)?", "v" + new_ver, v)
        write_version(manifest)
        print("version.json: %s -> %s" % (old, new_ver))
        # 同步 exe/前端内嵌版本号（设置页三方自检依赖，漏同步会误报"更新未完整落地"）
        for rel, pat in (
            ("app/serve.py", r'SERVER_BUILD = ["\'][\w.]+["\']'),
            ("app/js/app.js", r'FRONTEND_VERSION = ["\'][\w.]+["\']'),
        ):
            p = os.path.join(ROOT, rel)
            with open(p, encoding="utf-8") as f:
                src = f.read()
            src2 = re.sub(pat, pat.split(" = ")[0] + ' = "%s"' % new_ver, src, count=1)
            if src2 != src:
                with open(p, "w", encoding="utf-8", newline="") as f:
                    f.write(src2)
                print("%s -> %s" % (rel, new_ver))
        # 同步 exe 版本资源元数据（filevers/prodvers/字符串版本）
        p = os.path.join(ROOT, "exe-version-info.txt")
        if os.path.isfile(p):
            with open(p, encoding="utf-8") as f:
                src = f.read()
            # 四段版本（1.2.16.v1）：filevers 取数字段 (1,2,16,1)；字符串版本直接用显示串
            _nums = [int(x) for x in re.findall(r"\d+", new_ver)][:4]
            while len(_nums) < 4:
                _nums.append(0)
            quad = new_ver
            comma = ", ".join(str(n) for n in _nums)
            src2 = re.sub(r"filevers=\(\d+, \d+, \d+, \d+\)", "filevers=(%s)" % comma, src)
            src2 = re.sub(r"prodvers=\(\d+, \d+, \d+, \d+\)", "prodvers=(%s)" % comma, src2)
            src2 = re.sub(r"StringStruct\('FileVersion', '[^']*'\)", "StringStruct('FileVersion', '%s')" % quad, src2)
            src2 = re.sub(r"StringStruct\('ProductVersion', '[^']*'\)", "StringStruct('ProductVersion', '%s')" % quad, src2)
            if src2 != src:
                with open(p, "w", encoding="utf-8", newline="") as f:
                    f.write(src2)
                print("exe-version-info.txt -> %s" % quad)

    ver = manifest["version"]
    os.makedirs(DIST, exist_ok=True)
    out_name = "lovelife-v%s-win64.zip" % ver
    out_path = os.path.join(DIST, out_name)

    missing = [n for n in INCLUDE if not os.path.exists(os.path.join(ROOT, n))]
    if missing:
        print("缺少文件:", missing)
        sys.exit(1)
    # v1.3.2 守卫：exe 早于 serve.py=版本同步后没重建 exe，zip 会带旧程序
    # （两段式流程：先 release.py 同步→build_exe→再 release.py 重打，此处只警告不拦）
    exe_p = os.path.join(ROOT, "lovelife-server.exe")
    srv_p = os.path.join(ROOT, "app", "serve.py")
    if os.path.isfile(exe_p) and os.path.isfile(srv_p) and os.path.getmtime(exe_p) < os.path.getmtime(srv_p):
        print("警告: lovelife-server.exe 早于 app/serve.py——请先 build_exe.py 再重跑 release.py，否则 zip 内是旧程序")

    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name in INCLUDE:
            full = os.path.join(ROOT, name)
            if os.path.isfile(full):
                z.write(full, os.path.join("lovelife", name))
            else:
                for rel, path in iter_files(full, ""):
                    z.write(path, os.path.join("lovelife", name, rel.replace("\\", "/")))
    size_mb = os.path.getsize(out_path) / 1024 / 1024
    print("打包完成: %s (%.1f MB)" % (out_path, size_mb))
    print()
    print("下一步：")
    print("  1. 登录 GitHub 创建公开仓库 lovelife")
    print("  2. 把 version.json 里的 OWNER 替换为你的 GitHub 用户名")
    print("  3. 本地 git push 推送源码")
    print("  4. 创建 Release tag v%s，上传 %s" % (ver, out_name))


if __name__ == "__main__":
    main()
