# agent-kit

pnpm monorepo：`skills + cli + web` 结构。统一管理多 agent（Claude Code、豆包等）的 skill：所有 skill 收在 `~/.agent-kit/skills/`，各 agent 目录放软链共享。

| 包 | 目录 | 说明 |
| --- | --- | --- |
| `@marrviin/agent-kit` | `packages/cli` | CLI + ui 后端（含 `skill/` 目录，随包发布） |
| `@marrviin/agent-kit-web` | `packages/web` | Web 管理页（Vite + React），构建产物输出到 `packages/cli/web-dist/` |

## 托管的 agent

| agent | skillsDir |
| --- | --- |
| claude-code | `~/.claude/skills` |
| workbuddy | `~/.workbuddy/skills` |
| doubao（仅 macOS） | `~/Library/Application Support/Doubao/Default/.doubao/agent_mode/workspace/.user_skills` |

自定义 agent：`agent-kit agent add <id> --name <显示名> --dir <skillsDir>`，或在 `~/.agent-kit/agents/<id>.json` 手工放配置（`{"id","name","skillsDir","note"}`，skillsDir 支持 `~`）；同 id 配置可覆盖内置定义。

## 命令

```bash
pnpm build        # web 先构建 → cli 构建
pnpm dev:web      # web 开发服务器（代理 API 到本地 ui 后端）
pnpm ui           # agent-kit ui：启动管理页并打开浏览器（端口 5231）
pnpm typecheck
pnpm test
```

CLI：

```bash
node packages/cli/bin/agent-kit.js check
node packages/cli/bin/agent-kit.js adopt claude-code --all --on-conflict skip
node packages/cli/bin/agent-kit.js ui
```

