import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "./lib";

/** Minimal, safe markdown renderer for chat replies (no raw HTML injection):
 *  code fences with a copy button, inline code, bold/italic, links, lists,
 *  headings and blockquotes. */

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0;
  let i = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const tok = match[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith("**")) {
      nodes.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("*")) {
      nodes.push(<em key={key}>{tok.slice(1, -1)}</em>);
    } else if (tok.startsWith("`")) {
      nodes.push(<code key={key}>{tok.slice(1, -1)}</code>);
    } else {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(tok);
      if (m?.[1] && m[2]) {
        nodes.push(
          <a key={key} href={m[2]} target="_blank" rel="noreferrer">
            {m[1]}
          </a>,
        );
      } else {
        nodes.push(tok);
      }
    }
    last = match.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copyState, setCopyState] = useState<"idle" | "ok" | "error">("idle");
  const copyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  return (
    <div className="relative">
      <pre>
        <code>{code}</code>
      </pre>
      <button
        type="button"
        aria-label={
          copyState === "ok"
            ? "Código copiado"
            : copyState === "error"
              ? "Não consegui copiar o código — tente de novo"
              : `Copiar código ${lang || ""}`.trim()
        }
        onClick={() => {
          void copyText(code).then((ok) => {
            setCopyState(ok ? "ok" : "error");
            if (copyTimer.current) window.clearTimeout(copyTimer.current);
            copyTimer.current = window.setTimeout(
              () => setCopyState("idle"),
              ok ? 1600 : 3000,
            );
          });
        }}
        className="absolute right-2 top-2 rounded-md bg-white/10 px-2 py-1 text-xs font-medium text-amber-50 hover:bg-white/20"
        style={{ minHeight: 28 }}
      >
        {copyState === "ok"
          ? "Copiado ✓"
          : copyState === "error"
            ? "Não copiou"
            : "Copiar"}
      </button>
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let key = 0;

  const pushList = (items: string[], ordered: boolean) => {
    const Tag = ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={`b-${key++}`}>
        {items.map((item, j) => (
          <li key={j}>{renderInline(item, `li-${key}-${j}`)}</li>
        ))}
      </Tag>,
    );
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // fenced code block
    const fence = /^```(\w*)\s*$/.exec(line.trim());
    if (fence) {
      const lang = fence[1] ?? "";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test((lines[i] ?? "").trim())) {
        buf.push(lines[i] ?? "");
        i++;
      }
      i++; // closing fence
      blocks.push(<CodeBlock key={`b-${key++}`} code={buf.join("\n")} lang={lang} />);
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      const content = heading[2] ?? "";
      const Tag = level <= 2 ? "h3" : level === 3 ? "h4" : "h5";
      blocks.push(<Tag key={`b-${key++}`}>{renderInline(content, `h-${key}`)}</Tag>);
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? "")) {
        buf.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={`b-${key++}`}>
          {renderInline(buf.join(" "), `q-${key}`)}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      pushList(items, false);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").replace(/^\s*\d+[.)]\s+/, ""));
        i++;
      }
      pushList(items, true);
      continue;
    }

    // paragraph: gather until a blank line or a block starter
    const buf: string[] = [line];
    i++;
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !/^```/.test((lines[i] ?? "").trim()) &&
      !/^#{1,4}\s/.test(lines[i] ?? "") &&
      !/^\s*[-*•]\s+/.test(lines[i] ?? "") &&
      !/^\s*\d+[.)]\s+/.test(lines[i] ?? "") &&
      !/^>\s?/.test(lines[i] ?? "")
    ) {
      buf.push(lines[i] ?? "");
      i++;
    }
    blocks.push(<p key={`b-${key++}`}>{renderInline(buf.join(" "), `p-${key}`)}</p>);
  }

  return <div className="msg-body">{blocks}</div>;
}
