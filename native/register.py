#!/usr/bin/python3 -I
"""Register the Pagefolio host for one unpacked extension in Google Chrome."""

import argparse
import json
import os
import re
import shutil
import sys
import subprocess
import tempfile
from pathlib import Path

HOST = "local.pagefolio.codex"


def install(destination, content, mode):
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as file:
        temp = Path(file.name)
        try:
            file.write(content)
            if os.name != "nt":
                os.fchmod(file.fileno(), mode)
            file.close()
            temp.replace(destination)
        finally:
            temp.unlink(missing_ok=True)


def locations():
    if sys.platform == "win32":
        root = Path(os.environ["LOCALAPPDATA"]) / "Pagefolio"
        return root, root
    if sys.platform == "linux":
        config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
        return config / "pagefolio", config / "google-chrome" / "NativeMessagingHosts"
    if sys.platform == "darwin":
        support = Path.home() / "Library" / "Application Support"
        return support / "Pagefolio", support / "Google" / "Chrome" / "NativeMessagingHosts"
    raise SystemExit("Supported platforms: Windows, Linux and macOS")


def find_codex(explicit):
    if explicit:
        path = Path(explicit).expanduser().resolve()
    elif sys.platform == "darwin":
        path = Path("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex")
    else:
        found = shutil.which("codex.exe" if os.name == "nt" else "codex")
        if not found:
            raise SystemExit("Codex not found. Pass --codex with the full path to the native Codex executable.")
        path = Path(found).resolve()
    if not path.is_file() or not os.access(path, os.X_OK) or (os.name == "nt" and path.suffix.lower() != ".exe"):
        raise SystemExit("Expected an executable Codex path (codex.exe on Windows).")
    return path


def windows_launcher(root):
    # Chrome passes the origin and parent window as arguments. The host needs neither.
    python = sys.executable.replace("%", "%%")
    script = ('@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\n'
              f'"{python}" -I "%~dp0host.py"\r\n')
    launcher = root / "pagefolio.cmd"
    install(launcher, script.encode("utf-8"), 0o700)
    return launcher


def register_windows(destination):
    import winreg
    key = r"Software\Google\Chrome\NativeMessagingHosts" + "\\" + HOST
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as handle:
        winreg.SetValueEx(handle, "", 0, winreg.REG_SZ, str(destination))


def previous_settings(root, manifest):
    try:
        data = json.loads(manifest.read_bytes())
        origins = data["allowed_origins"]
        if data["name"] != HOST or not isinstance(origins, list) or len(origins) != 1:
            return None, None
        match = re.fullmatch(r"chrome-extension://([a-p]{32})/", origins[0])
        if not match:
            return None, None
    except (OSError, ValueError, TypeError, KeyError):
        return None, None
    try:
        saved = Path(json.loads((root / "codex.json").read_bytes()))
        if saved.is_absolute() and saved.is_file():
            return match[1], str(saved)
    except (OSError, ValueError, TypeError):
        pass
    return match[1], None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extension_id", nargs="?", help="ID shown on chrome://extensions")
    parser.add_argument("--codex", help="Path to the local Codex executable")
    args = parser.parse_args()
    if sys.version_info < (3, 9):
        parser.error("Pagefolio requires Python 3.9 or newer.")
    root, manifest_dir = locations()
    destination = manifest_dir / f"{HOST}.json"
    previous_id, previous_codex = previous_settings(root, destination)
    interactive = args.extension_id is None
    if interactive:
        print("Pagefolio · Install or upgrade / 安装或升级")
        default = f" [{previous_id}]" if previous_id else ""
        args.extension_id = input(f"Chrome extension ID / 扩展 ID{default}: ").strip() or previous_id
    if not re.fullmatch(r"[a-p]{32}", args.extension_id or ""):
        parser.error("Expected a Chrome extension ID with 32 letters from a to p.")
    if not root.is_absolute():
        parser.error("Expected an absolute application data directory.")
    path = args.codex or (previous_codex if previous_id == args.extension_id else None)
    try:
        codex = find_codex(path)
    except SystemExit:
        if not interactive:
            raise
        codex = None
    if interactive:
        value = input(f"Codex path / 程序路径 [{codex or 'required'}]: ").strip().strip('"')
        codex = find_codex(value or codex)
        print(f"{args.extension_id} → {codex}")
        if input("Install for this user? / 确认安装？ [y/N] ").strip().lower() != "y":
            return
    source = Path(__file__).resolve().with_name("host.py")
    host = root / "host.py"
    install(root / "codex.json", json.dumps(str(codex)).encode(), 0o600)
    install(host, source.read_bytes(), 0o700)
    if os.name == "nt":
        host = windows_launcher(root)

    # Build the local parser using macOS frameworks. Install the host even when
    # the optional command line developer tools are missing.
    parser_source = source.with_name("extract.swift")
    if sys.platform == "darwin" and parser_source.is_file():
        try:
            with tempfile.TemporaryDirectory(prefix="pagefolio-native-") as folder:
                target = Path(folder) / "extractor"
                subprocess.run(["/usr/bin/swiftc", "-O", str(parser_source), "-o", str(target)],
                               check=True, timeout=180, capture_output=True)
                install(host.with_name("extractor"), target.read_bytes(), 0o700)
        except (OSError, subprocess.SubprocessError):
            print("PDF/OCR parser unavailable; install macOS Command Line Tools and rerun registration.", file=sys.stderr)

    manifest = {
        "name": HOST,
        "description": "Pagefolio local connector",
        "path": str(host),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{args.extension_id}/"],
    }
    install(destination, (json.dumps(manifest, indent=2) + "\n").encode(), 0o600)
    if os.name == "nt":
        register_windows(destination)
    print(destination)


if __name__ == "__main__":
    main()
