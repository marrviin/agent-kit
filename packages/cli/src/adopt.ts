import fs from "node:fs";
import path from "node:path";
import type { AgentDef } from "./agents.js";

export type ConflictPolicy = "skip" | "overwrite" | "rename";

export interface AdoptEvent {
  type: "start" | "moved" | "conflict" | "skipped" | "error" | "done";
  name?: string;
  message: string;
}

export interface AdoptResult {
  moved: string[];
  conflicts: string[];
  errors: string[];
}

function moveEntry(src: string, dest: string): void {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EXDEV") {
      fs.cpSync(src, dest, { recursive: true });
      fs.rmSync(src, { recursive: true });
      return;
    }
    throw err;
  }
}

/** 冲突处理：skip 返回 null 表示放弃；overwrite 清掉旧条目；rename 找一个不重名的目标名 */
function pickDest(
  kitDir: string,
  name: string,
  agentId: string,
  policy: ConflictPolicy,
  emit: (event: AdoptEvent) => void,
): string | null {
  const dest = path.join(kitDir, name);
  if (!fs.existsSync(dest)) return dest;
  if (policy === "skip") {
    emit({ type: "conflict", name, message: `${name}：agent-kit 已有同名条目，按策略跳过` });
    return null;
  }
  if (policy === "overwrite") {
    fs.rmSync(dest, { recursive: true });
    emit({ type: "skipped", name, message: `${name}：覆盖 agent-kit 同名条目` });
    return dest;
  }
  let i = 2;
  let destName = `${name}-${agentId}`;
  while (fs.existsSync(path.join(kitDir, destName))) {
    destName = `${name}-${agentId}-${i++}`;
  }
  emit({ type: "skipped", name, message: `${name}：agent-kit 已有同名，改名迁移为 ${destName}` });
  return path.join(kitDir, destName);
}

/**
 * 把 agent 下未托管 / 外链的 skill 托管进 agent-kit 仓：
 * - 真实目录/单文件：move 进仓，原位置换软链。
 * - 外链（软链指向仓外目标）：把真实目标 move 进仓，原目标位置留软链（源目录继续可用），
 *   agent 的软链重建为直指仓内条目（不叠链）。
 */
export function adoptSkills(
  agent: AgentDef,
  kitDir: string,
  names: string[],
  policy: ConflictPolicy,
  emit: (event: AdoptEvent) => void,
): AdoptResult {
  const result: AdoptResult = { moved: [], conflicts: [], errors: [] };
  fs.mkdirSync(kitDir, { recursive: true });
  emit({ type: "start", message: `开始迁移 ${agent.name}（${names.length} 项）→ ${kitDir}` });

  for (const name of names) {
    const src = path.join(agent.skillsDir, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(src);
    } catch {
      result.errors.push(name);
      emit({ type: "error", name, message: `${name}：源条目不存在` });
      continue;
    }

    const isLink = st.isSymbolicLink();
    let sourcePath = src;
    if (isLink) {
      try {
        sourcePath = fs.realpathSync(src);
      } catch {
        result.errors.push(name);
        emit({ type: "error", name, message: `${name}：软链目标不存在（失效链接），无法迁移` });
        continue;
      }
    }

    // 目标已在仓内（已托管链接指向仓）时不能把仓内容 move 进仓自己
    let kitReal = kitDir;
    try {
      kitReal = fs.realpathSync(kitDir);
    } catch {
      // 仓目录刚创建，保持原样
    }
    if (sourcePath === kitReal || sourcePath.startsWith(kitReal + path.sep)) {
      result.errors.push(name);
      emit({ type: "error", name, message: `${name}：目标已在 agent-kit 仓内，无需迁移` });
      continue;
    }

    const dest = pickDest(kitDir, name, agent.id, policy, emit);
    if (!dest) {
      result.conflicts.push(name);
      continue;
    }

    try {
      moveEntry(sourcePath, dest);
      if (isLink) {
        // 真实目标的原位置留软链（源目录/其他引用继续可用），agent 软链重指仓内条目
        fs.symlinkSync(dest, sourcePath);
        fs.unlinkSync(src);
        fs.symlinkSync(dest, src);
        emit({ type: "moved", name, message: `${name}（外链）→ ${path.basename(dest)}：目标已入仓，${sourcePath} 留软链` });
      } else {
        fs.symlinkSync(dest, src);
        emit({ type: "moved", name, message: `${name} → ${path.basename(dest)}（原位置已换软链）` });
      }
      result.moved.push(name);
    } catch (err) {
      result.errors.push(name);
      emit({ type: "error", name, message: `${name}：迁移失败 ${(err as Error).message}` });
    }
  }

  emit({
    type: "done",
    message: `完成：迁移 ${result.moved.length}，冲突 ${result.conflicts.length}，失败 ${result.errors.length}`,
  });
  return result;
}
