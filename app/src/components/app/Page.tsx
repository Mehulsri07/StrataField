import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { text } from "@/text";
import { isPhone } from "@/lib/platform";

/** Page frame: every screen starts at the same left edge, whatever its width, and keeps the same padding. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid max-w-[1320px] gap-7 px-8 pt-7 pb-12", isPhone && "grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-4 pb-6", className)}>{children}</div>;
}

/** The dark band every screen on the computer starts with; `children` go under the title, still in the band. */
export function PageHeader({ back, title, sub, actions, children }: { back?: ReactNode; title: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className={cn(!isPhone && "deep deep-band -mt-7 mb-3 pt-9 pb-8", back && "pt-5")}>
      {back}
      <div className="flex flex-wrap items-start gap-x-8 gap-y-5">
        <div className={cn("min-w-0 flex-1", isPhone ? "basis-72" : "basis-[420px]")}>
          {/* A long title, such as a borewell's ID or an office's full name, is set smaller. */}
          <h1 className={cn("wrap-break-word", isPhone ? "text-[28px] leading-tight" : typeof title === "string" && title.length <= 32 ? "text-[clamp(44px,5.4vw,76px)] leading-[0.98]" : "text-[clamp(34px,3.4vw,48px)] leading-[1.05]")}>{title}</h1>
          {sub && <p className={cn("text-muted-foreground", isPhone ? "mt-1 text-sm" : "mt-3 max-w-[70ch] text-lg leading-snug")}>{sub}</p>}
        </div>
        {actions && (
          <div className={cn("flex flex-wrap items-center gap-2.5", isPhone ? "ml-auto has-[.num]:ml-0 has-[.num]:w-full" : "pt-2 [&_[data-slot=button]]:h-11.5 [&_[data-slot=button]]:min-w-11.5 [&_[data-slot=button]]:px-4 [&_[data-slot=button]]:text-[15px] [&_[data-slot=select-trigger]]:h-11.5! [&_[data-slot=select-trigger]]:text-[15px]")}>{actions}</div>
        )}
      </div>
      {children}
    </header>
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
          {title && <h2 className="text-[22px] leading-tight">{title}</h2>}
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
