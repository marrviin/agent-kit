export interface SkillMeta {
  name?: string;
  description?: string;
}

export interface KitSkill {
  name: string;
  kind: "dir" | "file";
  meta: SkillMeta;
}

export type EntryStatus = "managed" | "unmanaged" | "external-link" | "broken-link" | "disabled";

export interface AgentSkillEntry {
  name: string;
  kind: "dir" | "file";
  status: EntryStatus;
  target?: string;
  kitName?: string;
  meta: SkillMeta;
}

export interface AgentState {
  id: string;
  name: string;
  skillsDir: string;
  note?: string;
  /** 图标 URL 或站点内路径（如 /icons/xxx.png） */
  icon?: string;
  exists: boolean;
  entries: AgentSkillEntry[];
}

export interface LogEntry {
  ts: string;
  type: "start" | "moved" | "conflict" | "skipped" | "error" | "done" | "disabled" | "enabled";
  name?: string;
  message: string;
}

export interface StateResponse {
  kitRoot: string;
  kitSkillsDir: string;
  kit: KitSkill[];
  agents: AgentState[];
  log: LogEntry[];
  /** ~/.agent-kit/agents/*.json 里解析失败的配置文件 */
  agentConfigErrors?: string[];
}
