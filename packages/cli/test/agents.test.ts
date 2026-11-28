import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getAgent, listAgents, readUserAgents } from "../src/agents.js";

let tmp: string;
let agentsDir: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-kit-agents-"));
  agentsDir = path.join(tmp, "agents");
  fs.mkdirSync(agentsDir);
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("自定义 agent 配置", () => {
  it("读取 agents/*.json 注册自定义 agent", () => {
    fs.writeFileSync(
      path.join(agentsDir, "trae.json"),
      JSON.stringify({ name: "Trae", skillsDir: "~/.trae/skills", note: "测试" }),
    );
    const { agents, errors } = readUserAgents(tmp);
    expect(errors).toEqual([]);
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({
      id: "trae",
      name: "Trae",
      custom: true,
      note: "测试",
    });
    // ~ 展开
    expect(agents[0].skillsDir).toBe(path.join(os.homedir(), ".trae", "skills"));

    const all = listAgents(tmp);
    expect(all.some((a) => a.id === "trae" && a.custom)).toBe(true);
    expect(all.some((a) => a.id === "claude-code")).toBe(true);
    expect(getAgent("trae", tmp)?.name).toBe("Trae");
  });

  it("同 id 配置覆盖内置定义", () => {
    fs.writeFileSync(
      path.join(agentsDir, "claude-code.json"),
      JSON.stringify({ name: "Claude Code 自定义", skillsDir: "/tmp/my-skills" }),
    );
    const all = listAgents(tmp);
    const cc = all.find((a) => a.id === "claude-code");
    expect(cc?.name).toBe("Claude Code 自定义");
    expect(cc?.skillsDir).toBe("/tmp/my-skills");
    // 覆盖条目只出现一次
    expect(all.filter((a) => a.id === "claude-code")).toHaveLength(1);
  });

  it("无效 JSON / 缺字段：跳过并报告错误", () => {
    fs.writeFileSync(path.join(agentsDir, "bad.json"), "{not json");
    fs.writeFileSync(path.join(agentsDir, "missing.json"), JSON.stringify({ name: "缺 dir" }));
    const { agents, errors } = readUserAgents(tmp);
    expect(agents).toHaveLength(0);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("bad.json");
    const all = listAgents(tmp);
    expect(all.some((a) => a.id === "bad")).toBe(false);
  });

  it("非 json 文件被忽略；agents 目录不存在时返回空", () => {
    fs.writeFileSync(path.join(agentsDir, "readme.md"), "hi");
    expect(readUserAgents(tmp).agents).toHaveLength(0);
    expect(readUserAgents(path.join(tmp, "nope")).agents).toHaveLength(0);
  });
});
