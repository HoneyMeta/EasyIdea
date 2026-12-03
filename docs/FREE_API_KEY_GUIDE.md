# EasyIdea 免费 / 试用 API Key 获取指南

更新时间：2026-03-15

这份文档是给 EasyIdea 用户用的快速上手说明，方便大家自己申请 API Key，并配置到 EasyIdea 里使用。

> 说明
>
> 1. 各平台的免费额度、试用额度、赠金活动、实名要求、绑卡要求都可能随时调整，请以平台官网当天显示为准。
> 2. 本文优先整理“当前仍可自行注册并创建 Key”的平台。
> 3. 如果某个平台当天没有免费额度了，也通常仍然可以先注册、先建 Key，后续再看活动或充值。

## 一、先说结论：优先推荐这几家

如果你只是想尽快在 EasyIdea 里用起来，推荐优先顺序：

1. **Gemini**：官方文档明确有 Free Tier，申请简单。
2. **Groq**：速度快，适合聊天和代码场景，开发者控制台创建 Key 很方便。
3. **OpenRouter**：官方有 `:free` 免费模型集合，适合尝鲜和多模型切换。
4. **Hugging Face**：官方文档明确有每月免费 credits。
5. **NVIDIA**：适合体验 NVIDIA 生态模型与 API。
6. **SiliconFlow（硅基流动）**：国内访问体验通常更友好，是否有免费额度以控制台当天显示为准。
7. **BigModel（智谱）**：官方文档当前明确列出了免费模型，适合国内用户先跑通。

## 二、配置到 EasyIdea 的通用步骤

拿到 API Key 后，在 EasyIdea 里按下面做：

1. 打开 **设置**。
2. 进入 **AI 提供商 / Providers**。
3. 选择你申请 Key 的平台。
4. 将 **API Key** 粘贴进去。
5. 如果是系统内置提供商，通常 **Base URL / API Host 不需要手动改**。
6. 保存后，选一个该平台模型，发一句“你好”测试即可。

如果你使用的是自定义 OpenAI 兼容配置，可以参考以下地址：

- Gemini：`https://generativelanguage.googleapis.com`
- Groq：`https://api.groq.com/openai`
- OpenRouter：`https://openrouter.ai/api/v1/`
- Hugging Face：`https://router.huggingface.co/v1/`
- NVIDIA：`https://integrate.api.nvidia.com`
- SiliconFlow：`https://api.siliconflow.cn`
- BigModel（智谱）：`https://open.bigmodel.cn/api/paas/v4`

## 三、各平台申请方法

### 1) Gemini

**适合谁**

- 想要最省事地先跑起来。
- 希望直接使用 Google 官方模型。

**官方入口**

- API Key 页面：<https://aistudio.google.com/app/apikey>
- 文档：<https://ai.google.dev/gemini-api/docs>
- 定价页：<https://ai.google.dev/gemini-api/docs/pricing>

**怎么拿 Key**

1. 打开 API Key 页面并登录 Google 账号。
2. 进入 AI Studio 后创建 API Key。
3. 复制 Key，回到 EasyIdea 粘贴保存。

**补充说明**

- Google 官方文档当前明确区分了 **Free Tier** 和 **Paid Tier**。
- 如果你只是个人学习、测试 EasyIdea，大多数人会先从 Gemini 开始。

### 2) Groq

**适合谁**

- 想要高速度响应。
- 主要跑对话、代码、轻量推理。

**官方入口**

- 控制台 / Keys：<https://console.groq.com/keys>
- Quickstart：<https://console.groq.com/docs/quickstart>
- Pricing：<https://groq.com/pricing/>

**怎么拿 Key**

1. 注册并登录 Groq 开发者账号。
2. 进入 `Keys` 页面。
3. 创建新的 API Key。
4. 复制后填入 EasyIdea。

**补充说明**

- Groq 官方 Quickstart 明确提供 `Create Developer Account` 与 `Generate an API Key` 流程。
- Pricing 页面当前提供了 `Developer` / `Free` 的入口信息；具体限制以账号当天显示为准。

### 3) OpenRouter

**适合谁**

- 想要一个 Key 切很多模型。
- 想优先体验免费模型。

**官方入口**

- API Keys：<https://openrouter.ai/settings/keys>
- Quickstart：<https://openrouter.ai/docs/quick-start>
- 免费模型页：<https://openrouter.ai/models?max_price=0>

**怎么拿 Key**

1. 注册 OpenRouter 账号。
2. 打开 `API Keys` 页面创建 Key。
3. 将 Key 粘贴到 EasyIdea 的 OpenRouter 提供商。
4. 模型里优先选择带 `:free` 的模型。

**补充说明**

- OpenRouter 官方文档和模型页当前都明确提供 **Free Models** 入口。
- 免费模型可用性会变动，某个模型没了就换另一个 `:free` 模型。

### 4) Hugging Face

**适合谁**

- 想体验 Hugging Face Inference Providers。
- 想用一个账号试不同提供商路由。

**官方入口**

- Token 页面：<https://huggingface.co/settings/tokens>
- Inference Providers 文档：<https://huggingface.co/docs/inference-providers/index>
- Pricing / Credits：<https://huggingface.co/docs/inference-providers/pricing>

**怎么拿 Key**

1. 注册 Hugging Face 账号。
2. 打开 `Settings -> Access Tokens`。
3. 新建一个 Token。
4. 粘贴到 EasyIdea 里使用。

**补充说明**

- Hugging Face 官方文档当前明确写了每月可用的 **free credits**。
- 免费 credits 用完后，是否继续可用取决于账号和路由方式。

### 5) NVIDIA

**适合谁**

- 想试 NVIDIA 的模型与 API 生态。
- 想体验 Build / NIM 路线。

**官方入口**

- NVIDIA Build：<https://build.nvidia.com/explore/discover>
- 示例模型页：<https://build.nvidia.com/meta/llama-3_1-405b-instruct>
- API 文档：<https://docs.api.nvidia.com/nim/reference/llm-apis>

**怎么拿 Key**

1. 登录 NVIDIA Build。
2. 打开某个模型页面或控制台页面。
3. 按页面引导创建 / 复制 API Key。
4. 回 EasyIdea 填入 NVIDIA 提供商。

**补充说明**

- NVIDIA Build 当前支持直接浏览和接入模型 API。
- 免费试用策略、调用额度、可用模型会变化，按你账号页面显示为准。

### 6) SiliconFlow（硅基流动）

**适合谁**

- 国内网络环境下更在意连通性和速度。
- 想体验 OpenAI 兼容接口风格。

**官方入口**

- API Key 入口：<https://cloud.siliconflow.cn/account/ak>
- 官网：<https://www.siliconflow.cn>
- 文档：<https://docs.siliconflow.cn/>
- 模型页：<https://cloud.siliconflow.cn/models>

**怎么拿 Key**

1. 注册并登录 SiliconFlow。
2. 进入控制台的 API Key 页面。
3. 创建新的 Key。
4. 填到 EasyIdea 的 SiliconFlow 提供商。

**补充说明**

- SiliconFlow 官方文档明确提供“获取 API 密钥”的操作说明。
- 是否有新用户赠送额度、活动赠金或免费模型，请以控制台当天页面为准。


### 7) BigModel（智谱）

**适合谁**

- 更希望优先用国内官方平台。
- 想要有免费模型可直接测试 EasyIdea。
- 既可能走原生接口，也可能走 OpenAI / Claude 兼容接入。

**官方入口**

- 平台首页：<https://open.bigmodel.cn/>
- API Key 管理：<https://open.bigmodel.cn/usercenter/apikeys>

**怎么拿 Key**

1. 注册并登录智谱 BigModel 开放平台。
2. 打开 API Key 管理页创建新的 Key。
3. 复制 Key，回到 EasyIdea 粘贴保存。
4. 如使用通用接口，优先使用官方通用端点：`https://open.bigmodel.cn/api/paas/v4`。

**当前免费模型说明（按 2026-03-15 查询官方文档）**

- 官方“模型概览”当前列出了 `GLM-4.7-Flash` 为免费模型。
- 官方兼容文档当前列出了 `glm-4.5-flash` 为免费模型。
- 官方单模型文档还写明 `GLM-4-Flash-250414` 是“智谱AI 首个免费的大模型 API”。

**补充说明**

- 免费模型是否继续开放、是否限速、是否需要实名认证，可能随时间变化，请以智谱控制台和当日文档为准。
- 智谱官方同时提供 Claude 兼容接入说明；如果后续 EasyIdea 要补更细的智谱接入教程，也很好写。


## 四、给群友的简短建议

如果你是第一次配 EasyIdea，建议这样选：

- **只想最快跑通**：先用 Gemini。
- **想要快**：用 Groq。
- **想白天换很多模型试试**：用 OpenRouter。
- **想再多备一个免费来源**：加上 Hugging Face。
- **国内访问优先**：试 SiliconFlow。
- **想先用国内免费模型跑通**：试 BigModel（智谱）。

## 五、常见问题

### Q1：为什么我注册了，但没有免费额度？

因为免费活动、赠金、试用额度会变，而且不同地区、不同账号状态可能不一样。

### Q2：为什么拿到 Key 还是报错？

常见原因：

- Key 复制时带了空格。
- 平台需要先开通某项服务。
- 模型本身不是免费模型。
- 你在 EasyIdea 里选错了提供商。
- 该平台当天额度已用完。

### Q3：可以把自己的 Key 发到群里共享吗？

**不建议。**

原因很简单：

- 别人能直接消耗你的额度。
- 容易触发风控。
- 你的使用记录会和别人混在一起。
- 一旦泄露，后续很难追查。

建议每个人都自己申请一套 Key。

## 六、群公告可直接复制

下面这段你可以直接发群：

> EasyIdea 新人先别急着找现成 Key，推荐自己申请，安全也稳定。
>
> 可优先试这几家：
>
> 1. Gemini：<https://aistudio.google.com/app/apikey>
> 2. Groq：<https://console.groq.com/keys>
> 3. OpenRouter（免费模型）：<https://openrouter.ai/models?max_price=0>
> 4. Hugging Face：<https://huggingface.co/settings/tokens>
> 5. NVIDIA：<https://build.nvidia.com/explore/discover>
> 6. SiliconFlow：<https://cloud.siliconflow.cn/account/ak>
> 7. BigModel（智谱）：<https://open.bigmodel.cn/usercenter/apikeys>
>
> 申请到 Key 后，去 EasyIdea 设置里找到对应 AI 提供商，把 Key 粘贴进去即可。
>
> 注意：免费额度 / 赠金活动会变，请以官网当天页面为准；不要把自己的 Key 发群里共享。

## 七、参考来源

- Gemini 文档：<https://ai.google.dev/gemini-api/docs>
- Gemini 定价：<https://ai.google.dev/gemini-api/docs/pricing>
- Groq Quickstart：<https://console.groq.com/docs/quickstart>
- Groq Pricing：<https://groq.com/pricing/>
- OpenRouter Quickstart：<https://openrouter.ai/docs/quick-start>
- OpenRouter 免费模型：<https://openrouter.ai/models?max_price=0>
- Hugging Face Inference Providers：<https://huggingface.co/docs/inference-providers/index>
- Hugging Face Pricing：<https://huggingface.co/docs/inference-providers/pricing>
- NVIDIA LLM APIs：<https://docs.api.nvidia.com/nim/reference/llm-apis>
- SiliconFlow 文档：<https://docs.siliconflow.cn/>
- 智谱 API 指引：<https://docs.bigmodel.cn/cn/api/introduction>
- 智谱模型概览：<https://docs.bigmodel.cn/cn/guide/start/model-overview>
- 智谱 Claude 兼容：<https://docs.bigmodel.cn/cn/guide/develop/claude/introduction>
- 智谱免费模型示例：<https://docs.bigmodel.cn/cn/guide/models/free/glm-4-flash-250414>
