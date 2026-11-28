import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SkillMeta {
  name?: string;
  description?: string;
}

export interface KitSkill {
  name: string;
  kind: "dir" | "file";
  meta: SkillMeta;
}

export function defaultKitRoot(): string {
  return path.join(os.homedir(), ".agent-kit");
}

export function kitSkillsDir(root: string = defaultKitRoot()): string {
  return path.join(root, "skills");
}

/** 解析 SKILL.md / markdown 的 frontmatter 里的 name / description（宽松解析，无 YAML 依赖） */
export function parseFrontmatter(text: string): SkillMeta {
  const meta: SkillMeta = {};
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const block = m ? m[1] : "";
  for (const line of block.split(/\r?\n/)) {
    const kv = line.match(/^\s*(name|description)\s*:\s*(.*)\s*$/);
    if (kv) {
      const value = kv[2].replace(/^["']|["']$/g, "");
      if (kv[1] === "name") meta.name = value;
      else meta.description = value;
    }
  }
  return meta;
}

function readMeta(p: string, kind: "dir" | "file"): SkillMeta {
  try {
    const file = kind === "dir" ? path.join(p, "SKILL.md") : p;
    return parseFrontmatter(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/** 列出 agent-kit 统一 skill 仓（~/.agent-kit/skills）里的条目 */
export function listKitSkills(root: string = defaultKitRoot()): KitSkill[] {
  const dir = kitSkillsDir(root);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: KitSkill[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    try {
      const st = fs.lstatSync(path.join(dir, name));
      // 仓内允许软链条目（如 agent-kit 自身链接到仓库 skills/），按解析后的目标分类
      const resolved = st.isSymbolicLink()
        ? (fs.statSync(path.join(dir, name), { throwIfNoEntry: false }) ?? st)
        : st;
      if (resolved.isDirectory()) {
        out.push({ name, kind: "dir", meta: readMeta(path.join(dir, name), "dir") });
      } else if (resolved.isFile() && name.endsWith(".md")) {
        out.push({ name, kind: "file", meta: readMeta(path.join(dir, name), "file") });
      }
    } catch {
      // 忽略读不到/断链的条目
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
