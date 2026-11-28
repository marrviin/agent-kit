import fs from "node:fs";
import path from "node:path";
import type { AgentDef } from "./agents.js";
import { kitSkillsDir, defaultKitRoot } from "./kit.js";

export interface ToggleEvent {
  type: "disabled" | "enabled" | "error";
  name?: string;
  message: string;
}

/** 对 agent 禁用一个 skill：仅移除软链，真实文件/目录一律不动 */
export function disableSkill(
  agent: AgentDef,
  name: string,
  emit: (e: ToggleEvent) => void,
  kitRoot: string = defaultKitRoot(),
): void {
  const p = path.join(agent.skillsDir, name);
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!st) {
    emit({ type: "error", name, message: `${name}：${agent.name} 目录里不存在` });
    return;
  }
  if (!st.isSymbolicLink()) {
    emit({ type: "error", name, message: `${name}：不是软链，拒绝删除真实${st.isDirectory() ? "目录" : "文件"}` });
    return;
  }
  // 外链（指向仓外）禁用后无法从仓重新启用，明确拒绝，引导先迁移托管
  try {
    const real = fs.realpathSync(p);
    const kitDirRaw = kitSkillsDir(kitRoot);
    let kitDir = kitDirRaw;
    try {
      kitDir = fs.realpathSync(kitDirRaw);
    } catch {
      // 仓目录不存在时按原路径比较
    }
    const insideKit = real === kitDir || real.startsWith(kitDir + path.sep);
    if (!insideKit) {
      emit({
        type: "error",
        name,
        message: `${name}：外部链接不支持直接禁用（禁用后无法从仓恢复），请先迁移托管（adopt）后再启用/禁用`,
      });
      return;
    }
  } catch {
    // 断链：允许禁用（清理无效软链）
  }
  fs.unlinkSync(p);
  emit({ type: "disabled", name, message: `${agent.name} 已禁用 ${name}（软链已移除）` });
}

/** 对 agent 启用一个 skill：从 agent-kit 仓建软链 */
export function enableSkill(
  agent: AgentDef,
  name: string,
  kitRoot: string = defaultKitRoot(),
  emit: (e: ToggleEvent) => void,
): void {
  const target = path.join(kitSkillsDir(kitRoot), name);
  if (!fs.existsSync(target)) {
    emit({ type: "error", name, message: `${name}：agent-kit 仓里不存在，无法启用` });
    return;
  }
  const p = path.join(agent.skillsDir, name);
  if (fs.lstatSync(p, { throwIfNoEntry: false })) {
    emit({ type: "error", name, message: `${name}：${agent.name} 目录里已有同名条目` });
    return;
  }
  fs.mkdirSync(agent.skillsDir, { recursive: true });
  fs.symlinkSync(target, p);
  emit({ type: "enabled", name, message: `${agent.name} 已启用 ${name}（软链 → ${target}）` });
}
