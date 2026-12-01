import importlib.util
import io
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("pagefolio_host", Path(__file__).resolve().parents[1] / "native/host.py")
host = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(host)


class LocalLibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.old = host.LIBRARY, host.EXPORTS, host._provider
        host.LIBRARY = self.root / "Sources"
        host.EXPORTS = self.root / "Exports"
        host._provider = "claude"
        self.workspace = host.create_workspace({"project": "Study", "name": "Reference"})
        self.thread = self.workspace["id"]
        self.scope = host.local_scope()
        self.context = {"provider": "claude", "scope": self.scope, "threadId": self.thread}

    def tearDown(self):
        host.LIBRARY, host.EXPORTS, host._provider = self.old
        self.temp.cleanup()

    def call(self, action, **values):
        return host.dispatch({"action": action, **self.context, **values})

    def save_page(self):
        return self.call("saveSource", url="https://example.test/article", title="Example",
                         body="Example text.", bodyFormat="markdown-v3",
                         overview={"lead": ["Example text."], "sections": []},
                         includeSnapshot=True, attachToChat=True)

    def test_read_edit_backup_restore(self):
        saved = self.save_page()
        self.assertFalse(saved["attached"])
        identifier = saved["snapshotId"]
        self.call("editSource", snapshotId=identifier, favorite=True, note="Read later")
        preview = self.call("readSnapshot", snapshotId=identifier)
        self.assertEqual(preview["note"], "Read later")
        rows = self.call("listSources", paged=True)["sources"]
        self.assertTrue(rows[0]["favorite"])
        second = host.create_workspace({"project": "Study", "name": "Restored"})["id"]
        backup = self.call("backupExport", threadIds=[self.thread], name="Study project")
        response = host.import_backup({**self.context, "threadId": second}, Path(backup["path"]))
        self.assertEqual(response["imported"], 1)
        self.assertEqual(host.read_snapshot(second, identifier)["note"], "Read later")
        self.assertEqual(host.import_backup({**self.context, "threadId": second}, Path(backup["path"]))["imported"], 0)

    def test_document_subtitles_and_backup(self):
        path = self.root / "captions"
        path.write_text("WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nA readable caption.\n", encoding="utf-8")
        entry = host.process_document({**self.context, "title":"Captions.vtt", "url": "https://example.test/video"}, path)
        self.assertEqual(entry["sections"][0]["text"], "A readable caption.")
        self.assertEqual(self.call("listDocuments")["documents"][0]["id"], entry["id"])
        self.assertEqual(self.call("listImportedLinks")["sources"][0]["url"], "https://example.test/video")
        self.call("saveDocumentSummary", documentId=entry["id"], model="demo-model",
                  overview={"lead":["A readable caption."],"sections":[]})
        self.assertIn("A readable caption.", self.call("readDocument", documentId=entry["id"])["summary"])
        backup = self.call("backupExport", threadIds=[self.thread], name="Study")
        other = host.create_workspace({"project": "Study", "name": "New"})["id"]
        self.assertEqual(host.import_backup({**self.context, "threadId": other}, Path(backup["path"]))["imported"], 1)
        self.assertEqual(host.document_metadata(host.document_path(other, entry["id"]))["sections"][0]["label"], "00:00:02.000 --> 00:00:04.000")

    def test_subtitle_markup(self):
        file = self.root / "sample.vtt"
        file.write_text("WEBVTT\n\nNOTE\n" + "Caption author notes. " * 2000 + "\n\n00:00:01.000 --> 00:00:03.000\n<c.green>Welcome</c> to the <i>garden</i>.\n")
        sections = host.subtitle_sections(file)["sections"]
        self.assertEqual(sections[0]["text"], "Welcome to the garden.")

    def test_legacy_and_frame_limits(self):
        text = host.repair_saved_markdown("## Intro\n\n    first\rsecond", legacy_links=False)
        self.assertIn("first\nsecond", text)
        body = json.dumps({"action":"fileCommit"}).encode()
        frame = struct.pack("=I", len(body)) + body
        self.assertEqual(host.read_frame(io.BytesIO(frame), len(frame))[0]["action"], "fileCommit")
        with self.assertRaises(host.RequestError):
            host.read_frame(io.BytesIO(frame), 3)
        with self.assertRaises(host.RequestError):
            self.call("listSources", scope="different")
        with self.assertRaises(host.RequestError):
            self.call("listSources", scope=None)

    def test_mcp_workspace_protocol(self):
        identifier = self.save_page()["snapshotId"]
        spec = importlib.util.spec_from_file_location("pagefolio_mcp", Path(__file__).resolve().parents[1] / "native/mcp_server.py")
        mcp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mcp)
        old = mcp.host.LIBRARY
        mcp.host.LIBRARY = host.LIBRARY
        with patch.object(mcp.host, "load_storage", lambda: None):
            initialized = mcp.handle({"method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
            self.assertEqual(initialized["protocolVersion"], "2025-06-18")
            workspaces = mcp.call_tool("list_workspaces", {})
            self.assertEqual(workspaces["workspaces"][0]["id"], self.thread)
            records = mcp.call_tool("search_materials", {"workspaceId": self.thread, "query": "example"})
            self.assertEqual(records["materials"][0]["id"], identifier)
            record = mcp.call_tool("read_material", {"workspaceId": self.thread, "materialId": identifier})
            self.assertIn("Example text.", record["text"])
        mcp.host.LIBRARY = old

    def test_metadata_and_backup_limits(self):
        entry = host.validate_imported_snapshot({"url":"https://example.test", "title":"Sample",
                                                  "savedAt":123, "favorite":True}, "web-" + "a"*32 + ".txt")
        self.assertEqual(entry["savedAt"], "")
        self.assertTrue(entry["favorite"])
        folder = self.root / "document"
        folder.mkdir()
        with self.assertRaises(host.RequestError):
            host.write_document_metadata(folder, {"text":"a" * host.MAX_DOCUMENT_METADATA})
        self.assertFalse((folder / "material.json").exists())
        legacy = host.validate_imported_snapshot({"url": "https://example.test", "summaryModel": "demo"},
                                                  "web-" + "a"*32 + ".txt")
        self.assertNotIn("savedAs", legacy)
        record = {"id": "doc-" + "a"*64, "extension": "pdf", "kind": "pdf",
                  "title": "Example", "sections": [{"label":"1","text":"Example."}]}
        raw_size = len(json.dumps(record, ensure_ascii=False).encode()) + 1
        with patch.object(host, "MAX_DOCUMENT_METADATA", raw_size):
            with self.assertRaises(host.RequestError):
                host.write_document_metadata(folder, record)
        with self.assertRaises(host.RequestError):
            host.validate_document_record({**record, "extension": []})

    def test_separate_workspaces(self):
        self.save_page()
        other = host.create_workspace({"project":"Other","name":"Empty"})["id"]
        self.assertFalse(host.list_source_page(other)["sources"])
        self.assertEqual(len(host.local_chats()), 2)


class AccountTests(unittest.TestCase):
    def test_account_read_stable_scope(self):
        previous = host._provider
        host._provider = "codex"
        try:
            with patch.object(host, "rpc", return_value={"userId":"test", "workspaceRouting":{"chatgptAccountId":"workspace","backendOrigin":"local"}}):
                a = host.account_scope()
                self.assertEqual(len(a),64)
                self.assertEqual(a,host.account_scope())
                self.assertFalse(host.account_state()[1])
            account = {"account":{"type":"chatgpt"}, "userId":"test",
                       "workspaceRouting":{"chatgptAccountId":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","backendOrigin":"https://example.test"}}
            with patch.object(host, "rpc", return_value=account):
                self.assertTrue(host.account_state()[1])
            session = {"activeSessionId":"session","sessions":[{"isActive":True,"sessionId":"session","selectedWorkspaceAccountId":"workspace"}]}
            with patch.object(host, "rpc", side_effect=[{},session]):
                scope, eligible = host.account_state()
                self.assertTrue(scope)
                self.assertFalse(eligible)
            with patch.object(host, "rpc", return_value={"userId":"test", "workspaceRouting":{"chatgptAccountId":"other-workspace","backendOrigin":"local"}}):
                self.assertNotEqual(a,host.account_scope())
        finally:
            host._provider = previous


if __name__ == "__main__":
    unittest.main()
