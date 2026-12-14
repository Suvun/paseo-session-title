# paseo-session-titles

给每个新会话起一个简短标题的 Paseo 插件：**用会话本身的语言**命名，并把侧边栏里它所在的
workspace 名一起同步。

[English](README.en.md)

## 为什么需要它

Paseo 命名用的是手边现成的东西：

- **会话（agent）名**：你 prompt 的第一行，压掉多余空白后截 60 个字符。长一点的 prompt 会被从句子中间砍断。
- **workspace 名**：本地 workspace 用 git 分支名，于是同一个仓库里开的每个 workspace 全叫 `main`。

侧边栏列的是 workspace，一个仓库里开十几个会话，看起来一模一样，只能挨个手动改名。这个插件把两个名字都换成生成出来的短标题：中文请求给中文标题（不超过 14 个字），英文请求给英文标题（不超过 8 个词），其他语言同理。

## 安装

```sh
paseo plugin add git:starCarlos/paseo-session-title-cn
```

daemon 上要开着插件开关。`config.json` 里没有 `pluginsEnabled` 就当作关闭：

```sh
paseo daemon config set pluginsEnabled true
```

纯服务端插件，没有界面、没有按钮，跑在 daemon 那台机器上。

## 工作方式

在 `agent.turn.after` 这个钩子上，对交互式会话完成的第一轮：

1. 从会话时间线读第一条 `user_message`（取尾部 100 条那一页）；读不到就退回用会话当前标题。
2. 跳过这些情况：是子会话（`parentAgentId` 非空）、后台 agent、插件自己已经改过（agent 元数据里的 `session-titles.title`）、以及被手动改过名的——要求当前标题仍等于 Paseo 自动截取的第一行，或等于插件上次写的那个。
3. 创建一个隐藏的辅助会话（`background: true`、`autoArchive: true`）让它出标题，等它跑完。
4. 用 `paseo agent update <id> --name <标题>` 改名。Paseo 的 SDK 没有「改 agent 名」的接口，只能用 CLI；`PASEO_BIN` 可以指定可执行文件路径。
5. 如果 workspace 名还是默认值（空、`main` 这类分支名、或目录名），或者是插件上次写的，就用 `workspaces.ref(id).setTitle()` 一起改掉。

会话名和 workspace 名保持一致，侧边栏那一行和里面的会话读起来是同一个名字。

## 选哪个模型

辅助会话按顺序取第一个可用的：

1. daemon 环境变量 `SESSION_TITLE_MODEL`，写成 `provider/model`（如 `opencode/other-llm/deepseek-v4.1-flash`、`codex/gpt-6.3-astra`）；
2. 设置 → Host → Metadata 里的第一项（`metadataGeneration.providers`）；
3. 会话自己的 provider 和模型。

长期用第 2 种：把 Metadata 指向一个又快又便宜的模型，命名开销几乎可以忽略。第 3 种意味着用贵模型的会话要自己付一次标题钱。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `SESSION_TITLE_MODEL` | 辅助会话用的 `provider/model`，覆盖 Metadata 和会话自身模型 |
| `PASEO_BIN` | daemon 的 `PATH` 里没有 `paseo` 时，指定它的路径 |

## 它写什么

- 会话上的标题，以及它元数据里的 `session-titles.title`；
- workspace 上的同一个标题，以及它元数据里的 `session-titles.workspaceTitle`。

除此之外不写文件、不存别的状态，自身也不发网络请求。

## 限制

- **只处理新会话。** 老会话要等它下一次完成回复才会被改名，不会批量改写历史。
- **一个会话只改一次。** 之后话题变了也不会更新名字。
- **内置生成器可能抢先。** Paseo 在创建 workspace 时就给它起名；如果那次写入落在插件之后，workspace 会保留英文生成名。英文名不会被强制覆盖——它和手动改名没法区分。
- **每个新会话多一次小模型请求**，并且会创建一个随即归档的隐藏辅助会话。
- **长度是硬截断。** 中文超过 14 字、英文超过 60 字符会被切掉，不会重新问一次。
- **provider 覆盖有限。** 只在 macOS + `opencode` 上实测过；钩子本身与 provider 无关，但 `claude`、`codex` 和 ACP 系 provider 没跑过。

## 排查

| 现象 | 查什么 |
| --- | --- |
| 完全没反应 | `paseo plugin ls` 是不是 `running`？`pluginsEnabled` 是不是 `true`？ |
| `plugin logs` 里每轮都没有输出 | 可能是子会话或后台 agent，这两类都会跳过 |
| 会话名变了，workspace 没变 | workspace 被人改过或已被 Paseo 起过名；只有默认名会被替换 |
| `Expected config.provider in "provider/model" format` | `SESSION_TITLE_MODEL` 缺了模型部分 |
| `spawn paseo ENOENT` | daemon 的 `PATH` 里没有 `paseo`，设 `PASEO_BIN` |

日志：`paseo plugin logs session-titles`。

## 开发

Paseo 在加载时自己编译 TypeScript，没有构建步骤。

```sh
git clone https://github.com/starCarlos/paseo-session-title-cn
cd paseo-session-title-cn
paseo plugin add .            # 以目录插件方式装上当前 checkout
paseo plugin reload session-titles
paseo plugin logs session-titles
```

改完要 reload。daemon 重启后，已打开的会话会在下一次 prompt 前重新 open，所以改了钩子不用重启客户端。

几个踩出来的接口形状：

- 钩子处理器签名是 `(payload, context)`，`context.paseo` 就是 daemon 客户端；
- 时间线条目是 `{ item: { type, text }, timestamp, … }` 套一层，不是扁平的 `{ type, text }`；
- `waitForFinish` 成功的状态是 `"idle"`（不是 `"completed"`），并且直接带 `lastMessage`，省掉一次时间线读取；
- `update_agent` 工具必须显式传 `agentId`，没有「默认当前会话」。

## 许可

MIT
