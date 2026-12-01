# Pagefolio

在 Chrome 侧栏查看当前网页的总览，并把可读正文归档到某个本机 Codex 聊天的 Sources。

## 安装

适用于 macOS、Chrome 116 或更新版本，以及安装在 `/Applications/ChatGPT.app` 的 ChatGPT 桌面应用。机器上还需要 `/usr/bin/python3` 3.9 或更新版本。

1. 打开 Chrome 的 `chrome://extensions`，启用「开发者模式」，点「加载已解压的扩展程序」，选择 `/Users/sanae/Documents/Dev/Pagefolio/extension`。
2. 复制 Chrome 显示的 Pagefolio 扩展程序 **ID**，将下面的 `你的扩展ID` 换成复制的值，再在终端运行。

   ```sh
   /usr/bin/python3 -I /Users/sanae/Documents/Dev/Pagefolio/native/register.py 你的扩展ID
   ```

3. 打开普通网页并点 Chrome 工具栏上的 Pagefolio 图标。切换到尚未授权的网页后，点该图标授予当前标签页读取权限。

已经加载过此目录时，在 `chrome://extensions` 的 Pagefolio 卡片上点击「重新加载」即可应用代码更新。卡片显示的版本应为 0.12.2。升级时请重新运行第 2 步更新本地连接器。

注册会将连接器安装到 `~/Library/Application Support/Pagefolio/host.py`，并写入当前用户的 Chrome Native Messaging 配置。它按扩展 ID 限制调用来源，通过标准输入输出通信，无需启动常驻服务。如果重新加载了不同路径下的扩展或 Chrome 分配了新 ID，请重做第 2 步。

## 用法

- **界面语言**点侧栏右上角的齿轮打开设置，选择简体中文或 English。也可以从 Chrome 的扩展程序选项打开。新生成的 AI 摘要使用所选语言。页面原文、聊天名和本地摘录保留原有语言。

- **网页总览**默认展示本地摘要和可折叠的章节树。需要 AI 摘要时，展开「AI 摘要」，选择本机 Codex 当前提供的文本模型，再点击「生成摘要」。这一步将提取出的标题和正文交给所选模型，并使用 Codex 额度。输入截断时会在侧栏标明。可以复制当前摘要，或将它保存到所选 Project 的 Chat。AI 摘要可用同一模型重新生成，重新保存同页会更新摘要。
- **保存**先选 Project，再选聊天。选定后，顶部显示当前目标，可用「更改」重新选择。保存网页或摘要时，以当前显示的摘要为准。新保存的网页快照保留正文中的 HTTP(S) 链接和可用的章节锚点。网页快照包含正文和总览，保存在 `~/Documents/Pagefolio Sources/<聊天 ID>/`，同时由 Codex App Server 把网页链接和本地快照引用关联到该聊天。快照按链接和内容去重。关联失败时会明确提示，重新保存可重试。Codex 桌面界面是否显示自定义来源，取决于桌面版本。
- **摘录与定位**在当前网页选中文本，再点选区旁的「摘录到 Pagefolio」或侧栏的「摘录选中文字」。添加可选备注后保存到当前所选聊天。总览中的定位按钮会在当前网页滚动到原文。摘录来自另一页时，点击该摘录会复用当前标签页。网页仍可定位时会高亮对应位置。
- **查看和引用**Sources 显示网页、摘要或摘录类型。展开「查看已保存摘要」或「查看摘录」，可查看、复制、打开本地快照，或复制 Codex 引用。将引用粘贴到目标聊天并补上问题，Codex 就能通过该路径读取快照，读取仍受聊天本身的权限约束。
- **Sources**只读取所选聊天的已登记网页附件、该聊天中由用户提供的网页来源和手动保存的 Pagefolio 快照，合并重复网址。助手回复、普通搜索结果和浏览日志不会加入。普通网页链接在新标签页打开，摘录标题在当前标签页定位原文。点「在 Codex 中打开」跳到该聊天。Sources 按聊天缓存在当前 Chrome 会话中。点来源区的刷新按钮可重新读取聊天资料。可按标题、域名和类型筛选。快照标记已关联、仅本地或待确认，点「重新关联」可补建聊天关联。网页卡片旁的箭头只重新抓取当前标签页的正文。

- **导出聊天资料**在 Sources 点「导出此聊天」。ZIP 保存在 `~/Documents/Pagefolio Exports/`；解压后打开 `README.md` 查看索引。包里包含该聊天全部可读的本地快照、Markdown 摘要与摘录、备注，以及侧栏已读取的其他链接。导出不受当前搜索筛选影响。旧快照保留原存储内容，新保存的网页支持正文链接。

只读取点击授权的 HTTP(S) 网页中已经加载的顶层正文。保存链接保留路径、查询参数与片段，以便打开正确位置。表单、隐藏元素和 iframe 会被跳过。PDF、图片文字、视频字幕和未加载的页面部分目前没有专门的提取支持。正文超过上限时，侧栏和快照都会标明。

## 卸载

在 `chrome://extensions` 移除扩展，并移除 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/local.pagefolio.codex.json` 与 `~/Library/Application Support/Pagefolio/host.py`。已保存的资料可以直接从 `~/Documents/Pagefolio Sources` 备份或管理。
