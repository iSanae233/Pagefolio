# Pagefolio

![Pagefolio icon](extension/icons/128.png)

**A local-first reading and research companion for your AI workspace.**

English · [简体中文](README.zh-CN.md)

[![Check and package](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml/badge.svg)](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml)

Pagefolio is a Chrome side panel extension for macOS that brings web reading, AI summaries, and research materials into one workspace. Capture a webpage, explore its key ideas, highlight relevant passages, and save the source to a selected Codex project and chat.

Pagefolio also provides a separate local library that Claude Desktop can read through MCP. Your saved materials remain accessible as local files, independently of the extension.

No separate Pagefolio subscription or hosted backend is required. Optional AI summaries use your existing Codex account, subject to model availability and usage limits.

## Features

| | |
| --- | --- |
| **Web overview** | Extract structured content, explore an outline, and locate passages in the current tab. |
| **AI summaries** | Choose an available Codex text model, summary language, and quick, deep, technical, study, or custom mode. Copy, regenerate, or save summaries. |
| **Sources** | Choose a project and chat, save webpages and excerpts, and browse that chat's associated web sources. Search, filter, sort, favorite, annotate, and view snapshot history. |
| **Local documents** | Import PDF files, images for OCR, and SRT/VTT subtitles. Extract loaded video text tracks where available, preview content, and generate summaries. |
| **Persistent cache** | Reuse summaries and source indexes without repeatedly reading the same material. Manually refresh or clear the cache. |
| **Local data and portability** | Keep snapshots and notes in a user-selected folder. Export Markdown archives, back up chats or projects, and restore materials. |
| **Claude Desktop** | Read saved materials in a separate local library through a read-only MCP server. |
| **Settings** | English and Simplified Chinese interfaces, light/dark/system themes, model preferences, connection settings, and storage controls. |

## Getting started

### Requirements

- macOS
- Google Chrome 116 or later
- System Python 3.9 or later (`/usr/bin/python3`)
- The ChatGPT desktop app, installed at `/Applications/ChatGPT.app` and signed in, for Codex integration
- Xcode Command Line Tools for the optional PDF and OCR helper (`xcode-select --install`)

### Installation

1. Obtain the source code, or download and extract the release ZIP from [GitHub Releases](https://github.com/iSanae233/Pagefolio/releases) once published.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Select **Load unpacked** and choose the project's `extension/` directory.
4. Copy the extension ID shown on the Pagefolio card. In the project root, register the local connector:

   ```sh
   /usr/bin/python3 -I native/register.py YOUR_EXTENSION_ID
   ```

5. Open a regular webpage and click the Pagefolio toolbar icon to start reading it in the side panel.

The registration script installs a native messaging host restricted to the extension ID and attempts to build the optional PDF/OCR helper. It does not require a continuously running server.

A signed CRX may also be distributed with a release. Whether direct CRX installation is permitted depends on Chrome's installation policy. If the extension ID changes, register the connector again with the new ID.

### Upgrade

For an unpacked installation, keep the existing extension directory, update its contents, and select **Reload** in Chrome's extension manager. Run the registration command again to update the local connector. The installed connector version is displayed in Pagefolio Settings.

## How it works

1. **Read** — Capture the current webpage and browse a structured local overview.
2. **Summarize** — Optionally choose a Codex model to produce a more detailed summary.
3. **Organize** — Select a Project and Chat, then save the webpage, its summary, or a selected excerpt.
4. **Revisit** — Open Sources to browse the selected chat's saved links and local snapshots, or open the chat in Codex.

Sources displays browser-accessible web resources associated with the selected chat, rather than every URL mentioned in its conversation. Non-web attachments remain separate. If registration of a saved source fails, Pagefolio retains the local copy and allows a retry.

## Local documents

The Documents tab is separate from web Sources. Select a destination and import a supported file (up to 50 MiB).

- **PDF:** Extract existing text with PDFKit and preview individual pages. Image-only scanned PDFs require a separate OCR workflow; encrypted PDFs are not supported.
- **Images:** Extract text with the macOS Vision framework. Chinese and English OCR are supported on macOS 13 and later.
- **Subtitles:** Import SRT/VTT files or capture text tracks already loaded in an authorized browser tab. Pagefolio does not download remote subtitles, and some video players do not expose their captions as standard text tracks.

Imported materials can be previewed and summarized, and their originals remain accessible locally. Codex attachment presentation depends on the installed desktop version.

## Claude Desktop

Pagefolio's Claude connection is an independent local library, not a bridge into Claude's native chat history.

1. In Pagefolio Settings, select the **Claude local library** connection.
2. Create a workspace and save web or document materials to it.
3. Install the release's `Pagefolio-Claude-v1.0.0.mcpb` bundle in Claude Desktop.

The MCP server exposes three read-only tools: `list_workspaces`, `search_materials`, and `read_material`. It does not access Codex chats or create native Claude chat attachments.

The local library and MCP protocol have been tested; installation and integration in the actual Claude Desktop client have not yet been verified.

## Privacy and data ownership

- Pagefolio requests access to the active browser tab when invoked, rather than requesting persistent access to every website.
- Web extraction, local overviews, PDF text extraction, and OCR are performed locally.
- AI summaries are optional. When requested, the extracted material is sent through the signed-in Codex account for model inference; this is not an offline-only feature.
- Persistent summaries and source caches are isolated by account and relevant context. The cache is limited to 50 MiB and can be disabled or cleared in Settings.
- Local materials and exports are stored in user-controlled directories. By default:

  ```text
  ~/Documents/Pagefolio Sources
  ~/Documents/Pagefolio Exports
  ```

The storage location can be changed in Settings. Existing archives remain in place; use the backup and restore workflow to migrate them.

### Export and backup

Export a chat's web sources and snapshots as a Markdown ZIP. Chat and project backups can also preserve local documents, summaries, notes, and indexes, with a file manifest and SHA-256 integrity checks. Backups are limited to 100 MiB, and restoration merges into a selected destination without overwriting duplicate material IDs.

## Development

Pagefolio uses Manifest V3, JavaScript, Python, and native macOS frameworks.

```text
extension/   Chrome side panel, capture, cache, and settings
native/      Native messaging connector, document extraction, and MCP server
claude/      Claude Desktop extension manifest
tests/       Browser and native regression tests
scripts/     Release packaging and integrity checks
```

Install the development dependencies and run the tests:

```sh
npm ci
npm test
```

Browser tests use an isolated Chrome instance with synthetic content and mocked extension/native APIs. Set `CHROME_BINARY` to use a different Chrome installation. Media tests require the compiled helper (set `PAGEFOLIO_EXTRACTOR`) and an optional synthetic OCR image (`PAGEFOLIO_OCR_FIXTURE`).

### Continuous integration

[GitHub Actions](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml) runs on pushes to `main`, pull requests, version tags, and manual runs. It checks JavaScript and Python syntax, compiles the macOS PDF/OCR helper, runs Chrome and native/media regression tests, and uploads unsigned ZIP and MCPB packages with SHA-256 checksums and the source commit.

Download the CI artifact from a successful workflow run. The `-ci` archives are test builds, not signed or manually security-reviewed releases. To reproduce them from a clean checkout:

```sh
python3 -B scripts/package_ci.py --output dist/ci
```

Signed CRX release packaging remains local and requires a complete manual security scan with no findings and a matching source fingerprint. No signing key or Codex credentials are needed by CI. See [CHANGELOG.md](CHANGELOG.md) for the version history.

## Project status

Pagefolio v1.0.0 currently targets macOS and Chrome. Codex integration relies on the locally installed desktop application; compatibility may change as its interfaces evolve. Other operating systems and native Claude chat integration are not currently supported.

Pagefolio is an independent project and is not affiliated with OpenAI, Anthropic, or Google.
