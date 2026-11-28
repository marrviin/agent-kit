/**
 * agent-kit ui 后端：REST + SSE + 静态页服务。
 * 端口默认 5231（AGENT_KIT_PORT 可覆盖）。入站路径只收裸 /…（独立模式）。
 * SSE /api/events 推送迁移等操作日志；日志同时留内存缓冲，刷新页面可回放。
 */
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listAgents, getAgent, readUserAgents } from "./agents.js";
import { defaultKitRoot, kitSkillsDir, listKitSkills } from "./kit.js";
import { scanAgent } from "./scan.js";
import { adoptSkills, type AdoptEvent, type ConflictPolicy } from "./adopt.js";
import { disableSkill, enableSkill, type ToggleEvent } from "./toggle.js";

type LogEvent = AdoptEvent | ToggleEvent;

type LogEntry = LogEvent & { ts: string };

const logBuffer: LogEntry[] = [];
const sseClients = new Set<ServerResponse>();
let busy = false;

function pushLog(event: LogEvent): void {
  const entry: LogEntry = { ts: new Date().toISOString(), ...event };
  logBuffer.push(entry);
  if (logBuffer.length > 500) logBuffer.shift();
  const data = `data: ${JSON.stringify(entry)}\n\n`;
  for (const res of sseClients) res.write(data);
}

function json(res: ServerResponse, data: unknown, status = 200): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data || "{}"));
  });
}

function agentState(kitRoot: string) {
  return listAgents(kitRoot).map((agent) => {
    const { exists, entries } = scanAgent(agent, kitRoot);
    return { ...agent, exists, entries };
  });
}

function serveStatic(res: ServerResponse, webDist: string, urlPath: string): void {
  const rel = urlPath === "/" ? "/index.html" : urlPath;
  const file = path.join(webDist, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(webDist + path.sep) && file !== path.join(webDist, "index.html")) {
    json(res, { error: "forbidden" }, 403);
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      // SPA 回退到 index.html
      fs.readFile(path.join(webDist, "index.html"), (err2, index) => {
        if (err2) {
          json(res, { error: "web 前端未构建：请先 pnpm build:web" }, 404);
          return;
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(index);
      });
      return;
    }
    const types: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".woff2": "font/woff2",
    };
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    res.end(buf);
  });
}

export interface ServerOpts {
  port: number;
  /** 前端产物目录；默认取本包的 web-dist */
  webDist?: string;
  /** agent-kit 仓根；默认 ~/.agent-kit */
  kitRoot?: string;
}

export function startServer(opts: ServerOpts): http.Server {
  const webDist = opts.webDist ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web-dist");
  const kitRoot = opts.kitRoot ?? defaultKitRoot();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${opts.port}`);
    try {
      if (url.pathname === "/api/state") {
        json(res, {
          kitRoot,
          kitSkillsDir: kitSkillsDir(kitRoot),
          kit: listKitSkills(kitRoot),
          agents: agentState(kitRoot),
          log: logBuffer,
          agentConfigErrors: readUserAgents(kitRoot).errors,
        });
        return;
      }
      if (url.pathname === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
        });
        res.write("retry: 3000\n\n");
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      if (url.pathname === "/api/adopt" && req.method === "POST") {
        if (busy) {
          json(res, { error: "已有迁移任务在执行，请稍候" }, 409);
          return;
        }
        const body = JSON.parse(await readBody(req)) as {
          agentId?: string;
          names?: string[];
          onConflict?: ConflictPolicy;
        };
        const agent = body.agentId ? getAgent(body.agentId, kitRoot) : undefined;
        if (!agent || !Array.isArray(body.names) || body.names.length === 0) {
          json(res, { error: "需要 agentId 与非空 names" }, 400);
          return;
        }
        const policy: ConflictPolicy = body.onConflict ?? "skip";
        if (!["skip", "overwrite", "rename"].includes(policy)) {
          json(res, { error: "onConflict 只支持 skip | overwrite | rename" }, 400);
          return;
        }
        busy = true;
        try {
          const result = adoptSkills(agent, kitSkillsDir(kitRoot), body.names, policy, pushLog);
          json(res, result);
        } finally {
          busy = false;
        }
        return;
      }
      if (url.pathname === "/api/skill/toggle" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as {
          agentId?: string;
          name?: string;
          action?: "disable" | "enable";
        };
        const agent = body.agentId ? getAgent(body.agentId, kitRoot) : undefined;
        if (!agent || !body.name || !["disable", "enable"].includes(body.action ?? "")) {
          json(res, { error: "需要 agentId、name 与 action（disable | enable）" }, 400);
          return;
        }
        if (body.action === "disable") disableSkill(agent, body.name, pushLog, kitRoot);
        else enableSkill(agent, body.name, kitRoot, pushLog);
        json(res, { ok: true });
        return;
      }
      if (url.pathname === "/api/reveal" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as {
          agentId?: string;
          name?: string;
          where?: "agent" | "kit";
          revealBase?: boolean;
        };
        let base: string;
        if (body.where === "kit") {
          base = kitSkillsDir(kitRoot);
        } else {
          const agent = body.agentId ? getAgent(body.agentId, kitRoot) : undefined;
          if (!agent) {
            json(res, { error: "需要 agentId 或 where=kit" }, 400);
            return;
          }
          base = agent.skillsDir;
        }
        if (body.revealBase) {
          let revealBasePath = base;
          try {
            revealBasePath = fs.realpathSync(base);
          } catch {
            // 目录不存在：就地 reveal 路径本身
          }
          const { spawn } = await import("node:child_process");
          spawn("open", ["-R", revealBasePath], { detached: true, stdio: "ignore" }).unref();
          json(res, { ok: true, path: revealBasePath });
          return;
        }
        // 只允许 reveal base 目录内的一级条目，防路径穿越
        const name = (body.name ?? "").replaceAll("/", "");
        const target = path.join(base, name);
        if (!fs.lstatSync(target, { throwIfNoEntry: false })) {
          json(res, { error: `${target} 不存在` }, 404);
          return;
        }
        const st = fs.lstatSync(target);
        let revealPath = target;
        if (st.isSymbolicLink()) {
          try {
            revealPath = fs.realpathSync(target);
          } catch {
            // 断链：就地 reveal 符号链接本身
          }
        }
        const { spawn } = await import("node:child_process");
        spawn("open", ["-R", revealPath], { detached: true, stdio: "ignore" }).unref();
        json(res, { ok: true, path: revealPath });
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        json(res, { error: "not found" }, 404);
        return;
      }
      serveStatic(res, webDist, url.pathname);
    } catch (err) {
      json(res, { error: (err as Error).message }, 500);
    }
  });

  server.listen(opts.port, "127.0.0.1");
  return server;
}
