import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultKitRoot } from "./kit.js";

export interface AgentDef {
  id: string;
  name: string;
  skillsDir: string;
  note?: string;
  /** 图标 URL 或站点内路径（如 /icons/xxx.png），web 标签页展示 */
  icon?: string;
  /** true = 来自 ~/.agent-kit/agents/*.json 的自定义配置 */
  custom?: boolean;
}

function doubaoSkillsDir(): string {
  return path.join(
    os.homedir(),
    "Library",
    "Application Support",
    "Doubao",
    "Default",
    ".doubao",
    "agent_mode",
    "workspace",
    ".user_skills",
  );
}

function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

const BUILTINS: AgentDef[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    skillsDir: path.join(os.homedir(), ".claude", "skills"),
    note: "全局 skill 目录 ~/.claude/skills",
  },
  {
    id: "workbuddy",
    name: "WorkBuddy",
    skillsDir: path.join(os.homedir(), ".workbuddy", "skills"),
    note: "WorkBuddy（腾讯）用户 skill 目录 ~/.workbuddy/skills",
  },
  ...(process.platform === "darwin"
    ? [
        {
          id: "doubao",
          name: "豆包",
          skillsDir: doubaoSkillsDir(),
          note: "豆包桌面版用户自建 skill（.user_skills）",
        },
      ]
    : []),
];

/** 读取 ~/.agent-kit/agents/*.json 自定义 agent 配置；无效文件跳过并返回原因 */
export function readUserAgents(kitRoot: string): { agents: AgentDef[]; errors: string[] } {
  const dir = path.join(kitRoot, "agents");
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return { agents: [], errors: [] };
  }
  const agents: AgentDef[] = [];
  const errors: string[] = [];
  for (const file of files.sort()) {
    if (!file.endsWith(".json")) continue;
    const fileBase = file.replace(/\.json$/, "");
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as Partial<AgentDef>;
      const id = raw.id ?? fileBase;
      if (!id || !raw.name || !raw.skillsDir) throw new Error("缺少 name 或 skillsDir 字段");
      agents.push({
        id,
        name: raw.name,
        skillsDir: expandHome(raw.skillsDir),
        note: raw.note,
        icon: raw.icon,
        custom: true,
      });
    } catch (err) {
      errors.push(`${file}: ${(err as Error).message}`);
    }
  }
  return { agents, errors };
}

/** 内置 agent + 自定义配置合并；同 id 的自定义配置覆盖内置（可用于改路径） */
export function listAgents(kitRoot: string = defaultKitRoot()): AgentDef[] {
  const { agents } = readUserAgents(kitRoot);
  const merged = new Map(BUILTINS.map((a) => [a.id, a]));
  for (const a of agents) merged.set(a.id, a);
  return [...merged.values()];
}

export function getAgent(id: string, kitRoot: string = defaultKitRoot()): AgentDef | undefined {
  return listAgents(kitRoot).find((a) => a.id === id);
}
