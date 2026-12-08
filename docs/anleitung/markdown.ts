// The small Markdown subset the guides use: headings, paragraphs, numbered and bullet lists,
// images (also inside a list item, on an indented line) and **bold**. Nothing else is needed.

const escape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function inline(text: string): string {
  return escape(text)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1">')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

/** A list item: its text, and its images in a figure next to it. */
function item(lines: string[]): string {
  const text = lines.filter((line) => !line.startsWith("![")).join(" ");
  const images = lines.filter((line) => line.startsWith("![")).map(inline).join("");
  return `<li><div class="step__text">${inline(text)}</div>${images ? `<figure>${images}</figure>` : ""}</li>`;
}

export function markdownToHtml(source: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { tag: "ol" | "ul"; items: string[][] } | null = null;

  const flushParagraph = (): void => {
    if (paragraph.length > 0) out.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const flushList = (): void => {
    if (list) out.push(`<${list.tag}>${list.items.map(item).join("")}</${list.tag}>`);
    list = null;
  };

  for (const raw of source.split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3}) (.+)$/.exec(line);
    const numbered = /^\d+\. (.+)$/.exec(line);
    const bullet = /^- (.+)$/.exec(line);
    if (line.trim() === "" || line.startsWith("<!--")) {
      flushParagraph();
      continue;
    }
    if (heading) {
      flushParagraph();
      flushList();
      out.push(`<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`);
    } else if (numbered || bullet) {
      flushParagraph();
      const tag = numbered ? "ol" : "ul";
      if (list?.tag !== tag) {
        flushList();
        list = { tag, items: [] };
      }
      list!.items.push([(numbered ?? bullet)![1]!]);
    } else if (list && /^\s+\S/.test(raw)) {
      list.items.at(-1)!.push(line.trim());
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  flushList();
  return out.join("\n");
}
