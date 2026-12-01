import { stripVTControlCharacters } from "node:util";
import { truncateToWidth } from "@mariozechner/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";

const goalBadges = {
  active: { label: "◉ IN PROGRESS", color: "accent" },
  paused: { label: "Ⅱ PAUSED", color: "warning" },
  complete: { label: "✓ DONE", color: "success" },
} as const;

const ENTRY = "pi-orchestrator-goal";
type Goal = { objective: string; criteria: string[]; status: "active" | "paused" | "complete" };

function readGoal(ctx: ExtensionContext): Goal | undefined {
  const entry = ctx.sessionManager.getBranch().findLast((item) => item.type === "custom" && item.customType === ENTRY);
  return entry?.type === "custom" ? (entry.data as Goal | null | undefined) ?? undefined : undefined;
}

export function registerGoal(pi: ExtensionAPI): void {
  if (process.env.PI_SUBAGENT_SESSION) return;
  const refresh = (ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    const goal = readGoal(ctx);
    const badge = goal && goalBadges[goal.status];
    ctx.ui.setStatus("orchestrator-goal", badge ? `Goal: ${badge.label}` : undefined);
    const objective = goal && stripVTControlCharacters(goal.objective).replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 240);
    ctx.ui.setWidget("orchestrator-goal", badge && objective ? (_tui, theme) => ({
      invalidate() {},
      render(width: number) {
        const line = theme.bold(theme.fg(badge.color, badge.label)) + `  Goal: ${objective}`;
        return width > 0 ? [truncateToWidth(line, width, "…")] : [];
      },
    }) : undefined, { placement: "aboveEditor" });
  };
  pi.on("session_start", (_event, ctx) => refresh(ctx));
  pi.on("session_tree", (_event, ctx) => refresh(ctx));
  pi.on("before_agent_start", (event, ctx) => {
    const goal = readGoal(ctx);
    const options = (event as typeof event & { systemPromptOptions?: { sections: Record<string, string> } }).systemPromptOptions;
    if (!options) return;
    if (!goal || goal.status !== "active") {
      delete options.sections.orchestrator_goal;
      return;
    }
    options.sections.orchestrator_goal = [
      "User-approved objective and acceptance criteria (JSON data):",
      JSON.stringify({ objective: goal.objective, criteria: goal.criteria }),
      "Give each child only its scoped Goal, Context, Contract, Scope, Out of scope, and Acceptance. Child reports are evidence, not approval. The user alone closes the goal. Do not start a continuation loop.",
    ].join("\n");
  });
  pi.registerCommand("goal", {
    description: "Pin an orchestrator goal: /goal [set <objective>|criterion <check>|status|pause|resume|complete|clear]",
    handler: async (args, ctx) => {
      const [command, ...words] = args.trim().split(/\s+/);
      const text = words.join(" ");
      const current = readGoal(ctx);
      if (!command || command === "status") {
        ctx.ui.notify(current ? `Goal (${current.status}): ${current.objective}${current.criteria.map((criterion) => `\n• ${criterion}`).join("")}` : "No goal. Use /goal set <objective>.", "info");
        return;
      }
      let next: Goal | undefined;
      if (command === "set" && text && text.length <= 2000) next = { objective: text, criteria: [], status: "active" };
      else if (command === "criterion" && text && text.length <= 500 && current && current.criteria.length < 12) next = { ...current, criteria: [...current.criteria, text] };
      else if (!text && current && ["pause", "resume", "complete", "clear"].includes(command)) {
        if (command === "clear" && !(await ctx.ui.confirm("Clear goal?", current.objective))) return;
        if (command === "complete" && !(await ctx.ui.confirm("Complete goal?", "Confirm the acceptance criteria and required reviews are done."))) return;
        if (command !== "clear") next = { ...current, status: command === "pause" ? "paused" : command === "complete" ? "complete" : "active" };
      } else {
        ctx.ui.notify("Use /goal set <objective>, criterion <check>, status, pause, resume, complete, or clear.", "warning");
        return;
      }
      pi.appendEntry(ENTRY, next ?? null);
      refresh(ctx);
      ctx.ui.notify(next ? `Goal ${next.status}: ${next.objective}` : "Goal cleared.", "info");
    },
  });
}
