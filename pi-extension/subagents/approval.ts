import type { ExtensionContext } from "@mariozechner/pi-coding-agent";
import { matchesKey, truncateToWidth, wrapTextWithAnsi } from "@mariozechner/pi-tui";
import { stripVTControlCharacters } from "node:util";

type ApprovalContext = Pick<ExtensionContext, "hasUI" | "ui">;
type Action = "approve" | "edit" | "cancel";
let approvalQueue: Promise<unknown> = Promise.resolve();

function displayText(text: string): string {
  return stripVTControlCharacters(text).replace(/\r\n/g, "\n").replace(/\t/g, "    ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "");
}

function preview(ctx: ApprovalContext, signal: AbortSignal | undefined, title: string, details: string[], task: string) {
  return ctx.ui.custom<Action>((tui, theme, _keys, done) => {
    let offset = 0;
    let total = 0;
    let page = 1;
    let finished = false;
    const finish = (action: Action) => {
      if (finished) return;
      finished = true;
      done(action);
    };
    const abort = () => finish("cancel");
    signal?.addEventListener("abort", abort, { once: true });
    const body = displayText([...details, "", "WORK ORDER", task].join("\n"));
    return {
      invalidate() {},
      dispose() { signal?.removeEventListener("abort", abort); },
      render(width: number) {
        if (width <= 0) return [];
        const lines = wrapTextWithAnsi(body, Math.max(1, width - 2));
        total = lines.length;
        const height = Math.max(1, Math.min(20, tui.terminal.rows - 6));
        page = Math.max(1, height - 3);
        offset = Math.max(0, Math.min(offset, total - page));
        const footer = "↑↓ PgUp/Dn · E edit · Enter approve · Esc cancel";
        const header = theme.fg("accent", theme.bold(`◆ ${displayText(title)}`));
        const position = theme.fg("dim", `Lines ${offset + 1}–${Math.min(offset + page, total)} of ${total}`);
        const content = lines.slice(offset, offset + page).map((line) => `  ${line}`);
        return [header, ...content, position, theme.fg("dim", footer)].slice(0, height).map((line) => truncateToWidth(line, width, "…"));
      },
      handleInput(data: string) {
        if (matchesKey(data, "escape")) return finish("cancel");
        if (matchesKey(data, "enter")) return finish("approve");
        if (matchesKey(data, "e") || data === "E") return finish("edit");
        if (matchesKey(data, "up")) offset--;
        else if (matchesKey(data, "down")) offset++;
        else if (matchesKey(data, "pageUp")) offset -= page;
        else if (matchesKey(data, "pageDown")) offset += page;
        else if (matchesKey(data, "home")) offset = 0;
        else if (matchesKey(data, "end")) offset = total;
        else return;
        tui.requestRender();
      },
    };
  }, { blocked: { kind: "permission", message: title } });
}

export function approvePane(ctx: ApprovalContext, signal: AbortSignal | undefined, title: string, details: string[], initialTask: string): Promise<string | undefined> {
  const approval = approvalQueue.then(async () => {
    if (!ctx.hasUI || signal?.aborted) return;
    let task = initialTask;
    while (!signal?.aborted) {
      const action = await preview(ctx, signal, title, details, task);
      if (signal?.aborted || action === "cancel" || !action) return;
      if (action === "approve") return task.trim() ? task : undefined;
      const edited = await ctx.ui.editor("Edit work order", task);
      if (edited?.trim()) task = edited;
    }
  });
  approvalQueue = approval.catch(() => {});
  return approval;
}
