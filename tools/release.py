"""Build the distribution directory from the three Windows release binaries."""
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "release" / "packages"
TAG = re.compile(r"v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)", re.ASCII)
PRODUCT = "Server Monitor"
SUMS = "SHA256SUMS.txt"


def filenames(tag):
    if not TAG.fullmatch(tag):
        raise ValueError("Expected a stable tag vMAJOR.MINOR.PATCH")
    version = tag[1:]
    return (f"Server-Monitor-{version}-x64-setup.exe",
            f"Server-Monitor-{version}-x64-portable.zip",
            f"Server-Monitor-CLI-{version}-x64.zip", SUMS)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verify(directory, tag):
    *names, _ = filenames(tag)
    if {p.name for p in directory.iterdir()} != {*names, SUMS}:
        raise ValueError("Missing or unexpected release files")
    actual = []
    for name in names:
        file = directory / name
        if not file.stat().st_size or file.is_symlink():
            raise ValueError(f"Invalid asset: {name}")
        actual.append(f"{sha(file.read_bytes())}  {name}")
    if (directory / SUMS).read_text(encoding="ascii").splitlines() != actual:
        raise ValueError("SHA256SUMS.txt does not match the release files")


def package(tag):
    setup, portable, cli, _ = filenames(tag)
    desktop = ROOT / "src-tauri/target/release"
    installer = desktop / "bundle/nsis" / f"Server Monitor_{tag[1:]}_x64-setup.exe"
    OUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT.parent) as tmp:
        stage = Path(tmp)
        (stage / setup).write_bytes(installer.read_bytes())
        for name, source, exe in (
            (portable, desktop / "server-monitor-desktop.exe", "Server Monitor.exe"),
            (cli, ROOT / "target/release/server-monitor.exe", "server-monitor.exe"),
        ):
            with zipfile.ZipFile(stage / name, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.write(source, exe)
                for notice in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
                    archive.write(ROOT / notice, notice)
            with zipfile.ZipFile(stage / name) as archive:
                if archive.testzip() or not archive.read(exe).startswith(b"MZ"):
                    raise ValueError(f"Invalid binary archive: {name}")
        if not (stage / setup).read_bytes().startswith(b"MZ"):
            raise ValueError("Invalid Windows installer")
        sums = "".join(f"{sha((stage / n).read_bytes())}  {n}\n" for n in filenames(tag)[:-1])
        (stage / SUMS).write_bytes(sums.encode("ascii"))
        verify(stage, tag)
        target = OUT / tag
        target.mkdir(parents=True, exist_ok=True)
        for name in filenames(tag):
            (stage / name).replace(target / name)
        verify(target, tag)
        print(target)
        print(sums)


def version():
    tag = "v" + json.loads((ROOT / "package.json").read_text(encoding="utf8"))["version"]
    filenames(tag)
    return tag


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command == "package":
        package(version())
    elif command == "notes":
        if args != [version()]:
            sys.exit("Tag does not match project version")
        changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf8")
        sections = re.split(r"(?m)^## ", changelog)[1:]
        version_header = re.compile(re.escape(args[0][1:]) + r"(?:\s|$)")
        entries = [s.partition("\n")[2].strip() for s in sections if version_header.match(s)]
        if len(entries) != 1 or not entries[0]:
            sys.exit("Expected one non-empty changelog entry for this version")
        print(entries[0])
        print("\n### 下载\n\nWindows x64 安装版选 setup.exe，便携版选 portable.zip，命令行版选 CLI 压缩包。")
        print("文件未签名。下载后可用 Get-FileHash 核对 SHA256SUMS.txt。")
    elif command == "check-tag":
        if args != [version()]:
            sys.exit("Tag must match package.json: " + version())
    elif command == "verify":
        verify(Path(args[0]), args[1])
    else:
        sys.exit("Expected package, verify or check-tag")
