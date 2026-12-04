"use client";

import { useState, type ReactNode } from "react";
import { RiArrowDownSLine, RiCheckboxBlankCircleLine, RiCheckboxCircleFill, RiPlayCircleLine } from "@remixicon/react";
import { cn } from "@/utils/cn";
import type { MeetingActionItem } from "./meetingLog";
import { SimpleMarkdown } from "./SimpleMarkdown";

/** A labelled toggle that folds what is under it. */
export function Collapsible({ label, openLabel, defaultOpen = false, meta, children, className }: {
  label: string;
  /** The label while open; defaults to `label`. */
  openLabel?: string;
  defaultOpen?: boolean;
  /** Muted text after the label (a count). */
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={className}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-label-xs text-text-sub-600 hover:text-text-strong-950">
        <RiArrowDownSLine className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
        {open ? openLabel ?? label : label}
        {meta && <span className="font-normal text-text-soft-400">{meta}</span>}
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

/** Fathom's own summary, folded until asked for. */
export function FathomSummary({ markdown, defaultOpen = false }: { markdown: string; defaultOpen?: boolean }) {
  return (
    <Collapsible label="Show Fathom summary" openLabel="Hide Fathom summary" defaultOpen={defaultOpen}>
      <SimpleMarkdown source={markdown} className="space-y-2 rounded-lg bg-bg-weak-50 p-3 text-paragraph-sm text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200" />
    </Collapsible>
  );
}

/** Fathom's action items, done ones struck through, each with a link to its moment in the recording. */
export function ActionItemsList({ items }: { items: MeetingActionItem[] }) {
  if (!items.length) return null;
  const done = items.filter((item) => item.completed).length;
  return (
    <div>
      <p className="text-label-xs text-text-sub-600">Action items <span className="tabular-nums text-text-soft-400">· {done} of {items.length} done</span></p>
      <ul className="mt-1 space-y-1">
        {items.map((item, index) => {
          const Icon = item.completed ? RiCheckboxCircleFill : RiCheckboxBlankCircleLine;
          const who = item.assigneeName || item.assigneeEmail;
          return (
            <li key={index} className="flex items-start gap-2 text-paragraph-sm">
              <Icon className={cn("mt-0.5 size-4 shrink-0", item.completed ? "text-success-base" : "text-text-soft-400")} aria-label={item.completed ? "Done" : "Open"} />
              <span className={cn("min-w-0 flex-1", item.completed ? "text-text-soft-400 line-through" : "text-text-strong-950")}>
                {item.description}
                {who && <span className="text-paragraph-xs text-text-sub-600 no-underline"> · {who}</span>}
              </span>
              {item.playbackUrl && (
                <a href={item.playbackUrl} target="_blank" rel="noreferrer" className="shrink-0 text-text-soft-400 hover:text-primary-base" title="Play this moment" aria-label="Play this moment in the recording">
                  <RiPlayCircleLine className="size-4" aria-hidden="true" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
