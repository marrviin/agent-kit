import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { disableSkill, enableSkill } from "../src/toggle.js";
import type { AgentDef } from "../src/agents.js";

let tmp: string;
let agentDir: string;
let kitRoot: string;
let kitDir: string;

const agent: AgentDef = { id: "claude-code", name: "Claude Code", skillsDir: "" };

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-kit-toggle-"));
  agentDir = path.join(tmp, "agent-skills");
  kitRoot = path.join(tmp, ".agent-kit");
  kitDir = path.join(kitRoot, "skills");
  fs.mkdirSync(agentDir);
  fs.mkdirSync(kitDir, { recursive: true });
  agent.skillsDir = agentDir;
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeKitSkill(name: string): void {
  fs.mkdirSync(path.join(kitDir, name));
  fs.writeFileSync(path.join(kitDir, name, "SKILL.md"), "---\ndescription: x\n---\n");
}

describe("disableSkill", () => {
  it("移除软链，仓内容保留", () => {
    makeKitSkill("foo");
    fs.symlinkSync(path.join(kitDir, "foo"), path.join(agentDir, "foo"));
    const events: string[] = [];
    disableSkill(agent, "foo", (e) => events.push(e.type), kitRoot);
    expect(fs.lstatSync(path.join(agentDir, "foo"), { throwIfNoEntry: false })).toBeUndefined();
    expect(fs.existsSync(path.join(kitDir, "foo", "SKILL.md"))).toBe(true);
    expect(events).toContain("disabled");
  });

  it("真实目录拒绝禁用", () => {
    fs.mkdirSync(path.join(agentDir, "real"));
    const events: string[] = [];
    disableSkill(agent, "real", (e) => events.push(e.type));
    expect(events).toContain("error");
    expect(fs.existsSync(path.join(agentDir, "real"))).toBe(true);
  });

  it("外链拒绝禁用（禁用后无法从仓恢复）", () => {
    const externalDir = path.join(tmp, "external-repo", "clip");
    fs.mkdirSync(externalDir, { recursive: true });
    fs.writeFileSync(path.join(externalDir, "SKILL.md"), "");
    fs.symlinkSync(externalDir, path.join(agentDir, "clip"));
    const events: string[] = [];
    disableSkill(agent, "clip", (e) => events.push(e.type), kitRoot);
    expect(events).toContain("error");
    // 软链仍在
    expect(fs.lstatSync(path.join(agentDir, "clip")).isSymbolicLink()).toBe(true);
  });

  it("断链允许禁用（清理无效软链）", () => {
    fs.symlinkSync(path.join(tmp, "missing-target"), path.join(agentDir, "broken"));
    const events: string[] = [];
    disableSkill(agent, "broken", (e) => events.push(e.type), kitRoot);
    expect(events).toContain("disabled");
    expect(fs.lstatSync(path.join(agentDir, "broken"), { throwIfNoEntry: false })).toBeUndefined();
  });

  it("不存在的条目报错", () => {
    const events: string[] = [];
    disableSkill(agent, "nope", (e) => events.push(e.type));
    expect(events).toContain("error");
  });
});

describe("enableSkill", () => {
  it("从仓建软链", () => {
    makeKitSkill("foo");
    const events: string[] = [];
    enableSkill(agent, "foo", kitRoot, (e) => events.push(e.type));
    const st = fs.lstatSync(path.join(agentDir, "foo"));
    expect(st.isSymbolicLink()).toBe(true);
    expect(fs.realpathSync(path.join(agentDir, "foo"))).toBe(fs.realpathSync(path.join(kitDir, "foo")));
    expect(events).toContain("enabled");
  });

  it("仓里不存在报错", () => {
    const events: string[] = [];
    enableSkill(agent, "nope", kitRoot, (e) => events.push(e.type));
    expect(events).toContain("error");
  });

  it("agent 目录已有同名条目报错", () => {
    makeKitSkill("foo");
    fs.mkdirSync(path.join(agentDir, "foo"));
    const events: string[] = [];
    enableSkill(agent, "foo", kitRoot, (e) => events.push(e.type));
    expect(events).toContain("error");
  });
});
