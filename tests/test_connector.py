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
