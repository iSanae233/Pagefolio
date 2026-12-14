# Pagefolio

![Pagefolio icon](extension/icons/128.png)

**A local-first reading and research companion for Codex.**

English · [简体中文](README.zh-CN.md)

[![Check and package](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml/badge.svg)](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml)

Pagefolio brings a reading outline to the Chrome side panel on Windows, macOS and Linux. Jump from a key point to the original passage or copy a local summary without leaving the page. The optional Codex connector also lets you generate AI summaries and save sources to a specific project and chat.

Your saved materials remain accessible as local files, independently of the extension.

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
| **Settings** | English and Simplified Chinese interfaces, light/dark/system themes, model preferences, connection settings, and storage controls. |

## Getting started

### Requirements

**Google Chrome 116+ on Windows, macOS or Linux** is all you need for the browser extension. Python and a Codex account are optional.

| Feature | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Local page overview, navigation and copying | Yes | Yes | Yes |
| Settings and release checks | Yes | Yes | Yes |
| Codex integration, local archives, subtitles and backups | Connector (beta) | Connector | Connector (beta) |
| PDF text extraction | PDF.js + connector | PDFKit or PDF.js + connector | PDF.js + connector |
| Image OCR | — | Connector and Vision | — |

### Install the extension

1. Obtain the source code, or download the release ZIP from [GitHub Releases](https://github.com/iSanae233/Pagefolio/releases/latest) and extract it.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Select **Load unpacked** and choose the project's `extension/` directory.
4. Open a regular webpage and click the Pagefolio toolbar icon. You can use the local overview even if the connector status reads **Unavailable**.

### Optional Codex connector

On first install, **Get started** opens automatically. Skip it for local reading. To connect, open a terminal in the extracted project root and paste the command shown in **Settings → Get started**. It already includes your Chrome extension ID. Then click **Test your connection**.

For interactive setup, run `native/install.cmd` on Windows, `native/install.command` on macOS or `sh native/install.command` on Linux. You can also start `native/register.py` without arguments. Review the ID and executable before confirming. Re-running the installer for the same extension reuses the existing Codex path and leaves library settings and saved data in place. Use the installer from the new package to upgrade. To roll back, register the previous package and restore its extension directory.

Install Python 3.9+ and sign in to a compatible Codex installation. Copy the extension ID from Chrome, then run the command for your OS in the project root. Replace the example ID and executable paths with your own.

| Platform | Registration command |
| --- | --- |
| Windows (PowerShell) | `py -3 -I native/register.py YOUR_EXTENSION_ID --codex "C:\path\to\codex.exe"` |
| Linux | `/usr/bin/python3 -I native/register.py YOUR_EXTENSION_ID --codex /absolute/path/to/codex` |
| macOS | `/usr/bin/python3 -I native/register.py YOUR_EXTENSION_ID` |

- **Windows and Linux (beta)** use a local Codex executable supporting `app-server --listen stdio://`. Omit `--codex` if the native executable is on PATH. Use the actual Windows executable rather than a package manager's `.cmd` wrapper. On Linux, install Python Tk for the folder picker and xdg-utils for desktop links.
- **macOS** defaults to the Codex bundled with `/Applications/ChatGPT.app`. Install Xcode Command Line Tools for the PDF and OCR helper.
- Registration is per user and restricted to the supplied extension ID. On Windows it registers the Chrome host under HKCU. On Linux it uses the Google Chrome configuration directory. Re-register if the executable moves. Reopen the panel and check **Settings → Connection**.

Codex builds vary. Chat access requires a verifiable account and workspace. AI summaries require compatible workspace routing, and native Sources require attachment support. A local snapshot is retained if attachment fails. Opening a chat requires an installed handler for `codex://`. CI uses simulated accounts and does not establish compatibility with every Codex build.

A signed CRX may also be distributed with a release. Whether direct CRX installation is permitted depends on Chrome's installation policy. If the extension ID changes, register the connector again with the new ID.

### Diagnose a connection

Open **Settings → Connection → Test connection**. The panel shows the extension ID, connector version and protocol. A missing host calls for registration with the displayed ID. If the Codex executable moved, register its new path with `--codex`. If the workspace cannot be verified, check sign-in and App Server compatibility. A model-list failure can be retried without reinstalling the connector.

Pagefolio 1.4.0 accepts protocol 1 and recognizes pre-protocol connectors 1.1.0 and 1.2.0. A matching protocol does not guarantee access to every Codex feature. The extension checks account scope and AI summary availability separately.

### Check for updates

Use **Settings → Updates → Check for updates** at any time. Automatic checks are off by default. If enabled, Pagefolio checks when you enable the setting and when you open the side panel or settings, at most once every 24 hours. A dot on the settings button links to the new version. Manual checks bypass the cache.

Pagefolio requests the latest public stable release from GitHub without sending reading data, chat details, credentials or local files. GitHub can see standard request metadata including your IP address. Pagefolio stores the check time, result and available ZIP digest locally, keeping the last known update if a check fails. Prereleases, tags alone and Actions artifacts do not trigger update prompts.

### Upgrade an unpacked installation

1. Download `Pagefolio-vX.Y.Z.zip` from the linked GitHub release. When GitHub provides the asset digest, select **Verify a local ZIP** to compare SHA-256 locally (32 MiB limit). A match confirms file integrity against GitHub’s record. It cannot independently authenticate the publisher. Never install a mismatched archive.
2. Back up `extension/` and `native/`, close the panel and replace the files in place. Keep the same extension path and ID.
3. Select **Reload** in `chrome://extensions`. Test the connection in Settings. To upgrade the native component, run the registration command from the new directory and reopen the panel. To roll back, restore both directories, register the previous connector if applicable and reload again.

Downloads and installation are manual. Upgrades retain Codex selections, caches, snapshots and exports. Legacy standalone-library material stays in place.

## How it works

1. **Read** — Capture the current webpage and browse a structured local overview.
2. **Summarize** — Use the sliders beside the summary to select a model and mode. With a default model selected, clicking **AI summary** sends the extracted text to that model in one step.
3. **Organize** — Select a Project and Chat, then save the webpage, its summary, or a selected excerpt.
4. **Revisit** — Open Sources to browse the selected chat's saved links and local snapshots, or open the chat in Codex.

**Sources → Linked** shows web attachments reported by Codex for the selected chat. Plain URLs in messages are excluded. **Local** collects imported links and snapshots with missing or unconfirmed associations. The first visit after upgrading reloads the source index and leaves the snapshot files intact. Non-web attachments remain separate. If registration of a saved source fails, Pagefolio retains the local copy and allows a retry.

## Local documents

The Documents tab is separate from web Sources. Select a destination and import a supported file (up to 50 MiB).

- **PDF:** Pagefolio prefers PDFKit when installed. Otherwise the [bundled PDF.js reader](extension/vendor/pdfjs/README.md) extracts text on your device. Install the 1.3.0 connector for the fallback. It reads up to 1,500 pages and 120,000 UTF-16 code units. The original PDF is stored with the extracted text. Image-only scanned PDFs require a separate OCR workflow; encrypted PDFs are not supported.
- **Images:** Extract text with the macOS Vision framework. Chinese and English OCR are supported on macOS 13 and later.
- **Subtitles:** Import SRT/VTT files or capture text tracks already loaded in an authorized browser tab. Pagefolio does not download remote subtitles, and some video players do not expose their captions as standard text tracks.

Imported materials can be previewed and summarized, and their originals remain accessible locally. Codex attachment presentation depends on the installed desktop version.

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

### Snapshot history and export

With the 1.3.0 connector, saving the same URL and body reuses the snapshot. Pagefolio checks the existing attachment and retries missing links. A changed body creates a separate snapshot. **Sources → Row menu (⋯) → Compare previous** shows the changes against the preceding saved version of that URL in the same group and chat. The preview compares the first 3,000 lines and displays up to 400 diff lines or 24,000 characters. It only compares saved captures.

For Obsidian, choose **Sources → Top menu (⋯) → Obsidian → Export chat sources**. Extract the ZIP into a new folder in your vault and open `Pagefolio.md`. Notes under `materials/` include title, source URL, capture time, favorite status and a Pagefolio tag in YAML frontmatter. The index links to those notes and lists other URLs. Use the standard Markdown ZIP to keep raw snapshots or a backup for restoration.

### Export and backup

Export a chat's web sources and snapshots as a Markdown ZIP. Chat and project backups can also preserve local documents, summaries, notes, and indexes, with a file manifest and SHA-256 integrity checks. Backups are limited to 100 MiB, and restoration merges into a selected destination without overwriting duplicate material IDs.

## Development

Pagefolio uses Manifest V3, JavaScript, Python, and native macOS frameworks.

```text
extension/   Chrome side panel, capture, cache, and settings
native/      Native messaging connector and document extraction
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

[GitHub Actions](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml) runs on pushes to `main`, pull requests, version tags, and manual runs. It checks JavaScript and Python syntax, compiles the macOS PDF/OCR helper, runs Chrome and native/media regression tests, and uploads an unsigned ZIP package with SHA-256 checksums and the source commit.

Windows and Linux run connector tests and Chrome tests against the extension source. macOS runs the same tests against the extracted ZIP. These tests simulate extension and native messaging APIs, including an unavailable connector. The workflow verifies the manifest version and entry files, then uploads the package only after all tests pass.

Download the CI artifact from a successful workflow run. The `-ci` archives are test builds, not signed or manually security-reviewed releases. To reproduce them from a clean checkout:

```sh
python3 -B scripts/package_ci.py --output dist/ci
```

Signed CRX release packaging remains local and requires a complete manual security scan with no findings and a matching source fingerprint. No signing key or Codex credentials are needed by CI. See [CHANGELOG.md](CHANGELOG.md) for the version history.

## Project status

Pagefolio supports desktop Chrome. Codex integration depends on the local App Server and may change as its interfaces evolve.

Pagefolio is an independent project and is not affiliated with OpenAI or Google.

## License

[Apache License 2.0](LICENSE)
