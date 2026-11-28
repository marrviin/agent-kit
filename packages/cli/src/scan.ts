import fs from "node:fs";
import path from "node:path";
import type { AgentDef } from "./agents.js";
import { kitSkillsDir, parseFrontmatter, defaultKitRoot } from "./kit.js";

export type EntryStatus = "managed" | "unmanaged" | "external-link" | "broken-link";

export interface AgentSkillEntry {
  name: string;
  /** 条目在 agent skillsDir 里的形态 */
  kind: "dir" | "file";
  status: EntryStatus;
  /** 软链接的真实指向（managed / external-link / broken-link 时有值） */
  target?: string;
  /** managed 时：对应 agent-kit 仓里的条目名 */
  kitName?: string;
  /** 从 SKILL.md / frontmatter 解析出的展示信息 */
  meta: { name?: string; description?: string };
}

function readMeta(p: string, kind: "dir" | "file"): { name?: string; description?: string } {
  try {
    const file = kind === "dir" ? path.join(p, "SKILL.md") : p;
    return parseFrontmatter(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/** 软链链路是否经过统一仓（首跳或中间任意一跳落在 kitDir 内，如 agent → 仓内条目 → 仓库真实目录） */
function linkChainEntersKit(entryPath: string, kitDir: string): string | undefined {
  let cur = entryPath;
  for (let hop = 0; hop < 10; hop++) {
    const st = fs.lstatSync(cur, { throwIfNoEntry: false });
    if (!st?.isSymbolicLink()) return undefined;
    let target: string;
    try {
      target = fs.readlinkSync(cur);
    } catch {
      return undefined;
    }
    if (!path.isAbsolute(target)) target = path.resolve(path.dirname(cur), target);
    // 匹配依据是"目标的所在目录"是否为仓内（而非最终 realpath——链尾可能指向仓外的仓库目录）
    let parentReal: string | undefined;
    try {
      parentReal = fs.realpathSync(path.dirname(target));
    } catch {
      parentReal = undefined;
    }
    if (parentReal && (parentReal === kitDir || parentReal.startsWith(kitDir + path.sep))) {
      // 返回链路上进入仓时的那一跳条目名
      return path.basename(target);
    }
    cur = target;
  }
  return undefined;
}

/** 扫描单个 agent 的全局 skillsDir，分类每一条目 */
export function scanAgent(agent: AgentDef, kitRoot: string = defaultKitRoot()): {
  exists: boolean;
  entries: AgentSkillEntry[];
} {
  const kitDirRaw = kitSkillsDir(kitRoot);
  // 归一化软链（如 macOS 的 /tmp → /private/tmp），避免前缀比对失配
  let kitDir = kitDirRaw;
  try {
    kitDir = fs.realpathSync(kitDirRaw);
  } catch {
    // 仓目录尚不存在时保持原样
  }
  let names: string[];
  try {
    names = fs.readdirSync(agent.skillsDir);
  } catch {
    return { exists: false, entries: [] };
  }

  const entries: AgentSkillEntry[] = [];
  for (const name of names.sort()) {
    if (name.startsWith(".")) continue;
    const p = path.join(agent.skillsDir, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch {
      continue;
    }

    if (st.isSymbolicLink()) {
      // 链路经过统一仓（含 agent → 仓内软链 → 仓库目录 的多跳情况）即视为已托管
      const kitEntry = linkChainEntersKit(p, kitDir);
      if (kitEntry) {
        const kitPath = path.join(kitDir, kitEntry);
        entries.push({ name, kind: "dir", status: "managed", target: kitPath, kitName: kitEntry, meta: readMeta(kitPath, "dir") });
        continue;
      }
      let real: string | undefined;
      try {
        real = fs.realpathSync(p);
      } catch {
        entries.push({ name, kind: "dir", status: "broken-link", target: fs.readlinkSync(p), meta: {} });
        continue;
      }
      const isFile = fs.lstatSync(real, { throwIfNoEntry: false })?.isFile() ?? false;
      entries.push({
        name,
        kind: isFile ? "file" : "dir",
        status: "external-link",
        target: real,
        meta: readMeta(real, isFile ? "file" : "dir"),
      });
      continue;
    }

    if (st.isDirectory()) {
      entries.push({ name, kind: "dir", status: "unmanaged", meta: readMeta(p, "dir") });
    } else if (st.isFile() && name.endsWith(".md")) {
      entries.push({ name, kind: "file", status: "unmanaged", meta: readMeta(p, "file") });
    }
    // 其余（非 md 文件等）忽略
  }
  return { exists: true, entries };
}
