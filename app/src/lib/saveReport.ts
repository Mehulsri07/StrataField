import type { BorewellRecord } from "@strata/core";
import { toast } from "sonner";
import { files } from "./api";

/** Makes one borewell's PDF report and asks where to save it. */
export async function saveReport(r: BorewellRecord) {
  try {
    const { buildReport, fileName, saveFile } = await import("./exporting");
    const path = await saveFile(`${fileName(r.borewell.borewellId)}.pdf`, "pdf", await buildReport([r]));
    if (path) toast.success("Report saved", { action: { label: "Open", onClick: () => files.open(path).catch((e) => toast.error(String(e))) } });
  } catch (e) {
    toast.error(String(e));
  }
}
