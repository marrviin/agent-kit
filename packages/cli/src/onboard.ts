import fs from "node:fs";
import path from "node:path";
import { defaultKitRoot, kitSkillsDir } from "./kit.js";
import { listAgents } from "./agents.js";
import type { AgentDef } from "./agents.js";
import { scanAgent } from "./scan.js";
import { adoptSkills, type AdoptEvent, type ConflictPolicy } from "./adopt.js";
import { enableSkill, type ToggleEvent } from "./toggle.js";

export interface OnboardSummary {
  onboarded: boolean;
  agents: {
    id: string;
    name: string;
    exists: boolean;
    unmanaged: string[];
    externalLinks: string[];
  }[];
}

export function flagPath(kitRoot: string = defaultKitRoot()): string {
  return path.join(kitRoot, ".onboarded.json");
}

export function isOnboarded(kitRoot: string = defaultKitRoot()): boolean {
  return fs.existsSync(flagPath(kitRoot));
}

export function markOnboarded(kitRoot: string = defaultKitRoot()): void {
  fs.mkdirSync(kitRoot, { recursive: true });
  fs.writeFileSync(flagPath(kitRoot), `${JSON.stringify({ onboardedAt: new Date().toISOString() }, null, 2)}\n`);
}

export function scanSummary(kitRoot: string = defaultKitRoot(), agents: AgentDef[] = listAgents(kitRoot)): OnboardSummary {
  return {
    onboarded: isOnboarded(kitRoot),
    agents: agents.map((agent) => {
      const { exists, entries } = scanAgent(agent, kitRoot);
      return {
        id: agent.id,
        name: agent.name,
        exists,
        unmanaged: entries.filter((e) => e.status === "unmanaged").map((e) => e.name),
        externalLinks: entries.filter((e) => e.status === "external-link").map((e) => e.name),
      };
    }),
  };
}

export interface OnboardResult {
  adopted: { agentId: string; moved: string[]; conflicts: string[]; errors: string[] }[];
  enabledSelf: string[];
}

/**
 * 一键托管：迁移全部 agent 的未托管/外链 skill，并把 agent-kit 自身 enable 到每个 agent。
 * 冲突一律 skip（首次托管以不破坏现有内容为先）。
 */
export function runOnboard(
  kitRoot: string = defaultKitRoot(),
  emit: (e: AdoptEvent | ToggleEvent) => void,
  policy: ConflictPolicy = "skip",
  agents: AgentDef[] = listAgents(kitRoot),
): OnboardResult {
  const kitDir = kitSkillsDir(kitRoot);
  const result: OnboardResult = { adopted: [], enabledSelf: [] };
  for (const agent of agents) {
    const { exists, entries } = scanAgent(agent, kitRoot);
    const targets = entries.filter((e) => e.status === "unmanaged" || e.status === "external-link").map((e) => e.name);
    if (exists && targets.length > 0) {
      const r = adoptSkills(agent, kitDir, targets, policy, emit);
      result.adopted.push({ agentId: agent.id, moved: r.moved, conflicts: r.conflicts, errors: r.errors });
    }
    // agent-kit 自身启用到该 agent（仓里已有 agent-kit 条目；已启用则报错跳过，无害）
    if (exists) {
      const selfEntry = entries.find((e) => e.name === "agent-kit");
      if (!selfEntry) {
        enableSkill(agent, "agent-kit", kitRoot, emit);
        result.enabledSelf.push(agent.id);
      }
    }
  }
  markOnboarded(kitRoot);
  emit({ type: "done", message: "onboard 完成：已标记 ~/.agent-kit/.onboarded.json，后续不再提示" });
  return result;
}
