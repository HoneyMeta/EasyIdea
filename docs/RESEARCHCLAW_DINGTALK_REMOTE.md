# 科研Claw 钉钉远控接入指南

## 目标
- 支持两种钉钉接入方式：`直连 Stream` 与 `兼容 OpenClaw AI 员工`。
- `直连 Stream` 适合直接由 EasyIdea 接收机器人消息。
- `兼容 OpenClaw AI 员工` 适合已经按钉钉官方文档创建了 OpenClaw AI 员工，希望继续复用现有部署。

## 模式一：直连 Stream
### 适用场景
- 想让 EasyIdea 直接通过钉钉 Stream SDK 收发消息。
- 不依赖 OpenClaw 网关。

### 配置步骤
1. 在钉钉开放平台创建企业内部应用或机器人应用。
2. 开启机器人消息能力与 Stream 模式。
3. 记录以下配置项：
   - `Client ID` / `AppKey`
   - `Client Secret` / `AppSecret`
   - `Robot Code`（可选，用于限定机器人来源）
4. 在 EasyIdea 设置 → 科研Claw → 钉钉远控 中选择 `直连 Stream`。
5. 填写配置后点击“校验配置”“测试连接”“保存并应用”。
6. 通过机器人私聊发送一条 `状态` 验证链路。

## 模式二：兼容 OpenClaw AI 员工
### 适用场景
- 您已经按钉钉官方文档创建了 `OpenClaw AI 员工`。
- 希望继续使用现有的钉钉 AI 员工入口，不重建另一套 Stream 机器人。

### 工作原理
1. 钉钉消息先进入已部署的 OpenClaw AI 员工。
2. EasyIdea 会把 OpenClaw 默认模型切到本地的 `科研Claw 桥接模型`。
3. OpenClaw 网关把消息转发到 EasyIdea 本地 OpenAI 兼容 API。
4. EasyIdea 再把消息投递给科研Claw 远控流程，并立即返回状态/确认/任务受理结果。

### 配置步骤
1. 按钉钉官方文档创建并发布 OpenClaw AI 员工。
2. 确保本机已安装 OpenClaw，并已能正常启动本地网关。
3. 在 EasyIdea 设置 → 科研Claw → 钉钉远控 中选择 `兼容 OpenClaw AI 员工`。
4. 点击“保存并应用”。
5. EasyIdea 会自动：
   - 启动本地 API 服务；
   - 写入 `科研Claw 桥接模型` 到 OpenClaw 配置；
   - 重启本地 OpenClaw 网关，使新默认模型生效。
6. 然后直接在手机/桌面钉钉里与现有 OpenClaw AI 员工单聊即可。

## 可用命令示例
- `开始分析这个课题的研究现状`
- `状态`
- `确认`
- `取消`
- `帮我继续，并把最近错误总结一下`

## 排查指南
### 1. OpenClaw AI 员工能收到消息，但 EasyIdea 没反应
- 确认 EasyIdea 中钉钉模式已切到 `兼容 OpenClaw AI 员工` 并且已点击“保存并应用”。
- 确认 OpenClaw 网关已按 EasyIdea 的桥接配置重启成功。
- 确认本机 `23333` 端口的 EasyIdea API 服务已启动。
- 确认 OpenClaw 网关端口仍为 `18789`，且钉钉侧部署配置指向当前运行环境。

### 2. 直连 Stream 测试失败
- 确认应用已开启 Stream 模式。
- 确认 `Client ID` / `Client Secret` 没有混用测试环境与正式环境。
- 确认本机网络能够访问钉钉开放平台。

### 3. 指令发给了机器人，但科研Claw 没响应
- 确认 EasyIdea 主窗口与科研Claw 会话已经初始化。
- 确认当前机器没有被系统休眠或网络中断。
- 重新点击“保存并应用”后再试一次。

## 安全说明
- 钉钉原始凭证只保存在 main 进程配置中。
- OpenClaw AI 员工兼容模式不会把钉钉密钥复制到 renderer/store。
- 切回其他模式时，EasyIdea 会恢复 OpenClaw 原始默认模型配置。

## 相关外部文档
- 钉钉 OpenClaw AI 员工：[钉钉官方文档](https://open.dingtalk.com/document/dingstart/build-dingtalk-ai-employees)
- 钉钉 Stream 模式：[钉钉官方文档](https://open.dingtalk.com/document/orgapp/stream-mode-overview)