# MCP Registry 与内置 Python 运行时说明

## 本版能力
- Windows 与 macOS 安装包各自内置同平台 Python 运行时。
- 用户可以在设置中切换为自定义 Python 解释器。
- PyPI MCP 默认通过 `uvx` 启动，并自动注入当前 Python runtime。
- MCP 市场接入官方 MCP Registry，支持直接安装：
  - `remote`
  - `npm`
  - `PyPI`
- 以下类型首版只展示，不支持一键安装：
  - `NuGet`
  - `OCI`
  - `MCPB`

## Python 运行时行为
### 默认来源
- 首次使用时优先准备内置 Python。
- 如果用户选择了自定义解释器，则切换为 `custom`。
- 点击“恢复内置”后，重新回到 `bundled`。

### 运行方式
- 不依赖系统环境变量。
- 不从 `asar` 内直接执行。
- 首次使用时会把打包内的 runtime payload 解压到应用托管目录。
- 后续所有 Python 相关子进程都通过应用内绝对路径启动。

### 常见操作
- 设置 → MCP 安装依赖
- 查看当前 Python 来源、版本、路径、健康状态
- 选择解释器
- 恢复内置
- 打开托管目录
- 重新校验

## MCP Registry 安装映射
### Remote
- 安装为 `sse` 或 `streamableHttp` 服务器。
- 如果 Registry 声明了请求头字段，会在 EasyIdea 中生成待配置 header。

### npm
- 默认安装为 `bunx` 启动的 `stdio` 服务器。
- 若条目声明了环境变量，会生成空白 env 占位，用户补齐后即可启用。

### PyPI
- 默认安装为 `uvx` 启动的 `stdio` 服务器。
- main 进程会自动注入当前 Python runtime。
- 切换 Python 解释器后，无需逐条重写已安装 MCP 配置。

## 内置 MCP 规则
- 始终显示在“已安装”列表中。
- 允许启停和配置。
- 禁止删除。
- renderer 与 main 都会拒绝卸载操作。
- 持久化层只保存内置项的覆盖信息，不重复写入完整内置定义。

## 常见排查
### 1. PyPI MCP 安装后无法启动
- 检查 `uv` 是否可用。
- 检查当前 Python runtime 状态是否为 `ready`。
- 若切换过自定义解释器，重新点击“重新校验”。

### 2. npm MCP 无法启动
- 检查 `bun` 是否已安装或已由 EasyIdea 安装依赖。
- 检查 registry URL 是否填写正确。

### 3. Remote MCP 可以安装但连接失败
- 检查远端 URL 是否需要额外 headers。
- 检查是否需要 Bearer Token 等密钥。
- 检查本机网络是否能访问对应域名。

## 官方参考
- Python Releases: <https://www.python.org/downloads/>
- Windows embeddable package: <https://docs.python.org/3/using/windows.html#the-embeddable-package>
- MCP Registry: <https://modelcontextprotocol.io/registry>
- Registry API: <https://registry.modelcontextprotocol.io/v0/servers>
