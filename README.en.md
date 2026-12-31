<div align="center">

<img src="docs/images/readme/banner-en.gif" alt="EasyIdea: an AI workbench for the whole research workflow" width="100%" />

<h3>Take a research project from a vague direction to a submitted paper and a group-meeting deck</h3>

<p>Each project is a folder on your computer. The AI assistant reads and edits the files in it and runs your code, and after every task it saves a version you can go back to.<br/>Windows · macOS · open source under AGPL-3.0</p>

[![Stars](https://img.shields.io/github/stars/HoneyMeta/EasyIdea?style=flat-square&logo=github&color=yellow)](https://github.com/HoneyMeta/EasyIdea/stargazers)
[![Release](https://img.shields.io/badge/release-2.0.48-blue?style=flat-square)](#-changelog)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-0ca56b?style=flat-square)](#-download)
[![Download](https://img.shields.io/badge/download-installers-0ca56b?style=flat-square)](https://www.honeymeta.com/easyidea/#download)
[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square)](LICENSE)

[简体中文](README.md) · **English**

[Website](https://www.honeymeta.com/easyidea/) · [Download](#-download) · [Quick start (Chinese)](docs/USER_QUICK_START_GUIDE.md) · [User manual (Chinese)](docs/USER_COMPLETE_GUIDE.md) · [GitHub](https://github.com/HoneyMeta/EasyIdea)

</div>

> [!TIP]
> **2.0.48 is out (2026-12-31).** Press Ctrl+Alt+Q (⌃⌥Q on macOS), select part of the screen and ask the AI about it, or turn a formula into LaTeX with one click; My Notes has mind maps; paper translation and summaries use far fewer tokens. [Download](#-download) · [Changelog](#-changelog)

EasyIdea is a desktop app for graduate students and researchers, for Windows and macOS. When you create a project, you create a folder on your computer, and your code, LaTeX or Word manuscripts, reference PDFs, figures and slides all live in it. The Idea, Coding, Writing, References, Charts and Report modules all open that same folder. Each module has an AI assistant on the right that knows what you are doing there and can edit files and run commands.

For the models you can use your own API keys (OpenAI, Anthropic, Google Gemini, DeepSeek, a local Ollama, or any OpenAI-compatible endpoint), or sign up for an EasyIdea account and use the model service we run. The AI features work with your own keys and no account. The account is needed for the parts our server provides, such as the journal database, cloud PDF parsing and the Topic Plaza; see [Privacy and data](#-privacy-and-data).

<p align="center">
  <img src="docs/images/readme/architecture-en.webp" alt="How EasyIdea works: the project folder in the middle, the modules around it, and below them the OpenCode-based AI agent and the model providers" width="100%" />
</p>

## 🎯 What you can get done

### You have a rough direction and need a topic and a reading list

Put the direction at the root of a mind map, select a node, and have the AI expand it into research directions, brainstorm, compare two approaches, or propose three candidate directions at once. Mark the branch you settle on as the "main branch"; when the AI later generates code, paper sections or slides, it follows that branch first.

To find papers, EasyIdea searches OpenAlex, Semantic Scholar, arXiv, Crossref, Europe PMC, DBLP and other public sources at once and merges the results; when an open-access PDF exists, you can download it straight into the reference library. You can rate each reference from 0 to 10 and export BibTeX. With an account you can also download ready-made topic maps from the Topic Plaza, or have the AI read your manuscript and suggest journals.

<p align="center"><img src="docs/images/readme/idea.png" alt="Idea: the sample project's mind map with the AI generation modes on the right" width="100%" /></p>

### You need to reproduce a paper's code and run experiments

Import the paper's PDF into References; once the AI has read the full text, it can answer questions about the method and the experimental setup. In Coding, the AI assistant reads your code, writes new code, runs scripts, and fixes what fails. For a larger task it starts sub-agents that work in parallel; the agent map shows what each one is doing, and Stop stops them all.

Every run goes into the experiment log: the command, its parameters, the Git commit, the exit code, and the metrics written to `results/*.json` or `metrics.json`. You can compare runs side by side. If your GPU is on a server, add a directory on that server as a remote workspace over SSH.

<p align="center"><img src="docs/images/readme/ai.png" alt="Coding: the AI assistant answering a question next to the sample project's baseline code" width="100%" /></p>

### You write in LaTeX or Word and want to check every AI edit

LaTeX manuscripts are edited on the left with the compiled PDF on the right, and you can apply IEEE, ACM and other templates. If TeX is not installed, Settings can install and configure it for you. Annotate the PDF, and the AI revises the text one annotation at a time.

Word manuscripts open in the built-in .docx editor, laid out like Microsoft Word. The AI's edits go into the document as tracked changes, and you accept or reject each one. While writing you can ask the reference library: the AI answers only from the full texts in your library and cites a source for every sentence. After each task the AI saves a version (a Git commit), so you can look at the diff and go back to any earlier version.

<p align="center"><img src="docs/images/readme/writing.png" alt="Writing: a LaTeX manuscript with the PDF preview" width="100%" /></p>

### Before and after submission: self-check, mock review, reviewer replies

You start each of these from a button in the Writing assistant:

- **Pre-submission check.** The bundled [geng-skills](https://github.com/HoneyMeta/geng-skills) scripts pull the numbers and images out of your manuscript and check them (last-digit distribution, Benford's law, GRIM, duplicated data rows, duplicated or reused images), then the AI checks the references and DOIs and writes a PDF report. It only points at what you should double-check; it draws no conclusions and does not change the manuscript.
- **Mock review.** It asks for the target journal, then reads the whole manuscript as a reviewer for that journal would: major and minor issues, likely reasons for rejection, missing experiments and baselines, and whether the papers you cite say what your manuscript claims they say, checked against your reference library.
- **Reviewer replies.** Paste the reviewers' comments or give a txt, docx or pdf file. The AI splits them into numbered items and drafts a reply to each. It shows you every change to the manuscript and writes only the ones you approve, then exports the response letter as .docx, .tex or .md.
- **Thesis format check.** It checks heading levels, figure and table captions, references (GB/T 7714), margins and font sizes against general rules or your university's own.

### Turning the project into slides for a group meeting

Report builds a deck from what is in your idea map, paper, code and charts, or a literature talk from one reference. You can drag and edit elements on the slides, annotate them for the AI to revise, and export to PPTX or PDF.

The home page lists every project with its status, progress and to-dos. Click "Weekly progress" and Research Claw writes a summary of the last 7 days from the project's saved versions, to-dos and experiment runs, using only what was recorded.

<p align="center"><img src="docs/images/readme/home.png" alt="Home: progress and to-dos of the sample project" width="100%" /></p>

### A figure, formula or table you do not understand: capture it and ask

> This section and the next describe features that are in the source and will ship with the next installer; to use them now, [run EasyIdea from source](#-build-from-source).

Press Ctrl+Alt+Q (⌃⌥Q on macOS) in any program and select a region. You can copy it, save it, or click "Ask AI", which puts the picture into the assistant's input box. Above the box are ready-made questions that go out with one click: explain it, turn the formula into LaTeX, extract the table, extract the text, translate it. Or type your own. The AI assistant of every module and Research Claw have a screenshot button next to the input box.

<p align="center"><img src="docs/images/readme/screenshot-ask.png" alt="Ask about a screenshot: the captured picture in the input box, with quick questions such as formula to LaTeX above it" width="100%" /></p>

### The questions you ask the AI, collected in a mind map

My Notes has a daily mind map. The questions you type to the AI are filed under fitting topics, and a small line below the answer says where each one went; click it to go there. Over time you can see what you have been thinking about and where you ask the most. You can edit the map, and the AI leaves the nodes you changed alone. "Reorganise" tidies up the whole map and can be undone. If you do not want this record, turn it off in My Notes.

<p align="center"><img src="docs/images/readme/daily-map.png" alt="The daily mind map with past questions grouped by topic" width="100%" /></p>

### Without opening the main window: Research Claw

Press Alt+O (Option+O on macOS) to bring up the Research Claw chat window at any time. It can create projects, search the literature, and carry on with your idea map, charts, code and writing. With a Feishu or DingTalk bot set up, you can send it work by message when you are away from your computer; see the [Feishu](docs/RESEARCHCLAW_FEISHU_REMOTE.md) and [DingTalk](docs/RESEARCHCLAW_DINGTALK_REMOTE.md) guides (in Chinese).

## 📥 Download

| System | Installer (2.0.48) |
|---|---|
| Windows (x64) | [EasyIdea-2.0.48-x64-setup.exe](https://releases.honeymeta.com/EasyIdea-2.0.48-x64-setup.exe) |
| macOS (Apple silicon) | [EasyIdea-2.0.48-arm64.dmg](https://releases.honeymeta.com/EasyIdea-2.0.48-arm64.dmg) |
| macOS (Intel) | [EasyIdea-2.0.48-intel.dmg](https://releases.honeymeta.com/EasyIdea-2.0.48-intel.dmg) |

The same files are on the [website](https://www.honeymeta.com/easyidea/#download). The first time you open EasyIdea, you can sign up for an account and start, or enter your own API key ([guide to free and trial API keys](docs/FREE_API_KEY_GUIDE.md), in Chinese). The app tells you when a new version is available.

## 🔧 Build from source

Requirements:

- Node.js 22 or later (`engines` in `package.json`);
- pnpm 10.27.0, the version pinned in `packageManager` (`corepack enable` installs it);
- Git; Windows or macOS.

```bash
git clone https://github.com/HoneyMeta/EasyIdea.git
cd EasyIdea
pnpm install          # also installs the Electron binary and the git pre-commit hook (prek)
pnpm dev              # starts the app in development mode
```

`pnpm dev` first downloads two things into the work tree:

- **draw.io** (`scripts/ensure-drawio-assets.mjs`): the `draw.war` of draw.io v29.7.8, unpacked into `src/renderer/public/drawio`. It tries `EASYIDEA_DRAWIO_WAR_URL` (your own mirror, if set), two GitHub download proxies, then GitHub itself, and keeps a file only if its SHA-256 matches the one GitHub publishes for that release. A source that sends nothing for `EASYIDEA_DRAWIO_TIMEOUT_MS` (default 30000 ms) is given up for the next one.
- **ripgrep** (`scripts/prepare-ripgrep.js`), optional in development, also SHA-256 checked.

On Windows, the offline DOCX validation needs **lxml** next to the bundled Python. Packaged builds include it; for `pnpm dev`, run `node scripts/ensure-lxml-windows.mjs x64` once (it puts the pinned wheel into `build/mineru-runtime/python-packages`, which `pnpm dev` picks up).

Run these checks before a pull request:

```bash
pnpm typecheck
pnpm test:main
pnpm test:renderer
pnpm lint             # oxlint, ESLint, typecheck, i18n check, Biome format check
```

### Packaging

```bash
pnpm build:win        # Windows x64 and arm64; build:win:x64 for x64 only
pnpm build:mac        # macOS arm64 and x64; build:mac:arm64 for Apple silicon only
```

The build runs the typecheck, `electron-vite build` and electron-builder. The electron-builder hooks in `scripts/` download what the installer bundles:

- a standalone Python runtime (`scripts/prepare-python-runtime.js`; mirror: `EASYIDEA_PYTHON_STANDALONE_MIRROR_BASE`) and ripgrep (`EASYIDEA_RIPGREP_MIRROR_BASE`);
- on Windows, **lxml** for offline DOCX validation (`scripts/ensure-lxml-windows.mjs`, run by `before-pack.js`): the pinned wheel for the bundled CPython 3.13, SHA-256 checked. Sources in order: `EASYIDEA_PYPI_FILES_BASE` (a mirror of `https://files.pythonhosted.org/packages`), the Aliyun PyPI mirror, PyPI; `EASYIDEA_LXML_TIMEOUT_MS` sets the idle timeout. You can run it by hand: `node scripts/ensure-lxml-windows.mjs x64`.

Signing is optional:

- **Windows:** `scripts/win-sign.js` signs the files only when `WIN_SIGN` is set (signtool with a certificate on a hardware token: `EASYIDEA_CERT_PATH`, `EASYIDEA_CERT_CSP`, `EASYIDEA_CERT_KEY`). Without it you get an unsigned installer.
- **macOS:** Developer ID signing through electron-builder (`CSC_NAME`, or `CSC_LINK` + `CSC_KEY_PASSWORD`) and notarisation through `scripts/notarize.js` with `APPLE_KEYCHAIN_PROFILE`, or `APPLE_API_KEY` + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER`, or `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`. Without credentials notarisation is skipped. `pnpm check:mac:release` checks the setup; see [docs/MAC_PACKAGING.md](docs/MAC_PACKAGING.md).

`.env.example` lists the optional settings; copy it to `.env`. Never commit real keys.

A development build talks to the public EasyIdea API; to point it at another server, set `RENDERER_VITE_API_BASE_URL`. The app downloads updates from `https://releases.honeymeta.com`; if you publish your own build, change `publish.url` in `electron-builder.yml`.

## 🔒 Privacy and data

- A project is a local folder. Its files and Git history stay on your computer and are not sent to EasyIdea's server.
- When you use a cloud model, the conversation (including file content the AI reads) goes to the model provider you chose. With a local model such as Ollama, it stays on your computer.
- Literature searches send your search terms to public academic APIs such as OpenAlex, Semantic Scholar, arXiv and Crossref.
- Cloud PDF parsing asks you first. If you agree, EasyIdea uploads the PDF to its server, PaddleOCR extracts the text, formulas, tables and figures, and the app saves the result on your computer; files up to 50 MB. If you decline, nothing is uploaded and you can still read the original PDF.
- EasyIdea's server keeps account and usage records. The in-app privacy policy has the details.

### What runs on EasyIdea's server

This repository holds the desktop app. **EasyIdea's account server is not open source and is not part of this repository.** These features call it:

- sign-in, registration, password reset and the user profile;
- the default **EasyIdea** model provider, with its quota, plans, trial and day cards;
- cloud OCR / PDF parsing of references;
- journal search and journal recommendations;
- the Topic Plaza, friends and notifications, referrals and invite codes;
- the enterprise edition (members, licences, centrally managed models).

Everything else runs on your computer or connects to the services you configure.

## 📄 Licence and credits

EasyIdea is free software under the **GNU Affero General Public License, version 3 only** (`AGPL-3.0-only`). The full text is in [LICENSE](LICENSE). The AGPL adds a network-use clause (section 13): if you modify EasyIdea and let people use your modified version over a network, you must offer those users the corresponding source code of your version under the same licence.

Some parts have their own licences (MIT, Apache-2.0, SIL OFL and others). They are listed in [NOTICE](NOTICE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [resources/builtin-skills/THIRD_PARTY_NOTICES.md](resources/builtin-skills/THIRD_PARTY_NOTICES.md).

**Cherry Studio.** EasyIdea began as a fork of [Cherry Studio](https://github.com/CherryHQ/cherry-studio) v1.7.18 (© CherryHQ and Cherry Studio contributors, AGPL-3.0). In November 2026 the code that still came from Cherry Studio was rewritten from its behaviour or removed. The stylesheets keep Cherry Studio's CSS declarations so that the app looks the same. [NOTICE](NOTICE) and section 1 of [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) list what still derives from Cherry Studio. Thank you to the Cherry Studio team and contributors. EasyIdea is not affiliated with or endorsed by CherryHQ.

**Built-in skills.** The AI skills in `resources/builtin-skills/` keep their own licences:

- skills from [anthropics/skills](https://github.com/anthropics/skills) (algorithmic-art, canvas-design, claude-api, frontend-design, mcp-builder, skill-creator, theme-factory, web-artifacts-builder, webapp-testing): Apache-2.0, shipped unmodified;
- `geng-integrity`: MIT ([HoneyMeta/geng-skills](https://github.com/HoneyMeta/geng-skills));
- EasyIdea's own `pdf`, `pptx`, `xlsx`, `doc-coauthoring` and `docx-workbench-live` skills: AGPL-3.0-only;
- other adapted material (nature-skills: Apache-2.0; scientific-illustrator, drawio-scientific-illustrator, shadcn/ui: MIT) as listed in [resources/builtin-skills/THIRD_PARTY_NOTICES.md](resources/builtin-skills/THIRD_PARTY_NOTICES.md), with full texts in `resources/builtin-skills/LICENSES/`.

**Sample project.** The sample project (`resources/sample-project`, "vision-based casting surface defect detection") includes the paper *Sequential PatchCore: Anomaly Detection for Surface Inspection using Synthetic Impurities* by Runzhou Mao, Juraj Fulir, Christoph Garth and Petra Gospodnetić ([arXiv:2501.09579](https://arxiv.org/abs/2501.09579)), which its authors share under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and a text extraction of it. The paper's figures show images of the *Aluminum Plates Dual Dataset* (Fraunhofer ITWM, MIT). See [resources/sample-project/files/README.md](resources/sample-project/files/README.md).

**Trademarks.** The model, provider, app and service logos in `src/renderer/src/assets/images/models/`, `providers/` and `apps/` and in `src/renderer/src/components/Icons/` are trademarks or brand assets of their owners. EasyIdea shows them only to identify the service you choose to connect to; this does not mean that their owners endorse EasyIdea, and they are not covered by EasyIdea's licence. "Cherry Studio" is a name of CherryHQ.

## 🤝 Contributing

Bug reports, fixes, documentation and features are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Questions and ideas: [Issues](https://github.com/HoneyMeta/EasyIdea/issues), [Discussions](https://github.com/HoneyMeta/EasyIdea/discussions), or dev@honeymeta.com.

## 🔐 Security

Please report vulnerabilities privately to dev@honeymeta.com, not in public issues. See [SECURITY.md](SECURITY.md).

## 📝 Changelog

### 2.0.48 (2026-12-31)

- Ask about a screenshot: press Ctrl+Alt+Q (⌃⌥Q on macOS), select a region, then copy it, save it or ask the AI about it. With a picture attached, one click asks for the formula in LaTeX, the table, the text, an explanation or a translation.
- Mind maps in My Notes, with a daily map that files the questions you ask the AI by topic.
- Fewer tokens: paper translation and paper summaries call the model directly instead of sending the agent's whole prompt and tools each time (about 15,000 to 24,000 tokens less per call). Translations of long papers also appear sooner, piece by piece.
- Automatic update checks run once after the start and then every 3 hours (it used to be every 2 minutes), and a downloaded update is not downloaded again.
- On Windows, Chinese output of Python scripts run by the AI is no longer garbled.
- Exported mind maps leave out the selection frame and buttons.
- English interface: Research Claw's location line is in English, and the tabs beside a paper no longer overlap the buttons.
- Changing the interface language with a paper open no longer leaves the PDF loading forever or the window white.
- After many verification codes in one day, you are asked to type the characters in a picture before the next one, so nobody can run up SMS costs.
- Uninstalling EasyIdea on Windows also removes its notification registration from the system.

<details>
<summary><b>2.0.47 (2026-12-03): Stop also stops sub-agents, settings are no longer lost, draw.io and slide export fixed</b></summary>

- Stop now stops all of the work: sub-agents the AI started stop too, and a task cut off by quitting or a crash no longer starts again by itself.
- Settings and MCP servers are no longer lost while Research Claw or another EasyIdea window is open.
- Fixed draw.io diagrams in the installed app, chart autosave, PDF export of slides and Ctrl+S in the Word editor; skills now work the first time they are used.
- The Claude subscription sign-in and the Boxcat desktop-pet skin were removed. To use Claude, add Anthropic with an API key.
- Rebuilt internals and many smaller fixes.

</details>

<details>
<summary><b>2.0.46 (2026-11-25): built-in Word editor, sub-agents, pre-submission check and other research tools</b></summary>

- New built-in Word editor: open .docx files right in EasyIdea (also from "Open with"), laid out like Microsoft Word, with track changes, comments and AI edits you accept or reject one by one.
- Upgraded AI engine: faster and more stable; your existing chat history moves over automatically.
- The AI can now start sub-agents on its own to work in parallel; follow them in the agent map and set how many may run at once.
- New research tools: pre-submission self-check, mock peer review, point-by-point reviewer responses, literature reviews and cited Q&A from your reference library, thesis templates with a format check.
- Projects add a sample project, weekly progress digests, an experiment run log, a background task center, and a notification when a long AI task finishes.
- Fixed a number of bugs.

</details>

<details>
<summary><b>2.0.45 (2026-10-29): sessions that move between modules, project status and to-dos</b></summary>

- Sessions can now switch between modules, so one conversation can carry on with different tasks.
- Improved project import, including custom folders for projects that hold several topics.
- Added project progress tracking: mark each project's status, progress and todos on the home page.
- Fixed a number of bugs.

</details>

---

© 2026 HoneyMeta (蜂元科技) and EasyIdea contributors. Based on Cherry Studio (© CherryHQ and contributors). Licensed under the [AGPL-3.0-only](LICENSE).
