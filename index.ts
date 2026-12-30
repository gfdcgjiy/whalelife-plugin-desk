import type { Context } from "whalelife";
import { DeskStore } from "./lib/model.ts";
import { registerTools } from "./lib/tools.ts";
import { registerWeb } from "./lib/web.ts";

export async function apply(ctx: Context): Promise<void> {
  const store = new DeskStore({ load: () => ctx.config.read<unknown>("desk.json").catch(() => ({})), save: (d) => ctx.config.save("desk.json", d) });
  registerTools(ctx, store);
  registerWeb(ctx, store);
  ctx.logger.info("书桌已启用", { storage: "data/desk.json", mode: "local-fulltext" });
}