import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import { listAgents, getAgent } from "./agents.js";
import { defaultKitRoot, kitSkillsDir, listKitSkills } from "./kit.js";
import { scanAgent } from "./scan.js";
import { adoptSkills, type ConflictPolicy } from "./adopt.js";
import { disableSkill, enableSkill } from "./toggle.js";
import { isOnboarded, runOnboard, scanSummary } from "./onboard.js";

const program = new Command();

const STATUS_LABEL: Record<string, string> = {
  managed: "已托管",
  unmanaged: "未托管",
  "external-link": "外部链接",
  "broken-link": "失效链接",
};

function printCheck(): void {
  const kitRoot = defaultKitRoot();
  for (const agent of listAgents()) {
    console.log(`\n■ ${agent.name}（${agent.skillsDir}）`);
    const { exists, entries } = scanAgent(agent, kitRoot);
    if (!exists) {
      console.log("  目录不存在");
      continue;
    }
    if (entries.length === 0) {
      console.log("  （空）");
      continue;
    }
    for (const e of entries) {
      const desc = e.meta.description ? ` — ${e.meta.description}` : "";
      const extra = e.status === "external-link" ? ` → ${e.target}` : "";
      console.log(`  [${STATUS_LABEL[e.status]}] ${e.name}${extra}${desc}`);
    }
  }
  const kit = listKitSkills(kitRoot);
  console.log(`\n■ agent-kit 仓（${kitSkillsDir(kitRoot)}）共 ${kit.length} 项`);
}

program
  .name("agent-kit")
  .description("多 agent skill / MCP 统一管理")
  .version("0.1.0");

program
  .command("agent")
  .description("管理 agent 注册配置（~/.agent-kit/agents/*.json）")
  .argument("<action>", "list | add | remove")
  .argument("[id]", "agent id（add/remove 用）")
  .option("--name <name>", "显示名称（add 用）")
  .option("--dir <dir>", "skills 目录路径，支持 ~（add 用）")
  .option("--note <note>", "备注（可选）")
  .option("--icon <icon>", "图标 URL 或路径，如 /icons/xxx.png（可选）")
  .action((action: string, id: string | undefined, opts: { name?: string; dir?: string; note?: string; icon?: string }) => {
    const kitRoot = defaultKitRoot();
    const agentsDir = path.join(kitRoot, "agents");
    if (action === "list") {
      for (const a of listAgents(kitRoot)) {
        const custom = a.custom ? "（自定义）" : "";
        const exists = fs.existsSync(a.skillsDir) ? "" : "（目录不存在）";
        console.log(`${a.id.padEnd(14)} ${a.name}${custom}${exists}  ${a.skillsDir}${a.note ? ` — ${a.note}` : ""}`);
      }
      return;
    }
    if (action === "add") {
      if (!id || !opts.name || !opts.dir) {
        console.error("用法：agent-kit agent add <id> --name <名称> --dir <skillsDir> [--note <备注>]");
        process.exitCode = 1;
        return;
      }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
        console.error("id 只允许小写字母/数字/中划线，且以字母或数字开头");
        process.exitCode = 1;
        return;
      }
      fs.mkdirSync(agentsDir, { recursive: true });
      const config = { id, name: opts.name, skillsDir: opts.dir, note: opts.note, icon: opts.icon };
      const file = path.join(agentsDir, `${id}.json`);
      fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
      console.log(`已写入 ${file}`);
      const agent = getAgent(id, kitRoot);
      console.log(
        agent && fs.existsSync(agent.skillsDir)
          ? `✓ ${agent.name}（${agent.skillsDir}）已可用，agent-kit check 查看详情`
          : `⚠ skills 目录 ${opts.dir} 当前不存在，agent 页面会显示"目录不存在"`,
      );
      return;
    }
    if (action === "remove") {
      if (!id) {
        console.error("用法：agent-kit agent remove <id>");
        process.exitCode = 1;
        return;
      }
      const file = path.join(agentsDir, `${id}.json`);
      if (fs.existsSync(file)) {
        fs.rmSync(file);
        console.log(`已删除 ${file}（如覆盖了内置 agent，将恢复内置定义）`);
      } else if (listAgents(kitRoot).some((a) => a.id === id)) {
        console.error(`${id} 是内置 agent，无法 remove`);
        process.exitCode = 1;
      } else {
        console.error(`${id} 不存在`);
        process.exitCode = 1;
      }
      return;
    }
    console.error("未知 action，支持 list | add | remove");
    process.exitCode = 1;
  });

program
  .command("check")
  .description("检查各 agent 的 skill 托管状态")
  .action(printCheck);

program
  .command("adopt")
  .description("把 agent 下未托管 / 外链的 skill 迁移到 agent-kit 仓（原位置换软链）")
  .argument("<agentId>", "agent id，如 claude-code / doubao")
  .argument("[names...]", "skill 名列表；不传且 --all 时迁移全部未托管")
  .option("--all", "迁移该 agent 下全部未托管 skill")
  .option("--on-conflict <policy>", "同名冲突策略：skip | overwrite | rename", "skip")
  .action((agentId: string, names: string[], opts: { all?: boolean; onConflict: string }) => {
    const agent = getAgent(agentId);
    if (!agent) {
      console.error(`未知 agent：${agentId}（可选：${listAgents().map((a) => a.id).join(", ")}）`);
      process.exitCode = 1;
      return;
    }
    const policy = opts.onConflict as ConflictPolicy;
    if (!["skip", "overwrite", "rename"].includes(policy)) {
      console.error("--on-conflict 只支持 skip | overwrite | rename");
      process.exitCode = 1;
      return;
    }
    let targets = names;
    if (opts.all || targets.length === 0) {
      targets = scanAgent(agent)
        .entries.filter((e) => e.status === "unmanaged" || e.status === "external-link")
        .map((e) => e.name);
    }
    if (targets.length === 0) {
      console.log("没有待迁移的未托管 skill");
      return;
    }
    const result = adoptSkills(agent, kitSkillsDir(), targets, policy, (ev) => console.log(ev.message));
    if (result.errors.length > 0) process.exitCode = 1;
  });

program
  .command("disable")
  .description("对 agent 禁用一个 skill（仅移除软链，不动真实文件）")
  .argument("<agentId>", "agent id，如 claude-code / doubao")
  .argument("<names...>", "skill 名列表")
  .action((agentId: string, names: string[]) => {
    const agent = getAgent(agentId);
    if (!agent) {
      console.error(`未知 agent：${agentId}`);
      process.exitCode = 1;
      return;
    }
    let failed = false;
    for (const name of names) {
      disableSkill(agent, name, (e) => {
        console.log(e.message);
        if (e.type === "error") failed = true;
      });
    }
    if (failed) process.exitCode = 1;
  });

program
  .command("enable")
  .description("对 agent 启用一个 skill（从 agent-kit 仓建软链）")
  .argument("<agentId>", "agent id")
  .argument("<names...>", "skill 名列表")
  .action((agentId: string, names: string[]) => {
    const agent = getAgent(agentId);
    if (!agent) {
      console.error(`未知 agent：${agentId}`);
      process.exitCode = 1;
      return;
    }
    let failed = false;
    for (const name of names) {
      enableSkill(agent, name, undefined, (e) => {
        console.log(e.message);
        if (e.type === "error") failed = true;
      });
    }
    if (failed) process.exitCode = 1;
  });

program
  .command("onboard")
  .description("首次使用引导：扫描全部 agent 的待托管 skill，征求确认后统一迁移并启用 agent-kit")
  .option("--yes", "跳过确认，直接执行托管")
  .action((opts: { yes?: boolean }) => {
    if (isOnboarded()) {
      console.log("已完成过首次托管（~/.agent-kit/.onboarded.json 存在），无需再次执行。");
      return;
    }
    const summary = scanSummary();
    console.log("== agent-kit 首次托管扫描 ==");
    let total = 0;
    for (const a of summary.agents) {
      const items = [...a.unmanaged, ...a.externalLinks];
      total += items.length;
      console.log(
        `\n■ ${a.name}${a.exists ? "" : "（目录不存在）"}：待托管 ${items.length} 项`,
      );
      for (const n of a.unmanaged) console.log(`  [未托管] ${n}`);
      for (const n of a.externalLinks) console.log(`  [外部链接] ${n}（目标会移入仓，原位置留软链）`);
    }
    if (total === 0) {
      console.log("\n没有发现待托管的 skill。");
    }
    console.log(
      `\n执行托管将：迁移以上 ${total} 项到 ${kitSkillsDir()}（同名跳过，原位置换软链），并把 agent-kit 自身启用到各 agent。`,
    );
    if (!opts.yes) {
      console.log("确认请运行：agent-kit onboard --yes");
      return;
    }
    const result = runOnboard(undefined, (e) => console.log(e.message));
    let moved = 0;
    for (const r of result.adopted) moved += r.moved.length;
    console.log(`\n完成：共迁移 ${moved} 项；agent-kit 已启用到：${result.enabledSelf.join("、") || "（均已启用）"}`);
  });

program
  .command("ui")
  .description("启动 web 管理页")
  .option("--port <port>", "监听端口", process.env.AGENT_KIT_PORT || "5231")
  .option("--no-open", "不自动打开浏览器")
  .action(async (opts: { port: string; open: boolean }) => {
    const { startServer } = await import("./backend.js");
    const port = Number(opts.port);
    startServer({ port });
    const url = `http://localhost:${port}`;
    console.log(`agent-kit ui：${url}`);
    if (opts.open && process.platform === "darwin") {
      const { spawn } = await import("node:child_process");
      spawn("open", [url], { stdio: "ignore", detached: true }).unref();
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
