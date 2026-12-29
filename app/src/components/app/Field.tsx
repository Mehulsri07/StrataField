import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "cn";

/** A labelled form field with an optional hint and message. Messages are plain sentences. */
export function Field({ id, label, hint, error, warning, className, children }: {
  id: string; label: ReactNode; hint?: ReactNode; error?: string; warning?: string; className?: string; children: ReactNode;
}) {
  return (
    <div className={cn("grid content-start gap-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p id={`${id}-msg`} className="text-base leading-snug font-semibold text-destructive">{error}</p>
        : warning ? <p id={`${id}-msg`} className="text-base leading-snug font-semibold text-warn">{warning}</p>
        : hint ? <p className="text-[15px] leading-snug text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function NumberField({ id, label, unit, hint, value, onChange, error, warning }: {
  id: string; label: string; unit: string; hint?: string; value: string; onChange: (v: string) => void; error?: string; warning?: string;
}) {
  return (
    <Field id={id} label={label} hint={hint} error={error} warning={warning}>
      <div className="relative">
        <Input id={id} className="num pr-14" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error || undefined} aria-describedby={cn(`${id}-unit`, (error || warning) && `${id}-msg`)} />
        <span id={`${id}-unit`} className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-base text-muted-foreground">{unit}</span>
      </div>
    </Field>
  );
}
