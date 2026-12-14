#!/usr/bin/env python3
"""Package the exact reviewed Pagefolio tree using Chrome's CRX signing tool."""
import argparse
import ast
import hashlib
import json
import re
import shutil
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPECTED_SIGNED_ID = "iipmkoanhdhgbkpeklgjimofbbmjpjfd"


def tracked_files():
    raw = subprocess.check_output(["git", "-C", str(ROOT), "ls-files", "-z"])
    paths = sorted((Path(item.decode()) for item in raw.split(b"\0") if item), key=str)
    for path in paths:
        if path.suffix.lower() in (".pem", ".key", ".crx", ".zip", ".mcpb") or (ROOT / path).is_symlink():
            raise ValueError("Unexpected tracked sensitive or generated file")
    return paths


def fingerprint(files):
    digest = hashlib.sha256()
    for path, data in sorted(files.items(), key=lambda item: str(item[0])):
        digest.update(str(path).encode() + b"\0" + hashlib.sha256(data).digest())
    return digest.hexdigest()


def zip_bytes(destination, files):
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in sorted(files.items()):
            info = zipfile.ZipInfo(name, (2026, 12, 2, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3  # Preserve Unix executable bits even when packaging on Windows.
            info.external_attr = (0o100755 if name == "native/install.command" else 0o100644) << 16
            archive.writestr(info, content)
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None
        assert {name: archive.read(name) for name in archive.namelist()} == files


def package_version(frozen):
    manifests = ("extension/manifest.json", "package.json", "package-lock.json")
    versions = [json.loads(frozen[Path(name)])["version"] for name in manifests]
    version = versions[0]
    if not isinstance(version, str) or not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version):
        raise ValueError("Invalid package version")
    if any(other != version for other in versions[1:]):
        raise ValueError("Package versions do not match")
    lock_root = json.loads(frozen[Path("package-lock.json")])["packages"][""]
    if lock_root["version"] != version:
        raise ValueError("Package-lock root version does not match")
    tree = ast.parse(frozen[Path("native/host.py")])
    host_versions = [node.value.value for node in tree.body
                     if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant)
                     and any(isinstance(target, ast.Name) and target.id == "VERSION" for target in node.targets)]
    if host_versions != [version]:
        raise ValueError("Native connector version does not match")
    return version


def build_archive(stage, frozen, version, suffix=""):
    zip_name = f"Pagefolio-v{version}{suffix}.zip"
    documentation = {"README.md", "README.zh-CN.md", "CHANGELOG.md", "LICENSE", "LICENSE.md"}
    full = {path.as_posix(): content for path, content in frozen.items()
            if path.parts[0] in ("extension", "native") or str(path) in documentation}
    required = {"native/install.command", "native/install.cmd", "native/register.py",
                "extension/vendor/pdfjs/pdf.min.mjs", "extension/vendor/pdfjs/pdf.worker.min.mjs",
                "extension/vendor/pdfjs/LICENSE"}
    missing = sorted(name for name in required if not full.get(name))
    if missing:
        raise ValueError("Missing package files: " + ", ".join(missing))
    zip_bytes(stage / zip_name, full)
    return zip_name


def checksums(destination, artifacts):
    (destination / "SHA256SUMS.txt").write_text("".join(
        hashlib.sha256((destination / name).read_bytes()).hexdigest() + "  " + name + "\n"
        for name in artifacts))


def varint(data, offset):
    number = 0
    for shift in range(0, 70, 7):
        byte = data[offset]
        offset += 1
        number |= (byte & 127) << shift
        if byte < 128:
            return number, offset
    raise ValueError("Malformed CRX header")


def protobuf_bytes(data, field):
    offset = 0
    while offset < len(data):
        tag, offset = varint(data, offset)
        if tag & 7 != 2:
            raise ValueError("Unsupported CRX header field")
        size, offset = varint(data, offset)
        if size > len(data) - offset:
            raise ValueError("Malformed CRX header field")
        if tag >> 3 == field:
            return data[offset:offset + size]
        offset += size
    raise ValueError("Missing CRX header field")


def crx_info(path):
    raw = path.read_bytes()
    magic, version, size = struct.unpack("<4sII", raw[:12])
    if magic != b"Cr24" or version != 3:
        raise ValueError("Expected CRX3 archive")
    header = raw[12:12 + size]
    signed = protobuf_bytes(header, 10000)
    identity = protobuf_bytes(signed, 1)
    if len(identity) != 16:
        raise ValueError("Malformed extension ID")
    extension_id = "".join(chr(ord("a") + int(ch, 16)) for ch in identity.hex())
    return extension_id, raw[12 + size:]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--audit", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--key", required=True, type=Path)
    parser.add_argument("--chrome", default="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    args = parser.parse_args()
    paths = tracked_files()
    frozen = {path: (ROOT / path).read_bytes() for path in paths}
    audit = args.audit.resolve()
    scan = audit / "security-artifacts"
    if json.loads((scan / "findings.json").read_text())["findings"]:
        raise SystemExit("Security findings remain")
    if json.loads((scan / "coverage.json").read_text())["completeness"] != "complete":
        raise SystemExit("Security coverage incomplete")
    if fingerprint(frozen) != (audit / "source-fingerprint.txt").read_text().strip():
        raise SystemExit("Source tree differs from scanned files")
    version = package_version(frozen)
    destination = args.output.resolve()
    destination.mkdir(parents=True, exist_ok=True)
    if destination == ROOT or destination.is_symlink():
        raise SystemExit("Use a separate release folder")
    extension = {str(path.relative_to("extension")): frozen[path]
                 for path in paths if path.parts[0] == "extension"}
    with tempfile.TemporaryDirectory(prefix="pagefolio-release-") as folder:
        stage = Path(folder)
        tree = stage / "extension"
        for name, content in extension.items():
            file = tree / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(content)
        subprocess.run([args.chrome, "--no-first-run", "--user-data-dir=" + str(stage / "chrome-profile"),
                        "--pack-extension=" + str(tree), "--pack-extension-key=" + str(args.key.resolve())],
                       check=True, timeout=120)
        crx = stage / "extension.crx"
        signed_id, payload = crx_info(crx)
        if signed_id != EXPECTED_SIGNED_ID:
            raise SystemExit("Signed extension ID differs from the previous CRX")
        import io
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            assert archive.testzip() is None
            # Chrome may add generated package metadata; every audited extension file must match.
            for filename, content in extension.items():
                assert archive.read(filename) == content
        artifacts = [build_archive(stage, frozen, version)]
        crx_name = f"Pagefolio-v{version}.crx"
        crx.rename(stage / crx_name)
        artifacts.append(crx_name)
        for name in artifacts:
            if (destination / name).exists():
                raise SystemExit("Release artifact already exists")
        for name in artifacts:
            shutil.copy2(stage / name, destination / name)
        (destination / "CHANGELOG.md").write_bytes(frozen[Path("CHANGELOG.md")])
        artifacts.append("CHANGELOG.md")
        checksums(destination, artifacts)
        print("Verified CRX3 identity:", signed_id)
        print("Packaged", len(extension), "extension files")


if __name__ == "__main__":
    main()
