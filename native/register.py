#!/usr/bin/python3 -I
"""Register the Pagefolio host for one unpacked extension in Google Chrome."""

import argparse
import json
import os
import re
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
            os.fchmod(file.fileno(), mode)
            file.close()
            temp.replace(destination)
        finally:
            temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extension_id", help="ID shown on chrome://extensions")
    args = parser.parse_args()
    if sys.version_info < (3, 9):
        parser.error("Pagefolio requires /usr/bin/python3 version 3.9 or newer.")
    if not re.fullmatch(r"[a-p]{32}", args.extension_id):
        parser.error("Expected a Chrome extension ID with 32 letters from a to p.")

    support = Path.home() / "Library" / "Application Support"
    source = Path(__file__).resolve().with_name("host.py")
    host = support / "Pagefolio" / "host.py"
    # Keep the executable outside the macOS-protected Documents folder.
    install(host, source.read_bytes(), 0o700)

    # Build the local parser using macOS frameworks. Install the host even when
    # the optional command line developer tools are missing.
    parser_source = source.with_name("extract.swift")
    if parser_source.is_file():
        try:
            with tempfile.TemporaryDirectory(prefix="pagefolio-native-") as folder:
                target = Path(folder) / "extractor"
                subprocess.run(["/usr/bin/swiftc", "-O", str(parser_source), "-o", str(target)],
                               check=True, timeout=180, capture_output=True)
                install(host.with_name("extractor"), target.read_bytes(), 0o700)
        except (OSError, subprocess.SubprocessError):
            print("PDF/OCR parser unavailable; install macOS Command Line Tools and rerun registration.", file=sys.stderr)

    target = support / "Google" / "Chrome" / "NativeMessagingHosts"
    manifest = {
        "name": HOST,
        "description": "Pagefolio local connector",
        "path": str(host),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{args.extension_id}/"],
    }
    destination = target / f"{HOST}.json"
    install(destination, (json.dumps(manifest, indent=2) + "\n").encode(), 0o600)
    print(destination)


if __name__ == "__main__":
    main()
