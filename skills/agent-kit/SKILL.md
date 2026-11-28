---
name: agent-kit
description: agent-kit：统一管理多 agent（Claude Code、WorkBuddy、豆包等）的 skill。当用户提到 agent-kit、要检查/迁移/托管/启用/禁用 skill、要为某个 agent 安装新 skill、或要打开 agent-kit 管理页时使用。
---

# agent-kit — 多 agent skill 统一管理

## 首次使用引导（必须最先执行）

本 skill 可能通过 `npx skills add` 或其他途径单独安装到某个 agent。**每次会话中第一次触发本 skill 时**，先检查初始化标记：

```bash
test -f ~/.agent-kit/.onboarded.json && echo onboarded || echo fresh
```

- 输出 `onboarded` → 直接按后文正常工作，不再提示。
- 输出 `fresh` → 进入引导流程：
  1. **确认 CLI 可用**：`command -v agent-kit`；不可用则给下述命令加前缀 `npx -y @marrviin/agent-kit`（npx 也失败时告知用户安装：`npm i -g @marrviin/agent-kit`，或克隆 agent-kit 仓库 `pnpm build` 后用 `node packages/cli/bin/agent-kit.js`）。
  2. 运行 `agent-kit onboard`，得到扫描汇总（各 agent 的未托管/外链 skill 清单，**含 agent-kit 自身**）。
  3. 把汇总结果呈现给用户，说明"可以把这些 skill 统一托管到 ~/.agent-kit/skills 并做文件迁移（原位置换软链，agent-kit 自身也会启用到各 agent）"，**询问用户是否执行**。
  4. 用户同意 → 运行 `agent-kit onboard --yes`，向用户报告迁移结果（迁移了几项、哪些 agent 启用了 agent-kit）。用户拒绝 → 不做任何迁移，只按用户当下要求处理单个 skill，并说明下次仍会提示。
  5. 执行成功后标记会自动写入（`~/.agent-kit/.onboarded.json`），之后不再提示。若用户明确表示"以后别再问"，也可手动 `touch ~/.agent-kit/.onboarded.json` 跳过。

## 核心概念

- **唯一仓**：所有 skill 统一存放在 `~/.agent-kit/skills/`（目录形态：`<name>/SKILL.md`，或平铺 `<name>.md`）。
- **软链共享**：各 agent 的 skill 目录里放软链指向仓内条目，agent 侧不存副本。
- **agent 注册表**：内置 3 个（见下表），支持自定义扩展。

| agentId | 名称 | skillsDir |
| --- | --- | --- |
| `claude-code` | Claude Code | `~/.claude/skills` |
| `workbuddy` | WorkBuddy | `~/.workbuddy/skills` |
| `doubao` | 豆包（仅 macOS） | `~/Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace/.user_skills`（隐藏目录，Finder 需 Cmd+Shift+. ） |

- **自定义 agent**：在 `~/.agent-kit/agents/<id>.json` 放配置即可，CLI 与 web 自动识别；同 id 文件可覆盖内置定义。或用命令 `agent-kit agent add <id> --name <显示名> --dir <skillsDir> [--note <备注>] [--icon <图标路径>]`。skillsDir 支持 `~`。配置示例：

```json
{ "id": "trae", "name": "Trae", "skillsDir": "~/.trae/skills", "note": "备注", "icon": "/icons/trae.png" }
```

- **状态分类**：已托管（软链→仓）/ 未托管（真实目录或文件）/ 外部链接（软链指向仓外，可托管：目标 move 入仓、原位置留软链）/ 失效链接 / 未启用（agent 目录无此条目，仓里有）。

## 接入新 agent（完整步骤）

当用户想用 agent-kit 管理一个新 agent（Trae、Codex、Cursor 等）时，按以下步骤操作：

1. **找到它的 skill 目录**：常见位置 `~/.<agent>/skills`、`~/Library/Application Support/<Agent>/...`（macOS Electron 类应用常藏在隐藏子目录，如豆包的 `.user_skills`）。不确定时问用户，或在该应用的配置/日志里搜 `SKILL.md` / `skills` 关键字。**注意**：skill 目录必须是"每个 skill 一个子目录（含 SKILL.md）或平铺 .md 文件"的 Anthropic 格式，否则托管后 agent 识别不了。
2. **注册**（两种方式等价）：
   ```bash
   agent-kit agent add trae --name "Trae" --dir ~/.trae/skills --note "Trae IDE"
   ```
   或手工写 `~/.agent-kit/agents/trae.json`：
   ```json
   { "id": "trae", "name": "Trae", "skillsDir": "~/.trae/skills", "note": "备注", "icon": "/icons/trae.png" }
   ```
   字段：`id`（kebab-case，即 agentId）、`name`（显示名）、`skillsDir`（支持 `~`）、`note`/`icon` 可选。同 id 配置会**覆盖内置定义**（可用来改内置 agent 的路径）。
3. **验证**：`agent-kit agent list`（应显示新 agent 且目录存在），然后 `agent-kit check` 查看它的 skill 分类。
4. **托管与启用**：`agent-kit adopt trae --all`（把它的存量 skill 迁入仓）+ `agent-kit enable trae <name>`（按需启用仓里的 skill）。
5. **图标**（可选）：图标放 `packages/web/public/icons/<id>.png` 后配 `icon: "/icons/<id>.png"`；或直接给任意 URL。

删除：`agent-kit agent remove trae`（仅删配置文件，不动 skill 文件和软链；内置 agent 不可删）。

## skill 编写规范

- **推荐目录形态**：`~/.agent-kit/skills/<name>/SKILL.md`，可附带 `references/`（参考文档）、`scripts/`（脚本）；单文件形态 `<name>.md` 仅适合极简 skill。
- **frontmatter 必填**：`name`（与目录名一致，kebab-case）、`description`（决定 agent 何时触发——写清功能 + 触发场景/关键词，支持 `>-` 多行）。
- **正文**：核心用法 + 快速示例放 SKILL.md；完整参数表、错误码等拆到 references/，按需加载。

## agent 安装新 skill 的标准流程

当用户要为某个 agent 创建/安装一个 skill 时，按以下顺序操作：

1. **写 skill 进仓**：创建 `~/.agent-kit/skills/<name>/SKILL.md`（frontmatter 必须含 `name`、`description`；目录名即 skill 名，用 kebab-case）。
2. **按 agent 启用**：`agent-kit enable <agentId> <name>`——在 agent 的 skillsDir 创建软链。给多个 agent 用就依次 enable 多个 agentId。
3. **验证**：`agent-kit check` 确认目标 agent 下该 skill 显示"已托管"；或 `curl http://127.0.0.1:5231/api/state`。

注意事项：
- **不要**直接往 agent 的 skillsDir 写真实目录——那会成为"未托管"状态，还需要二次迁移。
- **不要**手动 ln -s——用 enable/disable 命令，保证与仓状态一致。
- enable 时 agent 的 skillsDir 不存在会**自动创建**；agent-kit 仓里没有该 skill 则报错。
- 同名冲突时仓条目被 overwrite 会丢内容，默认用 `--on-conflict skip` 或 rename。

## 危险操作与副作用

- `--on-conflict overwrite`：**删除** agent-kit 仓内同名条目后迁入新内容，不可恢复——先确认仓里版本不再需要。
- adopt 外链 skill 会把源仓库里的目录**替换成软链**：源仓库 git status 会出现"删除 + 未跟踪软链"，提交前需人工确认；源仓库若还直接引用该目录（非软链解析），行为不变（realpath 可解析）。
- disable 只删 agent 侧软链，永不触碰仓内和源目录的真实文件；发现"失效链接"通常是源仓库移动/删除了 skill，enable 会报错提示仓里不存在。

## 命令速查

```bash
agent-kit check                                # 检查全部 agent 的 skill 托管状态
agent-kit adopt <agentId> [--all] [names...]   # 未托管/外链 skill 迁入仓（--on-conflict skip|overwrite|rename）
agent-kit enable <agentId> <names...>          # 对 agent 启用（建软链）
agent-kit disable <agentId> <names...>         # 对 agent 禁用（只删软链，真实目录永远不删）
agent-kit agent list                           # 列出已注册 agent
agent-kit agent add <id> --name <名> --dir <skillsDir> [--note <备注>]   # 注册自定义 agent
agent-kit agent remove <id>                    # 删除自定义 agent 配置（内置 agent 不可删）
agent-kit ui [--port 5231] [--no-open]         # 启动 web 管理页
```

## REST API（ui 运行时，默认 http://127.0.0.1:5231）

- `GET /api/state`：全量状态（agents/kit/log）
- `POST /api/adopt`：`{agentId, names, onConflict}` 迁移
- `POST /api/skill/toggle`：`{agentId, name, action: "enable"|"disable"}` 启用/禁用
- `POST /api/reveal`：`{agentId|where:"kit", name?, revealBase?}` Finder 定位（revealBase=true 打开目录本身）
- `GET /api/events`：SSE 操作日志流

## 典型对话

- "把这个 skill 装到豆包" → 确认仓里有该 skill（没有则先按标准流程第 1 步创建），然后 `agent-kit enable doubao <name>`。
- "agent 目录里有个 skill 帮我托管" → `agent-kit adopt <agentId> <name>`。
- "这个 skill 我不想让它用了" → `agent-kit disable <agentId> <name>`（软链删除，仓里保留，随时 enable 恢复）。
- "接入一个新的 agent（比如 Trae / Codex）" → 按「接入新 agent（完整步骤）」章节操作：找目录 → `agent add` → check → adopt/enable。

