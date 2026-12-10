# dsh-note-to-learn

[English](README.en.md) · [Loop Transformer 图解演示：我让大肥鱼成为了讲解师。](https://www.bilibili.com/video/BV1tN1izyEJy/) · [35 秒网页和 PDF 摘录演示](https://www.bilibili.com/video/BV1eoyhz6EUp/)

在 DeepSeek Harness 的右侧栏读资料、手写和整理笔记。把网页、PDF 或纸面选区放进当前 DSH 对话，选中有用的回答再放回纸面。

![网页文字右键加入对话草稿](docs/images/capture-web.jpg)

## 在 Windows 安装

### 连接 PadNote 平板

Windows x64 的 [PadNote 实验版插件](https://github.com/shiyan688/padnote/releases/tag/v0.18.0-beta.47)支持在 DSH 内扫码配对。可以批准这台平板直接向当前会话发实验，完成后在原笔记查看结论和图。[使用说明](docs/padnote.md)

### 从 GitHub 安装 v0.1.11

插件面向官方 DSH Desktop 0.2.2 候选版本。先启动一次 Desktop 初始化配置，再在插件管理中添加下载的安装包。[下载 v0.1.11 安装包](https://github.com/shiyan688/dsh-note-to-learn/releases/download/v0.1.11/dsh-note-to-learn-0.1.11.tgz)

如果已通过 Desktop 注册 `dsh` 命令，也可以完全退出 Desktop，在安装包所在目录用 PowerShell 安装。

```powershell
dsh plugin --profile desktop add '.\dsh-note-to-learn-0.1.11.tgz'
```

### 通过 npm 安装

在插件管理中选择官方 npm 注册表，搜索 `dsh-note-to-learn`。以下命令安装 npm 当前标为 `latest` 的版本。[查看 npm 版本](https://www.npmjs.com/package/dsh-note-to-learn)

```powershell
dsh plugin --profile desktop add dsh-note-to-learn@latest
```

重新打开 Desktop，进入一个有工作区的会话，点击左侧上方的 **学习笔记**。当前对话继续显示，笔记在右侧打开。

在学习笔记 **页面操作（···）** 中的 **语言 / Language** 下拉框选择 **简体中文** 或 **English**。菜单、对话框和新生成的追问建议会使用所选语言。已有笔记正文与标题保留原文。

## 阅读、提问和摘录

笔记和 DSH 原生 PDF 的工具栏都有 **进入专注模式**。点击后，主区显示当前资料，底部保留同一会话的 DSH 输入框、草稿和引用。阅读时新提的问题会在输入框上方显示本次回答，可以收起、追问或写入笔记。PDF 的回答保存到配套阅读笔记，批注带有返回原页的来源。点击 **退出专注模式** 回到对话和侧栏。

![专注模式实机截图。Loop Transformer 笔记选中了第二轮，图中四个和两两配对，底部保留 DSH 输入框。](docs/images/focus-reading.jpg)

打开笔记时默认进入阅读模式。可以选中文字、套索选图、提问或使用图示。需要亲自修改时，点击标题旁的 **编辑**，改完点 **完成**。Agent 可以在阅读模式下写回笔记。

用底栏的 **上一页 / 下一页** 按笔记本目录顺序翻页。窄侧栏用箭头显示这两个按钮，悬停可看目标页名。

- 在 DSH 侧栏浏览器或 PDF 预览中选中文字并右键。选择添加到对话或保存到笔记。右键也可以开始区域截图。
- 摘录文字或截图直接进入 DSH 原生草稿，草稿可以编辑和移除材料。点击 DSH 的发送按钮后由当前模型处理。图像分析需要支持图像输入的模型。
- 在纸面上选中文字、图片或套索圈选笔迹，再选 **问 AI**。草稿会带上对应的笔记页，单块文字选区还会标出内容块。输入框会按选区类型给出一条本地生成的灰色问题建议。按 Tab 接受，按 Esc 或直接输入可忽略。接受建议只修改草稿。
- 在 DSH 回答中选中段落、公式或图片并右键保存。打开目标笔记页并点 **编辑**，再点击纸面放置，或选择追加到页面。比较表、分步推导和待办清单会整理为可编辑内容，并保留可展开的摘录原文。
- 从 **页面操作（···）** 可以导入本地 PDF 或 Markdown。在线 PDF 需要站点允许直接读取，站点限制时可先下载再导入。PDF 页面按原页码导入并可在上面写批注。

## 本地笔记

**平板联动（可选）**。在 **页面操作 → 连接 PadNote** 为当前会话开启接收。Windows x64 的实验版插件可直接为平板配对。你可以让任务进入草稿，或批准这台设备直接发起实验。DSH 按工作区的原有设置处理工具权限。文字和 PNG 按原任务返回。[对接说明](docs/padnote.md)

普通单栏笔记随侧栏宽度重新换行。目录、套索、选区提问和编辑共用一行工具栏，翻页和适宽在页脚。长公式可以在公式内横向滚动，PDF 和手写页按原纸面坐标缩放。

Agent 使用 `note_read` 的 `preview: true` 可以按当前阅读栏宽检查公式和图。结果里的 `viewportWidth` 是阅读栏宽，`renderedWidth` 是渲染图的宽度。`viewportSource` 表明宽度取自当前笔记、同一会话上次打开的笔记、侧栏或 420 像素的默认值。预览使用 DSH 的公式字号。

在普通富文本块中输入或粘贴 `$...$` 行内公式、`$$...$$` 独立公式，即可直接显示。单击公式可以修改 LaTeX。

点击纸面工具栏的 **附件** 插入本地图片或文件。也可以把图片文件拖到纸面的指定位置，或在普通文字块里粘贴剪贴板里的图片。网页和 PDF 的区域截图可以直接存为图片块。

在编辑模式下，从 **页面操作 → 插入两张卡片** 添加概率练习。切换不放回和独立抽取，比较四种结果的概率，记下总结与疑问。阅读模式下切换抽样规则仅用于比较。**加入 DSH 草稿** 会把当前练习状态和你的疑问放进可编辑草稿。

**页面操作**里还可以插入可点击流程图、科研图和交互条形图。流程图可以分支、汇合或回到前一步，点节点查看解释和后续关系。科研图支持同一坐标系里的多曲线、散点和误差棒，选择数据系列后可以移动滑块读数。用 **编辑 Markdown** 修改 `note-figure` 代码块里的数据。Markdown 导出保留数据，Agent 预览和 PDF 导出显示默认状态。

逐步讲解会在每一步标题下画出该步的示意图，点标题可选中步骤，展开「说明」可读补充文字。Agent 可以在每一步写入 `visual.groups`。例如 `{"operator":"+","groups":[{"from":["12","14"],"to":"26"}]}` 会把两个加数连到它们的和。旧笔记会根据原有步骤名称画出相邻步骤的关系。

笔记本、分区、子页、页面链接、标签、全文搜索、页面历史、回收站和备份。纸面支持自由排布、富文本、表格、清单、附件、压感笔、荧光、橡皮、形状和撤销重做。图像 OCR 由本机识别简体中文或英语，结果可检索和修改。PDF 导出保留视觉布局，Markdown 和 JSON 备份保留可编辑内容。带素材的 Markdown 导出为 ZIP，里面包含正文和附件。

数据保存在 `$DSH_HOME/storages/dsh-note-to-learn`，按会话工作目录归档。同一工作目录里的会话共享笔记。恢复备份会替换当前工作区的笔记，备份文件包含正文、附件和回收站内容，页面历史留在本机数据目录。云同步、多人协作和录音转写留作后续版本。

DSH Agent 可以用 `note_list` 浏览目录和回收站，用 `note_search` 和 `note_read` 查找并读取笔记。`note_create` 和 `note_edit` 的参数包含公式、节点连线图、科研图和条形图示例，Agent 可以把图与对应的正文混排。`note_figure` 可用图的数据追加或替换独立图块，写入后返回预览和诊断。`note_manage` 支持新建、重命名、移动、复制和恢复笔记。替换内容块时使用 `note_read` 返回的最新 `blockVersion`。预览会提示适合配图的流程或趋势章节。

插件为 Markdown 统一正文、标题、引用、公式、表格和交互图的排版。整列顺排页按内容实测高度展开。会话在 DSH Desktop 或网页客户端打开时，`note_create` 和 `note_edit` 保存后会返回该修订的第一段渲染图及全页诊断。诊断会标明 LaTeX 编译失败、未闭合定界符、无效图示和内容溢出的位置。Agent 可以用 `note_read({ pageId, preview: true, previewPart: 2 })` 查看后续段落，用 `note_edit` 修正，再检查新修订的图。支持图片输入的模型可以看图，文字模型仍可读取诊断。

## 开发

```powershell
npm ci
npm test
npm pack
```

设置 `DSH_NOTE_TEST_BROWSER` 为本机 Chrome 或 Edge 的可执行文件路径后运行 `npm test`，可验证两种缩放下的真实高度和截图回传。将 `DSH_NOTE_TEST_RUNTIME` 指向安装了官方 DSH `0.2.3-alpha.2` 的独立 npm 目录，可同时运行实际工具注册表的卸载重装测试。

浏览器入口由 esbuild 构建。前端通过 DSH 认证连接读写笔记，PDF.js 资源和 OCR 语言数据随依赖分发。项目遵循 MIT。PDF.js、Tesseract 及其他依赖由各自的分发包提供许可。

修改前端后运行 `npm run build`，并随源码提交重新生成的 `dist/client.js`。从 GitHub 源码安装的插件市场会直接使用这个文件。
