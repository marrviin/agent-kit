import { useEffect, useRef, useState } from "react";
import { Blocks, FolderOpen, History, ScanSearch, Send } from "lucide-react";
import { motion } from "motion/react";
import { Toaster, toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sidebar,
  SidebarBody,
  SidebarLink,
  useSidebar,
} from "@/components/ui/sidebar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { AgentSkillEntry, AgentState, KitSkill, LogEntry, StateResponse } from "./types";

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  managed: { label: "已托管", className: "bg-emerald-100 text-emerald-700 border-transparent" },
  unmanaged: { label: "未托管", className: "bg-amber-100 text-amber-700 border-transparent" },
  "external-link": { label: "外部链接", className: "bg-neutral-100 text-neutral-600 border-transparent" },
  "broken-link": { label: "失效链接", className: "bg-red-100 text-red-600 border-transparent" },
  disabled: { label: "未启用", className: "bg-neutral-100 text-neutral-500 border-transparent" },
};

/** 内置 agent 图标；自定义 agent 可在配置里给 icon 字段覆盖 */
const BUILTIN_ICONS: Record<string, string> = {
  "claude-code": "/icons/claude.png",
  doubao: "/icons/doubao.png",
  workbuddy: "/icons/workbuddy.png",
};

function AgentIcon(props: { id: string; icon?: string; size?: number; className?: string }) {
  const src = props.icon ?? BUILTIN_ICONS[props.id];
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      className={cn("rounded-lg object-contain", props.className)}
      style={{ width: props.size ?? 36, height: props.size ?? 36 }}
    />
  );
}

type ConflictPolicy = "skip" | "overwrite" | "rename";
type SkillAction = "adopt" | "disable" | "enable";

const CONFLICT_ITEMS: Record<ConflictPolicy, string> = {
  skip: "同名跳过",
  overwrite: "同名覆盖",
  rename: "同名改名",
};

/** 统一的技能卡片数据：agent 视图（含未启用行）与仓视图共用 */
interface SkillRow {
  key: string;
  name: string;
  kind: "dir" | "file";
  status: keyof typeof STATUS_BADGE;
  description?: string;
  target?: string;
  linkedAgents?: { id: string; name: string; icon?: string }[];
  /** reveal 依据：仓条目用 kit；agent 条目用 agentId */
  revealKit?: boolean;
  revealAgentId?: string;
}

function loadState(): Promise<StateResponse> {
  return fetch("/api/state").then((r) => {
    if (!r.ok) throw new Error(`加载状态失败（${r.status}）`);
    return r.json();
  });
}

export function AppRoot() {
  return (
    <TooltipProvider>
      <Toaster richColors position="top-center" />
      <App />
    </TooltipProvider>
  );
}

type PageKey = "skills-overview" | "skills-scan" | "log";

function App() {
  const [state, setState] = useState<StateResponse | null>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [policy, setPolicy] = useState<ConflictPolicy>("overwrite");
  const [adopting, setAdopting] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [active, setActive] = useState<PageKey>("skills-overview");
  /** 技能管理页当前展示的视图："all" = Agent Kit 仓，否则为对应 agent id */
  const [agentTab, setAgentTab] = useState("all");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const scanConfirmRef = useRef<null | (() => Promise<void>)>(null);

  const refresh = (silent = false) => {
    loadState()
      .then((s) => {
        setState(s);
        setLog(s.log);
        for (const err of s.agentConfigErrors ?? []) toast.warning(`agent 配置无效：${err}`);
        if (!silent) toast.success("扫描完成");
      })
      .catch((e) => toast.error((e as Error).message));
  };

  useEffect(() => {
    refresh(true);
    const es = new EventSource("/api/events");
    es.onmessage = (ev) => {
      try {
        setLog((prev) => [...prev, JSON.parse(ev.data) as LogEntry]);
      } catch {
        // 忽略坏帧
      }
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!state) return null;

  const unmanagedCount = (agent: AgentState) =>
    agent.entries.filter((e) => e.status === "unmanaged").length;

  const setSelection = (agentId: string, names: string[]) =>
    setSelected((prev) => ({ ...prev, [agentId]: names }));

  const adoptAgent = async (agentId: string, names: string[]): Promise<number> => {
    const res = await fetch("/api/adopt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId, names, onConflict: policy }),
    });
    const data = (await res.json()) as { error?: string; moved?: string[] };
    if (data.error) throw new Error(data.error);
    return data.moved?.length ?? 0;
  };

  const adopt = async (agentId: string, names: string[], jumpToLog = false) => {
    if (names.length === 0 || adopting) return;
    setAdopting(true);
    try {
      const moved = await adoptAgent(agentId, names);
      toast.success(`已迁移 ${moved} 项`);
      setSelection(agentId, []);
      refresh(true);
      if (jumpToLog) setActive("log");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setAdopting(false);
    }
  };

  const adoptScan = async () => {
    const groups = Object.entries(selected).filter(([, names]) => names.length > 0);
    if (groups.length === 0 || adopting) return;
    setConfirmOpen(true);
    scanConfirmRef.current = async () => {
      setConfirmOpen(false);
      setAdopting(true);
      try {
        let moved = 0;
        // 按组顺序迁移，避免并发写仓
        for (const [agentId, names] of groups) {
          moved += await adoptAgent(agentId, names);
        }
        toast.success(`已迁移 ${moved} 项`);
        setSelected({});
        refresh(true);
        setActive("log");
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setAdopting(false);
      }
    };
  };

  const toggleSkill = async (agentId: string, name: string, action: "disable" | "enable") => {
    const res = await fetch("/api/skill/toggle", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId, name, action }),
    });
    const data = (await res.json()) as { error?: string };
    if (data.error) toast.error(data.error);
    refresh(true);
  };

  const revealSkill = async (body: {
    agentId?: string;
    name?: string;
    where: "agent" | "kit";
    revealBase?: boolean;
  }) => {
    const res = await fetch("/api/reveal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { error?: string };
    if (data.error) toast.error(data.error);
  };

  const links: { key: PageKey; label: string; icon: React.ReactNode }[] = [
    { key: "skills-overview", label: "技能管理", icon: <Blocks className="size-5 shrink-0" /> },
    { key: "skills-scan", label: "技能扫描", icon: <ScanSearch className="size-5 shrink-0" /> },
    { key: "log", label: "操作日志", icon: <History className="size-5 shrink-0" /> },
  ];

  const renderContent = () => {
    if (active === "skills-overview") {
      const selectedAgent = agentTab === "all" ? null : state.agents.find((a) => a.id === agentTab);
      return (
        <div className="flex flex-col gap-5">
          <OverviewSwitcher state={state} selected={agentTab} onSelect={setAgentTab} />
          {selectedAgent ? (
            <AgentPanel
              agent={selectedAgent}
              kit={state.kit}
              selected={selected}
              setSelection={setSelection}
              policy={policy}
              setPolicy={setPolicy}
              adopting={adopting}
              onAdopt={(names, jumpToLog) => adopt(selectedAgent.id, names, jumpToLog)}
              onToggle={(name, action) => toggleSkill(selectedAgent.id, name, action)}
              onReveal={(name) => revealSkill({ agentId: selectedAgent.id, name, where: "agent" })}
              onRevealDir={() => revealSkill({ agentId: selectedAgent.id, where: "agent", revealBase: true })}
            />
          ) : (
            <KitTable
              kit={state.kit}
              agents={state.agents}
              skillsDir={state.kitSkillsDir}
              onReveal={(name) => revealSkill({ name, where: "kit" })}
              onRevealDir={() => revealSkill({ where: "kit", revealBase: true })}
            />
          )}
        </div>
      );
    }
    if (active === "skills-scan")
      return (
        <ScanPanel
          agents={state.agents}
          selected={selected}
          setSelection={setSelection}
          policy={policy}
          setPolicy={setPolicy}
          adopting={adopting}
          onScan={() => refresh()}
          onAdopt={adoptScan}
          onReveal={(agentId, name) => revealSkill({ agentId, name, where: "agent" })}
        />
      );
    return <LogPanel log={log} />;
  };

  return (
    <div className="flex h-screen overflow-hidden bg-neutral-100 flex-col md:flex-row">
      <Sidebar>
        <AppSidebar active={active} onSelect={setActive} links={links} />
      </Sidebar>
      <main className="min-w-0 flex-1 overflow-y-auto rounded-none md:rounded-l-2xl bg-white p-4 md:p-6">{renderContent()}</main>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认纳入管理</AlertDialogTitle>
            <AlertDialogDescription>
              将把选中的未托管 skill 迁移到 {state.kitSkillsDir}（原位置换软链，同名冲突
              {CONFLICT_ITEMS[policy]}）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => scanConfirmRef.current?.()}>纳入管理</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** 左侧 Aceternity Sidebar：桌面 hover 展开，移动端汉堡全屏菜单 */
function AppSidebar(props: {
  active: PageKey;
  onSelect: (key: PageKey) => void;
  links: { key: PageKey; label: string; icon: React.ReactNode }[];
}) {
  const { open, animate } = useSidebar();
  return (
    <SidebarBody className="bg-neutral-100 dark:bg-neutral-900">
      <div className="flex h-full flex-col">
        <a href="#" className="flex h-11 shrink-0 items-center gap-2 px-2" onClick={(e) => e.preventDefault()}>
          <Blocks className="size-6 shrink-0 text-primary" />
          <motion.span
            animate={{
              display: animate ? (open ? "inline-block" : "none") : "inline-block",
              opacity: animate ? (open ? 1 : 0) : 1,
            }}
            className="text-lg font-semibold tracking-tight whitespace-pre"
          >
            agent-kit
          </motion.span>
        </a>
        <nav className="mt-4 flex flex-col gap-1">
          {props.links.map((l) => (
            <SidebarLink
              key={l.key}
              link={{
                label: l.label,
                href: "#",
                icon: (
                  <span className={cn("flex items-center", props.active === l.key ? "text-white" : "text-neutral-500")}>
                    {l.icon}
                  </span>
                ),
              }}
              className={cn(
                "h-9 shrink-0 items-center rounded-lg px-2",
                props.active === l.key && "bg-primary text-primary-foreground",
              )}
              onClick={(e) => {
                e.preventDefault();
                props.onSelect(l.key);
              }}
            />
          ))}
        </nav>
      </div>
    </SidebarBody>
  );
}

/** 技能管理页顶部：右侧纯图标切换器（Agent Kit / 各 agent） */
function OverviewSwitcher(props: {
  state: StateResponse;
  selected: string;
  onSelect: (key: string) => void;
}) {
  const { state } = props;
  const tileCls = (selected: boolean) =>
    cn(
      "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border transition-colors",
      selected
        ? "border-primary/60 bg-primary/10 ring-1 ring-primary"
        : "border-transparent hover:bg-muted",
    );
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              className={tileCls(props.selected === "all")}
              onClick={() => props.onSelect("all")}
              aria-label="Agent Kit"
            >
              <Blocks className="size-5 text-primary" />
            </button>
          }
        />
        <TooltipContent>
          Agent Kit（{state.kit.length} 项）
        </TooltipContent>
      </Tooltip>
      {state.agents.map((agent) => (
        <Tooltip key={agent.id}>
          <TooltipTrigger
            render={
              <button
                className={tileCls(props.selected === agent.id)}
                onClick={() => props.onSelect(agent.id)}
                aria-label={agent.name}
              >
                <AgentIcon id={agent.id} icon={agent.icon} size={26} />
              </button>
            }
          />
          <TooltipContent>{agent.name}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

/** agent 页 / 仓页共用的头部：图标（可选）+ 名称 + 技能路径（带 Finder 打开按钮） */
function AgentHeader(props: {
  name: string;
  iconId?: string;
  icon?: string;
  skillsDirText: string;
  extra?: React.ReactNode;
  onRevealDir: () => void;
}) {
  return (
    <div className="flex min-h-16 items-center gap-3">
      <AgentIcon id={props.iconId ?? ""} icon={props.icon} size={64} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="text-base font-semibold">{props.name}</span>
          {props.extra}
        </span>
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-xs text-muted-foreground">{props.skillsDirText}</span>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-xs" aria-label="在 Finder 中打开" onClick={props.onRevealDir}>
                  <FolderOpen className="size-4" />
                </Button>
              }
            />
            <TooltipContent>在 Finder 中打开</TooltipContent>
          </Tooltip>
        </span>
      </div>
    </div>
  );
}

function PanelCard(props: { children: React.ReactNode; header: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4 md:px-6">
      <div className="mb-4">{props.header}</div>
      {props.children}
    </div>
  );
}

function LogPanel(props: { log: LogEntry[] }) {
  return (
    <PanelCard header={<h2 className="text-base font-semibold">操作日志</h2>}>
      <div>
        {props.log.map((e, i) => (
          <div key={i} className="flex gap-3 py-1 text-sm">
            <span className="w-20 shrink-0 text-muted-foreground">
              {new Date(e.ts).toLocaleTimeString()}
            </span>
            <span className={cn("flex-1", e.type === "error" && "text-destructive", e.type === "done" && "font-medium")}>
              {e.message}
            </span>
          </div>
        ))}
        {props.log.length === 0 && <p className="text-sm text-muted-foreground">暂无操作记录。</p>}
      </div>
    </PanelCard>
  );
}

/** 技能卡片网格：按容器宽度响应式换列（auto-fill + minmax） */
function cardGridCls(): string {
  return "grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,330px),1fr))]";
}

const cardCls = "flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3.5";

function RevealButton(props: { onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="在 Finder 中打开所在目录"
            onClick={(e) => {
              e.stopPropagation();
              props.onClick();
            }}
          >
            <FolderOpen className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent>在 Finder 中打开所在目录</TooltipContent>
    </Tooltip>
  );
}

/** 技能卡片：头部（可选勾选框 | 名称 | 状态 | Switch）+ 描述 + 图标行 + 可选迁移 */
function SkillTable(props: {
  rows: SkillRow[];
  selectable?: boolean;
  selectedKeys?: string[];
  onSelectionChange?: (names: string[]) => void;
  /** 仓视图：图标行展示启用该技能的 agent 小图标 */
  showLinkedAgents?: boolean;
  /** 仓视图内容必然是已托管，不展示状态标签 */
  showStatusTag?: boolean;
  onAction?: (row: SkillRow, action: SkillAction) => void;
  onReveal?: (row: SkillRow) => void;
}) {
  if (props.rows.length === 0) return <p className="text-sm text-muted-foreground">（空）</p>;
  return (
    <div className={cardGridCls()}>
      {props.rows.map((row) => {
        const checked = props.selectedKeys?.includes(row.name) ?? false;
        const status = STATUS_BADGE[row.status] ?? { label: String(row.status), className: "bg-neutral-100 text-neutral-600 border-transparent" };
        const selectable = props.selectable && row.status === "unmanaged";
        const toggleSelect = () => {
          const cur = props.selectedKeys ?? [];
          props.onSelectionChange?.(checked ? cur.filter((n) => n !== row.name) : [...cur, row.name]);
        };
        const adoptNeeded = props.onAction && (row.status === "unmanaged" || row.status === "external-link");
        return (
          <div
            key={row.key}
            onClick={selectable ? toggleSelect : undefined}
            className={cn(cardCls, selectable && "cursor-pointer")}
          >
            <div className="flex min-w-0 items-center gap-2">
              {props.selectable && (
                <Checkbox
                  checked={checked}
                  disabled={row.status !== "unmanaged"}
                  onClick={(e) => e.stopPropagation()}
                  onCheckedChange={(checked) => {
                    const cur = props.selectedKeys ?? [];
                    props.onSelectionChange?.(checked ? [...cur, row.name] : cur.filter((n) => n !== row.name));
                  }}
                />
              )}
              <span className="min-w-0 flex-1 truncate text-sm font-medium" title={row.name}>
                {row.name}
              </span>
              {(props.showStatusTag ?? true) && (
                <Badge variant="outline" className={cn("shrink-0 border-transparent px-1.5", status.className)}>
                  {status.label}
                </Badge>
              )}
              {props.onAction && row.status !== "unmanaged" && (
                <span className="ml-auto flex shrink-0 items-center">
                  {/* 已托管 / 失效链接 = 已启用可关；外链需先迁移托管；disabled = 未启用 */}
                  {row.status === "external-link" ? (
                    <Tooltip>
                      <TooltipTrigger render={<Switch checked disabled />} />
                      <TooltipContent>外链技能不能直接禁用（禁用后无法从仓恢复），请先迁移托管</TooltipContent>
                    </Tooltip>
                  ) : (
                    <Switch
                      checked={row.status !== "disabled"}
                      onCheckedChange={(checked) => props.onAction?.(row, checked ? "enable" : "disable")}
                    />
                  )}
                </span>
              )}
            </div>
            {row.status === "external-link" && row.target && (
              <Tooltip>
                <TooltipTrigger
                  render={<div className="min-w-0 truncate text-xs text-muted-foreground">{row.target}</div>}
                />
                <TooltipContent className="max-w-100 break-all">{row.target}</TooltipContent>
              </Tooltip>
            )}
            <p className="line-clamp-2 text-sm text-muted-foreground" title={row.description ?? ""}>
              {row.description ?? ""}
            </p>
            {props.onReveal && (
              <div className="mt-auto flex items-center justify-between gap-2">
                <span className="flex items-center gap-1">
                  {props.showLinkedAgents &&
                    (row.linkedAgents ?? []).map((a) => (
                      <Tooltip key={a.id}>
                        <TooltipTrigger render={<AgentIcon id={a.id} icon={a.icon} size={18} className="cursor-default" />} />
                        <TooltipContent>已启用：{a.name}</TooltipContent>
                      </Tooltip>
                    ))}
                </span>
                <RevealButton onClick={() => props.onReveal?.(row)} />
              </div>
            )}
            {adoptNeeded && (
              <div className="flex justify-end">
                {row.status === "external-link" ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button variant="outline" size="sm" onClick={() => props.onAction?.(row, "adopt")}>
                          <Send className="size-3.5" />
                          迁移
                        </Button>
                      }
                    />
                    <TooltipContent>把外链目标移入 agent-kit 仓（原位置留软链）</TooltipContent>
                  </Tooltip>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => props.onAction?.(row, "adopt")}>
                    <Send className="size-3.5" />
                    迁移
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function KitTable(props: {
  kit: KitSkill[];
  agents: AgentState[];
  skillsDir: string;
  onReveal: (name: string) => void;
  onRevealDir: () => void;
}) {
  const rows: SkillRow[] = props.kit.map((k) => ({
    key: k.name,
    name: k.name,
    kind: k.kind,
    status: "managed",
    description: k.meta.description,
    linkedAgents: props.agents
      .filter((a) => a.entries.some((e) => e.status === "managed" && (e.kitName === k.name || e.name === k.name)))
      .map((a) => ({ id: a.id, name: a.name, icon: a.icon })),
    revealKit: true,
  }));
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return (
    <PanelCard
      header={
        <AgentHeader name="Agent Kit" skillsDirText={props.skillsDir} onRevealDir={props.onRevealDir} />
      }
    >
      <SkillTable rows={rows} showLinkedAgents showStatusTag={false} onReveal={(row) => props.onReveal(row.name)} />
    </PanelCard>
  );
}

function AgentPanel(props: {
  agent: AgentState;
  kit: KitSkill[];
  selected: Record<string, string[]>;
  setSelection: (agentId: string, names: string[]) => void;
  policy: ConflictPolicy;
  setPolicy: (p: ConflictPolicy) => void;
  adopting: boolean;
  onAdopt: (names: string[], jumpToLog?: boolean) => void;
  onToggle: (name: string, action: "disable" | "enable") => void;
  onReveal: (name: string) => void;
  onRevealDir: () => void;
}) {
  const { agent } = props;
  const names = props.selected[agent.id] ?? [];
  const unmanaged = agent.entries.filter((e) => e.status === "unmanaged");

  const rows: SkillRow[] = [
    ...agent.entries.map((e: AgentSkillEntry) => ({
      key: e.name,
      name: e.name,
      kind: e.kind,
      status: e.status,
      description: e.meta.description,
      target: e.target,
      revealAgentId: agent.id,
    })),
    ...props.kit
      .filter((k) => !agent.entries.some((e) => e.name === k.name))
      .map((k) => ({
        key: k.name,
        name: k.name,
        kind: k.kind,
        status: "disabled" as const,
        description: k.meta.description,
        revealKit: true,
      })),
  ];
  rows.sort((a, b) => a.name.localeCompare(b.name));

  return (
    <PanelCard
      header={
        <AgentHeader
          name={agent.name}
          iconId={agent.id}
          icon={agent.icon}
          skillsDirText={agent.skillsDir}
          extra={!agent.exists && <Badge variant="destructive">目录不存在</Badge>}
          onRevealDir={props.onRevealDir}
        />
      }
    >
      <SkillTable
        rows={rows}
        selectable={unmanaged.length > 0}
        selectedKeys={names}
        onSelectionChange={(keys) => props.setSelection(agent.id, keys)}
        onAction={(row, action) => {
          if (action === "adopt") props.onAdopt([row.name]);
          else props.onToggle(row.name, action);
        }}
        onReveal={(row) => props.onReveal(row.name)}
      />

      {unmanaged.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <span className="text-sm text-muted-foreground">
            已选 {names.length} / {unmanaged.length} 个未托管
          </span>
          <Select<ConflictPolicy>
            value={props.policy}
            onValueChange={(v) => props.setPolicy(v as ConflictPolicy)}
            items={CONFLICT_ITEMS}
          >
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(CONFLICT_ITEMS) as ConflictPolicy[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {CONFLICT_ITEMS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            disabled={names.length === 0 || props.adopting}
            onClick={() => props.onAdopt(names)}
          >
            <Send className="size-3.5" />
            {props.adopting ? "迁移中…" : "迁移到 agent-kit"}
          </Button>
        </div>
      )}
    </PanelCard>
  );
}

interface ScanRow {
  agentId: string;
  agentName: string;
  key: string;
  name: string;
  status: "unmanaged" | "external-link";
  description?: string;
}

function ScanPanel(props: {
  agents: AgentState[];
  selected: Record<string, string[]>;
  setSelection: (agentId: string, names: string[]) => void;
  policy: ConflictPolicy;
  setPolicy: (p: ConflictPolicy) => void;
  adopting: boolean;
  onScan: () => void;
  onAdopt: () => void;
  onReveal: (agentId: string, name: string) => void;
}) {
  const rows: ScanRow[] = props.agents.flatMap((agent) =>
    agent.entries
      .filter((e) => e.status === "unmanaged" || e.status === "external-link")
      .map((e) => ({
        agentId: agent.id,
        agentName: agent.name,
        key: `${agent.id}:${e.name}`,
        name: e.name,
        status: e.status as "unmanaged" | "external-link",
        description: e.meta.description,
      })),
  );
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const selectedKeys = Object.entries(props.selected).flatMap(([agentId, names]) =>
    names.map((n) => `${agentId}:${n}`),
  );
  const applyKeys = (keys: string[]) => {
    const next: Record<string, string[]> = {};
    for (const k of keys) {
      const [agentId, name] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
      (next[agentId] ??= []).push(name);
    }
    for (const agent of props.agents) {
      props.setSelection(agent.id, next[agent.id] ?? []);
    }
  };

  return (
    <PanelCard
      header={
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-semibold">技能扫描（发现 {rows.length} 个待托管 skill）</h2>
          <span className="text-sm text-muted-foreground">
            扫描各 agent 全局 skill 目录：未托管技能与外链技能（目标会移入仓，原位置留软链）
          </span>
        </div>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={props.onScan}>
          重新扫描
        </Button>
        <Select<ConflictPolicy>
          value={props.policy}
          onValueChange={(v) => props.setPolicy(v as ConflictPolicy)}
          items={CONFLICT_ITEMS}
        >
          <SelectTrigger className="w-32" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(CONFLICT_ITEMS) as ConflictPolicy[]).map((k) => (
              <SelectItem key={k} value={k}>
                {CONFLICT_ITEMS[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" disabled={selectedKeys.length === 0 || props.adopting} onClick={props.onAdopt}>
          <Send className="size-3.5" />
          纳入管理
        </Button>
        <span className="text-sm text-muted-foreground">已选 {selectedKeys.length} 项</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">各 agent 的 skill 均已托管，没有待迁移项</p>
      ) : (
        <div className={cardGridCls()}>
          {rows.map((row) => {
            const checked = selectedKeys.includes(row.key);
            return (
              <div
                key={row.key}
                onClick={() => applyKeys(checked ? selectedKeys.filter((k) => k !== row.key) : [...selectedKeys, row.key])}
                className={cn(cardCls, "cursor-pointer")}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Checkbox
                    checked={checked}
                    onClick={(e) => e.stopPropagation()}
                    onCheckedChange={(checked) =>
                      applyKeys(checked ? [...selectedKeys, row.key] : selectedKeys.filter((k) => k !== row.key))
                    }
                  />
                  <Badge variant="secondary">{row.agentName}</Badge>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium" title={row.name}>
                    {row.name}
                  </span>
                  {row.status === "external-link" && (
                    <Badge variant="outline" className="shrink-0">
                      外链
                    </Badge>
                  )}
                </div>
                <p className="line-clamp-2 text-sm text-muted-foreground">{row.description ?? ""}</p>
                <div className="mt-auto flex justify-end">
                  <RevealButton onClick={() => props.onReveal(row.agentId, row.name)} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PanelCard>
  );
}
