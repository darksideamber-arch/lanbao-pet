# <img src="assets/icon/lanbao-256.png" alt="" width="42" align="absmiddle"> Blumi · 蓝宝桌宠

Blumi 是一款开源桌面宠物助手。它的中文名叫蓝宝，支持 Mac 和 Windows。

[下载 Blumi](https://darksideamber-arch.github.io/lanbao-pet/) · [使用指南](docs/GUIDE.md)

## 主要功能

- **角色工坊**：使用内置艾米尔，或搭配皮肤、人格、台词及内置音色。用 .blumi 分享套装，在工坊里导入或双击文件后确认启用。
- **AI 工作日报**：点工作牌右上角的「日报」（工作牌隐藏时位于输入框旁），或在右键和托盘菜单中打开「AI 工作日报」，通过透明打卡机查看近 30 天的工作小票、复制日报或保存透明 PNG。右键任务可静音本轮或复制任务信息。点击带会话编号的 Codex 任务行跳转，其他工具可以复制任务信息。
- **情境陪伴**：沿用主动闲聊频率，在饭点、深夜、久坐、长任务结束或接连出错时选择合适的问候。

- **AI 对话**：支持直连 DeepSeek / OpenAI 兼容 API，或接入 OpenClaw 网关（流式回复、逐字上屏、快捷复制与新对话）
- **AI 干活状态联动**：监控 DeepSeek Harness / Codex / Claude Code / WorkBuddy 及任意终端长命令，头顶挂实时耗时工作牌、按工具分组的多任务清单，等待确认或出错时可发系统通知
- **本地记忆与可视化管理**：自动记住你的偏好与习惯，也能用「记住：」「忘记：」指令显式记录/删除；另有独立记忆管理窗口可置顶或删除
- **皮肤和性格分开选**。蓝宝、财神爷、牛马、甄嬛传可自由搭配内置或上传的皮肤。默认外观跟随性格。
- **拖拽物理与摸头互动**：惯性滑行、撞边回弹、贴边吸附、记住上次桌面位置、默认跨桌面空间（Space）跟随
- **在场感知**：发呆、自动睡着回血、锁屏/合盖全停、回到工位问好
- **菜单栏托盘与右键菜单**：只留最常用的几项（模式切换、AI 工作日报、设置、退出）；大小、自动勿扰、模型、一键接入工具等都收在「设置…」窗口里
- **提示音**：AI 开工 / 等你确认 / 干完了 / 出错、回复完、吃饭和睡觉、点一下蓝宝时响一声；设置里可开关、调音量，并从 7 类 65 个条目里给每类换音色（「开工」直接借用确认 / 干完了 / 出错 的音效；勿扰时不响）

如果你想看面向使用者的说明，可以直接看 [使用说明.md](./使用说明.md)。

## 直接下载体验（无需配置开发环境）

前往 GitHub Releases 页面下载对应系统的安装包：

- **[下载蓝宝](https://darksideamber-arch.github.io/lanbao-pet/)** · 历史版本和校验文件见 https://github.com/darksideamber-arch/lanbao-pet/releases/latest
  - **macOS (Apple Silicon / M 芯片)**：`lanbao-pet-*-arm64.dmg`
  - **macOS (Intel 芯片)**：`lanbao-pet-*-x64.dmg`
  - **Windows**：`lanbao-pet-*-x64-setup.exe`（安装版）或 `lanbao-pet-*-x64.exe`（绿色便携版，双击即跑）
  - Windows ARM64 也有对应的 `-arm64` 产物

首次使用这样就开始了：
1. **首次打开**。请先确认安装包来自[蓝宝发布页](https://github.com/darksideamber-arch/lanbao-pet/releases/latest)并且你信任它。来源不明、校验失败、提示已损坏或检测到恶意软件时，请停止安装。
   - **[macOS 安全提示](https://darksideamber-arch.github.io/lanbao-pet/#mac-security)**。把蓝宝拖进「应用程序」并从那里双击打开。如果 Apple 无法验证蓝宝，先点「完成」，再进入「系统设置 → 隐私与安全性 → 安全性」，找到蓝宝并点「仍要打开」，按提示确认。
   - **[Windows 安全提示](https://darksideamber-arch.github.io/lanbao-pet/#win-security)**。如果 SmartScreen 仅提示无法识别应用，点「更多信息」，核对文件名后选择「仍要运行」。没有该按钮时请保留系统防护设置。
2. **跟着桌宠向导走**：第一次启动会自动弹出桌宠向导——
   - **起名 + 选性格**（蓝宝猫喵 / 财神爷 / 牛马 / 甄嬛传）
   - **蓝宝怎么玩**：右侧小按钮（爱心 / 精力条 / 小憩 / 干饭 / AI 状态）逐个配上图标讲清楚
   - **提示音**：7 个场景的音效，点 🔊 逐个试听（蓝宝的一大亮点）
   - **设置窗口**：外观 / 勿扰 / 提示音 / AI 对话 / AI 干活状态 / 工具，一页看全
   - **填 API**：API 地址、Key、模型名，点「测试连接」确认能通
   - **一键接入 AI 工具**：自动检测本机的 Codex / DeepSeek Harness / WorkBuddy / Claude Code
   > 首次启动只显示向导。中途关闭会退出应用，下次打开从上次的步骤继续。点「完成，开始玩」后蓝宝才会出现在桌面上。之后可从「设置…」→「桌宠向导」重新打开。
3. **开始玩**：点它聊天、拖到任意角落、右键看更多；详细玩法见 App 内「右键蓝宝 →「设置…」→ 使用指南」

## 目录说明

主进程：

- `main.js`: Electron 主进程，负责 OpenClaw 请求、窗口、托盘、快捷键和 IPC
- `personas.js`: 四种形态的 AI 人设，主进程聊天时按当前形态取用
- `settings.js`: 设置的默认值、校验和读写
- `presence.js`: 在场判定，只读系统空闲时长和锁屏 / 合盖事件
- `drag-physics.js` / `window-motion.js`: 拖拽的惯性、回弹、贴边。前者是纯计算，后者在主进程轮询光标驱动窗口
- `menus.js` / `tray.js`: 托盘菜单与右键菜单。前者是纯数据模板，后者把它变成真正的菜单
- `memory.js`: 本地记忆读写和检索
- `storage.js`: 本地 JSON 存储封装
- `preload.js`: 安全 IPC 桥

渲染层：

- `index.html`: 页面结构和样式
- `renderer/guards.mjs`: 悬停问候、回车发送这类判断的纯函数（不碰 DOM，方便单测）
- `renderer.js` / `renderer/app.mjs`: 渲染层入口
- `renderer/`: 渲染层模块
  - 状态与界面：`state.mjs`、`dom.mjs`、`ui.mjs`、`events.mjs`、`ui-shell-events.mjs`
  - 形态：`forms.mjs`（数据）、`form-switcher.mjs`（自动 / 手动切换）
  - 聊天：`chat-actions.mjs`（动作）、`typewriter.mjs`（逐字上屏的节奏）
  - 桌宠动作与交互：`pet-actions.mjs`、`window-drag.mjs`（轻点 / 拖拽的区分与视觉反馈）
  - 动效：`idle-motion.mjs`（待机小动作的数据与规则）、`motion.mjs`（把它们播出来）
  - 在场与设置：`presence.mjs`、`settings.mjs`

素材与脚本：

- `assets/source/`: 原图留档（PNG），不参与运行，也不会被打进安装包
- `assets/sprites/`: 运行时用的 WebP（最长边 768px），由 `npm run sprites` 生成
- `assets/tray/`: 托盘图标，由 `npm run tray-icon` 生成
- `scripts/`: 素材与图标脚本

配置：

- `config.example.json`: 配置模板
- `config.local.json`: 本地实际配置

## 环境要求

- Node.js 18+
- npm
- Electron 28
- Python 3 + Pillow + numpy（只在重新生成素材和图标时需要）

## 安装

```bash
npm install
```

如果 Electron 下载慢，可以保留项目里的 `.npmrc`，它已经配置了镜像。

## 安全与隐私：API Key 只存在你自己电脑上

蓝宝从设计上就不带任何密钥，每个使用者在**自己机器上**配置自己的 Key：

| 位置 | 存什么 | 会不会上传 |
|---|---|---|
| `~/Library/Application Support/lanbao-pet/config.local.json`（macOS）<br>`%APPDATA%\lanbao-pet\config.local.json`（Windows） | 你的 `apiKey` / 网关 token | ❌ 不在仓库里，不会被提交 |
| 仓库里的 `config.example.json` | 空白占位模板 | ✅ 只有占位值，没有真实 Key |
| 安装包（dmg / exe） | 只有 `config.example.json` | ❌ 不含任何个人配置 |

几条保障：

- `.gitignore` 已包含 `config.local.json`、`.env*`、`memory.json`、`settings.json`，这些文件不会被 `git add` 进来
- CI 的 `verify` job 里有一道 **密钥防呆检查**：如果 `config.local.json` 被提交，或仓库里出现形如 `sk-xxxx`（20 位以上）的真实 Key，构建会直接失败
- 打包清单（`build.files`）里没有 `config.local.json`，所以安装包永远不含本地配置
- `config.local.json` 的文件权限是 `600`（只有当前用户可读写）；老版本留下的 `644` 文件会在启动时自动收紧
- 设置、记忆、聊天记录、API Key 都是「先写临时文件、再一步换成正式文件」的原子写（`safe-write.js`），保存到一半崩溃 / 被强杀不会留下半截文件
- 卸载/重装应用不会动 `config.local.json`，你的 Key 只在你本机

> 如果你不小心提交过 Key：立刻去对应平台**吊销并重新生成**——Git 历史里的内容删掉也能被翻出来。

## 配置

先参考模板：

```bash
cp config.example.json config.local.json
```

然后修改 `config.local.json`。

**方式一：直连 DeepSeek / 其他 OpenAI 兼容 API**

```json
{
  "apiBaseUrl": "https://api.deepseek.com",
  "apiKey": "sk-你的DeepSeek密钥",
  "apiModel": "deepseek-chat"
}
```

（配置了 `apiBaseUrl` / `apiKey` 时优先走直连模式，不会发送 `x-openclaw-*` 请求头；`apiModel` 也可改为 `deepseek-reasoner` 等模型。）

**方式二：接入 OpenClaw 网关**

```json
{
  "openclawBaseUrl": "http://你的服务器IP:18789",
  "openclawGatewayToken": "你的 OpenClaw Gateway Token 或 Password",
  "openclawTarget": "openclaw/default",
  "openclawAgentId": "",
  "openclawBackendModel": "",
  "openclawSessionKey": "",
  "openclawMessageChannel": "",
  "openclawUser": ""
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
- 如果你误把底层模型名填进 `openclawTarget`，当前版本会自动按 backend override 处理，但更推荐显式写到 `openclawBackendModel`
- 旧字段 `openclawAuthToken`、`openclawModel` 仍兼容，但更推荐用上面这组新名字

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
- 蓝宝只在对话时调用 `POST /v1/chat/completions`，不依赖 `/v1/models`

## 启动

```bash
npm start
```

如果启动后窗口没出现、进程直接退出，先看终端环境里有没有 `ELECTRON_RUN_AS_NODE`。一些编辑器的内置终端会带上它，Electron 会被当成普通 Node 运行。去掉再启动：

```bash
unset ELECTRON_RUN_AS_NODE
npm start
```

开发模式（带 `--dev` 参数）：

```bash
npm run dev
```

**改完功能想立刻在源码上验证**，用这个脚本——它会先退掉正在运行的蓝宝（打包版和上一次的开发版都退掉），再用源码启动：

```bash
npm run dev:restart
```

之所以需要它：应用是单实例的，旧进程不退，新进程会直接退出并唤醒旧的那个。

**改完想让它变成日常用的 app**，用这个脚本——它会跑检查、单测、打包，然后替换 `/Applications/蓝宝桌宠.app` 并重启：

```bash
npm run install:mac
```

它会自动识别当前是 arm64 还是 x64。数据目录（配置 / 记忆 / 设置）不受影响，所以改完功能，桌面上的蓝宝马上就是新版。

## 形态说明

蓝宝会保持向导中选择的形态，直到你手动切换。

| 形态 | 图片 | 气泡配色 | AI 人设 |
|---|---|---|---|
| 蓝宝猫喵 | 5 张状态图 | 蓝 | 呆萌温柔的治愈系猫管家（软萌治愈、陪着摸鱼），结尾“喵” |
| 财神爷 | 1 张 | 红，金精力条 | 喜庆招财的财神猫 |
| 牛马 | 5 张 + 咖啡 | 蓝 | 唯唯诺诺的受气包牛马，什么都说“好好好” |
| 甄嬛传 | 1 张 | 宫墙蓝，金精力条 | 宫廷甄嬛风，半文言 |

- 向导或设置里选的性格决定对话风格和互动台词。重启后使用这个性格。
- 右键蓝宝，打开「设置 → 外观」选择性格和皮肤。更换性格时，固定皮肤保持不变。
- 在「设置 → 外观 → 皮肤」选「跟随性格」或固定一套外观。只有选择跟随时，换性格才会换图。
- 财神爷和甄嬛传目前各只有一张图，睡觉、吃饭等状态用同一张图加动效区分

要改内容时：

- 台词、按钮文案、精灵图映射：`renderer/forms.mjs`
- AI 人设和兜底回复：`personas.js`

## 交互与日常使用

更细的说明见 [使用说明.md](./使用说明.md)，这里只列实现上的要点。

拖拽与轻点：

- 按住蓝宝主体可以拖动。渲染层只报告“按下 / 松开”，窗口移动和松手后的惯性、回弹、贴边都在主进程（`window-motion.js`）：不受页面节流影响，缩放后坐标也不会错位
- 松手后有惯性，撞到屏幕边缘会回弹并朝那个方向压扁，甩出去时沿运动方向拉伸；离边缘 10px 内自动贴边；拖动过程中窗口至少露出 60px
- 按住不到 400ms 且位移不到 6px 算“轻点”，等于摸头：亲密度 +1、说一句撒娇台词、身体压一下再弹回来

等回复与上屏：

- 等回复时头顶出现 💭、气泡里的台词后面跟三个小点、身体轻轻摇；第一个字到达就收起
- 回复逐字上屏，速度有下限（每秒 45 个字），落后越多显示越快；流结束后剩下的字改成线性放完，一定在 2.5 秒内结束
- 点一下气泡：剩下的字立刻全部显示，之后 3 秒内不会自动收起
- 上屏过程中只显示到一半的 Markdown 标记会被补齐，不会露出 `**` 或反引号

在场感知（`presence.js` + `renderer/presence.mjs`）：

- 只读系统的空闲时长和锁屏 / 合盖事件，不装键盘钩子，也不记录按键内容
- 空闲 90 秒进入发呆（away）：不再主动碎碎念、不做待机小动作
- 空闲超过“离开后睡着”的设定后睡着回血（sleep），回满也不自己醒，等人回来叫醒
- 锁屏或合盖（locked）：换成睡姿、动画全停；解锁后先按“人在”处理 30 秒
- 回到工位后叫醒并说一句“回来问好”
- 主进程每 10 秒报告一次在场状态，渲染层的处理是幂等的：被打断的动作会在下一个周期补上

待机小动作：

- 每隔 5–12 秒做一个 0.9–1.6 秒的小动作（呼吸、摇摆、小跳、歪头），其余时间完全静止
- 取代了原来的无限循环浮动动画。隐藏的图层不跑状态动画，气泡的毛玻璃模糊也已去掉
- 系统开了“减弱动态效果”时不播

托盘、菜单与快捷键：

- 菜单栏托盘有正常、待命、勿扰三种模式，以及「找回蓝宝」「AI 工作日报」「设置…」和退出
- 右键菜单可切换模式、打开 AI 工作日报、设置或退出
- `⌘⇧9`（Windows / Linux 为 `Ctrl+Shift+9`）切换正常和待命模式
- 大小有 75% / 100% / 125% / 150% 四档，缩放时保持底边和水平中心不动
- 开机自启只在打包后的 app 里可改：开发模式下系统登记的会是 Electron 自己
- 有托盘之后蓝宝不在程序坞和 `⌘Tab` 里出现

其他：

- 只允许运行一个蓝宝：再点一次图标只是把已有的那只叫出来
- 窗口平时不可聚焦，点蓝宝、拖蓝宝都不会把编辑器的键盘焦点抢走；只在点输入框要打字时临时拿焦点，失焦后归还
- 勿扰模式：开启后蓝宝会隐藏。手动勿扰只在本次运行有效，退出并重新打开蓝宝后默认回到正常模式。自动勿扰仍按设置在全屏应用 / 游戏 / 锁屏时生效。聊天不受影响。
- 窗口高度跟着气泡走，气泡消失后回到基础高度

## 设置窗口

右键蓝宝（或菜单栏托盘）→「设置…」。原来散在菜单里的一大串设置，现在都收在这扇窗口里：

| 分组 | 内容 |
|---|---|
| 外观 | 性格、皮肤、**添加皮肤**（可从一张待机图开始）、大小（75%–150%）、跟随所有桌面、开机自启 |
| 勿扰 | 勿扰模式、自动勿扰（全屏 / 游戏 / 锁屏）、离开后睡着 |
| 提醒 | 喝水提醒、久坐提醒（间隔可选，勿扰时不打扰） |
| 提示音 | 总开关、音量、7 个场景的音色 / 静音下拉 + 试听 |
| AI 对话 | 切换模型、清空对话上下文 |
| AI 干活状态 | 联动开关、等待 / 出错系统通知、一键接入工具（4 个工具）、发送测试状态、复制接入配置 |
| 工具 | 找回蓝宝、使用指南、管理记忆、聊天记录、桌宠向导、打开配置文件、检查更新、备份与迁移 |

设置保存后会显示反馈，部分更改支持撤销。「找回蓝宝」会退出待命或手动勿扰，回到鼠标所在屏幕中央。自动勿扰仍会生效。

### 连接与数据保护

- 「重新检测」检查配置、转发脚本和本机接收器。仅本次监听收到的真实工具事件能更新最近通信时间。演示和手动状态不参与判定。
- 重要日期在本地时间到点提醒，错过后 7 天内补发一次。完成和稍后提醒按当次日期保存，不会取消下一年的安排。打开「管理记忆 → 待处理」，可补看或操作每件事最近一期的未完成提醒，包括超过 7 天的事项。
- 在「管理记忆」添加或编辑记忆时，可逐条勾选「允许蓝宝主动关心这件事」。旧记忆默认不勾选。每天 9 点到 21 点最多一次，重要提醒优先。日期事项在前一天 16 点后或次日问候，其他记忆每条至少间隔 7 天。问候使用本地模板，可在气泡中查看来源或停止问候。
- 在「工具」中用至少 8 位的密码创建加密备份。备份含通用设置、记忆、聊天记录及有效皮肤图片，排除 API 配置、工具授权、窗口位置、开机自启与向导进度。图片合计上限 90 MB，备份文件上限 128 MB。
- 恢复前会用相同密码保存当前数据。可从「查看恢复前备份」管理这些副本。清除聊天或记忆不会清除单独的加密备份。恢复时保留现有皮肤，重名且内容不同的另存。密码不保存在应用内，遗失后无法解密。

## 提示音

`assets/sounds/` 里按场景放好了 7 类音效（`manifest.json` 记着可选清单）。设置 → 提示音里可以开关、调音量、逐类换音色和试听，全部音效都能换。

| 场景 | 什么时候响 | 可选数 |
|---|---|---|
| 开工 | AI 开始干活（第一件活开工时） | 27（借用确认 / 干完了 / 出错 的音效） |
| 等你确认 | AI 停下来等你点头 | 6 |
| 干完了 | AI 把活干完 | 16 |
| 出错 | AI 出错了 | 5 |
| 回复完 | 蓝宝聊天回复上屏结束 | 6 |
| 吃饭 / 睡觉 | 点 🍱 / 💤 | 2 |
| 点一下 | 点一下蓝宝（摸摸）时 | 3（ui bubble click / ui liquid bubble pop / bubble popping） |

- 每一类都可以在下拉里选「**静音**」（不想某个场景有声音就选它）
- 勿扰（手动或自动）和睡觉时不响；同一类别 800ms 内不重复响
- 点爱心、拖拽不响；5 分钟久跑提醒也不响
- 默认音量 60%。关闭总开关、将音量设为零或将单个场景静音时，该场景的试听也会静音。正在播放的 `Audio` 会留引用直到播完，不会被 GC 中途掐断

## 聊天记录

设置 → 工具 →「聊天记录」：能看到最近的对话（时间 + 你 + 蓝宝），可以刷新、清空。

- 落盘在 `userData/chat-history.json`，只留最近 200 条，单条最多 4000 字
- 清空聊天记录不影响当前对话上下文（清上下文走：设置 → AI 对话 → 清空对话上下文）

## AI 干活状态联动

蓝宝内置一个只监听本机 `127.0.0.1` 的轻量 HTTP 接收器（默认端口 `47931`，只收不发，带防 DNS 重绑定和防跨域校验），可以让蓝宝实时替你盯住正在后台工作的 AI Agent 和终端长任务：

- **一键接入工具**：右键蓝宝 → **「设置…」→「一键接入工具」**，打开对应开关即可自动备份并合并写入 **DeepSeek Harness**（`~/.dsh/hooks.json`）、**Codex**、**Claude Code**、**WorkBuddy** 的 Hook 配置；再次点击可干净卸载。
- **一键演示**：菜单里点击 **「发送测试状态」** 可直接观看 `干活中 → 等你确认 → 干完了` 完整效果。
- **工作牌与交互**：
  - 头顶实时显示当前工具、状态、任务详情与紧凑耗时（`<1m` / `3m` / `1h 5m`）；
  - 多任务按工具分组，组内按开始顺序显示任务名的前 10 个字、用时和状态。每条任务完成后保留 1 分钟，可用滚轮、触控板或上下拖动查看。缺少独立任务或会话编号时，同一工具的任务可能合并。Codex 本地检测提取的短标题仅用于本机工作牌和小管家。日报只存汇总数字，主动复制任务信息时会将标题及编号写入剪贴板。
  - 单个任务连续运行超过 5 分钟时触发一次久跑关怀提醒；
  - Codex 结束时会核对会话和轮次，等 3 秒再提醒。若继续工作、等待确认或中断，就取消本次完成提示。启用「Codex 本地状态检测」后，多个独立聊天会分别提示完成，其他任务仍保留在工作牌上。只有旧版 Hook、无法区分子任务时，仍合并提示。
  - 右侧 **📋 按钮**左键恢复工作牌并播报当前进度，右键切换工作牌显示；
  - 可开启 **「等待/出错时系统通知」**，切屏也不错过 AI 审批。
- **等待确认**时，任务行会显示「确认中」。请在对应的 AI 工具中处理。等待超过 30 秒时，状态标记会轻微闪动。
- **× 只是暂时收起**：点一下收起当前这批任务，出现新任务会自己再出来；想关闭工作牌可右键 📋
- **耗时看「距上次动静」**：显示 `刚刚` / `12s 前` / `3m 前` / `1h 前`；超过 3 分钟没上报会转橙色提示可能卡住；结束的活显示 `用时 3m12s`
- **心跳条**：每收到一次上报，牌底一条 2px 绿线从左扫到右再淡出，表示"刚刚有动静"
- **分栏只写有效信息**：每栏两行——第一行平台名 + 耗时，第二行是这件事在做什么；状态由灯色表达，不再重复「平台 · 干活中」
- **状态不会凭空消失**：一件活连续 30 分钟没有任何新事件才会被当作已结束（长构建、长训练期间不刷新也不会被误清）；每条完成项独立计时，1 分钟后自动收起，其他任务不受影响。
- **监控任意终端长命令**：使用项目自带的 `./hooks/lanbao-run.sh <命令>`（例如 `./hooks/lanbao-run.sh npm test`），即可把任何构建/测试/训练脚本接入蓝宝状态。

## 设置文件

在设置窗口（或托盘 / 右键菜单）里改的设置，保存在 Electron `userData` 目录下的 `settings.json`：

```json
{
  "scale": 1,
  "openAtLogin": false,
  "doNotDisturb": false,
  "idleSleepMinutes": 5,
  "soundEnabled": true,
  "soundVolume": 0.6,
  "soundPicks": { "confirm": "dragon-studio-seal-approved-570445.mp3" }
}
```

- `scale`：大小，0.75 / 1 / 1.25 / 1.5 四档
- `openAtLogin`：开机自启，只在打包后的 app 里生效
- `doNotDisturb`：勿扰模式
- `idleSleepMinutes`：离开多久后睡着，3 / 5 / 10 分钟，`0` 表示从不
- `soundEnabled` / `soundVolume` / `soundPicks`：提示音开关、音量（0–1）、每个类别选的音色（音色列表见 `assets/sounds/manifest.json`）

也可以手改。不合法的值会被拉回最接近的合法档位（“从不”需要显式写 `0`）。

## 对话气泡

- **助手气泡**：浅色表面卡片（深色模式下自动变深），左下小尾巴；**用户气泡**：主题色、右对齐、右下尾巴
- 正文 14px / 行高 1.55；Markdown 的代码块、列表、引用都有独立排版
- 超过 5 行**底部渐隐**并出现「展开全文」，展开后可滚动，也可选择「独立阅读」
- 把鼠标移到回复上点「收起」，或在蓝宝窗口有焦点时按 Esc。失败后点「重新发送」可保留输入框中的新草稿
- 出现时 120ms 缩放淡入（`--dur-fast` + `--ease-out`）

## 设计 token 与深色模式

`index.html` 里的样式统一走 `:root` 的 token，不再散落颜色字面量：

- **表面**：`--surface-1/2`（卡片、输入框、按钮底，带毛玻璃材质 `--material-blur`）
- **文字**：`--ink-1/2/3`、`--ink-inverse`
- **状态**：`--state-working/waiting/error/done`
- **圆角**：`--radius-sm/md/lg/pill`
- **动效**：`--dur-fast/base/slow` + `--ease-out`
- **描边阴影**：`--hairline`、`--shadow-card`

深色模式**跟随系统外观**（macOS「外观」里的浅色/深色）：`@media (prefers-color-scheme: dark)` 覆盖表面与文字，
系统一换蓝宝就跟着换，不用重启。深色下卡片是半透明深色材质、投影收敛，避免在浅色壁纸上糊出一圈脏边。

## 素材

运行时用的是 `assets/sprites/` 下的 WebP：11 张，最长边 768px，共约 808K。`assets/source/` 下的 PNG 原图只作留档。

改了原图之后重新生成：

```bash
npm run sprites      # 原图 -> assets/sprites/*.webp
npm run tray-icon    # 从原图裁出托盘图标 -> assets/tray/
npm run icons        # 打包用的应用图标 -> build/
```

`optimize-sprites.py` 缩放时按预乘 alpha 处理，透明边缘不会发黑。托盘图标用的是彩色头部：单色模板图在菜单栏上只是一个剪影，认不出是蓝宝。`npm run icons` 用的是 macOS 自带的 `sips` 和 `iconutil`。

## 检查

语法检查：

```bash
npm run check
```

单元测试：

```bash
npm test
```

测试需要用临时数据目录时，设置 `LANBAO_DATA_DIR`，并在撤掉环境变量之前调用 `memory.js` 导出的 `disposeMemoryForTests()`，否则记忆模块的防抖定时器会把测试数据写进源码目录。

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

- 已提供 `npm run icons`，默认用 `assets/icon/lanbao-1024.png` 生成 Blumi 的 macOS、Windows 和 Linux 图标。Mac 通过 InfoPlist.strings 显示 Blumi，保留安装路径和应用标识以兼容已有设置与工具接入。
- 当前 mac 打包是本地 ad-hoc 签名，未接入 notarization
- `config.local.json` 不会被带进打包产物
- `assets/source/` 也不会被打进安装包，只有 `assets/sprites/`、`assets/tray/` 和 `assets/agents/` 会
- `hooks/` 目录通过 `extraResources` 原样放进 `Contents/Resources/hooks/`，打包后的「一键接入工具」才能找到转发脚本

### 自动更新

Windows 安装版根据处理器架构匹配安装包，下载后重启更新。使用本地签名的 macOS 版和 Windows 便携版会在发现新版本时提示打开下载页，下载后手动替换。GitHub Release 中的两个更新清单分别包含 x64 和 ARM64 文件。

### 发布新版本到 GitHub Releases（维护者）

1. 对齐 package.json、package-lock.json、RELEASE_NOTES.md 和下载页中的版本。核对新增文件和忽略项，运行 npm run check 和 npm test。
2. 提交全部相关文件，推送 main 和对应的 vX.Y.Z 标签。GitHub Actions 会检查代码、测试、构建 Windows 两种架构、启动向导并上传构建产物。也可以手动触发构建。标签构建会生成待核对的草稿，普通推送不会公开发布。
3. 在同一提交的 Mac 环境运行 npm run icons，再分别运行 npx electron-builder --mac --arm64 --publish never 和 npx electron-builder --mac --x64 --publish never。保留两套 DMG、ZIP 和对应的 blockmap。
4. 确认标签草稿中已有两套 Windows 产物。将刚才的两套 Mac 产物和对应 blockmap 传到同一草稿。不要上传单个架构生成的更新清单。
5. 在 GitHub Actions 运行 Verify release draft，选择 main 并填写标签。工作流核对 14 个附件的大小和 SHA-256，生成双架构 latest.yml、latest-mac.yml 与 SHA256SUMS，上传到草稿。脚本不会覆盖同名附件。也可在含 14 个产物的本地目录运行 node scripts/release-files.cjs 产物目录。
6. 确认安装验证通过、两个清单都包含完整架构、下载页指向正确版本后再发布。

Mac 构建使用本地签名，尚未公证。Windows 构建未使用商业签名证书。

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
- 本地记忆默认写到 Electron `userData` 目录，设置写在同一目录的 `settings.json`
- 如果检测到旧的源码目录数据文件，会兼容读取
- 回复的等待时间主要取决于网关的首字延迟，前端能做的是等的时候有表演、来了之后有节奏

## 已知限制

- 目前只在 macOS 上完整验证过；Linux 上托盘需要 libappindicator，Wayland 下全局快捷键可能不生效，Windows 便携版可通过 Releases 获取体验

## 后续建议

- 模块之间靠字段名交接（比如上屏控制器和它的调用方），纯 JavaScript 下名字写错只能靠跑起来发现。建议给渲染层补 JSDoc 类型标注并打开 `tsc --checkJs`，放进 `npm run check`
