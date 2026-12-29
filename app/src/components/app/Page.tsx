import type { ComponentProps, ReactNode } from "react";
import { Link } from "react-router-dom";
import { Compass, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "cn";
import { text } from "@/text";
import { isPhone } from "@/lib/platform";

/** Page frame: every screen starts at the same left edge, whatever its width, and keeps the same padding. */
export function Page({ children, className, full }: {
  children: ReactNode; className?: string;
  /** The screen fills the window: the header, then a `MAP_ROW` down to the bottom. */
  full?: boolean;
}) {
  return <div data-full={full || undefined} className={cn("grid max-w-[1320px] gap-7 px-8 pt-7 pb-12", full && "flex h-full max-w-none flex-col gap-0 pb-0", isPhone && "grid-cols-[minmax(0,1fr)] gap-8 px-4 pt-4 pb-8", className)}>{children}</div>;
}

/** The dark band every screen starts with; `children` go under the title, still in the band. */
export function PageHeader({ back, title, sub, actions, children }: { back?: ReactNode; title: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className={cn("deep deep-band", isPhone ? "-mt-4 pt-6 pb-5" : "-mt-7 mb-3 pt-9 pb-8", back && (isPhone ? "pt-2" : "pt-5"))}>
      {back}
      <div className="flex flex-wrap items-start gap-x-8 gap-y-5">
        <div className={cn("min-w-0 flex-1", isPhone ? "basis-72" : "basis-[420px]")}>
          {/* A long title, such as a borewell's ID or an office's full name, is set smaller. */}
          <h1 className={cn("wrap-break-word", isPhone ? (typeof title === "string" && title.length <= 24 ? "text-[44px] leading-none" : "text-[34px] leading-[1.05]") : typeof title === "string" && title.length <= 32 ? "text-[clamp(44px,5.4vw,76px)] leading-[0.98]" : "text-[clamp(34px,3.4vw,48px)] leading-[1.05]")}>{title}</h1>
          {sub && <p className={cn("text-muted-foreground", isPhone ? "mt-2.5 text-[17px] leading-snug" : "mt-3 max-w-[70ch] text-lg leading-snug")}>{sub}</p>}
        </div>
        {actions && (
          <div className={cn("flex flex-wrap items-center gap-2.5", isPhone ? "ml-auto has-[.num]:ml-0 has-[.num]:w-full" : "pt-2 [&_[data-slot=select-trigger]]:h-11.5!")}>{actions}</div>
        )}
      </div>
      {children}
    </header>
  );
}

/** A map with a panel beside it, from edge to edge under the header. */
export const MAP_ROW = "-mx-8 -mt-3 grid min-h-[460px] flex-1 grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_400px]";

/** Tabs along the bottom edge of the dark band, the open one standing on the page below it. Use inside `Tabs`. */
export function BandTabs({ children, className }: { children: ReactNode; className?: string }) {
  return <TabsList variant="line" className={cn("h-auto! flex-wrap justify-start gap-0 p-0", isPhone ? "-mb-5" : "-mb-8", className)}>{children}</TabsList>;
}
export function BandTab(props: ComponentProps<typeof TabsTrigger>) {
  return <TabsTrigger {...props} className={"h-13.5 flex-none rounded-t-lg rounded-b-none border-0 px-4.5 text-[17px] font-bold text-muted-foreground after:hidden data-active:bg-(--page)! data-active:text-(--page-foreground)! dark:text-muted-foreground"} />;
}

/** The controls in a dark band: a white search box, lists to choose from, and buttons that stay pressed. */
export const BAND_BOX = "h-14! gap-3 rounded-lg px-4 font-medium dark:bg-transparent";
export const bandToggle = (on: boolean) => cn("h-14 rounded-lg border-2 px-4.5 text-base", on && "border-white bg-white text-[#07384a] hover:bg-white/90 hover:text-[#07384a]");

export function BandSearch({ label, ...props }: ComponentProps<typeof Input> & { label: string }) {
  return (
    <div className="relative flex-[1_1_220px]">
      <Search className="pointer-events-none absolute top-1/2 left-4.5 size-5.5 -translate-y-1/2 text-[#5a6774]" aria-hidden="true" />
      <Input type="search" aria-label={label} className="h-14 border-0 bg-white pl-13 text-lg font-medium text-[#16202a] placeholder:text-[#5a6774] dark:bg-white" {...props} />
    </div>
  );
}

/**
 * A section of a screen: a heading with a hairline under it, then the content. Sections are not boxes;
 * space and the hairline separate them, so only real objects (a table, a list, a map) carry a frame.
 */
export function Panel({ title, actions, children, className, bodyClassName, framed }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string;
  /** For a table or list: the content sits in a hairline frame, edge to edge. */
  framed?: boolean;
}) {
  return (
    <section className={cn("min-w-0", className)}>
      {(title || actions) && (
        <div className={cn("flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 pb-2", !framed && "border-b border-border")}>
          {title && <h2 className="text-[28px] leading-tight">{title}</h2>}
          {actions && <div className="ml-auto flex gap-2">{actions}</div>}
        </div>
      )}
      <div className={cn(framed ? "overflow-hidden rounded-md border border-border" : (title || actions) && "pt-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Says that the borewells could not be read, so a failed load is never mistaken for having none. */
export function LoadError({ error }: { error: string | null }) {
  if (!error) return null;
  return <p role="alert" className="rounded-md border border-destructive/40 bg-danger-soft px-4 py-3 text-sm text-destructive">The borewells could not be loaded. {error}</p>;
}

/** Shown for an address that does not exist, with a way back. */
export function NotFound() {
  return (
    <Page>
      <PageHeader title={text.pages.notFound.title} sub={text.pages.notFound.sub} />
      <div className="grid place-items-center gap-3 px-6 py-16 text-center">
        <Compass className="size-6 text-muted-foreground" aria-hidden="true" />
        <p className="max-w-md text-sm text-muted-foreground">{text.pages.notFound.body}</p>
        <Button render={<Link to="/" />}>{text.pages.notFound.home}</Button>
      </div>
    </Page>
  );
}
