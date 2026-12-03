# Contributing to EasyIdea

Thank you for your interest in EasyIdea. Bug reports, fixes, documentation and new features are all welcome.

中文说明见文末。

## Where to talk to us

- **Bugs and feature requests**: [GitHub Issues](https://github.com/HoneyMeta/EasyIdea/issues). Search first; if nothing matches, open a new issue with the EasyIdea version, your operating system, the steps to reproduce, and what you expected.
- **Questions and ideas**: [GitHub Discussions](https://github.com/HoneyMeta/EasyIdea/discussions) or an issue; you can also write to [dev@honeymeta.com](mailto:dev@honeymeta.com).
- **Security problems**: do not open a public issue. Report them privately to [dev@honeymeta.com](mailto:dev@honeymeta.com) as [SECURITY.md](SECURITY.md) describes.

Before you take part, please read the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start a larger change

Open an issue first and describe what you want to change, so that we can agree on the approach before you put in the work.

EasyIdea started as a fork of Cherry Studio. The code inherited from it was rewritten in November 2026; what still derives from Cherry Studio (mainly the stylesheets) is listed in section 1 of [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and [NOTICE](NOTICE) keeps the upstream credit. Keep those notices intact when you change these files.

Small fixes (typos, obvious bugs, missing tests) can go straight to a pull request.

## Development setup

Requirements: Node.js 22 or later and pnpm 10 (`corepack enable` installs the version pinned in `package.json`).

```bash
git clone https://github.com/HoneyMeta/EasyIdea.git
cd EasyIdea
pnpm install
pnpm dev
```

On Windows, the offline DOCX validation needs lxml next to the bundled Python. Packaged builds include it; for `pnpm dev`, run `node scripts/ensure-lxml-windows.mjs x64` once.

Copy `.env.example` to `.env` if you need any of the optional settings it lists. Never commit real keys or tokens.

## Checks

Run these before you open a pull request:

```bash
pnpm typecheck        # TypeScript, main and renderer
pnpm test:main        # Vitest, main process
pnpm test:renderer    # Vitest, renderer
pnpm format:check     # Biome format and lint
```

`pnpm lint` runs the full lint set (oxlint, ESLint, typecheck, i18n check, format check). Add or update tests for the behaviour you change.

## Pull requests

- Keep each pull request to one topic. Open it as a draft if it is not ready for review.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit subjects, for example `fix(writing): keep comments when saving` or `docs: update quick start`.
- Describe what changed and how you tested it. Include screenshots for UI changes.
- User-facing text goes through i18n (`src/renderer/src/i18n`); do not hard-code strings in components.

## Licence of contributions

EasyIdea is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only). By submitting a contribution you agree that it is licensed under the same terms, and you confirm that you have the right to submit it. Sign off your commits to certify this ([Developer Certificate of Origin](https://developercertificate.org/)):

```bash
git commit --signoff -m "fix: your change"
```

If you copy or adapt code, text, fonts or images from another project:

- make sure its licence is compatible with the AGPL-3.0-only;
- keep its copyright and licence headers unchanged;
- add an entry to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (or to `resources/builtin-skills/THIRD_PARTY_NOTICES.md` for built-in skills) with the source URL and licence.

Some directories have their own licences (for example the built-in skills in `resources/builtin-skills/` and the code in `third_party/`). See [NOTICE](NOTICE).

---

## 中文简要说明

- 问题反馈与功能建议：请在 [GitHub Issues](https://github.com/HoneyMeta/EasyIdea/issues) 提交，写明版本、系统、复现步骤和预期结果；安全问题请按 [SECURITY.md](SECURITY.md) 发邮件到 dev@honeymeta.com 私下报告，其他问题也可以写信到这个地址。
- 较大的改动请先开 issue 讨论再动手；小修复可以直接提 PR。
- 开发环境：Node.js 22+、pnpm 10，`pnpm install` 后 `pnpm dev` 启动。
- 提交 PR 前运行 `pnpm typecheck`、`pnpm test:main`、`pnpm test:renderer`、`pnpm format:check`，并为改动补测试。
- 提交信息用 Conventional Commits 格式，并用 `git commit --signoff` 签署。
- 贡献的代码按 AGPL-3.0-only（仅第 3 版）授权。引入第三方代码或素材时保留原版权声明，并登记到 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
