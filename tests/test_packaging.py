import hashlib
import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path, PureWindowsPath

SPEC = importlib.util.spec_from_file_location("pagefolio_packaging",
                                             Path(__file__).resolve().parents[1] / "scripts/package.py")
packaging = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(packaging)


class PackagingTests(unittest.TestCase):
    def setUp(self):
        manifest = json.dumps({"version": "1.2.3"}).encode()
        self.frozen = {
            Path("extension/manifest.json"): manifest,
            Path("extension/icons/128.png"): b"icon",
            Path("package.json"): manifest,
            Path("package-lock.json"): json.dumps({
                "version": "1.2.3", "packages": {"": {"version": "1.2.3"}}
            }).encode(),
            Path("native/install.cmd"): b"@echo off",
            Path("native/register.py"): b"# register",
            Path("extension/vendor/pdfjs/pdf.min.mjs"): b"reader",
            Path("extension/vendor/pdfjs/pdf.worker.min.mjs"): b"worker",
            Path("extension/vendor/pdfjs/LICENSE"): b"PDF license",
            Path("native/install.command"): b"#!/bin/sh",
            Path("native/host.py"): b'VERSION = "1.2.3"\n',
            Path("README.md"): b"English",
            Path("README.zh-CN.md"): b"Chinese",
            Path("LICENSE"): b"License fixture",
            Path("CHANGELOG.md"): b"Changes",
            Path("tests/test_native.py"): b"# Test fixture",
        }

    def test_pdfjs_distribution(self):
        vendor = packaging.ROOT / "extension/vendor/pdfjs"
        manifest = (vendor / "README.md").read_text(encoding="utf-8")
        for name in ("pdf.min.mjs", "pdf.worker.min.mjs", "LICENSE"):
            with self.subTest(name=name):
                digest = hashlib.sha256((vendor / name).read_bytes()).hexdigest()
                self.assertIn(f"/{name}` | `{digest}`", manifest)

    def test_version_consistency(self):
        self.assertEqual(packaging.package_version(self.frozen), "1.2.3")
        self.frozen[Path("package.json")] = b'{"version": "1.2.4"}'
        with self.assertRaises(ValueError):
            packaging.package_version(self.frozen)

    def test_incomplete_package(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in ("native/install.cmd", "extension/vendor/pdfjs/pdf.worker.min.mjs"):
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Missing package files"):
                    files = {path: data for path, data in self.frozen.items() if path != Path(name)}
                    packaging.build_archive(Path(folder), files, "1.2.3")

    def test_archive_contents(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            full = packaging.build_archive(root, self.frozen, "1.2.3", suffix="-ci")
            self.assertEqual(full, "Pagefolio-v1.2.3-ci.zip")
            with zipfile.ZipFile(root / full) as archive:
                self.assertEqual(archive.read("README.zh-CN.md"), b"Chinese")
                self.assertIn("native/host.py", archive.namelist())
                self.assertEqual(archive.getinfo("native/install.command").create_system, 3)
                self.assertTrue((archive.getinfo("native/install.command").external_attr >> 16) & 0o100)
                self.assertEqual(archive.read("LICENSE"), b"License fixture")
                self.assertNotIn("tests/test_native.py", archive.namelist())
                self.assertFalse(any(name.endswith(".mcpb") for name in archive.namelist()))
            packaging.checksums(root, [full])
            self.assertEqual(len((root / "SHA256SUMS.txt").read_text().splitlines()), 1)

    def test_windows_archive_paths(self):
        files = {PureWindowsPath(path): data for path, data in self.frozen.items()}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            name = packaging.build_archive(root, files, "1.2.3")
            with zipfile.ZipFile(root / name) as archive:
                self.assertEqual(archive.read("native/host.py"), files[PureWindowsPath("native/host.py")])
                self.assertFalse(any("\\" in item for item in archive.namelist()))

    def test_native_version_consistency(self):
        self.frozen[Path("native/host.py")] = b'VERSION = "1.2.4"'
        with self.assertRaises(ValueError):
            packaging.package_version(self.frozen)


if __name__ == "__main__":
    unittest.main()
