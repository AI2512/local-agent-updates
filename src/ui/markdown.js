// markdown.js — the Markdown parser of the conversation, without any DOM.
//
// parseMarkdown(text) turns the text of an answer into blocks the view renders
// with textContent, so HTML in the text is plain text and never markup:
//   paragraph, heading, code (fenced), list (nested), table.
// Inline nodes are text, code, strong and link; a link keeps its text and its
// address, and the view shows the address as text.
//
// The parser also copes with text that is still arriving: a fence that never
// closes becomes a code block with the lines received so far, so a code block
// grows while the model types it instead of flashing as text first.

const FENCE = /^\s*(`{3,}|~{3,})\s*(\S*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const INLINE_CODE = /^(`+)([\s\S]*?)\1(?!`)/;
const LINK = /^\[([^\]]*)\]\(([^)\s]+)\)/;

function indentOf(line) {
  let n = 0;
  while (n < line.length && line[n] === ' ') n++;
  return n;
}

function isBlank(line) {
  return line.trim() === '';
}

// ---------------------------------------------------------------- inline

export function parseInline(text) {
  const nodes = [];
  let buffer = '';
  let i = 0;
  const flush = () => {
    if (buffer !== '') {
      nodes.push({ type: 'text', text: buffer });
      buffer = '';
    }
  };
  while (i < text.length) {
    if (text[i] === '`') {
      const m = INLINE_CODE.exec(text.slice(i));
      if (m) {
        flush();
        nodes.push({ type: 'code', text: m[2] });
        i += m[0].length;
        continue;
      }
    }
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        nodes.push({ type: 'strong', children: parseInline(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if (text[i] === '[') {
      const m = LINK.exec(text.slice(i));
      if (m) {
        flush();
        nodes.push({ type: 'link', text: m[1], href: m[2] });
        i += m[0].length;
        continue;
      }
    }
    buffer += text[i];
    i++;
  }
  flush();
  return nodes;
}

// ---------------------------------------------------------------- tables

function tableCells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line) {
  if (!line.includes('-') || !line.includes('|')) return false;
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

// ---------------------------------------------------------------- blocks

function parseBlocks(lines) {
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isBlank(line)) {
      i++;
      continue;
    }

    // Fenced code. A fence that never closes is a code block with what
    // arrived so far, so streaming text shows the block while it grows.
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2];
      const body = [];
      i++;
      let closed = false;
      while (i < lines.length) {
        const close = FENCE.exec(lines[i]);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length && close[2] === '') {
          closed = true;
          i++;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      blocks.push({ type: 'code', lang, text: body.join('\n'), closed });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(heading[2]) });
      i++;
      continue;
    }

    // A table is a header line, a separator line and then the rows.
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = tableCells(line).map((cell) => parseInline(cell));
      i += 2;
      const rows = [];
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
        rows.push(tableCells(lines[i]).map((cell) => parseInline(cell)));
        i++;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    // A list: consecutive items at the same indent. Each item's own lines and
    // its nested content are parsed as blocks, so lists nest to any depth.
    const item = LIST_ITEM.exec(line);
    if (item) {
      const baseIndent = item[1].length;
      const ordered = /\d/.test(item[2]);
      const items = [];
      while (i < lines.length) {
        const current = LIST_ITEM.exec(lines[i]);
        if (!current || current[1].length !== baseIndent) break;
        const content = [current[3]];
        i++;
        while (i < lines.length) {
          const next = lines[i];
          if (isBlank(next)) {
            // A blank line stays inside the item only when indented content
            // follows it.
            let j = i + 1;
            while (j < lines.length && isBlank(lines[j])) j++;
            if (j < lines.length && indentOf(lines[j]) > baseIndent) {
              content.push('');
              i++;
              continue;
            }
            break;
          }
          if (indentOf(next) > baseIndent) {
            content.push(next.slice(Math.min(baseIndent + 2, indentOf(next))));
            i++;
            continue;
          }
          break;
        }
        items.push(parseItem(content));
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // A paragraph: consecutive plain lines, kept with their line breaks.
    const paragraph = [line];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !FENCE.test(lines[i]) && !HEADING.test(lines[i])
      && !LIST_ITEM.test(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) });
  }

  return blocks;
}

// One list item: its own text is inline children, and whatever follows —
// nested lists, paragraphs — stays as blocks.
function parseItem(content) {
  const blocks = parseBlocks(content);
  const children = [];
  if (blocks.length > 0 && blocks[0].type === 'paragraph') {
    children.push(...blocks[0].children);
    blocks.shift();
  }
  return { children, blocks };
}

export function parseMarkdown(text) {
  return parseBlocks(String(text === null || text === undefined ? '' : text).split('\n'));
}