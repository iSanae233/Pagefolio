# Pagefolio

![Pagefolio 图标](extension/icons/128.png)

[English](README.md) · 简体中文

**让浏览器中的阅读资料，成为 Codex 工作空间中可持续使用的知识。**

Pagefolio 在 Windows、macOS 和 Linux 的 Chrome 侧栏中生成网页总览，支持按章节阅读、定位原文和复制本地摘要。还可以通过可选连接器使用 Codex，生成 AI 摘要并将资料保存到指定项目和聊天。

不需要 Pagefolio 专用的云端服务或独立订阅。网页与文档的本地提取不调用远程模型；AI 摘要使用当前 Codex 账号，遵循其模型可用性与使用额度。Pagefolio 将摘要、摘录和本地快照保存在你控制的文件夹中，并支持导出与恢复。

> Pagefolio 是独立项目，与 OpenAI 或 Google 无隶属关系。当前源码版本为 v1.4.0。

## 安装与升级

### 系统要求

浏览器扩展只需要 **Windows、macOS 或 Linux 上的 Google Chrome 116+**。阅读网页无需安装 Python 或登录 Codex。

| 功能 | Windows | macOS | Linux |
| --- | --- | --- | --- |
| 本地网页总览、定位原文和复制摘要 | 支持 | 支持 | 支持 |
| 设置和检查更新 | 支持 | 支持 | 支持 |
| Codex 集成、归档、字幕和备份 | 连接器（测试版） | 连接器 | 连接器（测试版） |
| PDF 文字提取 | PDF.js 与连接器 | PDFKit 或 PDF.js 与连接器 | PDF.js 与连接器 |
| 图片 OCR | — | 连接器与 Vision | — |

### 安装浏览器扩展

1. 获取项目源码，或从 [GitHub Releases](https://github.com/iSanae233/Pagefolio/releases/latest) 下载发布 ZIP并解压。在 Chrome 打开 `chrome://extensions`，开启开发者模式，选择「加载已解压的扩展程序」，指向 `extension/`。
2. 在普通网页点击 Pagefolio 工具栏图标，授予当前标签页读取权限。即使连接状态显示「连接不可用」，也可以使用本地网页总览。

### 可选的 Codex 连接器

首次安装自动打开「开始使用」，仅需本地阅读时可以跳过。在「设置 → 开始使用」复制已填入扩展 ID 的命令，在解压后的 Pagefolio 根目录执行，然后点击「检测连接」。

交互安装时，Windows 打开 `native/install.cmd`，macOS 打开 `native/install.command`，Linux 运行 `sh native/install.command`。也可直接用 Python 运行不带参数的 `native/register.py`。确认扩展 ID 和 Codex 路径后输入 y。升级时运行新版安装脚本，相同 ID 会复用有效的 Codex 路径，保留资料目录设置和原文件。回退时恢复旧扩展目录并重新注册旧连接器。

安装 Python 3.9+ 并登录兼容的 Codex。复制 Chrome 扩展卡片上的 ID，在项目根目录执行对应命令。请替换示例中的扩展 ID 和程序路径。

| 平台 | 注册命令 |
| --- | --- |
| Windows（PowerShell） | `py -3 -I native/register.py 你的扩展ID --codex "C:\path\to\codex.exe"` |
| Linux | `/usr/bin/python3 -I native/register.py 你的扩展ID --codex /absolute/path/to/codex` |
| macOS | `/usr/bin/python3 -I native/register.py 你的扩展ID` |

- **Windows 和 Linux（测试版）** 需要支持 `app-server --listen stdio://` 的本地 Codex。程序已在 PATH 中时可省略 `--codex`。Windows 请指定真正的 `codex.exe`，避免使用包管理器生成的 `.cmd`。Linux 的目录选择器需要 Python Tk，打开桌面链接需要 xdg-utils。
- **macOS** 默认使用 `/Applications/ChatGPT.app` 内置的 Codex。PDF 和 OCR 组件需要 Xcode Command Line Tools。
- 注册仅对当前用户和指定扩展 ID 生效。Windows 写入当前用户的 Chrome 注册表项，Linux 使用 Google Chrome 配置目录。程序路径改变后请重新注册。重新打开侧栏，在「设置 → 连接」核对版本。

不同 Codex 版本的接口可能有差异。读取聊天需要能验证账号和工作区，AI 摘要需要兼容的工作区路由，原生 Sources 需要附件接口。关联失败时保留本地快照。打开聊天需要系统已注册 `codex://`。CI 使用模拟账号，实际支持情况取决于本机 Codex 版本。

### 连接诊断

打开「设置 → 连接 → 检测连接」，可查看扩展 ID、连接器版本与通信协议。无法联系连接器时，请用页面显示的 ID 注册。Codex 程序移动后，用 `--codex` 指定新路径重新注册。如果工作区验证失败，检查登录状态和 App Server 版本。仅模型列表加载失败时，可以直接重试。

v1.4.0 支持协议 1，也兼容尚未声明协议的 v1.1.0 和 v1.2.0 连接器。账号范围及 AI 摘要可用性仍会单独检查。

### 检查更新

在「设置 → 更新」点击「检查更新」。也可以开启「自动检查更新」（默认关闭），开启时及之后打开侧栏或设置页时检查，每 24 小时最多自动请求一次。发现新版本后，侧栏设置按钮会出现圆点，点击即可查看发布说明。手动检查会跳过缓存。

检查只向 GitHub 请求本仓库最新公开正式版的信息，不发送阅读内容、Chat、账号凭据或本地文件。GitHub 可以看到常规网络请求信息，包括 IP 地址。检查时间、结果和可用的 ZIP 校验值保存在本机。检查失败时保留上次发现的版本。预发布版、单独的标签和 Actions 测试包都不会触发更新提示。

### 升级已解压的扩展

1. 从发布页下载 `Pagefolio-vX.Y.Z.zip`。若 GitHub 提供该发布包的 SHA-256，在「更新」中点击「校验本地 ZIP」选择下载文件（上限 32 MiB）。校验只确认文件与 GitHub 记录的发布包一致，不能独立证明发布者身份。校验不通过时请勿安装。
2. 备份现有的 `extension/` 和 `native/`，关闭侧栏，将新版文件解压到原路径。保留原扩展路径和 ID，避免卸载扩展。
3. 到 `chrome://extensions` 点击「重新加载」。在设置中检测连接。如需升级连接器，从新版目录重新运行注册命令，再打开侧栏。如果需要回退，恢复备份的两个目录，按需重新注册旧连接器并重新加载。

Pagefolio 不自动下载、解压或安装更新。CRX 能否直接安装取决于 Chrome 的安装策略。若扩展 ID 改变，请用实际 ID 重新注册。升级保留原有 Codex 选择、缓存、快照和导出文件，旧版独立资料库也会留在原处。

连接器通过标准输入输出通信，不需要常驻服务器。注册脚本安装本地 Host，编译可选 PDF/OCR 解析器，并按实际扩展 ID 限制来源。原始签名私钥不包含在发布包。

## 网页阅读与保存

- **阅读**：本地章节总览，支持全部展开、折叠、章节导航和在当前标签页定位原文。网页旁的箭头重新抓取已加载正文。页面切换时清除过期总览。
- **AI 摘要**：点击摘要旁的调节图标可选模型和语言。已有默认模型时，点击「AI 摘要」会把提取的正文交给该模型。支持快速、深入、技术、学习和自定义五种模式。摘要语言可独立于界面语言设置。生成摘要会使用 Codex 额度，输入超限时明确提示。AI 摘要使用临时 Codex 会话，限制到已验证的 ChatGPT 工作区；无法验证账号路由的 Codex 版本仍可使用本地摘要和资料管理。
- **摘要缓存**：按账号、模型、网页 URL、正文哈希、语言和摘要模式缓存结果，重新生成会更新对应结果。Sources 缓存区分账号和 Chat，有刷新时间、手动更新和过期刷新。持久缓存上限为 50 MiB，关闭或清除缓存可在 Settings 操作。
- **保存**：先选择 Project 和 Chat，将网页和当前摘要关联至选中的聊天。摘要、摘录及本地快照保存在所选资料目录，失败时保留本地副本并提供重试。网页定位保留路由与片段。
- **Sources**：「已关联」只列出所选聊天中 Codex 附件接口返回的网页来源，不收集普通消息里的网址。「本地」列出未关联或关联状态待确认的快照和导入链接。更新后首次打开会重新读取来源索引，不改动快照文件。支持搜索、类型筛选、排序、收藏、备注、同一网页的历史快照、查看摘要或摘录、移除本插件创建的关联。移除关联保留本地快照。非网页附件不混入 Sources。

## 本地资料

选择 Project 和 Chat 后，在「本地资料」导入 PDF、图片、SRT 或 VTT 文件。文件大小上限 50 MiB。

- PDF：优先通过 PDFKit 提取文字。没有本地解析器时，配合 v1.3.0 连接器使用[内置 PDF.js](extension/vendor/pdfjs/README.md)，在本机提取最多 1,500 页、120,000 个 UTF-16 代码单元的文字，保留原文件和页码。可在侧栏跳转提取页面。提供原始 HTTP(S) PDF 链接时，页码按钮在当前标签页打开对应页。扫描版 PDF 可先导出图片再使用 OCR；加密 PDF 暂不解析。
- 图片：使用本机 Vision OCR（macOS 13+ 中英文，旧系统英文）。文件内容仅在本机提取。
- 字幕：导入本地 SRT/VTT，或点击「读取已加载字幕」获取授权标签页中已加载的 HTML 视频文字轨。不会自动抓取远程字幕。某些视频平台的自定义字幕不提供浏览器文字轨，可手动导入。
- 可预览提取内容、生成 AI 摘要、打开原文件。Codex 连接尝试登记本地资料关联，失败时保留本地文件，可重试。实际 Codex 界面展示方式取决于桌面版本。

## 快照历史与导出

使用 v1.3.0 连接器时，重复保存相同网址和正文会复用快照，已关联的资料不重复添加，关联缺失时重试。正文变化会生成新快照。在「Sources → 来源行的 ⋯ → 对比上一版」查看当前分组中同一网址相邻两次保存的正文差异。对比前 3,000 行，预览最多 400 行或 24,000 个字符。仅比较已保存快照，不会后台抓取网页。

选择「Sources → 顶部 ⋯ → Obsidian → 导出此聊天」，解压到笔记库内的新目录，打开 `Pagefolio.md`。索引使用双链指向 `materials/` 中的笔记，并列出其他网址。每篇笔记的 YAML 属性包含标题、来源、保存时间、收藏状态和标签。需要原始快照时请选择默认 Markdown ZIP，恢复资料请用备份。

## 导出、导入与存储

「导出此聊天」导出网页来源及快照的 Markdown ZIP。「备份聊天」与「备份项目」包括本地文档、索引、原始快照、摘要和备注。备份有文件清单和 SHA-256 校验，单个备份上限 100 MiB。项目备份从该项目中可读取的聊天收集资料，读取失败会提示失败。

导入备份时选择目标 Project 和 Chat，再确认合并。重复 ID 不覆盖，网页和文档资料保留本地副本；恢复其他机器的 Markdown 快照时，正文采用可安全呈现的原始文本形式，保留原内容，避免把外部文件中的格式误当页面生成的可信标记。导入后的关联状态需要重新确认。

默认资料路径：

- `~/Documents/Pagefolio Sources`
- `~/Documents/Pagefolio Exports`

Settings > Data 支持选择新的存储父目录。旧资料原位保留，迁移使用备份及导入。解除扩展安装时，可保留上述目录。

## 开发与验证

```sh
npm ci
npm test
```

使用已安装的 Google Chrome；可设置 `CHROME_BINARY` 指定 Chrome。测试使用合成网页、独立临时浏览器和临时资料，不写入真实聊天。媒体测试需设置 `PAGEFOLIO_EXTRACTOR` 指向编译后的本地解析器，并可用 `PAGEFOLIO_OCR_FIXTURE` 指定合成图片。

[GitHub Actions](https://github.com/iSanae233/Pagefolio/actions/workflows/ci.yml) 在 main 推送、Pull Request、版本标签和手动触发时执行语法检查、Chrome 回归、PDF/OCR 编译及 Python 测试。检查通过后自动上传带 SHA-256 校验与源码提交信息的 ZIP 测试包。

Windows 和 Linux 测试连接器，并使用扩展源码运行 Chrome 回归测试，macOS 使用 ZIP 解压后的扩展文件运行相同测试。测试模拟扩展及本地通信接口，覆盖连接器缺失的情况。工作流会核对清单版本、入口文件和图标，全部测试通过后才上传构建产物。

可从 Actions 成功运行记录下载 `-ci` 包，也可在干净的 Git 工作区执行：

```sh
python3 -B scripts/package_ci.py --output dist/ci
```

CI 包未签名，也不代表通过了人工发起的 Codex Security 扫描。正式 CRX 发布脚本仍要求完整的手动安全扫描、零发现及匹配的源码指纹。签名私钥和 Codex 凭据无需上传到 GitHub。

## 许可证

[Apache License 2.0](LICENSE)
