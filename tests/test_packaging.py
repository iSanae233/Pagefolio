import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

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
            Path("claude/manifest.json"): manifest,
            Path("package.json"): manifest,
            Path("package-lock.json"): json.dumps({
                "version": "1.2.3", "packages": {"": {"version": "1.2.3"}}
            }).encode(),
            Path("native/host.py"): b"# connector",
            Path("native/mcp_server.py"): b"# MCP",
            Path("README.md"): b"English",
            Path("README.zh-CN.md"): b"Chinese",
            Path("CHANGELOG.md"): b"Changes",
            Path("tests/test_native.py"): b"# Test fixture",
        }

    def test_version_consistency(self):
        self.assertEqual(packaging.package_version(self.frozen), "1.2.3")
        self.frozen[Path("claude/manifest.json")] = b'{"version": "1.2.4"}'
        with self.assertRaises(ValueError):
            packaging.package_version(self.frozen)

    def test_archive_contents(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            full, mcp = packaging.build_archives(root, self.frozen, "1.2.3", suffix="-ci")
            self.assertEqual(full, "Pagefolio-v1.2.3-ci.zip")
            self.assertEqual(mcp, "Pagefolio-Claude-v1.2.3-ci.mcpb")
            with zipfile.ZipFile(root / full) as archive:
                self.assertEqual(archive.read("README.zh-CN.md"), b"Chinese")
                self.assertEqual(archive.read(mcp), (root / mcp).read_bytes())
                self.assertNotIn("tests/test_native.py", archive.namelist())
            with zipfile.ZipFile(root / mcp) as archive:
                self.assertEqual(set(archive.namelist()), {
                    "manifest.json", "icon.png", "server/host.py", "server/mcp_server.py"
                })
            packaging.checksums(root, [full, mcp])
            self.assertEqual(len((root / "SHA256SUMS.txt").read_text().splitlines()), 2)


if __name__ == "__main__":
    unittest.main()
