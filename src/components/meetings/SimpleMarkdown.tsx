import type { ReactNode } from "react";
import { safeUrl } from "./meetingView";

/**
 * Just enough markdown for a Fathom summary: headings in bold, `-`/`*`/`1.`
 * lists, paragraphs, **bold**, [links](https://…) and bare URLs (http(s)
 * only, opened in a new tab). Everything else stays as text; nothing is
 * rendered as HTML.
 */
export function SimpleMarkdown({ source, className }: { source: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length) blocks.push(<p key={`p${blocks.length}`}>{inline(paragraph.join(" "))}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (list) {
      const Tag = list.ordered ? "ol" : "ul";
      blocks.push(<Tag key={`l${blocks.length}`} className={list.ordered ? "list-decimal space-y-1 pl-5" : "list-disc space-y-1 pl-5"}>{list.items}</Tag>);
    }
    list = null;
  };

  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph(); flushList();
      blocks.push(<p key={`h${blocks.length}`} className="pt-1 text-label-sm text-text-strong-950">{inline(heading[1].replace(/\s*#+\s*$/, ""))}</p>);
      continue;
    }
    const item = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushParagraph();
      const ordered = Boolean(item[3]);
      if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] }; }
      const depth = Math.min(3, Math.floor(item[1].replace(/\t/g, "  ").length / 2));
      list.items.push(<li key={list.items.length} style={depth ? { marginLeft: `${depth}rem` } : undefined}>{inline(item[4])}</li>);
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return <div className={className ?? "space-y-2 text-paragraph-sm text-text-sub-600"}>{blocks}</div>;
}

const LINK_CLASS = "text-primary-base underline underline-offset-2 hover:text-primary-darker";
const TOKEN = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>)]+)/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${at}`;
    if (match[1] !== undefined) {
      out.push(<strong key={key} className="font-medium text-text-strong-950">{match[1]}</strong>);
    } else if (match[2] !== undefined) {
      const href = safeUrl(match[3]);
      out.push(href ? <a key={key} href={href} target="_blank" rel="noreferrer" className={LINK_CLASS}>{match[2]}</a> : match[2]);
    } else {
      const href = safeUrl(match[4]);
      out.push(href ? <a key={key} href={href} target="_blank" rel="noreferrer" className={`${LINK_CLASS} break-all`}>{match[4]}</a> : match[4]);
    }
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
