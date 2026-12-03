# 科研Claw 飞书远控接入指南

## 目标
- 不依赖公网回调地址。
- 使用飞书官方事件长连接模式，让桌面端直接接收机器人消息。
- 支持消息驱动任务、查询状态、确认/取消待确认动作。

## 后台配置步骤
1. 在飞书开放平台创建企业自建应用。
2. 开启机器人能力，并允许接收消息与发送消息。
3. 进入“事件与回调”。
4. 选择“长连接订阅”而不是 HTTP 回调。
5. 订阅 `im.message.receive_v1` 事件。
6. 记录以下配置项：
   - `App ID`
   - `App Secret`
   - `Verification Token`（可选）
   - `Encrypt Key`（可选）
7. 在 EasyIdea 设置 → 科研Claw → 飞书事件长连接 中填写配置。
8. 点击“校验配置”与“测试连接”，确认状态变为 `connected`。

## 建议权限与事件清单
- 机器人接收用户消息
- 机器人发送消息
- 事件订阅：`im.message.receive_v1`

## 可用命令示例
- `帮我继续整理这篇文献综述`
- `状态`
- `确认`
- `取消`
- `帮我总结当前阶段的问题并继续`

## 排查指南
### 1. 保存后仍显示未绑定
- 检查 `App ID` 与 `App Secret` 是否完整。
- 检查是否误填了旧应用的凭证。

### 2. 测试连接失败
- 确认应用已启用长连接订阅模式。
- 确认机器人能力已经发布到正确的企业环境。
- 确认本机网络可以访问飞书开放平台。

### 3. 能连上但收不到消息
- 确认应用已订阅 `im.message.receive_v1`。
- 确认消息来自私聊或机器人会话，而不是未授权会话。
- 检查是否被企业策略拦截机器人发言。

### 4. 只能查状态，任务没有真正发到科研Claw
- 确认 EasyIdea 主窗口或科研Claw 迷你窗已初始化。
- 确认当前机器上科研Claw 会话处于可用状态。
- 若刚切换凭证，建议重新点一次“保存并应用”。

## 安全说明
- 飞书原始密钥仅保存在 main 进程配置中。
- renderer/store 只保存掩码值与连接状态，不保存 secret 明文。
- 切换凭证后无需改动现有科研Claw 会话。

## 相关外部文档
- 飞书事件长连接：<https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/connection-methods/use-long-connection-to-subscribe-to-events>
