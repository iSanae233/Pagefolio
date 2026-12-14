"""Exercise the installed launcher and native pipes without a signed-in account."""
import importlib.util
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch


def load(name):
    path = Path(__file__).resolve().parents[1] / "native" / (name + ".py")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


register = load("register")
host = load("host")


class ConnectorTests(unittest.TestCase):
    def test_installer_exit_status(self):
        with tempfile.TemporaryDirectory() as folder:
            launcher = Path(folder) / ("install.cmd" if os.name == "nt" else "install.command")
            command = ["cmd.exe", "/d", "/c", launcher.name] if os.name == "nt" else ["/bin/sh", launcher.name]
            launcher.write_bytes(Path(register.__file__).with_name(launcher.name).read_bytes())
            for code in (7, 0):
                launcher.with_name("register.py").write_text(f"raise SystemExit({code})")
                result = subprocess.run(command, cwd=folder, input=b"\n", capture_output=True, timeout=30)
                self.assertEqual(result.returncode, code, result.stderr)

    def test_interactive_upgrade_preserves_settings(self):
        with tempfile.TemporaryDirectory() as folder:
            app, manifests = Path(folder).resolve() / "App", Path(folder).resolve() / "Chrome"
            extension = "e" * 32
            with patch.object(register, "locations", return_value=(app, manifests)), \
                    patch.object(register, "register_windows"), patch.object(sys, "argv", ["register.py"]), \
                    patch.object(sys, "stdout", io.StringIO()), patch.object(sys, "stderr", io.StringIO()), \
                    patch.object(register.subprocess, "run", side_effect=OSError):
                with patch("builtins.input", side_effect=[extension, sys.executable, "n"]):
                    register.main()
                self.assertFalse(app.exists())
                with patch("builtins.input", side_effect=[extension, sys.executable, "y"]):
                    register.main()
                (app / "storage.json").write_bytes(b"{}")
                (app / "host.py").write_bytes(b"old")
                with patch("builtins.input", side_effect=["", "", "Y"]):
                    register.main()
                self.assertEqual(register.previous_settings(app, manifests / (register.HOST + ".json")),
                                 (extension, str(Path(sys.executable).resolve())))
                self.assertEqual((app / "storage.json").read_bytes(), b"{}")
                self.assertEqual((app / "host.py").read_bytes(), Path(host.__file__).read_bytes())

    def test_registered_host(self):
        with tempfile.TemporaryDirectory(prefix="Pagefolio test ") as folder:
            root = Path(folder).resolve()
            app, manifests = root / "Pagefolio", root / "Chrome"
            extension = "a" * 32
            args = ["register.py", extension, "--codex", sys.executable]
            with patch.object(register, "locations", return_value=(app, manifests)), \
                    patch.object(register, "register_windows") as registry, \
                    patch.object(sys, "argv", args), patch.object(sys, "stdout", io.StringIO()), \
                    patch.object(register.subprocess, "run", side_effect=OSError):
                register.main()
            path = manifests / (register.HOST + ".json")
            if os.name == "nt":
                registry.assert_called_once_with(path)
            manifest = json.loads(path.read_bytes())
            self.assertEqual(manifest["allowed_origins"], ["chrome-extension://" + extension + "/"])
            self.assertEqual(Path(json.loads((app / "codex.json").read_bytes())), Path(sys.executable).resolve())
            # The Python executable stands in for an unavailable Codex. A
            # valid host still returns capabilities with no account scope.
            payload = json.dumps({"action": "getCapabilities"}).encode()
            packet = struct.pack("=I", len(payload)) + payload
            reply = subprocess.run([manifest["path"], manifest["allowed_origins"][0]], input=packet,
                                   check=True, capture_output=True, timeout=20, cwd=app)
            response, consumed = host.read_frame(io.BytesIO(reply.stdout))
            self.assertEqual(consumed, len(reply.stdout))
            self.assertTrue(response["ok"], response)
            self.assertEqual(response["data"]["version"], host.VERSION)
            self.assertEqual(response["data"]["protocolVersion"], 1)
            self.assertTrue(response["data"]["codexAvailable"])
            self.assertIsNone(response["data"]["scope"])

    def test_stdio_rpc(self):
        # Exercise actual OS pipes with a deterministic app-server stand-in.
        fixture = """
import sys, json
for line in sys.stdin:
    msg = json.loads(line)
    if 'id' in msg:
        print(json.dumps({'id': msg['id'], 'result': msg['params']}), flush=True)
"""
        launch = subprocess.Popen

        def start(command, **kwargs):
            self.assertEqual(command[1:], ["app-server", "--listen", "stdio://"])
            return launch([sys.executable, "-I", "-c", fixture], **kwargs)

        with patch.object(host, "CODEX", Path(sys.executable)), patch.object(host.subprocess, "Popen", start):
            with host.app_server() as request:
                params = {"name": "读书", "data": "x" * 100000}
                self.assertEqual(request("echo", params), params)

    def test_incomplete_pipe(self):
        with host.server_messages(io.BytesIO(b'{"id":1}')) as receive:
            with self.assertRaises(host.RequestError):
                receive(time.monotonic() + 2)
