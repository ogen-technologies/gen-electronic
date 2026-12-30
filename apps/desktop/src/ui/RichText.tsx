import { Fragment, type ReactNode } from "react";
function mathText(text: string) {
  return text.replace(/\$([^$\n]+)\$/g, (full, math: string) =>
    /[=\\]/.test(math)
      ? math
          .replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, "$1")
          .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1) / ($2)")
          .replace(/\\Omega\b/g, "Ω")
          .replace(/\\mu\b/g, "µ")
          .replace(/\\times\b/g, "×")
          .replace(/\\cdot\b/g, "·")
          .replace(/\\circ\b/g, "°")
      : full,
  );
}
function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)
    .map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={i}>{mathText(part.slice(2, -2))}</strong>
      ) : part.startsWith("`") && part.endsWith("`") ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        <Fragment key={i}>{mathText(part)}</Fragment>
      ),
    );
}
/** Deliberately small Markdown vocabulary: all model text stays escaped React content. */
export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const prose = text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/\\n/g, "\n")))
    .join("");
  const lines = prose.split("\n");
  let code: string[] | null = null;
  let list: { ordered: boolean; items: string[] } | null = null;
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(<p key={blocks.length}>{inline(paragraph.join("\n"))}</p>);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      const Tag = list.ordered ? "ol" : "ul";
      blocks.push(
        <Tag key={blocks.length}>
          {list.items.map((line, i) => (
            <li key={i}>{inline(line)}</li>
          ))}
        </Tag>,
      );
      list = null;
    }
  };
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      flushParagraph();
      flushList();
      if (code) {
        blocks.push(
          <pre key={blocks.length}>
            <code>{code.join("\n")}</code>
          </pre>,
        );
        code = null;
      } else code = [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const item = line.match(/^\s*(?:(\d+)[.)]|[-*])\s+(.+)$/);
    if (item) {
      flushParagraph();
      const ordered = !!item[1];
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push(item[2]!);
      continue;
    }
    flushList();
    if (!line.trim()) flushParagraph();
    else paragraph.push(line.replace(/^#{1,4}\s+/, ""));
  }
  flushParagraph();
  flushList();
  if (code)
    blocks.push(
      <pre key={blocks.length}>
        <code>{code.join("\n")}</code>
      </pre>,
    );
  return <div className="rich-text">{blocks}</div>;
}
