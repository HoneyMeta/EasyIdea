<div align="center">

<img src="docs/images/readme/banner-zh.gif" alt="EasyIdea：学术研究全流程 AI 工作台" width="100%" />

<h3>从一个模糊的研究方向，做到投出去的论文和组会上讲的 PPT</h3>

<p>一个课题就是你电脑上的一个文件夹。AI 助手在里面读写文件、运行代码，每做完一项任务自动存一个版本，随时可以退回。<br/>Windows · macOS · AGPL-3.0 开源</p>

[![Stars](https://img.shields.io/github/stars/HoneyMeta/EasyIdea?style=flat-square&logo=github&color=yellow)](https://github.com/HoneyMeta/EasyIdea/stargazers)
[![Release](https://img.shields.io/badge/release-2.0.48-blue?style=flat-square)](#-更新日志)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-0ca56b?style=flat-square)](#-下载安装)
[![Download](https://img.shields.io/badge/download-installers-0ca56b?style=flat-square)](https://www.honeymeta.com/easyidea/#download)
[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square)](LICENSE)

**简体中文** · [English](README.en.md)

[官网](https://www.honeymeta.com/easyidea/) · [下载](#-下载安装) · [快速上手](docs/USER_QUICK_START_GUIDE.md) · [使用手册](docs/USER_COMPLETE_GUIDE.md) · [GitHub](https://github.com/HoneyMeta/EasyIdea)

</div>

> [!TIP]
> **2.0.48 已发布（2026-12-31）。** 按 Ctrl+Alt+Q（macOS 上是 ⌃⌥Q）框选屏幕，就能把图交给 AI 提问，也能一键把公式转成 LaTeX；我的笔记里新增思维导图；翻译和总结论文用的 token 少了很多。[下载](#-下载安装) · [更新日志](#-更新日志)

EasyIdea 是给研究生和科研人员用的桌面应用，有 Windows 版和 macOS 版。在里面新建一个课题，就是在你电脑上建一个文件夹：代码、LaTeX 或 Word 稿件、参考文献 PDF、图表和幻灯片都存在这里。灵感、编程、写作、文献、图表、汇报几个模块打开的是同一个文件夹。每个模块右侧有一个 AI 助手，它知道你在这个模块里做什么，可以直接改文件、运行命令。

模型可以用你自己的 API Key（OpenAI、Anthropic、Google Gemini、DeepSeek、本地的 Ollama，或任何 OpenAI 兼容接口），也可以注册 EasyIdea 账号，直接用我们提供的模型服务。不注册也能用自己的 Key 使用 AI 功能；需要账号的是期刊库、云端 PDF 解析、选题广场这些由服务器提供的功能，见[隐私与数据](#-隐私与数据)。

<p align="center">
  <img src="docs/images/readme/architecture-zh.webp" alt="EasyIdea 怎么工作：项目文件夹在中间，周围是各个模块，下面是基于 OpenCode 的 AI 智能体和模型服务" width="100%" />
</p>

## 🎯 能帮你做成什么

### 只有一个大概方向，需要定题、找文献

把方向写成思维导图的根节点，选中节点后让 AI 往下展开研究方向、发散思路、比较两个方案，或者一次给出三个候选方向。定下来的那条分支可以标成“主支路”，后面生成代码、论文和 PPT 时，AI 会优先参考它。

找文献时，EasyIdea 同时查 OpenAlex、Semantic Scholar、arXiv、Crossref、Europe PMC、DBLP 等公开学术库，合并结果；有开放获取 PDF 的可以直接下载进文献库。文献可以打 0 到 10 分的重要性，导出 BibTeX。登录账号后，还可以从选题广场下载官方整理的选题导图，或者让 AI 读你的稿件推荐投稿期刊。

<p align="center"><img src="docs/images/readme/idea.png" alt="一秒灵感：示例课题的思维导图，右侧是 AI 生成模式" width="100%" /></p>

### 要复现一篇论文的代码、跑实验

把论文 PDF 导入文献库，AI 读过全文后，可以回答方法细节和实验设置的问题。在一秒编程里，AI 助手读你的工程、写代码、运行脚本，看到报错再改。任务大的时候，它会派出几个子 Agent 并行做，在 Agent 地图里能看到每个子 Agent 在干什么，点“停止”会全部停下。

每次运行都记进“实验记录”：命令、参数、Git 提交号、退出码，以及写在 `results/*.json` 或 `metrics.json` 里的指标，几次运行可以并排对比。显卡在服务器上的话，可以通过 SSH 把服务器上的目录加成远程工作区。

<p align="center"><img src="docs/images/readme/ai.png" alt="一秒编程：AI 助手在示例课题的基线代码旁回答问题" width="100%" /></p>

### 用 LaTeX 或 Word 写论文，AI 改过的地方要一处处过目

LaTeX 稿件左边编辑，右边看编译出的 PDF，可以套 IEEE、ACM 等模板；没装 TeX 的话，设置里可以一键安装并配置。在 PDF 上加批注，AI 按批注一条条改稿。

Word 稿件用内置的 .docx 编辑器打开，版式和 Microsoft Word 一致。AI 的修改以修订（删除线加新文字）写进文档，你逐条接受或拒绝。写作时可以“问文献库”：AI 只根据文献库里的原文回答，每句话标出处。AI 每做完一项任务会自动存一个版本（Git 提交），改坏了可以看差异，退回到任意一个版本。

<p align="center"><img src="docs/images/readme/writing.png" alt="一秒写作：LaTeX 稿件和右侧的 PDF 预览" width="100%" /></p>

### 投稿前自查、模拟审稿、回复审稿意见

这几件事在一秒写作的 AI 助手里点一下就开始：

- **投稿前自查**：用随附的 [geng-skills](https://github.com/HoneyMeta/geng-skills) 脚本把稿件里的数字和图片抽出来检查（末位数字分布、Benford 定律、GRIM、重复的数据行、重复或复用的图片），再核对引用和 DOI，生成一份 PDF 问题清单。它只标出需要你复核的地方，不下结论，也不改原文。
- **模拟审稿**：先问你投哪本期刊，再以这本期刊审稿人的眼光读完全文，写出主要和次要问题、可能的拒稿理由、还缺哪些实验和基线，并对照你的文献库核对稿件里引用的说法。
- **回复审稿意见**：把审稿意见（直接粘贴，或 txt、docx、pdf 文件）拆成编号条目，逐条起草回复。对稿件的修改先给你看，你同意了才写进去。最后导出回复信（.docx、.tex 或 .md）。
- **学位论文格式检查**：按通用规则或你们学校的格式要求，检查标题层级、图表题注、参考文献（GB/T 7714）、页边距和字号。

### 组会前，把课题整理成一份 PPT

一秒报告可以把灵感导图、论文、代码和图表里的内容汇总成一份幻灯片，也可以拿一篇参考文献做文献汇报。幻灯片上的元素可以直接拖动、改字，加批注让 AI 改，最后导出 PPTX 或 PDF。

首页列出所有课题的状态、进度和待办。点“本周进展”，科研 Claw 会把最近 7 天的存档、待办和实验记录整理成周报，只写记录里有的内容。

<p align="center"><img src="docs/images/readme/home.png" alt="首页：示例课题的进度和待办" width="100%" /></p>

### 看到不懂的图、公式、表格，截下来直接问

> 这一节和下一节的功能源码里已经有了，会随下一个安装包发布；想先用可以[从源码运行](#-从源码构建)。

在任何软件里按 Ctrl+Alt+Q（macOS 上是 ⌃⌥Q）截图，框好区域后可以复制、保存，或者点“问 AI”，图会直接放进 AI 助手的输入框。输入框上方有几个现成的问题，点一下就发出去：解释这张图、公式转 LaTeX、提取表格、提取文字、翻译。也可以自己写问题。各模块的 AI 助手和科研 Claw 的输入框旁边都有截图按钮。

<p align="center"><img src="docs/images/readme/screenshot-ask.png" alt="截图提问：输入框里放好了截下来的图，上方是公式转 LaTeX、提取表格等快捷问题" width="100%" /></p>

### 平时问过 AI 的问题，自动记成一张思维导图

“我的笔记”里有一张日常思维导图。你在输入框里向 AI 提的问题会归到合适的主题下面，回答末尾有一行小字告诉你记到了哪里，点一下就能跳过去。时间长了，能看出自己最近在琢磨什么、哪一块问得最多。导图可以自己改，你改过的节点 AI 不会再动；想大整理时点“重新整理”，不满意可以撤销。不想记可以在笔记里关掉。

<p align="center"><img src="docs/images/readme/daily-map.png" alt="日常思维导图：平时问过的问题按主题归好" width="100%" /></p>

### 不开主窗口也能用：科研 Claw

按 Alt+O（macOS 上是 Option+O）随时叫出科研 Claw 对话窗，它可以新建课题、查文献，接着推进导图、图表、代码和写作。配好飞书或钉钉机器人后，人不在电脑前也能发消息让它干活，见[飞书](docs/RESEARCHCLAW_FEISHU_REMOTE.md)和[钉钉](docs/RESEARCHCLAW_DINGTALK_REMOTE.md)的配置说明。

## 📥 下载安装

| 系统 | 安装包（2.0.48） |
|---|---|
| Windows（x64） | [EasyIdea-2.0.48-x64-setup.exe](https://releases.honeymeta.com/EasyIdea-2.0.48-x64-setup.exe) |
| macOS（Apple 芯片） | [EasyIdea-2.0.48-arm64.dmg](https://releases.honeymeta.com/EasyIdea-2.0.48-arm64.dmg) |
| macOS（Intel） | [EasyIdea-2.0.48-intel.dmg](https://releases.honeymeta.com/EasyIdea-2.0.48-intel.dmg) |

[官网](https://www.honeymeta.com/easyidea/#download)上也能下载。第一次打开时，可以注册 EasyIdea 账号直接开始，也可以填自己的 API Key（[免费 / 试用 API Key 获取指南](docs/FREE_API_KEY_GUIDE.md)）。有新版本时应用里会提示更新。

## 🔧 从源码构建

需要：

- Node.js 22 或更高（`package.json` 的 `engines`）；
- pnpm 10.27.0，即 `packageManager` 固定的版本（`corepack enable` 会装好）；
- Git；Windows 或 macOS。

```bash
git clone https://github.com/HoneyMeta/EasyIdea.git
cd EasyIdea
pnpm install          # 同时下载 Electron，并装好 git pre-commit 钩子（prek）
pnpm dev              # 以开发模式启动
```

`pnpm dev` 会先把两样东西下载到工作区：

- **draw.io**（`scripts/ensure-drawio-assets.mjs`）：draw.io v29.7.8 的 `draw.war`，解压到 `src/renderer/public/drawio`。依次尝试 `EASYIDEA_DRAWIO_WAR_URL`（你自己的镜像，设置了才用）、两个 GitHub 下载代理和 GitHub 本身，SHA-256 与 GitHub 公布的一致才保留。一个来源在 `EASYIDEA_DRAWIO_TIMEOUT_MS`（默认 30000 毫秒）内没有数据，就换下一个。
- **ripgrep**（`scripts/prepare-ripgrep.js`），开发时可选，同样校验 SHA-256。

在 Windows 上，离线校验 DOCX 需要内置 Python 旁边有 **lxml**。安装包里已经带了；用 `pnpm dev` 时先运行一次 `node scripts/ensure-lxml-windows.mjs x64`，它把固定版本的 wheel 放进 `build/mineru-runtime/python-packages`，`pnpm dev` 会用上。

提交 pull request 前请运行：

```bash
pnpm typecheck
pnpm test:main
pnpm test:renderer
pnpm lint             # oxlint、ESLint、类型检查、i18n 检查、Biome 格式检查
```

### 打包

```bash
pnpm build:win        # Windows x64 和 arm64；只要 x64 用 build:win:x64
pnpm build:mac        # macOS arm64 和 x64；只要 Apple 芯片用 build:mac:arm64
```

打包会先做类型检查，再运行 `electron-vite build` 和 electron-builder。`scripts/` 里的 electron-builder 钩子会下载安装包要带的东西：

- 独立的 Python 运行时（`scripts/prepare-python-runtime.js`，镜像用 `EASYIDEA_PYTHON_STANDALONE_MIRROR_BASE`）和 ripgrep（`EASYIDEA_RIPGREP_MIRROR_BASE`）；
- Windows 上离线校验 DOCX 用的 **lxml**（`scripts/ensure-lxml-windows.mjs`，由 `before-pack.js` 调用）：对应内置 CPython 3.13 的固定版本 wheel，校验 SHA-256。来源依次是 `EASYIDEA_PYPI_FILES_BASE`（`https://files.pythonhosted.org/packages` 的镜像）、阿里云 PyPI 镜像、PyPI；`EASYIDEA_LXML_TIMEOUT_MS` 设置空闲超时。也可以手动运行 `node scripts/ensure-lxml-windows.mjs x64`。

签名不是必需的：

- **Windows**：设置了 `WIN_SIGN` 才签名（`scripts/win-sign.js`，用硬件令牌里的证书调用 signtool：`EASYIDEA_CERT_PATH`、`EASYIDEA_CERT_CSP`、`EASYIDEA_CERT_KEY`）。不设置就得到未签名的安装包。
- **macOS**：Developer ID 签名由 electron-builder 完成（`CSC_NAME`，或 `CSC_LINK` + `CSC_KEY_PASSWORD`）；公证由 `scripts/notarize.js` 完成，凭据用 `APPLE_KEYCHAIN_PROFILE`，或 `APPLE_API_KEY` + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER`，或 `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`。没有凭据就跳过公证。`pnpm check:mac:release` 会检查这些设置，见 [docs/MAC_PACKAGING.md](docs/MAC_PACKAGING.md)。

`.env.example` 列出了可选设置，复制成 `.env` 使用。不要提交真实的密钥。

开发版默认连接公开的 EasyIdea 接口；要连别的服务器，设置 `RENDERER_VITE_API_BASE_URL`。应用从 `https://releases.honeymeta.com` 下载更新；发布自己的构建时，请改掉 `electron-builder.yml` 里的 `publish.url`。

## 🔒 隐私与数据

- 课题就是本地文件夹。文件和 Git 历史都留在你的电脑上，不会传到 EasyIdea 的服务器。
- 用云端模型时，对话内容（包括 AI 读取的文件内容）会发给你选的模型服务商。用本地的 Ollama 等模型，对话不离开你的电脑。
- 文献检索会把检索词发给 OpenAlex、Semantic Scholar、arXiv、Crossref 等公开学术接口。
- 云端 PDF 解析每次先问你。同意后，PDF 上传到 EasyIdea 服务器，用 PaddleOCR 识别正文、公式、表格和图片，结果存回你的电脑；单个文件不超过 50 MB。不同意就不上传，照样可以读原文。
- 账号和用量记录保存在 EasyIdea 服务器上。应用里的隐私政策有完整说明。

### 哪些功能依赖 EasyIdea 服务器

本仓库是桌面应用的源代码。**EasyIdea 的账号服务器不开源，也不在本仓库里。** 下面这些功能会调用它：

- 登录、注册、找回密码和个人资料；
- 默认的 **EasyIdea** 模型服务，以及它的额度、套餐、试用和天卡；
- 参考文献的云端 OCR / PDF 解析；
- 期刊检索和期刊推荐；
- 选题广场、好友和通知、推荐和邀请码；
- 企业版（成员、授权、统一管理的模型）。

其余功能都在你的电脑上运行，或者直接连接你自己配置的服务。

## 📄 许可证与致谢

EasyIdea 是自由软件，采用 **GNU Affero 通用公共许可证第 3 版**，仅此版本（`AGPL-3.0-only`），全文见 [LICENSE](LICENSE)。AGPL 第 13 条要求：如果你修改了 EasyIdea，并通过网络让别人使用修改后的版本，就要按同一许可证向这些用户提供你那个版本的源代码。

部分内容有自己的许可证（MIT、Apache-2.0、SIL OFL 等），列在 [NOTICE](NOTICE)、[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 [resources/builtin-skills/THIRD_PARTY_NOTICES.md](resources/builtin-skills/THIRD_PARTY_NOTICES.md) 里。

**Cherry Studio。** EasyIdea 最初是 [Cherry Studio](https://github.com/CherryHQ/cherry-studio) v1.7.18 的分支（© CherryHQ 及 Cherry Studio 贡献者，AGPL-3.0）。2026 年 11 月，仍来自 Cherry Studio 的代码已按原有行为重写或删除；样式表保留了 Cherry Studio 的 CSS 声明，所以界面看起来一样。[NOTICE](NOTICE) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 第 1 节列出了仍源自 Cherry Studio 的内容。感谢 Cherry Studio 团队和贡献者。EasyIdea 与 CherryHQ 没有关联，也没有得到其认可。

**内置技能。** `resources/builtin-skills/` 里的 AI 技能保留各自的许可证：

- 来自 [anthropics/skills](https://github.com/anthropics/skills) 的 algorithmic-art、canvas-design、claude-api、frontend-design、mcp-builder、skill-creator、theme-factory、web-artifacts-builder、webapp-testing：Apache-2.0，未作修改；
- `geng-integrity`：MIT（[HoneyMeta/geng-skills](https://github.com/HoneyMeta/geng-skills)）；
- EasyIdea 自己写的 `pdf`、`pptx`、`xlsx`、`doc-coauthoring`、`docx-workbench-live`：AGPL-3.0-only；
- 其他改编内容（nature-skills：Apache-2.0；scientific-illustrator、drawio-scientific-illustrator、shadcn/ui：MIT）见 [resources/builtin-skills/THIRD_PARTY_NOTICES.md](resources/builtin-skills/THIRD_PARTY_NOTICES.md)，许可证全文在 `resources/builtin-skills/LICENSES/`。

**示例课题。** 示例课题（`resources/sample-project`，“基于视觉的铸件表面缺陷检测”）附带论文 *Sequential PatchCore: Anomaly Detection for Surface Inspection using Synthetic Impurities*（Runzhou Mao、Juraj Fulir、Christoph Garth、Petra Gospodnetić，[arXiv:2501.09579](https://arxiv.org/abs/2501.09579)）及其文字提取，作者以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 发布。论文插图用的是 *Aluminum Plates Dual Dataset*（Fraunhofer ITWM，MIT）的图像。见 [resources/sample-project/files/README.md](resources/sample-project/files/README.md)。

**商标。** `src/renderer/src/assets/images/models/`、`providers/`、`apps/` 和 `src/renderer/src/components/Icons/` 里的模型、服务商、应用和服务图标是各自所有者的商标或品牌资产。EasyIdea 只用它们标明你选择连接的服务，这不代表其所有者认可 EasyIdea，这些图标也不在 EasyIdea 的许可证范围内。“Cherry Studio”是 CherryHQ 的名称。

## 🤝 参与贡献

欢迎报告问题、提交修复、改进文档和新功能。请先读 [CONTRIBUTING.md](CONTRIBUTING.md) 和[行为准则](CODE_OF_CONDUCT.md)。问题和想法可以发在 [Issues](https://github.com/HoneyMeta/EasyIdea/issues) 或 [Discussions](https://github.com/HoneyMeta/EasyIdea/discussions)，也可以写信到 dev@honeymeta.com。

## 🔐 安全问题

发现安全漏洞，请私下发邮件到 dev@honeymeta.com，不要发公开 issue。详见 [SECURITY.md](SECURITY.md)。

## 📝 更新日志

### 2.0.48（2026-12-31）

- 截图提问：按 Ctrl+Alt+Q（macOS 上是 ⌃⌥Q）框选屏幕，可以复制、保存，或者把图交给 AI 提问；有图时可以一键“公式转 LaTeX”“提取表格”“提取文字”“解释”“翻译”。
- 我的笔记里新增思维导图，日常导图会自动归类你平时问 AI 的问题。
- 更省 token：翻译文献、生成文献摘要时直接调用模型，不再每次都带上智能体的一整套提示词和工具（每次大约省 1.5 万到 2.4 万 token）。翻译长论文时，译文也会更早一段段显示出来。
- 自动更新改为启动后查一次，之后每 3 小时查一次（以前每 2 分钟查一次）；下载好的更新不会反复下载。
- Windows 上 AI 运行 Python 时，中文输出不再是乱码。
- 导出的思维导图不带选中框和按钮。
- 英文界面：科研 Claw 的位置提示显示英文，文献阅读页左侧的标签不再和按钮叠在一起。
- 打开论文 PDF 时切换界面语言，不再卡在“加载 PDF”或白屏。
- 同一天获取验证码次数较多时，需要先输入图中的字符，防止有人盗刷短信。
- Windows 上卸载 EasyIdea 时，会一并删除它在系统里登记的通知信息。

<details>
<summary><b>2.0.47（2026-12-03）：“停止”会停下子 Agent，设置不再丢失，修复 draw.io 与幻灯片导出</b></summary>

- “停止”现在会停下全部工作：AI 派出的子 Agent 也会停止，因退出或崩溃中断的任务不会再自行重新运行。
- 打开科研 Claw 或其他 EasyIdea 窗口时，设置和 MCP 服务器不再丢失。
- 修复了安装版中的 draw.io 绘图、图表自动保存、幻灯片导出 PDF 和 Word 编辑器 Ctrl+S；技能第一次使用就能正常运行。
- 移除了 Claude 订阅登录和 Boxcat 桌宠皮肤。如需使用 Claude，请用 API Key 添加 Anthropic。
- 重写了底层代码，并修复了大量小问题。

</details>

<details>
<summary><b>2.0.46（2026-11-25）：内置 Word 编辑器、子 Agent、投稿前自查等科研工具</b></summary>

- 全新内置 Word 编辑器：可在 EasyIdea 里直接打开 .docx（也可从“打开方式”进入），版式与 Microsoft Word 一致，支持修订和批注，AI 的修改可逐条接受或拒绝。
- AI 引擎升级：更快更稳定，原有对话记录自动迁移。
- AI 可按需自动派出子 Agent 并行工作，可在 Agent 地图中查看，并可设置同时运行的数量。
- 新增科研工具：投稿前自查、模拟审稿、审稿意见逐条回复、基于文献库的综述生成与带引用问答、学位论文模板与格式检查。
- 项目新增示例课题、每周进展汇总、实验运行记录、后台任务中心，AI 长任务完成时系统会通知你。
- 修复了一些 Bug。

</details>

<details>
<summary><b>2.0.45（2026-10-29）：会话可在模块间切换、项目状态与待办</b></summary>

- 会话可以切换不同模块，便于执行不同任务。
- 优化导入项目，支持为包含多个课题的项目自定义文件夹。
- 加入项目流程控制，可在主页标注每个项目的状态、进度和待办。
- 修复了一些 Bug。

</details>

---

© 2026 HoneyMeta（蜂元科技）及 EasyIdea 贡献者。基于 Cherry Studio（© CherryHQ 及贡献者）。以 [AGPL-3.0-only](LICENSE) 许可发布。
