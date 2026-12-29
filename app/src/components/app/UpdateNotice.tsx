import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { checkForUpdate, checkIsDue, type AvailableUpdate } from "@/lib/updates";
import { isPreview } from "@/lib/api";
import { isPhone } from "@/lib/platform";
import { text } from "@/text";
import { cn } from "cn";

const words = isPhone ? text.updates.phone : text.updates.computer;

/**
 * Once a day at start-up, quietly checks for a newer StrataField. If there is one, offers to install
 * it; nothing happens without the user choosing to. No internet simply means no notice.
 */
export function UpdateNotice() {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [progress, setProgress] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    if (!checkIsDue()) return;
    checkForUpdate().then(setUpdate).catch(() => { /* offline or GitHub unreachable: try another day */ });
  }, []);

  if (!update) return null;
  const install = async () => {
    setProgress(null);
    try {
      await update.install(setProgress);
      setProgress(undefined); // on the phone Android asks now; the notice stays in case the answer is no
    } catch (e) {
      setProgress(undefined);
      toast.error(`The update could not be installed. ${String(e)}`);
    }
  };

  return (
    <div role="status" className={cn("flex items-center gap-3 border-primary/30 bg-accent text-accent-foreground", isPhone ? "flex-wrap border-b px-4 py-3 text-base" : "mx-8 mt-5 max-w-[1256px] flex-wrap rounded-md border p-4 text-sm")}>
      {!isPhone && <Download className="size-5 shrink-0" aria-hidden="true" />}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <b>{text.updates.available(update.version)}</b>
        <span className="text-muted-foreground">
          {progress === undefined ? words.howItWorks : progress === null ? text.updates.downloading : text.updates.downloadingPct(Math.round(progress * 100))}
        </span>
      </div>
      <Button className={cn(isPhone && "order-last basis-full")} onClick={install} disabled={progress !== undefined}>{words.install}</Button>
      <Button variant="ghost" size="icon" onClick={() => setUpdate(null)} aria-label={text.updates.later} disabled={progress !== undefined}>
        <X className="size-4" />
      </Button>
    </div>
  );
}

/** "Check for updates", then the button to install, with what happened under the row it is in. */
export function UpdateCheck() {
  const [update, setUpdate] = useState<{ state: "idle" | "checking" | "none" | "failed" } | { state: "found"; found: AvailableUpdate; progress?: number | null }>({ state: "idle" });
  const check = async () => {
    setUpdate({ state: "checking" });
    try {
      const found = await checkForUpdate();
      setUpdate(found ? { state: "found", found } : { state: "none" });
    } catch {
      setUpdate({ state: "failed" });
    }
  };
  const install = async (found: AvailableUpdate) => {
    setUpdate({ state: "found", found, progress: null });
    try {
      await found.install((p) => setUpdate({ state: "found", found, progress: p }));
      setUpdate({ state: "found", found });
    } catch (e) {
      setUpdate({ state: "found", found });
      toast.error(`The update could not be installed. ${String(e)}`);
    }
  };
  return (
    <>
      <Button variant="outline" onClick={check} disabled={isPreview || update.state === "checking" || (update.state === "found" && update.progress !== undefined)}>
        {update.state === "checking" ? text.updates.checking : text.updates.check}
      </Button>
      {update.state === "found" && (
        <Button onClick={() => install(update.found)} disabled={update.progress !== undefined}>
          {update.progress === undefined ? `${words.install} (${update.found.version})`
            : update.progress === null ? text.updates.downloading : text.updates.downloadingPct(Math.round(update.progress * 100))}
        </Button>
      )}
      {update.state === "none" && <p className="order-last basis-full text-base text-muted-foreground" role="status">{text.updates.upToDate(__APP_VERSION__)}</p>}
      {update.state === "failed" && <p className="order-last basis-full text-base text-destructive" role="status">{text.updates.offline}</p>}
      {update.state === "found" && update.progress === undefined && <p className="order-last basis-full text-base text-muted-foreground">{words.howItWorks}</p>}
    </>
  );
}
