from contextlib import nullcontext
import importlib.util
import io
import json
import struct
import tempfile
import unittest
import uuid
import zipfile
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("pagefolio_host", Path(__file__).resolve().parents[1] / "native/host.py")
host = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(host)


class CodexLibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.old = host.LIBRARY, host.EXPORTS
        host.LIBRARY = self.root / "Sources"
        host.EXPORTS = self.root / "Exports"
        self.addCleanup(self.restore_paths)
        self.chats = []
        self.attachments = {}
        self.add_calls = 0
        self.fail_attachment = False
        self.account = {"account": {"type": "chatgpt"}, "userId": "fixture-user",
                        "workspaceRouting": {"chatgptAccountId": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                                             "backendOrigin": "https://example.test"}}
        rpc_patch = patch.object(host, "rpc", side_effect=self.fake_rpc)
        rpc_patch.start()
        self.addCleanup(rpc_patch.stop)
        server_patch = patch.object(host, "app_server", side_effect=lambda **kwargs: nullcontext(self.fake_rpc))
        server_patch.start()
        self.addCleanup(server_patch.stop)
        self.thread = self.add_chat("Study", "Reference")
        self.scope = host.account_scope()
        self.context = {"scope": self.scope, "threadId": self.thread}

    def restore_paths(self):
        host.LIBRARY, host.EXPORTS = self.old

    def add_chat(self, project, name):
        thread = str(uuid.uuid4())
        self.chats.append({"id": thread, "name": name, "cwd": "/work/" + project})
        self.attachments[thread] = {}
        return thread

    def fake_rpc(self, method, params):
        if method == "account/read":
            return self.account
        if method == "thread/list":
            self.assertTrue(params["currentAccountOnly"])
            return {"data": self.chats, "nextCursor": None}
        if method == "thread/attachment/add":
            self.add_calls += 1
            if self.fail_attachment:
                raise host.RequestError("Fixture attachment unavailable")
            self.attachments[params["threadId"]][params["identityKey"]] = params.copy()
            return {}
        if method == "thread/attachment/remove":
            self.attachments[params["threadId"]].pop(params["identityKey"], None)
            return {}
        if method == "thread/attachment/list":
            return {"data": list(self.attachments[params["threadId"]].values()), "nextCursor": None}
        if method == "thread/items/list":
            return {"data": [], "nextCursor": None}
        self.fail(f"Unexpected RPC: {method}")

    def call(self, action, **values):
        return host.dispatch({"action": action, **self.context, **values})

    def save_page(self):
        return self.call("saveSource", url="https://example.test/article", title="Example",
                         body="Example text.", bodyFormat="markdown-v3",
                         overview={"lead": ["Example text."], "sections": []},
                         includeSnapshot=True, attachToChat=True)

    def test_duplicate_and_relink(self):
        first = self.save_page()
        duplicate = self.save_page()
        self.assertEqual(self.add_calls, 1)
        self.assertTrue(duplicate["duplicate"])
        self.assertEqual(duplicate["snapshotId"], first["snapshotId"])
        self.call("unlinkSource", snapshotId=first["snapshotId"])
        self.assertTrue(self.save_page()["attached"])
        self.assertEqual(self.add_calls, 2)
        self.assertEqual(len(self.call("listSources")), 1)

    def test_summary_update_keeps_capture_time(self):
        first = self.save_page()
        original = self.call("listSources")[0]["savedAt"]
        updated = self.call("saveSource", url="https://example.test/article", title="Example",
                            body="Example text.", overview={"lead": ["Revised."], "sections": []},
                            includeSnapshot=True, attachToChat=True, replaceSummary=True)
        self.assertEqual(updated["snapshotId"], first["snapshotId"])
        self.assertTrue(updated["updated"])
        self.assertEqual(self.call("listSources")[0]["savedAt"], original)
        self.assertEqual(updated["savedAt"], original)

    def test_partial_capture_diff(self):
        old = self.save_page()["snapshotId"]
        new = self.call("saveSource", url="https://example.test/article", title="Example",
                        body="Partial", overview={"lead": ["Partial"], "sections": []},
                        truncated=True, includeSnapshot=True)["snapshotId"]
        for previous, current in [(old, new), (new, old)]:
            self.assertTrue(self.call("compareSnapshots", previousId=previous, snapshotId=current)["truncated"])

    def test_history_comparison(self):
        old = self.save_page()["snapshotId"]
        def save(url):
            return self.call("saveSource", url=url, title="Article", body="Updated text.",
                             overview={"lead":["Changed."],"sections":[]}, includeSnapshot=True)["snapshotId"]
        new = save("https://example.test/article")
        result = self.call("compareSnapshots", previousId=old, snapshotId=new)
        self.assertIn("-Example text.", result["lines"])
        self.assertIn("+Updated text.", result["lines"])
        self.assertFalse(result["truncated"])
        with self.assertRaises(host.RequestError):
            self.call("compareSnapshots", previousId=old, snapshotId=save("https://example.test/other"))
        with self.assertRaises(host.RequestError):
            self.call("compareSnapshots", previousId=old, snapshotId=new, scope="other")

    def test_obsidian_export(self):
        identifier = self.save_page()["snapshotId"]
        self.call("editSource", snapshotId=identifier, favorite=True, note="Read later")
        for fmt in ("obsidian", "markdown"):
            result = self.call("exportChat", chatName="Study", links=[], format=fmt)
            with zipfile.ZipFile(result["path"]) as archive:
                note = archive.read("materials/" + Path(identifier).stem + ".md").decode()
                if fmt == "obsidian":
                    self.assertTrue(note.startswith("---\n"))
                    self.assertIn('source: "https://example.test/article"', note)
                    self.assertIn("favorite: true", note)
                    self.assertIn("Read later", note)
                    self.assertIn("[[materials/",archive.read("Pagefolio.md").decode())
                    self.assertNotIn("snapshots/" + identifier, archive.namelist())
                else:
                    self.assertTrue(note.startswith("# "))
                    self.assertIn("snapshots/" + identifier, archive.namelist())

    def test_browser_extracted_pdf(self):
        path = self.root / "sample.pdf"
        path.write_bytes(b"%PDF-1.4\nfixture")
        page = {"label":"Page 2", "text":"Hello PDF"}
        request = {**self.context, "title":"sample.pdf", "pdfText":{"sections":[page]}}
        entry = host.process_document(request, path)
        self.assertEqual(entry["sections"], [page])
        self.assertEqual(self.call("readDocument", documentId=entry["id"])["sections"], [page])
        for invalid in [[page, page], [{"label":"Page 0","text":"Invalid"}], [], [None]]:
            with self.assertRaises(host.RequestError):
                host.process_document({**request, "pdfText":{"sections":invalid}},path)
        path.write_bytes(b"invalid")
        with self.assertRaises(host.RequestError):
            host.process_document(request, path)

    def test_read_edit_backup_restore(self):
        saved = self.save_page()
        self.assertTrue(saved["attached"])
        identifier = saved["snapshotId"]
        self.call("editSource", snapshotId=identifier, favorite=True, note="Read later")
        preview = self.call("readSnapshot", snapshotId=identifier)
        self.assertEqual(preview["note"], "Read later")
        rows = self.call("listSources", paged=True)["sources"]
        self.assertTrue(rows[0]["favorite"])
        second = self.add_chat("Study", "Restored")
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
        other = self.add_chat("Study", "New")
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

    def test_codex_sources_attachment_retry_unlink(self):
        self.fail_attachment = True
        saved = self.save_page()
        identifier = saved["snapshotId"]
        self.assertFalse(saved["attached"])
        self.assertEqual(self.call("listSources", paged=True)["sources"][0]["snapshotId"], identifier)
        self.fail_attachment = False
        self.assertTrue(self.call("retryAttachment", snapshotId=identifier)["attached"])
        native = self.call("listNativeSources", linksOnly=True)["sources"]
        self.assertEqual(native[0]["linkedSnapshotId"], identifier)
        self.assertEqual(native[0]["url"], "https://example.test/article")
        self.assertTrue(self.call("unlinkSource", snapshotId=identifier)["removed"])
        self.assertEqual(self.call("listNativeSources", linksOnly=True)["sources"], [])
        self.assertEqual(self.call("listSources", paged=True)["sources"][0]["snapshotId"], identifier)

    def test_removed_provider_is_rejected_without_touching_legacy_data(self):
        legacy = host.LIBRARY / "Claude" / "saved.txt"
        legacy.parent.mkdir(parents=True)
        legacy.write_text("Existing material")
        with self.assertRaises(host.RequestError):
            self.call("getCapabilities", provider="claude")
        with self.assertRaises(host.RequestError):
            self.call("listSources", threadId=str(uuid.uuid4()))
        self.assertEqual(legacy.read_text(), "Existing material")
        self.assertFalse("claude" in self.call("getCapabilities"))
        self.assertEqual(host.directory(self.thread), host.LIBRARY / self.thread)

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
        other = self.add_chat("Other", "Empty")
        self.assertFalse(host.list_source_page(other)["sources"])
        self.assertEqual(len(self.call("listChats", paged=True)["threads"]), 2)


class AccountTests(unittest.TestCase):
    def test_account_read_stable_scope(self):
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


if __name__ == "__main__":
    unittest.main()
