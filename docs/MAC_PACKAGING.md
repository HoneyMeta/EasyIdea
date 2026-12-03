# EasyIdea Mac 打包手册

本文档基于 `2026-03-16` 和 `2026-03-18` 的实际打包过程整理，目标是让后续 Mac 官网包发布可以按固定流程重复执行。

## 1. 适用范围

- 分发方式：官网下载
- 平台：macOS
- 架构：`x64` 和 `arm64`
- 目标产物：
  - `EasyIdea-{version}-x64.dmg`
  - `EasyIdea-{version}-x64.zip`
  - `EasyIdea-{version}-x64.zip.blockmap`
  - `EasyIdea-{version}-arm64.dmg`
  - `EasyIdea-{version}-arm64.zip`
  - `EasyIdea-{version}-arm64.zip.blockmap`
  - `latest-mac.yml`
  - `latest-mac-x64.yml`
  - `latest-mac-arm64.yml`

如果只是官网手动下载，最少需要两个 `dmg`。

如果还要支持自动更新，还需要上传对应的 `zip`、`zip.blockmap` 和 `yml`。

注意：mac 客户端通过 `electron-updater` 的 generic provider 检查更新时，固定读取发布根目录下的 `latest-mac.yml`。只上传 `latest-mac-arm64.yml` / `latest-mac-x64.yml` 不够，客户端会直接报 404。

## 2. 一次性准备

### 2.1 Apple 证书

必须安装：

- `Developer ID Application`

不能只装：

- `Apple Development`
- `Apple Distribution`

检查命令：

```bash
security find-identity -v -p codesigning
```

输出里必须能看到类似：

```text
Developer ID Application: Example Company, Inc. (TEAMID1234)
```

### 2.2 notarytool

检查命令：

```bash
xcrun --find notarytool
```

如果没有结果，先安装 Xcode 或 Xcode Command Line Tools。

### 2.3 建议使用 `APPLE_KEYCHAIN_PROFILE`

先把 Apple notarization 凭据存进系统 Keychain：

```bash
xcrun notarytool store-credentials "easyidea-notary" \
  --apple-id "YOUR_APPLE_ID" \
  --team-id "YOUR_TEAM_ID" \
  --password "YOUR_APP_SPECIFIC_PASSWORD"
```

验证是否可用：

```bash
xcrun notarytool history --keychain-profile "easyidea-notary"
```

建议后续只使用：

```bash
APPLE_KEYCHAIN_PROFILE="easyidea-notary"
```

如果你使用其他 profile 名称，把文档里的 `easyidea-notary` 换成自己的 profile 即可。

不要在这个项目里再额外设置：

```bash
APPLE_KEYCHAIN=...
```

本项目实际踩坑证明：在当前机器上，`APPLE_KEYCHAIN_PROFILE` 可用，但如果同时传 `APPLE_KEYCHAIN`，很容易触发：

```text
No Keychain password item found for profile: easyidea-notary
```

## 3. 发布前检查

项目根目录：

```bash
cd <repo-root>
```

执行预检查：

```bash
APPLE_KEYCHAIN_PROFILE="easyidea-notary" pnpm check:mac:release
```

这个检查会确认：

- 当前机器是 macOS
- `Developer ID Application` 证书存在
- `notarytool` 可用
- notarization 凭据存在

相关脚本：

- [`scripts/check-mac-release.js`](../scripts/check-mac-release.js)
- [`scripts/notarize.js`](../scripts/notarize.js)
- [`electron-builder.yml`](../electron-builder.yml)

## 4. 标准打包流程

### 4.1 先编译一次

```bash
cd <repo-root>
pnpm build:electron
```

这里不要只执行 `pnpm exec electron-vite build`。OpenCode sidecar 需要由 `pnpm build:electron` 里的 `pnpm opencode:build-node` 先生成，否则正式包里的 `ResearchClaw/OpenCode` 可能在 `OpenCodeConversation_ListSessions` 阶段超时。

### 4.2 单独打 `x64`

注意：`x64` 在当前项目里曾遇到 `npmmirror` 的 Electron 下载 `EOF`，因此推荐显式改成 GitHub 官方镜像。

```bash
APPLE_KEYCHAIN_PROFILE="easyidea-notary" \
  pnpm exec electron-builder \
  --mac --x64 \
  --publish never \
  -c.directories.output=dist-x64-release \
  -c.electronDownload.mirror=https://github.com/electron/electron/releases/download/
```

### 4.3 单独打 `arm64`

```bash
APPLE_KEYCHAIN_PROFILE="easyidea-notary" \
  pnpm exec electron-builder \
  --mac --arm64 \
  --publish never \
  -c.directories.output=dist-arm64-release \
  -c.electronDownload.mirror=https://github.com/electron/electron/releases/download/
```

### 4.4 为什么建议分开打

不要默认一次同时打两个架构，建议顺序打包，原因有两个：

- 两个架构共用同一个 `dist` 时，产物和 `latest-mac.yml` 容易互相覆盖
- notarization 排队时，问题定位更难

分开打时用不同输出目录最稳：

- `dist-x64-release`
- `dist-arm64-release`

### 4.5 不要删掉 `dist` 排除规则

当前项目已经在 [`electron-builder.yml`](../electron-builder.yml) 里排除了：

- `!dist`
- `!dist/**`
- `!dist-*`
- `!dist-*/**`

这组规则必须保留。

本项目在 `2026-03-18` 实际踩到过一个问题：先打 `x64`，再打 `arm64` 时，如果不排除这些目录，后一次打包会把前一次生成的 `dist-x64-*`、`dist-arm64-*` 甚至整个 `.app` 再次塞进新的 `app.asar`。表现通常是：

- `app.asar` 异常大
- `EasyIdea.app` 体积明显失真
- `dmg` / `zip` 体积远大于正常值

修复后，本次 `2.0.11` 的干净产物体积回到了正常量级：

- `x64 EasyIdea.app` 约 `552M`
- `arm64 EasyIdea.app` 约 `541M`

### 4.6 当前机器更稳的实战流程

虽然直接执行：

```bash
APPLE_KEYCHAIN_PROFILE="easyidea-notary" pnpm exec electron-builder --mac --x64 --publish never
```

理论上可以一把出包，但在当前机器上，`afterSign -> notarize` 偶尔会长时间卡在等待阶段。更稳的流程是：

1. 先编译一次：`pnpm build:electron`
2. 清空 `APPLE_*` 公证环境变量，只生成已签名的 `.app`
3. 手动用 `notarytool submit` 提交 `.app` 压缩包
4. 轮询到 `Accepted`
5. `stapler staple` + `spctl -a -vv`
6. 再用 `--prepackaged` 生成 `dmg`、`zip`、`zip.blockmap` 和 `latest-mac.yml`

`x64` 示例：

```bash
APPLE_KEYCHAIN_PROFILE= \
APPLE_ID= \
APPLE_APP_SPECIFIC_PASSWORD= \
APPLE_TEAM_ID= \
APPLE_API_KEY= \
APPLE_API_KEY_ID= \
APPLE_API_ISSUER= \
pnpm exec electron-builder \
  --dir \
  --mac \
  --x64 \
  --publish never \
  -c.directories.output=dist-x64-release

ditto -c -k --sequesterRsrc --keepParent \
  "dist-x64-release/mac/EasyIdea.app" \
  "dist-x64-release/EasyIdea-x64-notary.zip"

xcrun notarytool submit "dist-x64-release/EasyIdea-x64-notary.zip" \
  --keychain-profile "easyidea-notary"

xcrun notarytool info <submission-id> --keychain-profile "easyidea-notary"
xcrun stapler staple "dist-x64-release/mac/EasyIdea.app"
spctl -a -vv "dist-x64-release/mac/EasyIdea.app"

pnpm exec electron-builder \
  --prepackaged "dist-x64-release/mac/EasyIdea.app" \
  --mac \
  --x64 \
  --publish never \
  -c.directories.output=dist-x64-artifacts
```

## 5. 打包完成后的校验

### 5.1 看 notarization 历史

```bash
xcrun notarytool history --keychain-profile "easyidea-notary"
```

查询单个任务：

```bash
xcrun notarytool info <submission-id> --keychain-profile "easyidea-notary"
```

重点看：

```text
status: Accepted
```

### 5.2 验证 `.app`

`x64`：

```bash
codesign --verify --deep --strict "dist-x64-release/mac/EasyIdea.app"
spctl -a -vv "dist-x64-release/mac/EasyIdea.app"
```

`arm64`：

```bash
codesign --verify --deep --strict "dist-arm64-release/mac-arm64/EasyIdea.app"
spctl -a -vv "dist-arm64-release/mac-arm64/EasyIdea.app"
```

看到：

```text
accepted
source=Notarized Developer ID
```

才算可对外分发。

## 6. 对外发布时如何整理文件

因为每个输出目录都会生成一个同名的 `latest-mac.yml`，所以把两套包放进同一个发布目录时，需要保留两份架构副本，并额外合成一个标准的 `latest-mac.yml`：

- `dist-x64-release/latest-mac.yml` -> `latest-mac-x64.yml`
- `dist-arm64-release/latest-mac.yml` -> `latest-mac-arm64.yml`
- `latest-mac-arm64.yml` + `latest-mac-x64.yml` -> `latest-mac.yml`

示例：

```bash
mkdir -p "<release-dir>"

cp -f dist-x64-release/EasyIdea-*-x64.dmg "<release-dir>/"
cp -f dist-x64-release/EasyIdea-*-x64.zip "<release-dir>/"
cp -f dist-x64-release/EasyIdea-*-x64.zip.blockmap "<release-dir>/"
cp -f dist-x64-release/latest-mac.yml "<release-dir>/latest-mac-x64.yml"

cp -f dist-arm64-release/EasyIdea-*-arm64.dmg "<release-dir>/"
cp -f dist-arm64-release/EasyIdea-*-arm64.zip "<release-dir>/"
cp -f dist-arm64-release/EasyIdea-*-arm64.zip.blockmap "<release-dir>/"
cp -f dist-arm64-release/latest-mac.yml "<release-dir>/latest-mac-arm64.yml"

node scripts/merge-mac-update-yml.js --dir "<release-dir>"
```

生成后的发布目录里，mac 自动更新至少要有：

- `latest-mac.yml`
- `EasyIdea-*-arm64.zip`
- `EasyIdea-*-arm64.zip.blockmap`
- `EasyIdea-*-x64.zip`
- `EasyIdea-*-x64.zip.blockmap`

如果还要给用户官网手动下载，再上传：

- `EasyIdea-*-arm64.dmg`
- `EasyIdea-*-x64.dmg`

## 7. 失败时的排查顺序

### 7.1 `No Keychain password item found for profile`

先检查是否误传了：

```bash
APPLE_KEYCHAIN=...
```

当前项目和当前机器上，正确做法是：

```bash
APPLE_KEYCHAIN_PROFILE="easyidea-notary"
```

不要再额外加 `APPLE_KEYCHAIN`。

### 7.2 x64 Electron 下载失败

如果出现 `EOF` 或镜像下载失败，改用官方镜像：

```bash
-c.electronDownload.mirror=https://github.com/electron/electron/releases/download/
```

### 7.3 notarization 一直 `In Progress`

先查历史：

```bash
xcrun notarytool history --keychain-profile "easyidea-notary"
```

再查单条：

```bash
xcrun notarytool info <submission-id> --keychain-profile "easyidea-notary"
```

这类情况通常不是本地打包坏了，而是 Apple 队列慢。

### 7.4 提交记录失效或丢失

如果 Apple 返回：

```text
Submission does not exist or does not belong to your team.
```

不要继续等旧记录，直接把当前已签名的 `.app` 重新提交 notarization。

`arm64` 示例：

```bash
ditto -c -k --keepParent "dist-arm64-release/mac-arm64/EasyIdea.app" "/tmp/EasyIdea-arm64-notary.zip"

xcrun notarytool submit "/tmp/EasyIdea-arm64-notary.zip" \
  --keychain-profile "easyidea-notary" \
  --wait \
  --output-format json

xcrun stapler staple "dist-arm64-release/mac-arm64/EasyIdea.app"
codesign --verify --deep --strict "dist-arm64-release/mac-arm64/EasyIdea.app"
spctl -a -vv "dist-arm64-release/mac-arm64/EasyIdea.app"
```

之后再用 `--prepackaged` 重新出正式安装包：

```bash
env -u APPLE_KEYCHAIN \
  -u APPLE_KEYCHAIN_PROFILE \
  -u APPLE_ID \
  -u APPLE_APP_SPECIFIC_PASSWORD \
  -u APPLE_TEAM_ID \
  -u APPLE_API_KEY \
  -u APPLE_API_KEY_ID \
  -u APPLE_API_ISSUER \
  pnpm exec electron-builder \
  --prepackaged "dist-arm64-release/mac-arm64/EasyIdea.app" \
  --mac dmg zip \
  --arm64 \
  --publish never \
  -c.directories.output=dist-arm64-final
```

注意：`--prepackaged` 重新封装时要清掉所有 `APPLE_*` 环境变量，避免再次触发 notarization hook。

### 7.5 包体异常大，怀疑把旧产物又打进去了

如果出现下面这种现象：

- `x64` 或 `arm64` 的 `.app` 明显大于平时
- 第二个架构的包比第一个架构大很多
- `zip` / `dmg` 体积异常膨胀

先检查 `app.asar` 里有没有 `dist` 目录：

```bash
npx asar list "dist-arm64-release/mac-arm64/EasyIdea.app/Contents/Resources/app.asar" | rg '^/dist'
```

如果能看到：

```text
/dist-x64-release-...
/dist-x64-artifacts-...
```

说明旧的打包产物被重新打进了新的安装包。

处理方式：

1. 确认 [`electron-builder.yml`](../electron-builder.yml) 里保留了 `!dist`、`!dist/**`、`!dist-*`、`!dist-*/**`
2. 不要复用刚才那份异常 `.app`
3. 重新生成一份干净的已签名 `.app`
4. 重新 notarize、staple、`--prepackaged`

## 8. 当前项目内和本次 Mac 发布相关的文件

- [`electron-builder.yml`](../electron-builder.yml)
- [`scripts/check-mac-release.js`](../scripts/check-mac-release.js)
- [`scripts/notarize.js`](../scripts/notarize.js)
- [`scripts/merge-mac-update-yml.js`](../scripts/merge-mac-update-yml.js)
- [`config/entitlements.mac.plist`](../config/entitlements.mac.plist)

下面这两个脚本是本次 `2.0.8` 收尾阶段临时加的辅助脚本，里面带了强绑定路径或流程假设，不建议直接当成通用发布入口：

- [`scripts/finalize-mac-release.sh`](../scripts/finalize-mac-release.sh)
- [`scripts/finalize-mac-arm64.sh`](../scripts/finalize-mac-arm64.sh)

## 9. 最简执行清单

每次正式打 Mac 包时，按这个顺序执行：

1. 更新版本号
2. `APPLE_KEYCHAIN_PROFILE="easyidea-notary" pnpm check:mac:release`
3. `pnpm build:electron`
4. 单独打 `x64`
5. 单独打 `arm64`
6. 确认 `app.asar` 里没有旧的 `dist-*` 目录
7. 检查 notarization 是否 `Accepted`
8. 检查 `spctl -a -vv` 是否为 `Notarized Developer ID`
9. 把两套产物复制到发布目录
10. 官网手动下载只放 `dmg`
11. 自动更新同时上传 `zip`、`blockmap`、`yml`
