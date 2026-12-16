# 蓝宝桌宠

一个基于 Electron 的开源桌面宠物助手，支持：

- **AI 对话**：支持直连 DeepSeek / OpenAI 兼容 API，或接入 OpenClaw 网关（流式回复、逐字上屏、快捷复制与新对话）
- **AI 干活状态联动**：监控 DeepSeek Harness / Codex / Claude Code / WorkBuddy 及任意终端长命令，头顶挂实时耗时工作牌、多任务悬停清单、点击直达窗口、等待/出错时发系统通知
- **本地记忆与可视化管理**：自动记住你的偏好与习惯，也能用「记住：」「忘记：」指令显式记录/删除；另有独立记忆管理窗口可置顶或删除
- **四种形态切换**：蓝宝、财神爷、牛马、甄嬛传（向导里选的「性格」就是当前形态）；点「变身」按钮 / 右键「变身一次」才会换（独立人设、台词、配色与精灵图）
- **拖拽物理与摸头互动**：惯性滑行、撞边回弹、贴边吸附、记住上次桌面位置、默认跨桌面空间（Space）跟随
- **在场感知**：发呆、自动睡着回血、锁屏/合盖全停、回到工位问好
- **菜单栏托盘与右键菜单**：只留最常用的几项（显示/隐藏、勿扰模式、设置、退出）；大小、自动勿扰、模型、一键接入工具等都收在「设置…」窗口里
- **提示音**：AI 开工 / 等你确认 / 干完了 / 出错、回复完、吃饭和睡觉、点一下蓝宝时响一声；设置里可开关、调音量，并从 7 类 65 个条目里给每类换音色（「开工」直接借用确认 / 干完了 / 出错 的音效；勿扰时不响）

如果你想看面向使用者的说明，可以直接看 [使用说明.md](./使用说明.md)。

## 直接下载体验（无需配置开发环境）

前往 GitHub Releases 页面下载对应系统的安装包：

- **最新正式版下载**：https://github.com/darksideamber-arch/lanbao-pet/releases/latest
  - **macOS (Apple Silicon / M 芯片)**：`lanbao-pet-*-arm64.dmg`
  - **macOS (Intel 芯片)**：`lanbao-pet-*-x64.dmg`
  - **Windows**：`lanbao-pet-*-x64-setup.exe`（安装版）或 `lanbao-pet-*-x64.exe`（绿色便携版，双击即跑）
  - Windows ARM64 也有对应的 `-arm64` 产物

首次使用这样就开始了：
1. **放行安装包**（开源项目没有付费签名证书，系统会先拦一下，这是正常的）：
   - **macOS**：把蓝宝拖进「应用程序」，然后在应用程序里**右键蓝宝桌宠 → 打开 → 再点一次「打开」**。提示「无法验证开发者」是预期行为；如果拖进去后提示「已损坏」，在终端跑一次
     `xattr -dr com.apple.quarantine /Applications/蓝宝桌宠.app` 再打开。
   - **Windows**：便携版 `.exe` 双击即可；SmartScreen 提示「已保护你的电脑」时点**更多信息 → 仍要运行**。
2. **跟着桌宠向导走**：第一次启动会自动弹出桌宠向导——
   - **起名 + 选性格**（蓝宝猫喵 / 财神爷 / 牛马 / 甄嬛传）
   - **蓝宝怎么玩**：右侧小按钮（爱心 / 精力条 / 小憩 / 干饭 / 变身 / AI 状态）逐个配上图标讲清楚
   - **提示音**：7 个场景的音效，点 🔊 逐个试听（蓝宝的一大亮点）
   - **设置窗口**：外观 / 勿扰 / 提示音 / AI 对话 / AI 干活状态 / 工具，一页看全
   - **填 API**：API 地址、Key、模型名，点「测试连接」确认能通
   - **一键接入 AI 工具**：自动检测本机的 Codex / DeepSeek Harness / WorkBuddy / Claude Code
   > 向导要一路走完（没有跳过）；中途关掉窗口，下次启动会再弹。之后想改随时右键 →「设置…」→ 桌宠向导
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

蓝宝默认是本体形态，会偶尔变成财神爷、牛马或甄嬛传，过几分钟再变回来。

| 形态 | 图片 | 气泡配色 | AI 人设 |
|---|---|---|---|
| 蓝宝猫喵 | 5 张状态图 | 蓝 | 呆萌温柔的治愈系猫管家（软萌治愈、陪着摸鱼），结尾“喵” |
| 财神爷 | 1 张 | 红，金精力条 | 喜庆招财的财神猫 |
| 牛马 | 5 张 + 咖啡 | 蓝 | 唯唯诺诺的受气包牛马，什么都说“好好好” |
| 甄嬛传 | 1 张 | 宫墙蓝，金精力条 | 宫廷甄嬛风，半文言 |

- **不会自动切换形态**：向导 / 设置里选的「性格」就是它一直保持的形态
- 手动切换：侧栏“变身”按钮或右键菜单的“变身一次”，按 蓝宝 → 财神爷 → 牛马 → 甄嬛传 轮换；换完会一直保持，直到下次手动再换
- 换性格：设置… → 外观 → 性格（等价于换成那个形态）
- 换性格：设置… → 外观 → 性格（四个形态选一个）；换完当前形态也会马上跟过去
- 财神爷和甄嬛传目前各只有一张图，睡觉、吃饭、冲刺等状态用同一张图加动效区分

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

- 菜单栏托盘：显示 / 隐藏、勿扰模式、设置…、退出（其余设置都在「设置…」窗口里）
- 右键菜单：变身一次、勿扰模式、设置…、显示 / 隐藏、退出
- `⌘⇧9`（Windows / Linux 为 `Ctrl+Shift+9`）显示或隐藏蓝宝
- 大小有 75% / 100% / 125% / 150% 四档，缩放时保持底边和水平中心不动
- 开机自启只在打包后的 app 里可改：开发模式下系统登记的会是 Electron 自己
- 有托盘之后蓝宝不在程序坞和 `⌘Tab` 里出现

其他：

- 只允许运行一个蓝宝：再点一次图标只是把已有的那只叫出来
- 窗口平时不可聚焦，点蓝宝、拖蓝宝都不会把编辑器的键盘焦点抢走；只在点输入框要打字时临时拿焦点，失焦后归还
- 勿扰模式：整个蓝宝隐藏（托盘图标带小月亮）；自动勿扰在全屏应用 / 游戏 / 锁屏时自动生效；聊天不受影响
- 窗口高度跟着气泡走，气泡消失后回到基础高度

## 设置窗口

右键蓝宝（或菜单栏托盘）→「设置…」。原来散在菜单里的一大串设置，现在都收在这扇窗口里：

| 分组 | 内容 |
|---|---|
| 外观 | 性格（= 当前形态）、**皮肤工坊**（自定义蓝宝皮肤）、大小（75%–150%）、跟随所有桌面、开机自启 |
| 勿扰 | 勿扰模式、自动勿扰（全屏 / 游戏 / 锁屏）、离开后睡着 |
| 提醒 | 喝水提醒、久坐提醒（间隔可选，勿扰时不打扰） |
| 提示音 | 总开关、音量、7 个场景的音色 / 静音下拉 + 试听 |
| AI 对话 | 切换模型、清空对话上下文 |
| AI 干活状态 | 联动开关、等待 / 出错系统通知、一键接入工具（4 个工具）、发送测试状态、复制接入配置 |
| 工具 | 使用指南、管理记忆、聊天记录、桌宠向导、打开配置文件、检查更新 |

窗口里的改动和菜单 / 托盘实时同步。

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
- 默认音量 60%；正在播放的 `Audio` 会留引用直到播完，不会被 GC 中途掐断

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
  - 多任务并行时悬停工作牌展开全部任务清单（清单限高 168px，可滚动）；
  - 点击工作牌可尝试切回对应的 IDE / 终端窗口；
  - 单个任务连续运行超过 5 分钟时触发一次久跑关怀提醒；
  - 右侧 **📋 按钮**左键直接播报当前进度，右键（或工作牌右上角 `×`）隐藏/显示；
  - 可开启 **「等待/出错时系统通知」**，切屏也不错过 AI 审批。
- **「等你确认」可以直接点**：等待中的那一行右侧有「去确认 ›」，点一下（或键盘回车）就切到对应工具的窗口；等超过 30 秒提示会轻微呼吸
- **× 只是暂时收起**：点一下收起当前这批任务，出现新任务会自己再出来；想彻底关掉用右键 📋 或菜单里的开关
- **耗时看「距上次动静」**：显示 `刚刚` / `12s 前` / `3m 前` / `1h 前`；超过 3 分钟没上报会转橙色提示可能卡住；结束的活显示 `用时 3m12s`
- **心跳条**：每收到一次上报，牌底一条 2px 绿线从左扫到右再淡出，表示"刚刚有动静"
- **分栏只写有效信息**：每栏两行——第一行平台名 + 耗时，第二行是这件事在做什么；状态由灯色表达，不再重复「平台 · 干活中」
- **状态不会凭空消失**：一件活连续 30 分钟没有任何新事件才会被当作已结束（长构建、长训练期间不刷新也不会被误清）；干完的结果在工作牌上停留 5 分钟再自动收起。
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
- 超过 5 行**底部渐隐**并出现「展开全文」，点一下展开、再点收起，不再用滚动条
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

- 已提供 `npm run icons`，默认会用 `assets/source/pet_idle.png`（蓝宝本体）生成打包图标资源
- 当前 mac 打包是本地 ad-hoc 签名，未接入 notarization
- `config.local.json` 不会被带进打包产物
- `assets/source/` 也不会被打进安装包，只有 `assets/sprites/`、`assets/tray/` 和 `assets/agents/` 会
- `hooks/` 目录通过 `extraResources` 原样放进 `Contents/Resources/hooks/`，打包后的「一键接入工具」才能找到转发脚本

### 自动更新

打包后的版本启动 15 秒后会自动检查更新（开发模式跳过），发现新版本后台下载，下载完发系统通知，点通知就重启安装。菜单里也有「检查更新」。

它依赖 Release 里的**更新元数据**，发版时别忘了传：

| 平台 | 必须上传的文件 |
|---|---|
| macOS | `latest-mac.yml` + `*.zip`（zip 是自动更新的载体，dmg 是给人下载的） |
| Windows | `latest.yml` + `*.exe`（CI 会自动带上） |

元数据由 electron-builder 生成在 `dist/` 下；缺了它，应用会检查更新但永远"没有新版本"。

### 多语言

`locales/` 下按语言放 JSON，`locales/i18n.js` 负责挑选与回退：

- 目前覆盖**主进程**文案（托盘提示、干活状态通知、更新提示）
- `renderer/` 里的台词体量较大，仍是中文；接入方式相同，按需逐步迁移
- 系统语言是 `en*` 用英文，其余回退中文；缺 key 时中文兜底

### 发布新版本到 GitHub Releases（维护者）

仓库已带 `.github/workflows/release.yml`。分工是**CI 负责 Windows、本机负责 macOS**：

macOS runner 按 10 倍分钟计费，账户没有可用额度时 job 会一直排队或被直接取消，把整个 workflow 拖红；
所以默认只在 CI 上跑语法检查、单测和 Windows 便携版，macOS 两个包在本机打（结果同样是 ad-hoc 签名）。

推一个 `v*` 标签时：CI 校验 + 构建 Windows 包，然后**创建或更新该 tag 的 Release**（同一个 tag 已经手动发过就走更新，不会报重复）。

```bash
# 1. 改版本号（package.json 的 version），提交
git commit -am "release: 2.3.1"
# 2. 打标签并推送，剩下的交给 GitHub Actions
git tag v2.3.1
git push origin main --tags
```

推荐的完整发版流程：

```bash
# 1. 本机打 macOS 安装包（arm64 与 x64 各一次，会自动做 ad-hoc 签名）
npm run dist:mac                    # 当前机器的架构
npx electron-builder --mac --x64    # 需要另一个架构时补一次

# 2. 改版本号、提交、打标签
git commit -am "release: 2.3.2"
git tag v2.3.2 && git push origin main v2.3.2

# 3. CI 会构建 Windows 便携版，并创建/更新这个 tag 的 Release
# 4. 到 Release 页面把本机打好的 dmg 拖进附件区
```

产物对应关系：

| 平台 | 谁构建 | 文件名 |
|---|---|---|
| macOS arm64 | 本机 | `蓝宝桌宠-<版本>-arm64.dmg` |
| macOS x64 | 本机 | `蓝宝桌宠-<版本>-x64.dmg` |
| Windows x64 | CI | `蓝宝桌宠-<版本>-x64.exe`（便携版） |

想临时让 CI 也构建 macOS：Actions 页面选 **Build and Release → Run workflow**，勾上 `build_mac` 即可（前提是账户有 macOS runner 额度）。

**关于签名**：现在是 ad-hoc 签名 + 不公证，朋友首次打开需要右键放行（见上面的下载说明）。
如果以后想让用户双击无提示，需要 Apple Developer 账号（$99/年），然后在仓库 Secrets 里配置
`CSC_LINK`（.p12 的 base64）、`CSC_KEY_PASSWORD`，以及公证用的 `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID`，
electron-builder 会自动接管签名与公证。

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
- 如果准备长期维护，建议补打包脚本和发布流程
