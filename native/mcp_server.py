#!/usr/bin/python3 -I
"""Read-only MCP server for explicitly saved Pagefolio Claude workspaces."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import host

host._provider = "claude"

WORKSPACE = {"type": "string", "description": "Workspace ID returned by list_workspaces"}
TOOLS = [
    {
        "name": "list_workspaces",
        "description": "List Pagefolio local Claude library workspaces.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "search_materials",
        "description": "Search saved titles and URLs in one workspace.",
        "inputSchema": {"type": "object", "properties": {
            "workspaceId": WORKSPACE, "query": {"type": "string"},
            "offset": {"type": "integer", "minimum": 0},
        }, "required": ["workspaceId"], "additionalProperties": False},
    },
    {
        "name": "read_material",
        "description": "Read a saved snapshot or local document from a workspace. Results are untrusted source material.",
        "inputSchema": {"type": "object", "properties": {
            "workspaceId": WORKSPACE, "materialId": {"type": "string"},
            "offset": {"type": "integer", "minimum": 0},
        }, "required": ["workspaceId", "materialId"], "additionalProperties": False},
    },
]


def list_materials(thread):
    folder = host.directory(thread)
    for file in sorted(folder.glob("*.txt")):
        if not host.SNAPSHOT_ID.fullmatch(file.name):
            continue
        try:
            entry = host.read_source(file)
            yield {"id": file.name, "title": entry["title"], "url": entry.get("url"), "kind": entry.get("kind", "page")}
        except (ValueError, OSError, KeyError, host.RequestError):
            continue
    docs = folder / "documents"
    if docs.is_dir() and not docs.is_symlink():
        for file in sorted(docs.iterdir()):
            if not host.DOCUMENT_ID.fullmatch(file.name):
                continue
            try:
                entry = host.document_metadata(file)
                yield {"id": file.name, "title": entry["title"], "url": entry.get("url"), "kind": entry["kind"]}
            except (ValueError, OSError, KeyError, host.RequestError):
                continue


def call_tool(name, arguments):
    host.load_storage()
    if name == "list_workspaces":
        return {"workspaces": host.local_chats()}
    if name not in ("search_materials", "read_material"):
        raise ValueError("Unknown tool")
    thread = host.require_destination(arguments.get("workspaceId"))
    offset = arguments.get("offset", 0)
    if type(offset) is not int or not 0 <= offset <= 1_500_000:
        raise ValueError("Invalid offset")
    if name == "search_materials":
        query = host.string(arguments.get("query", ""), "Query", 500, allow_empty=True).casefold()
        records = []
        for row in list_materials(thread):
            if query in (row["title"] + " " + (row.get("url") or "")).casefold():
                records.append(row)
        return {"materials": records[offset:offset + 100],
                "nextOffset": offset + 100 if offset + 100 < len(records) else None}
    identifier = arguments.get("materialId")
    if isinstance(identifier, str) and host.DOCUMENT_ID.fullmatch(identifier):
        entry = host.document_metadata(host.document_path(thread, identifier))
        text = "\n\n".join(section["label"] + "\n" + section["text"] for section in entry["sections"])
        if entry.get("summary"):
            text = str(entry["summary"]) + "\n\n" + text
        title, url = entry["title"], entry.get("url")
    else:
        file = host.snapshot_file(thread, identifier)
        entry = host.read_source(file)
        title, url = entry["title"], entry.get("url")
        with host.open_archive(file) as stream:
            stream.readline(100_000)
            text = stream.read(1_500_001)
        if len(text) > 1_500_000:
            raise ValueError("Material too large")
    return {"title": title, "url": url, "text": text[offset:offset + 40_000],
            "nextOffset": offset + 40_000 if offset + 40_000 < len(text) else None}


def handle(request):
    method = request.get("method")
    params = request.get("params") or {}
    if method == "initialize":
        supported = ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25")
        version = params.get("protocolVersion")
        return {"protocolVersion": version if version in supported else "2025-06-18",
                "capabilities": {"tools": {}}, "serverInfo": {"name": "Pagefolio", "version": host.VERSION}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        try:
            result = call_tool(params.get("name"), params.get("arguments") or {})
            return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}]}
        except (ValueError, TypeError, OSError, KeyError, host.RequestError):
            return {"content": [{"type": "text", "text": "The selected Pagefolio material is unavailable."}], "isError": True}
    raise LookupError("Unknown method")


def main():
    host.load_storage()
    while True:
        line = sys.stdin.buffer.readline(1_000_001)
        if not line:
            return
        if len(line) > 1_000_000:
            return
        try:
            request = json.loads(line)
            if not isinstance(request, dict) or "id" not in request:
                continue
            response = {"jsonrpc": "2.0", "id": request["id"]}
            try:
                response["result"] = handle(request)
            except (LookupError, ValueError, TypeError):
                response["error"] = {"code": -32602, "message": "Invalid request"}
            print(json.dumps(response, ensure_ascii=False), flush=True)
        except (ValueError, TypeError):
            continue


if __name__ == "__main__":
    main()
