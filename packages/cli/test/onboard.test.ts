import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isOnboarded, markOnboarded, runOnboard, scanSummary } from "../src/onboard.js";
import { scanAgent } from "../src/scan.js";
import type { AgentDef } from "../src/agents.js";

let tmp: string;
let agentDir: string;
let kitRoot: string;
let kitDir: string;

const agent: AgentDef = { id: "claude-code", name: "Claude Code", skillsDir: "" };

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-kit-onboard-"));
  agentDir = path.join(tmp, "agent-skills");
  kitRoot = path.join(tmp, ".agent-kit");
  kitDir = path.join(kitRoot, "skills");
  fs.mkdirSync(agentDir);
  agent.skillsDir = agentDir;
  // 仓内预置 agent-kit 自身条目（模拟仓库软链场景用目录即可）
  fs.mkdirSync(kitDir, { recursive: true });
  fs.mkdirSync(path.join(kitDir, "agent-kit"));
  fs.writeFileSync(path.join(kitDir, "agent-kit", "SKILL.md"), "---\ndescription: self\n---\n");
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("onboard", () => {
  it("scanSummary 列出未托管项；未初始化时 onboarded=false", () => {
    fs.mkdirSync(path.join(agentDir, "foo"));
    fs.writeFileSync(path.join(agentDir, "foo", "SKILL.md"), "");
    const summary = scanSummary(kitRoot, [agent]);
    expect(summary.onboarded).toBe(false);
    expect(summary.agents[0].unmanaged).toEqual(["foo"]);
  });

  it("runOnboard 迁移全部待托管项 + 启用 agent-kit 自身 + 写标记", () => {
    fs.mkdirSync(path.join(agentDir, "foo"));
    fs.writeFileSync(path.join(agentDir, "foo", "SKILL.md"), "");

    const result = runOnboard(kitRoot, () => {}, "skip", [agent]);

    expect(result.adopted[0]).toMatchObject({ agentId: "claude-code", moved: ["foo"], errors: [] });
    expect(result.enabledSelf).toEqual(["claude-code"]);
    expect(isOnboarded(kitRoot)).toBe(true);
    // 全部变为已托管
    const { entries } = scanAgent(agent, kitRoot);
    expect(entries.every((e) => e.status === "managed")).toBe(true);
    // 再次扫描：无待托管项
    const after = scanSummary(kitRoot, [agent]);
    expect(after.agents[0].unmanaged).toEqual([]);
    expect(after.agents[0].externalLinks).toEqual([]);
  });

  it("已启用 agent-kit 的 agent 不会重复启用", () => {
    fs.symlinkSync(path.join(kitDir, "agent-kit"), path.join(agentDir, "agent-kit"));
    const result = runOnboard(kitRoot, () => {}, "skip", [agent]);
    expect(result.enabledSelf).toEqual([]);
    expect(result.adopted).toEqual([]);
  });

  it("markOnboarded 幂等，isOnboarded 检测标记", () => {
    expect(isOnboarded(kitRoot)).toBe(false);
    markOnboarded(kitRoot);
    markOnboarded(kitRoot);
    expect(isOnboarded(kitRoot)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(kitRoot, ".onboarded.json"), "utf8")).onboardedAt).toBeTruthy();
  });
});
