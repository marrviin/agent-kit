import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adoptSkills } from "../src/adopt.js";
import { scanAgent } from "../src/scan.js";
import { listKitSkills, parseFrontmatter } from "../src/kit.js";
import type { AgentDef } from "../src/agents.js";

let tmp: string;
let agentDir: string;
let kitRoot: string;
let kitDir: string;

const agent: AgentDef = { id: "claude-code", name: "Claude Code", skillsDir: "" };

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-kit-test-"));
  agentDir = path.join(tmp, "agent-skills");
  kitRoot = path.join(tmp, ".agent-kit");
  kitDir = path.join(kitRoot, "skills");
  fs.mkdirSync(agentDir);
  agent.skillsDir = agentDir;
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeSkill(name: string, description = `${name} 的描述`): void {
  fs.mkdirSync(path.join(agentDir, name));
  fs.writeFileSync(path.join(agentDir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n正文`);
}

describe("parseFrontmatter", () => {
  it("解析 name 与 description", () => {
    const meta = parseFrontmatter("---\nname: foo\ndescription: \"bar baz\"\n---\nbody");
    expect(meta.name).toBe("foo");
    expect(meta.description).toBe("bar baz");
  });

  it("无 frontmatter 返回空对象", () => {
    expect(parseFrontmatter("hello")).toEqual({});
  });
});

describe("scanAgent", () => {
  it("未托管真实目录 → unmanaged", () => {
    makeSkill("foo");
    const { exists, entries } = scanAgent(agent, kitRoot);
    expect(exists).toBe(true);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "foo", status: "unmanaged", kind: "dir" });
    expect(entries[0].meta.description).toBe("foo 的描述");
  });

  it("指向 kit 的软链 → managed，外部软链 → external-link，断链 → broken-link", () => {
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(kitDir, "in-kit"));
    fs.mkdirSync(path.join(tmp, "elsewhere"));
    makeSkill("foo");
    fs.renameSync(path.join(agentDir, "foo"), path.join(kitDir, "foo"));
    fs.symlinkSync(path.join(kitDir, "foo"), path.join(agentDir, "foo"));
    fs.symlinkSync(path.join(kitDir, "in-kit"), path.join(agentDir, "in-kit"));
    fs.symlinkSync(path.join(tmp, "elsewhere"), path.join(agentDir, "ext"));
    fs.symlinkSync(path.join(tmp, "missing"), path.join(agentDir, "broken"));

    const { entries } = scanAgent(agent, kitRoot);
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    expect(byName.foo.status).toBe("managed");
    expect(byName.foo.kitName).toBe("foo");
    expect(byName["in-kit"].status).toBe("managed");
    expect(byName["in-kit"].kitName).toBe("in-kit");
    expect(byName.ext.status).toBe("external-link");
    expect(byName.broken.status).toBe("broken-link");
  });

  it("指向仓内软链的链式软链（仓条目本身是软链）归为 managed", () => {
    // 场景：仓内 agent-kit 条目本身是指向仓库 skills/ 的软链；agent 软链指向仓内该条目
    const repoSkill = path.join(tmp, "repo", "skills", "agent-kit");
    fs.mkdirSync(repoSkill, { recursive: true });
    fs.writeFileSync(path.join(repoSkill, "SKILL.md"), "---\ndescription: self\n---\n");
    fs.mkdirSync(kitDir, { recursive: true });
    fs.symlinkSync(repoSkill, path.join(kitDir, "agent-kit"));
    fs.symlinkSync(path.join(kitDir, "agent-kit"), path.join(agentDir, "agent-kit"));

    const { entries } = scanAgent(agent, kitRoot);
    const entry = entries.find((e) => e.name === "agent-kit");
    expect(entry?.status).toBe("managed");
    expect(entry?.kitName).toBe("agent-kit");
  });

  it("软链两跳后才进仓也归为 managed", () => {
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(kitDir, "foo"));
    fs.writeFileSync(path.join(kitDir, "foo", "SKILL.md"), "");
    fs.symlinkSync(path.join(agentDir, "..", "mid-link"), path.join(agentDir, "foo"));
    fs.symlinkSync(path.join(kitDir, "foo"), path.join(agentDir, "..", "mid-link"));

    const { entries } = scanAgent(agent, kitRoot);
    const entry = entries.find((e) => e.name === "foo");
    expect(entry?.status).toBe("managed");
    expect(entry?.kitName).toBe("foo");
  });

  it("目录不存在 → exists false", () => {
    agent.skillsDir = path.join(tmp, "nope");
    expect(scanAgent(agent, kitRoot).exists).toBe(false);
  });

  it("kit 里的条目可被列出", () => {
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(kitDir, "alpha"));
    fs.writeFileSync(path.join(kitDir, "alpha", "SKILL.md"), "---\ndescription: alpha\n---\n");
    fs.writeFileSync(path.join(kitDir, "solo.md"), "---\nname: solo\n---\n");
    const kit = listKitSkills(kitRoot);
    expect(kit.map((k) => k.name)).toEqual(["alpha", "solo.md"]);
    expect(kit[0].kind).toBe("dir");
    expect(kit[1].kind).toBe("file");
  });
});

describe("adoptSkills", () => {
  it("move + 软链，扫描结果变 managed", () => {
    makeSkill("foo");
    const events: string[] = [];
    const result = adoptSkills(agent, kitDir, ["foo"], "skip", (e) => events.push(e.type));
    expect(result.moved).toEqual(["foo"]);
    expect(fs.lstatSync(path.join(agentDir, "foo")).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(kitDir, "foo", "SKILL.md"))).toBe(true);
    const { entries } = scanAgent(agent, kitRoot);
    expect(entries[0].status).toBe("managed");
    expect(events).toContain("moved");
    expect(events.at(-1)).toBe("done");
  });

  it("同名冲突 skip：留在原地并计入 conflicts", () => {
    makeSkill("foo");
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(kitDir, "foo"));
    const result = adoptSkills(agent, kitDir, ["foo"], "skip", () => {});
    expect(result.moved).toEqual([]);
    expect(result.conflicts).toEqual(["foo"]);
    expect(fs.existsSync(path.join(agentDir, "foo", "SKILL.md"))).toBe(true);
  });

  it("同名冲突 rename：改名迁移", () => {
    makeSkill("foo");
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(kitDir, "foo"));
    const result = adoptSkills(agent, kitDir, ["foo"], "rename", () => {});
    expect(result.moved).toEqual(["foo"]);
    expect(fs.existsSync(path.join(kitDir, "foo-claude-code", "SKILL.md"))).toBe(true);
  });

  it("同名冲突 overwrite：替换 kit 内条目", () => {
    makeSkill("foo");
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(kitDir, "foo"));
    fs.writeFileSync(path.join(kitDir, "foo", "old.txt"), "");
    const result = adoptSkills(agent, kitDir, ["foo"], "overwrite", () => {});
    expect(result.moved).toEqual(["foo"]);
    expect(fs.existsSync(path.join(kitDir, "foo", "SKILL.md"))).toBe(true);
    expect(fs.existsSync(path.join(kitDir, "foo", "old.txt"))).toBe(false);
  });

  it("软链条目不迁移（报错）", () => {
    fs.mkdirSync(kitDir, { recursive: true });
    fs.symlinkSync(kitDir, path.join(agentDir, "link"));
    const result = adoptSkills(agent, kitDir, ["link"], "skip", () => {});
    expect(result.errors).toEqual(["link"]);
  });

  it("外链托管：真实目标入仓，原位置留软链，agent 软链直指仓", () => {
    const externalDir = path.join(tmp, "external-repo", "clip");
    fs.mkdirSync(externalDir, { recursive: true });
    fs.writeFileSync(path.join(externalDir, "SKILL.md"), "---\ndescription: clip\n---\n");
    fs.symlinkSync(externalDir, path.join(agentDir, "clip"));

    const result = adoptSkills(agent, kitDir, ["clip"], "skip", () => {});
    expect(result.moved).toEqual(["clip"]);

    // 真实目标已移入仓
    expect(fs.existsSync(path.join(kitDir, "clip", "SKILL.md"))).toBe(true);
    // 原目标位置留软链，且解析回仓内条目（源仓库继续可用）
    expect(fs.lstatSync(externalDir).isSymbolicLink()).toBe(true);
    expect(fs.realpathSync(externalDir)).toBe(fs.realpathSync(path.join(kitDir, "clip")));
    // agent 软链直指仓内条目
    expect(fs.lstatSync(path.join(agentDir, "clip")).isSymbolicLink()).toBe(true);
    expect(fs.realpathSync(path.join(agentDir, "clip"))).toBe(fs.realpathSync(path.join(kitDir, "clip")));

    const { entries } = scanAgent(agent, kitRoot);
    expect(entries[0]).toMatchObject({ name: "clip", status: "managed", kitName: "clip" });
  });

  it("外链托管后，指向同一目标的其他 agent 软链通过链式解析归为 managed", () => {
    const externalDir = path.join(tmp, "external-repo", "clip");
    fs.mkdirSync(externalDir, { recursive: true });
    fs.writeFileSync(path.join(externalDir, "SKILL.md"), "");
    fs.symlinkSync(externalDir, path.join(agentDir, "clip"));
    adoptSkills(agent, kitDir, ["clip"], "skip", () => {});

    // 另一个 agent 的软链仍指向原位置，应通过链式解析识别为 managed
    const otherDir = path.join(tmp, "other-agent-skills");
    fs.mkdirSync(otherDir);
    fs.symlinkSync(externalDir, path.join(otherDir, "clip"));
    const other: AgentDef = { id: "doubao", name: "豆包", skillsDir: otherDir };
    const { entries } = scanAgent(other, kitRoot);
    expect(entries[0]).toMatchObject({ name: "clip", status: "managed", kitName: "clip" });
  });
});
