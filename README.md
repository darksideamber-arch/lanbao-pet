# 蓝宝桌宠

一个基于 Electron 的桌面宠物助手，支持：

- OpenClaw 聊天接入
- 本地记忆
- 本地日程提醒
- 桌宠状态和简单互动

如果你想看面向使用者的说明，可以直接看 [使用说明.md](./使用说明.md)。

## 目录说明

- `main.js`: Electron 主进程，负责 OpenClaw 请求、IPC、日程检查
- `renderer.js`: 渲染层入口
- `renderer/`: 渲染层模块，拆分为状态、DOM、UI、聊天动作、桌宠动作、壳层事件和拖拽逻辑
- `preload.js`: 安全 IPC 桥
- `index.html`: 页面结构和样式
- `memory.js`: 本地记忆读写和检索
- `scheduler.js`: 本地日程解析和轮询提醒
- `storage.js`: 本地 JSON 存储封装
- `config.example.json`: 配置模板
- `config.local.json`: 本地实际配置

## 环境要求

- Node.js 18+
- npm
- Electron 28

## 安装

```bash
npm install
```

如果 Electron 下载慢，可以保留项目里的 `.npmrc`，它已经配置了镜像。

## 配置

先参考模板：

```bash
cp config.example.json config.local.json
```

然后修改 `config.local.json`：

```json
{
  "openclawBaseUrl": "http://你的服务器IP:18789",
  "openclawGatewayToken": "你的 OpenClaw Gateway Token 或 Password",
  "openclawTarget": "openclaw/default",
  "openclawAgentId": "",
  "openclawBackendModel": "",
  "openclawSessionKey": "",
  "openclawMessageChannel": "",
  "openclawUser": "",
  "openclawEnableLocalTools": false
}
```

最少要填这 3 个字段：

- `openclawBaseUrl`
- `openclawGatewayToken`
- `openclawTarget`

字段语义：

- `openclawTarget` 填 OpenClaw 的 agent target，例如 `openclaw/default` 或 `openclaw/<agentId>`
- `openclawBackendModel` 才是底层 provider/model 覆盖，例如 `openai/gpt-5.4` 或 `qwen3.5-plus`
- `openclawGatewayToken` 对应 Gateway 的 bearer token 或 password
- `openclawEnableLocalTools` 只控制桌宠本地的搜索/记日程桥接，不影响 OpenClaw 网关自身的工具能力
- 如果你误把底层模型名填进 `openclawTarget`，当前版本会自动按 backend override 处理，但更推荐显式写到 `openclawBackendModel`
- 旧字段 `openclawAuthToken`、`openclawModel`、`openclawEnableToolCalls` 仍兼容，但更推荐用上面这组新名字

## OpenClaw 要求

桌宠当前按 OpenClaw Gateway 的 HTTP 接口访问网关：

- `POST /v1/chat/completions`

建议你的 OpenClaw Gateway 至少满足：

- `gateway.mode = "local"`
- `gateway.port = 18789`
- `gateway.bind = "lan"` 或你自己的实际监听方式
- 已开启 `gateway.http.endpoints.chatCompletions.enabled = true`
- `gateway.auth` 已配置非空 token 或 password

注意：

- 有些 OpenClaw 部署上，`GET /v1/models` 可能不存在，或者返回控制台页面而不是 JSON
- 项目当前直接用 `POST /v1/chat/completions` 做启动自检，更适合这类部署

## 启动

```bash
npm start
```

开发模式：

```bash
npm run dev
```

## 检查

语法检查：

```bash
npm run check
```

生成图标资源：

```bash
npm run icons
```

## 打包

目录打包：

```bash
npm run pack
```

正式构建：

```bash
npm run dist
```

按平台构建：

```bash
npm run dist:mac
npm run dist:win
npm run dist:linux
```

当前默认输出目录：

- `dist/`
- mac 目录包：`dist/mac-arm64/蓝宝桌宠.app`

说明：

- 已提供 `npm run icons`，默认会用 `horse_idle.png` 生成打包图标资源
- 当前 mac 打包是本地 ad-hoc 签名，未接入 notarization
- `config.local.json` 不会被带进打包产物

如果要手动测试 OpenClaw：

```bash
curl -X POST http://你的服务器IP:18789/v1/chat/completions \
  -H "Authorization: Bearer 你的token或password" \
  -H "Content-Type: application/json" \
  -d '{"model":"openclaw/default","messages":[{"role":"user","content":"ping"}],"stream":false}'
```

如果你想强制指定底层模型，额外带上：

```bash
-H "x-openclaw-model: qwen3.5-plus"
```

## 当前实现说明

- 聊天历史只保留最近几轮，避免上下文无限增长
- 本地记忆和日程默认写到 Electron `userData` 目录
- 如果检测到旧的源码目录数据文件，会兼容读取

## 后续建议

- 补一个真正的测试脚本，而不只是语法检查
- `renderer/` 还能继续按功能再细拆，比如把聊天和桌宠动作继续分目录
- 如果准备长期维护，建议补打包脚本和发布流程
