import { randomUUID, webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { promises } from "node:fs";
import path from "node:path";
const DEFAULT_NOTE_STYLE = {
  fontSize: 14,
  lineHeight: 1.75,
  paragraphSpacing: 0.5,
  fontWeight: "300"
};
const DEFAULT_CODE_STYLE = {
  fontSize: 12,
  lineHeight: 1.5,
  fontWeight: "300",
  lineNumbers: false
};
function createDefaultMapContent(rootText = "") {
  return {
    nodes: {
      root: { id: "root", text: rootText, parentId: null, childrenIds: [], level: 0 }
    },
    rootId: "root",
    focusedNodeId: null,
    colorTheme: "pastel",
    isCompactMode: false,
    nodeAppearance: "rounded-rectangle",
    edgeAppearance: "smooth",
    nodeFill: "contour",
    layout: "right-tree",
    defaultNodeStyle: { fontSize: 12 },
    noteStyle: { ...DEFAULT_NOTE_STYLE },
    codeStyle: { ...DEFAULT_CODE_STYLE },
    customColors: [],
    crossLinks: []
  };
}
const defaultContent = createDefaultMapContent();
const initialState = {
  // Everything a fresh `map.json` holds is the shared definition main's
  // Quick Capture also writes; only the view state below is renderer-side.
  ...defaultContent,
  // Positions are layout output and never persisted, but the store always
  // carries numbers.
  nodes: { root: { ...defaultContent.nodes.root, x: 0, y: 0 } },
  selectedNodeIds: ["root"],
  editingNodeId: null,
  editingNoteId: null,
  scale: 1,
  outlineScale: 1,
  panOffset: { x: 0, y: 0 },
  viewMode: "canvas",
  readOnly: false,
  edgeBump: void 0,
  selectedCrossLinkId: null,
  crossLinkMode: null
};
const KLONI_EXTENSION = ".kloni";
function isBundleName(name) {
  return name.endsWith(KLONI_EXTENSION);
}
const BUNDLE_DATA_FILE = "map.json";
const TASK_STATE_VALUES = ["open", "doing", "blocked", "done", "cancelled"];
const NODE_PRIORITY_VALUES = ["high", "medium", "low"];
new Set(TASK_STATE_VALUES);
new Set(NODE_PRIORITY_VALUES);
const IS_CORE_BUILD = typeof __KLONI_CORE__ !== "undefined" && __KLONI_CORE__;
function randomUuid() {
  if (!IS_CORE_BUILD && typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  throw new Error("No UUID source: Web Crypto is absent and no id source is installed");
}
function generateMapId() {
  return randomUuid();
}
function isTaskResolved(n) {
  return n.taskState === "done" || n.taskState === "cancelled";
}
const isTitleGap = (ch) => ch === " " || ch === "	" || ch === "\n" || ch === "\r";
const titleCloseAt = (text, open) => {
  const quote = text[open];
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch !== quote) continue;
    let after = i + 1;
    while (after < text.length && (text[after] === " " || text[after] === "	")) after++;
    return text[after] === ")" ? i : -1;
  }
  return -1;
};
const scanLinkDestination = (text, start, options = {}) => {
  const max = options.max ?? text.length;
  let depth = 1;
  let firstClose = -1;
  for (let i = start; i < max; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "\n" && options.stopAtNewline) break;
    if ((ch === '"' || ch === "'") && isTitleGap(text[i - 1])) {
      const titleClose = titleCloseAt(text, i);
      if (titleClose !== -1 && titleClose < max) {
        i = titleClose;
        continue;
      }
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      if (firstClose === -1) firstClose = i;
      depth--;
      if (depth === 0) return { close: i, balanced: true };
    }
  }
  return { close: firstClose, balanced: false };
};
function unescapeDestination(destination) {
  return destination.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}
const linkCutter = (text) => {
  const destinations = /* @__PURE__ */ new Map();
  return (reading) => {
    let destination = destinations.get(reading.labelEnd);
    if (destination === void 0) {
      destination = text.slice(reading.labelEnd + 2, reading.close).trim();
      destinations.set(reading.labelEnd, destination);
    }
    return {
      fullMatch: text.slice(reading.index, reading.close + 1),
      index: reading.index,
      end: reading.close + 1,
      bang: reading.index < reading.open ? "!" : "",
      label: text.slice(reading.open + 1, reading.labelEnd),
      destination
    };
  };
};
const lowerBound = (sorted, value) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    if ((sorted[mid] ?? 0) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
const buildCloseIndex = (text) => {
  const balanced = /* @__PURE__ */ new Map();
  const closes = [];
  const tracked = /* @__PURE__ */ new Set();
  const titleOpens = [];
  const titleCloses = [];
  const openPastTitle = [];
  const opensAtDepth = [];
  const strays = [];
  const open = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if ((ch === '"' || ch === "'") && isTitleGap(text[i - 1])) {
      const titleClose = titleCloseAt(text, i);
      if (titleClose !== -1) {
        titleOpens.push(i);
        titleCloses.push(titleClose);
        openPastTitle.push(open.length);
        i = titleClose;
        continue;
      }
    }
    if (ch === "(") {
      tracked.add(i);
      (opensAtDepth[open.length] ??= []).push(i);
      open.push(i);
    } else if (ch === ")") {
      closes.push(i);
      const start = open.pop();
      if (start === void 0) strays.push(i);
      else balanced.set(start, i);
    }
  }
  return {
    balanced,
    closes,
    tracked,
    titleOpens,
    titleCloses,
    openPastTitle,
    opensAtDepth,
    strays
  };
};
const buildRawParens = (text) => {
  const opens = [];
  const closes = [];
  const balanced = /* @__PURE__ */ new Map();
  const titleOpeners = [];
  const open = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
    } else if (ch === "(") {
      opens.push(i);
      open.push(i);
    } else if (ch === ")") {
      closes.push(i);
      const start = open.pop();
      if (start !== void 0) balanced.set(start, i);
    } else if ((ch === '"' || ch === "'") && isTitleGap(text[i - 1]) && titleCloseAt(text, i) !== -1) {
      titleOpeners.push(i);
    }
  }
  return { opens, closes, balanced, titleOpeners };
};
const resolveInTitle = (index, raw, start) => {
  const title = lowerBound(index.titleOpens, start) - 1;
  const titleClose = index.titleCloses[title];
  if (titleClose === void 0 || titleClose < start) return null;
  const opener = raw.titleOpeners[lowerBound(raw.titleOpeners, start)];
  if (opener !== void 0 && opener <= titleClose) return null;
  if (raw.opens[lowerBound(raw.opens, start - 1)] !== start - 1) return null;
  const own = raw.balanced.get(start - 1);
  if (own !== void 0 && own < titleClose) return { close: own, balanced: true };
  const between = (list) => lowerBound(list, titleClose) - lowerBound(list, start);
  const depth = 1 + between(raw.opens) - between(raw.closes);
  const openThen = index.openPastTitle[title] ?? 0;
  let close;
  if (depth <= openThen) {
    const opens = index.opensAtDepth[openThen - depth] ?? [];
    const enclosing = opens[lowerBound(opens, titleClose) - 1];
    close = enclosing === void 0 ? void 0 : index.balanced.get(enclosing);
  } else {
    close = index.strays[lowerBound(index.strays, titleClose) + depth - openThen - 1];
  }
  if (close !== void 0) return { close, balanced: true };
  const firstClose = raw.closes[lowerBound(raw.closes, start)];
  return {
    close: firstClose !== void 0 && firstClose < titleClose ? firstClose : index.closes[lowerBound(index.closes, titleClose)] ?? -1,
    balanced: false
  };
};
const SCAN_BUDGET_FACTOR = 4;
const REMEMBERED_SCAN_LENGTH = 256;
const createDestinationResolver = (text) => {
  const remembered = /* @__PURE__ */ new Map();
  let budget = text.length * SCAN_BUDGET_FACTOR;
  let index = null;
  let raw = null;
  return (start) => {
    const known = remembered.get(start);
    if (known) return known;
    if (index) {
      if (index.tracked.has(start - 1)) {
        const closer = index.balanced.get(start - 1);
        return closer === void 0 ? { close: index.closes[lowerBound(index.closes, start)] ?? -1, balanced: false } : { close: closer, balanced: true };
      }
      raw ??= buildRawParens(text);
      const inTitle = resolveInTitle(index, raw, start);
      if (inTitle) return inTitle;
    }
    const found = scanLinkDestination(text, start);
    const walked = (found.balanced ? found.close : text.length) - start;
    if (walked > REMEMBERED_SCAN_LENGTH) remembered.set(start, found);
    budget -= walked;
    if (budget <= 0 && !index) index = buildCloseIndex(text);
    return found;
  };
};
const isUnescaped = (text, at) => {
  let run2 = 0;
  while (text.charCodeAt(at - 1 - run2) === 92) run2++;
  return run2 % 2 === 0;
};
const lineBreakEscapes = (text) => {
  const out = [];
  if (text.indexOf("\\") === -1) return out;
  const lineBreak = /[\n\r\u2028\u2029]/g;
  for (let m = lineBreak.exec(text); m; m = lineBreak.exec(text)) {
    if (!isUnescaped(text, m.index)) out.push(m.index - 1);
  }
  return out;
};
const unescapedCloseAfter = (text, open) => {
  for (let at = text.indexOf("]", open + 1); at !== -1; at = text.indexOf("]", at + 1)) {
    if (isUnescaped(text, at)) return at;
  }
  return -1;
};
const readFirstBracketLinks = (text, resolve, out) => {
  const opens = [];
  for (let at = text.indexOf("["); at !== -1; at = text.indexOf("[", at + 1)) opens.push(at);
  const breakEscapes = lineBreakEscapes(text);
  let nextBreakEscape = 0;
  let labelEnd = -2;
  let resumeAt = 0;
  for (let j = 0; j < opens.length; j++) {
    const open = opens[j] ?? 0;
    if (labelEnd !== -1 && labelEnd <= open) labelEnd = unescapedCloseAfter(text, open);
    if (labelEnd === -1) return;
    while ((breakEscapes[nextBreakEscape] ?? Infinity) < open) nextBreakEscape++;
    if ((breakEscapes[nextBreakEscape] ?? Infinity) < labelEnd) continue;
    if (text.charCodeAt(labelEnd + 1) !== 40) continue;
    let at = text.charCodeAt(open - 1) === 33 && open - 1 >= resumeAt ? open - 1 : open;
    if (at < resumeAt) continue;
    const { close, balanced } = resolve(labelEnd + 2);
    if (close === -1) return;
    const backsUp = !balanced || (opens[j + 1] ?? Infinity) < labelEnd;
    for (; ; ) {
      out.push({ index: at, open, labelEnd, close, formed: false });
      resumeAt = backsUp ? at + 1 : close + 1;
      if (at === open || resumeAt > open) break;
      at = open;
    }
  }
};
const pastLineBreak = (text, at) => text.charCodeAt(at) === 13 && text.charCodeAt(at + 1) === 10 ? at + 2 : at + 1;
const isBlankLine = (text, from) => {
  let at = from;
  while (text.charCodeAt(at) === 32 || text.charCodeAt(at) === 9) at++;
  const code = text.charCodeAt(at);
  return at >= text.length || code === 10 || code === 13;
};
const INTERRUPTS = /#{1,6}(?:[ \t]|(?![^\n\r]))|(?:[-+*]|0{0,8}1[.)])[ \t]+[^ \t\n\r]|`{3,}[^`\n\r]*(?![^\n\r])|~{3,}|([-*_])(?:[ \t]*\1){2,}[ \t]*(?![^\n\r])/y;
const STANDS_ALONE = /#{1,6}(?:[ \t]|(?![^\n\r]))|`{3,}[^`\n\r]*(?![^\n\r])|~{3,}|([-*_])(?:[ \t]*\1){2,}[ \t]*(?![^\n\r])/y;
const SETEXT_UNDERLINE = /(?:=+|-+)[ \t]*(?![^\n\r])/y;
const LIST_MARKER = /(?:[-+*]|\d{1,9}[.)])(?![^ \t\n\r])/y;
const itemContent = (text, markerEnd, markerColumn) => {
  let column = markerColumn;
  let at = markerEnd;
  for (; ; ) {
    const code2 = text.charCodeAt(at);
    if (code2 === 32) column++;
    else if (code2 === 9) column += 4 - column % 4;
    else break;
    at++;
  }
  const code = text.charCodeAt(at);
  const empty = at >= text.length || code === 10 || code === 13;
  return empty || column - markerColumn > 4 ? { column: markerColumn + 1, at: -1 } : { column, at };
};
const shapeOfLine = (text, start) => {
  let at = start;
  let quoteDepth = 0;
  let indent = 0;
  for (; ; ) {
    indent = 0;
    for (; ; ) {
      const code2 = text.charCodeAt(at);
      if (code2 === 32) indent++;
      else if (code2 === 9) indent += 4 - indent % 4;
      else break;
      at++;
    }
    if (text.charCodeAt(at) !== 62) break;
    quoteDepth++;
    at++;
  }
  const code = text.charCodeAt(at);
  if (at >= text.length || code === 10 || code === 13) {
    return {
      blank: true,
      quoteDepth,
      indent,
      contentColumn: indent,
      interrupts: false,
      listItem: false,
      standsAlone: false,
      setext: false
    };
  }
  INTERRUPTS.lastIndex = at;
  STANDS_ALONE.lastIndex = at;
  SETEXT_UNDERLINE.lastIndex = at;
  LIST_MARKER.lastIndex = at;
  const interrupts = INTERRUPTS.test(text);
  const setext = SETEXT_UNDERLINE.test(text);
  let standsAlone = STANDS_ALONE.test(text);
  const listItem = LIST_MARKER.test(text);
  let contentColumn = indent;
  if (listItem) {
    const content = itemContent(text, LIST_MARKER.lastIndex, indent + LIST_MARKER.lastIndex - at);
    contentColumn = content.column;
    if (content.at === -1) {
      standsAlone = true;
    } else {
      STANDS_ALONE.lastIndex = content.at;
      standsAlone ||= STANDS_ALONE.test(text);
    }
  }
  return {
    blank: false,
    quoteDepth,
    indent,
    contentColumn,
    interrupts,
    listItem,
    standsAlone,
    setext
  };
};
const layoutOf = (text) => {
  let breaks;
  let paragraphBreaks;
  let blockBreaks;
  let runs;
  const lineBreaks = () => {
    if (breaks) return breaks;
    breaks = [];
    if (text.indexOf("\r") === -1) {
      for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) breaks.push(at);
      return breaks;
    }
    const lineBreak = /\r\n?|\n/g;
    for (let m = lineBreak.exec(text); m; m = lineBreak.exec(text)) breaks.push(m.index);
    return breaks;
  };
  return {
    lineBreaks,
    paragraphEnd(from) {
      paragraphBreaks ??= lineBreaks().filter((at) => isBlankLine(text, pastLineBreak(text, at)));
      return paragraphBreaks[lowerBound(paragraphBreaks, from)] ?? text.length;
    },
    blockEnd(from) {
      if (!blockBreaks) {
        blockBreaks = [];
        const items = [];
        let itemsQuoteDepth = 0;
        const containerColumn = (line) => {
          if (line.quoteDepth !== itemsQuoteDepth) {
            items.length = 0;
            itemsQuoteDepth = line.quoteDepth;
          }
          while ((items[items.length - 1] ?? -1) > line.indent) items.pop();
          if (!line.listItem) return items[items.length - 1] ?? 0;
          items.push(line.contentColumn);
          return line.contentColumn;
        };
        let above = shapeOfLine(text, 0);
        let depth = above.quoteDepth;
        let column = above.blank ? 0 : containerColumn(above);
        let aboveStandsAlone = above.standsAlone && above.indent < 4;
        for (const at of lineBreaks()) {
          const below = shapeOfLine(text, pastLineBreak(text, at));
          const inContainer = below.quoteDepth === depth && below.indent >= column;
          const underlines = below.setext && inContainer && !above.blank && !aboveStandsAlone;
          const opensBlock = below.indent < column + 4 && (below.interrupts || underlines || below.listItem && (below.quoteDepth < depth || below.indent < column));
          if (above.blank || aboveStandsAlone || below.blank || below.quoteDepth > depth || opensBlock) {
            blockBreaks.push(at);
            depth = below.quoteDepth;
            if (!below.blank) column = containerColumn(below);
            aboveStandsAlone = (below.standsAlone || underlines) && (opensBlock || below.indent < 4);
          } else {
            aboveStandsAlone = false;
          }
          above = below;
        }
      }
      return blockBreaks[lowerBound(blockBreaks, from)] ?? text.length;
    },
    backtickRun(length, from, before) {
      if (!runs) {
        runs = /* @__PURE__ */ new Map();
        let at = text.indexOf("`");
        while (at !== -1) {
          let end = at + 1;
          while (text.charCodeAt(end) === 96) end++;
          const starts2 = runs.get(end - at);
          if (starts2) starts2.push(at);
          else runs.set(end - at, [at]);
          at = text.indexOf("`", end);
        }
      }
      const starts = runs.get(length);
      if (!starts) return -1;
      const start = starts[lowerBound(starts, from)];
      return start !== void 0 && start < before ? start : -1;
    }
  };
};
const PAIRED_STOPS_SOURCE = /[[\]\\`<]/.source;
const AUTOLINK = (
  // eslint-disable-next-line no-control-regex -- a control character ends a URI, as markdown-it's own pattern says
  /<(?:([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^<>\u0000- ]*)|[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/y
);
const REFUSED_SCHEME = /^(?:vbscript|javascript|file|data):/i;
const ADMITTED_DATA = /^data:image\/(?:gif|png|jpeg|webp);/i;
const refusesUrl = (url) => REFUSED_SCHEME.test(url) && !url.startsWith("file://") && !ADMITTED_DATA.test(url);
const isDestinationGap = (code) => code === 32 || code === 9 || code === 10 || code === 13;
const refusesDestination = (text, from, close) => {
  let at = from;
  while (at < close && isDestinationGap(text.charCodeAt(at))) at++;
  const first = text.charCodeAt(at) | 32;
  if (first !== 106 && first !== 118 && first !== 102 && first !== 100) return false;
  return refusesUrl(unescapeDestination(text.slice(at, Math.min(close, at + 64))));
};
const readPairedLinks = (text, resolve, layout, scope, out) => {
  const stops = new RegExp(PAIRED_STOPS_SOURCE, "g");
  const breaks = layout.lineBreaks();
  let nextBreak = 0;
  const opens = [];
  const images = [];
  const holdsLink = [];
  let escaped = -1;
  let closesFurtherDown = false;
  const spaces = /[ \t]/g;
  let space = -1;
  const rescues = (from, close) => {
    let start = from;
    while (start < close && isDestinationGap(text.charCodeAt(start))) start++;
    if (start >= close || text.charCodeAt(start) === 60) return false;
    if (space < start) {
      spaces.lastIndex = start;
      space = spaces.test(text) ? spaces.lastIndex - 1 : Infinity;
    }
    return space < close;
  };
  while (stops.test(text)) {
    const at = stops.lastIndex - 1;
    while ((breaks[nextBreak] ?? Infinity) < at) nextBreak++;
    const lineEnd = breaks[nextBreak] ?? text.length;
    const code = text.charCodeAt(at);
    if (code === 92) {
      escaped = at + 1;
      stops.lastIndex = at + 2;
    } else if (code === 96) {
      let runEnd = at + 1;
      while (text.charCodeAt(runEnd) === 96) runEnd++;
      const length = runEnd - at;
      const bound = scope === "line" ? lineEnd : layout.blockEnd(at);
      const closer = layout.backtickRun(length, runEnd, bound);
      if (closer !== -1) {
        stops.lastIndex = closer + length;
        continue;
      }
      if (scope === "line" && !closesFurtherDown) {
        closesFurtherDown = layout.backtickRun(length, runEnd, layout.blockEnd(at)) !== -1;
      }
      stops.lastIndex = runEnd;
    } else if (code === 60) {
      AUTOLINK.lastIndex = at;
      const autolink = AUTOLINK.exec(text);
      if (autolink && !refusesUrl(autolink[1] ?? "")) stops.lastIndex = AUTOLINK.lastIndex;
    } else if (code === 91) {
      opens.push(at);
      images.push(text.charCodeAt(at - 1) === 33 && escaped !== at - 1);
      holdsLink.push(false);
    } else {
      const open = opens.pop();
      const image = images.pop() === true;
      const held = holdsLink.pop() === true;
      if (open === void 0) continue;
      if ((breaks[nextBreak - 1] ?? -1) > open && layout.paragraphEnd(open) < at) {
        opens.length = 0;
        images.length = 0;
        holdsLink.length = 0;
        continue;
      }
      let formed = false;
      if (text.charCodeAt(at + 1) === 40) {
        const { close, balanced } = resolve(at + 2);
        if (close === -1) break;
        formed = close < lineEnd && (balanced || rescues(at + 2, close)) && (image || !held) && !refusesDestination(text, at + 2, close) && ((breaks[nextBreak - 1] ?? -1) < open || layout.blockEnd(open) > at);
        out.push({ index: image ? open - 1 : open, open, labelEnd: at, close, formed });
        if (formed) stops.lastIndex = close + 1;
      }
      if (holdsLink.length > 0 && (formed ? !image : held)) holdsLink[holdsLink.length - 1] = true;
    }
  }
  return closesFurtherDown;
};
const readLinks = (text) => {
  if (text.indexOf("](") === -1) return [];
  const resolve = createDestinationResolver(text);
  const layout = layoutOf(text);
  const readings = [];
  readFirstBracketLinks(text, resolve, readings);
  if (readPairedLinks(text, resolve, layout, "line", readings)) {
    readPairedLinks(text, resolve, layout, "block", readings);
  }
  readings.sort((a, b) => a.index - b.index || b.close - a.close || a.labelEnd - b.labelEnd);
  const out = [];
  for (const reading of readings) {
    const last = out[out.length - 1];
    if (last?.index === reading.index && last.close === reading.close && last.labelEnd === reading.labelEnd) {
      last.formed ||= reading.formed;
      continue;
    }
    out.push(reading);
  }
  return out;
};
const renderedReadings = (readings) => {
  const formedStarts = [];
  const formedReach = [];
  for (const reading of readings) {
    if (!reading.formed) continue;
    formedStarts.push(reading.index);
    formedReach.push(Math.max(reading.close + 1, formedReach[formedReach.length - 1] ?? 0));
  }
  return readings.filter((reading) => {
    if (reading.formed) return true;
    const before = lowerBound(formedStarts, reading.close + 1);
    return (formedReach[before - 1] ?? 0) <= reading.index;
  });
};
function findMarkdownLinks(text) {
  return readLinks(text).map(linkCutter(text));
}
function findWholeMarkdownLink(text) {
  const [whole, next] = renderedReadings(readLinks(text));
  if (!whole || whole.index !== 0 || whole.close !== text.length - 1) return null;
  if (next && next.index < whole.labelEnd) return null;
  return linkCutter(text)(whole);
}
function splitLinkDestination(destination) {
  if (!/["'][ \t]*$/.test(destination)) return { url: destination, title: "" };
  const m = /[ \t]+(["'])(?:[^"'\\]|\\.)*\1[ \t]*$/.exec(destination);
  if (!m) return { url: destination, title: "" };
  return { url: destination.slice(0, m.index), title: destination.slice(m.index) };
}
const safeDecodeURIComponent = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
function hasUrlScheme(ref) {
  return /^[a-z][a-z0-9+.-]*:/i.test(ref);
}
const BARE_TAG_TOKEN_RE = /^#([\p{L}_][\p{L}\p{N}_-]*)$/u;
const BACKTICKED_TAG_TOKEN_RE = /^`#([^`]+)`$/;
const LINE_ENDS_RE = /[\n\r\u2028\u2029]+/g;
const BACKTICK = 96;
function trimTrailingBlanks(s) {
  let end = s.length;
  while (end > 0 && (s.charCodeAt(end - 1) === 32 || s.charCodeAt(end - 1) === 9)) end--;
  return end === s.length ? s : s.slice(0, end);
}
const isTagBlank = (ch) => ch !== void 0 && /\s/.test(ch);
function bareTagOfToken(token) {
  const bare = BARE_TAG_TOKEN_RE.exec(token)?.[1];
  if (bare) return bare;
  return BACKTICKED_TAG_TOKEN_RE.exec(token)?.[1] || null;
}
const tokenTag = (tagOf) => (text, end) => {
  let start = end;
  while (start > 0 && !isTagBlank(text[start - 1])) start--;
  const tag = tagOf(text.slice(start, end));
  return tag === null ? null : [start, tag];
};
function peelTrailingTags(text, tagEndingAt) {
  const tags = [];
  let end = text.length;
  while (isTagBlank(text[end - 1])) end--;
  let cut = text.length;
  while (end > 0) {
    const found = tagEndingAt(text, end);
    if (found === null || found[0] >= end) break;
    tags.push(found[1]);
    cut = found[0];
    end = cut;
    while (isTagBlank(text[end - 1])) end--;
  }
  return { rest: text.slice(0, cut), tags: tags.reverse() };
}
const bareTagEndingAt = tokenTag(bareTagOfToken);
const quotedTagEndingAt = (text, end) => {
  let i = end;
  while (i > 0 && text.charCodeAt(i - 1) === BACKTICK) i--;
  if ((end - i) % 2 === 0) return null;
  for (; ; ) {
    while (i > 0 && text.charCodeAt(i - 1) !== BACKTICK) i--;
    if (i === 0) return null;
    const runEnd = i;
    while (i > 0 && text.charCodeAt(i - 1) === BACKTICK) i--;
    if ((runEnd - i) % 2 === 0) continue;
    if (runEnd - i !== 1 || text[runEnd] !== "#") return null;
    if (i > 0 && !isTagBlank(text[i - 1])) return null;
    const inner = text.slice(runEnd + 1, end - 1);
    if (!inner || isTagBlank(inner[0]) || isTagBlank(inner[inner.length - 1])) return null;
    if (inner.search(LINE_ENDS_RE) >= 0) return null;
    return [i, inner.replace(/``/g, "`")];
  }
};
const exportedTagEndingAt = (text, end) => text.charCodeAt(end - 1) === BACKTICK ? quotedTagEndingAt(text, end) : bareTagEndingAt(text, end);
const extractWith = (tagEndingAt) => (input) => {
  const { rest, tags } = peelTrailingTags(input, tagEndingAt);
  if (tags.length === 0) return { text: input, tags: [] };
  return { text: trimTrailingBlanks(rest), tags };
};
const extractTrailingTags = extractWith(bareTagEndingAt);
const extractExportedTags = extractWith(exportedTagEndingAt);
const KLONI_MARKDOWN_VERSION = 6;
const LINK_LABELS_ESCAPED_SINCE = 5;
const TAGS_QUOTED_SINCE = 6;
const unescapeLinkNodeLabel = (label) => label.replace(
  /(\\*)([[\]])/g,
  (match, run2, bracket) => run2.length % 2 === 1 ? `${run2.slice((run2.length + 1) / 2)}${bracket}` : match
);
const LONG_LABEL_LENGTH = 100;
const MIN_LABEL_LENGTH_FOR_SPLIT = 15;
const ELLIPSIS = "…";
const splitTextForNode = (text, limit = LONG_LABEL_LENGTH, options = {}) => {
  const trimmed = text.replace(/^\s+|\s+$/g, "");
  if (trimmed.length <= limit) {
    return { label: trimmed };
  }
  const buildResult = (cutEnd, tailStart, withEllipsis) => {
    if (options.markdownSafe || options.linkSafe) {
      const safe = markdownSafeCut(trimmed, cutEnd, !options.markdownSafe);
      if (safe === -1) {
        return { label: trimmed };
      }
      if (safe !== cutEnd) {
        cutEnd = safe;
        tailStart = safe;
        withEllipsis = false;
      }
    }
    const labelCore = trimmed.slice(0, cutEnd).replace(/\s+$/, "");
    const tail = trimmed.slice(tailStart).replace(/^\s+|\s+$/g, "");
    const label = withEllipsis ? labelCore + ELLIPSIS : labelCore;
    return tail.length > 0 ? { label, note: tail } : { label };
  };
  const newlineIdx = trimmed.indexOf("\n");
  if (newlineIdx !== -1 && newlineIdx <= limit) {
    const firstLine = trimmed.slice(0, newlineIdx).replace(/\s+$/, "");
    if (firstLine.length <= limit) {
      return buildResult(newlineIdx, newlineIdx + 1, false);
    }
  }
  const head = trimmed.slice(0, limit);
  let sentenceEnd = -1;
  for (let i = head.length - 1; i >= MIN_LABEL_LENGTH_FOR_SPLIT - 1; i--) {
    const ch = head[i];
    if (ch === "." || ch === "!" || ch === "?") {
      const next = trimmed[i + 1];
      if (next === void 0 || /\s/.test(next)) {
        sentenceEnd = i + 1;
        break;
      }
    }
  }
  if (sentenceEnd !== -1) {
    return buildResult(sentenceEnd, sentenceEnd, false);
  }
  const wordHead = trimmed.slice(0, limit - 1);
  const lastSpace = wordHead.search(/\s\S*$/);
  if (lastSpace >= MIN_LABEL_LENGTH_FOR_SPLIT) {
    return buildResult(lastSpace, lastSpace + 1, true);
  }
  const hardCut = splitSafeIndex(trimmed, limit - 1);
  return buildResult(hardCut, hardCut, true);
};
const splitSafeIndex = (text, index) => {
  if (index <= 0 || index >= text.length) return index;
  const prev = text.charCodeAt(index - 1);
  const next = text.charCodeAt(index);
  const splitsPair = prev >= 55296 && prev <= 56319 && next >= 56320 && next <= 57343;
  return splitsPair ? index - 1 : index;
};
const inlineMarkdownSpanRanges = (text, linksOnly = false) => {
  const patterns = [
    /`[^`\n]+`/g,
    // inline code
    /\*\*[^\n]+?\*\*/g,
    // bold **
    /__[^\n]+?__/g,
    // bold __
    /~~[^\n]+?~~/g,
    // strikethrough
    /\*[^*\n]+\*/g,
    // italic *
    /_[^_\n]+_/g
    // italic _
  ];
  const ranges = [];
  const multiline = text.includes("\n");
  for (const link of findMarkdownLinks(text)) {
    if (multiline) {
      const nl = text.indexOf("\n", link.index);
      if (nl !== -1 && nl < link.end) continue;
    }
    ranges.push([link.index, link.end]);
  }
  if (linksOnly) return ranges;
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      ranges.push([m.index, m.index + m[0].length]);
    }
  }
  return ranges;
};
const markdownSafeCut = (text, index, linksOnly = false) => {
  if (index <= 0 || index >= text.length) return index;
  const ranges = inlineMarkdownSpanRanges(text, linksOnly);
  let start = index;
  let end = index;
  let grew = true;
  while (grew) {
    grew = false;
    for (const [rs, re] of ranges) {
      if (rs <= end && re >= start) {
        if (rs < start) {
          start = rs;
          grew = true;
        }
        if (re > end) {
          end = re;
          grew = true;
        }
      }
    }
  }
  if (!(start < index && index < end)) return index;
  const canRetreat = start > 0;
  const canAdvance = end < text.length;
  if (canRetreat && canAdvance) return index - start <= end - index ? start : end;
  if (canRetreat) return start;
  if (canAdvance) return end;
  return -1;
};
const BULLET_CHARS = "-*+•◦▪●▸▶–—";
const LIST_MARKER_RE = new RegExp(`^(\\s*)([${BULLET_CHARS}]|\\d+[.)])\\s+(.*)`);
const HEADING_RE = /^(#{1,6})\s+(.*)/;
const QUOTE_RE = /^(\s*)>\s?(.*)/;
const CONFIDENT_TITLE_LENGTH = 60;
const MAX_SECTION_NOTE_PARAGRAPHS = 2;
const SENTENCE_END_RE = /[.!?;…。！？；]$/;
const COLON_END_RE = /[:：]$/;
const scanLines = (text) => text.split("\n").map((line) => {
  const raw = line.endsWith("\r") ? line.slice(0, -1) : line;
  const indent = /^\s*/.exec(raw)?.[0].length ?? 0;
  return { raw, kind: kindOf(raw), indent };
});
const kindOf = (raw) => {
  if (raw.trim() === "") return "blank";
  if (HEADING_RE.test(raw)) return "heading";
  if (LIST_MARKER_RE.test(raw)) return "list";
  if (findWholeMarkdownLink(raw.trim())?.bang === "!") return "image";
  if (QUOTE_RE.test(raw)) return "quote";
  return "text";
};
const isStructured = (lines) => lines.some((l) => l.kind === "heading" || l.kind === "list");
const sectionLabel = (raw) => raw.trim().replace(/\s*[:：]$/, "");
const defaultLineRoles = (lines) => {
  const firstStructured = lines.findIndex((l) => l.kind === "heading" || l.kind === "list");
  const preambleEnd = firstStructured === -1 ? lines.length : firstStructured;
  return lines.map((line, i) => {
    if (line.kind === "blank") return { kind: "blank", source: "fixed" };
    if (i < preambleEnd) return { kind: "textItem", source: "default" };
    switch (line.kind) {
      case "heading":
        return { kind: "heading", source: "fixed" };
      case "list":
        return { kind: "item", source: "fixed" };
      case "quote":
        return { kind: "quote", source: "fixed" };
      case "image":
        return { kind: "image", source: "fixed" };
      default:
        return { kind: "note", source: "default" };
    }
  });
};
const inferLineRoles = (lines, options = {}) => {
  const roles = defaultLineRoles(lines);
  if (isStructured(lines)) inferStructuredRoles(lines, roles, options.inferTitle !== false);
  else inferColonGroups(lines, roles);
  return roles;
};
const nextNonBlank = (lines, from) => {
  let i = from;
  while (i < lines.length && lines[i]?.kind === "blank") i++;
  return i;
};
const paragraphEnd = (lines, start) => {
  let end = start;
  while (lines[end + 1]?.kind === "text") end++;
  return end;
};
const isTitleLike = (lines, start, end) => {
  const line = lines[start];
  if (!line || start !== end || line.indent !== 0) return false;
  const text = line.raw.trim();
  return text.length <= LONG_LABEL_LENGTH && !SENTENCE_END_RE.test(text);
};
const promoted = (kind, raw) => sectionLabel(raw).length > CONFIDENT_TITLE_LENGTH ? { kind, source: "rule", ambiguous: true } : { kind, source: "rule" };
const inferStructuredRoles = (lines, roles, inferTitle) => {
  let headingOpen = false;
  const titleNotes = /* @__PURE__ */ new Set();
  const unclaimed = /* @__PURE__ */ new Set();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line) break;
    if (line.kind === "heading") headingOpen = true;
    if (line.kind !== "text") {
      i++;
      continue;
    }
    const start = i;
    const end = paragraphEnd(lines, start);
    const after = nextNonBlank(lines, end + 1);
    const nextKind = lines[after]?.kind;
    let prev = start - 1;
    while (prev >= 0 && lines[prev]?.kind === "blank") prev--;
    let owner = prev;
    while (owner > 0 && (lines[owner]?.kind === "quote" || lines[owner]?.kind === "image")) owner--;
    if (lines[owner]?.kind === "list") prev = owner;
    const prevRole = roles[prev]?.kind;
    const prevKind = prev < 0 ? "none" : prevRole === "title" || titleNotes.has(prev) ? "title" : lines[prev]?.kind;
    const blankBefore = start > 0 && lines[start - 1]?.kind === "blank";
    const detached = prevKind === "none" || prevKind === "title" || unclaimed.has(prev) || prevKind === "list" && (blankBefore || nextKind === "list");
    const titleLike = isTitleLike(lines, start, end);
    if (inferTitle && prevKind === "none" && titleLike && after > end + 1 && (nextKind === "text" || nextKind === "heading")) {
      roles[start] = promoted("title", line.raw);
      headingOpen = true;
      i = end + 1;
      continue;
    }
    if (detached && titleLike) {
      const ownColon = COLON_END_RE.test(line.raw.trim());
      const notes = [];
      let j = after;
      while (lines[j]?.kind === "text" && notes.length < MAX_SECTION_NOTE_PARAGRAPHS) {
        if (paragraphEnd(lines, j) !== j) break;
        if (!ownColon && COLON_END_RE.test(lines[j]?.raw.trim() ?? "")) break;
        notes.push(j);
        j = nextNonBlank(lines, j + 1);
      }
      const reachesList = lines[j]?.kind === "list";
      const emptyColonSection = COLON_END_RE.test(line.raw.trim()) && (nextKind === void 0 || nextKind === "heading");
      if (reachesList || emptyColonSection) {
        roles[start] = promoted("section", line.raw);
        headingOpen = true;
        if (reachesList) {
          for (const n of notes) roles[n] = { kind: "sectionNote", source: "rule", ambiguous: true };
          i = j;
        } else {
          i = end + 1;
        }
        continue;
      }
    }
    if (prevKind === "title") {
      for (let k = start; k <= end; k++) {
        roles[k] = { kind: "note", source: "rule" };
        titleNotes.add(k);
      }
      i = end + 1;
      continue;
    }
    if (prevKind === "list" && blankBefore && line.indent === 0) {
      for (let k = start; k <= end; k++) {
        roles[k] = headingOpen || k > start ? { kind: headingOpen ? "detachedNote" : "note", source: "rule" } : { kind: "textItem", source: "rule", topLevel: true };
      }
    }
    if (detached) {
      const shortRun = end - start <= 2 && lines.slice(start, end + 1).every((l) => l.raw.trim().length <= CONFIDENT_TITLE_LENGTH);
      if (titleLike || end > start && shortRun) {
        for (let k = start; k <= end; k++) {
          const role = roles[k];
          if (role) roles[k] = { ...role, ambiguous: true };
        }
      }
      for (let k = start; k <= end; k++) unclaimed.add(k);
    }
    i = end + 1;
  }
};
const inferColonGroups = (lines, roles) => {
  let groupIndent = -1;
  let afterGroup = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (line.kind === "blank") {
      if (groupIndent !== -1) afterGroup = true;
      groupIndent = -1;
      continue;
    }
    const next = lines[i + 1];
    const opensGroup = line.kind === "text" && (groupIndent === -1 || line.indent <= groupIndent) && COLON_END_RE.test(line.raw.trim()) && sectionLabel(line.raw).length > 0 && line.raw.trim().length <= LONG_LABEL_LENGTH && next !== void 0 && next.kind === "text" && next.indent >= line.indent;
    if (opensGroup) {
      roles[i] = promoted("section", line.raw);
      groupIndent = line.indent;
      afterGroup = false;
      continue;
    }
    if (groupIndent !== -1 && line.indent < groupIndent) {
      groupIndent = -1;
      afterGroup = true;
    }
    if (groupIndent === -1 && afterGroup) {
      roles[i] = { kind: "textItem", source: "rule", topLevel: true };
    }
  }
};
const FRONT_MATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?/;
const linkTarget = (link) => splitLinkDestination(link.destination).url;
const TASK_MARKER_RE = /^\[([ xX])\]\s*(.*)$/;
const readLinkNode = (text, labelsEscaped) => {
  const link = findWholeMarkdownLink(text);
  if (!link || link.bang === "!") return null;
  const url = linkTarget(link);
  if (!link.label && !url) return null;
  return { label: labelsEscaped ? unescapeLinkNodeLabel(link.label) : link.label, url };
};
const decodeImageDestination = (destination) => {
  if (hasUrlScheme(destination)) return destination;
  const decoded = safeDecodeURIComponent(destination);
  return hasUrlScheme(decoded) ? `./${decoded}` : decoded;
};
const TRAILING_STATUS_RE = /\s*\[(?:status|state):\s*(todo|open|doing|done|blocked|cancelled)\s*\]\s*$/i;
const extractTrailingStatus = (input) => {
  const match = TRAILING_STATUS_RE.exec(input);
  if (!match || !match[1]) return { text: input };
  const word = match[1].toLowerCase();
  const state = word === "todo" ? "open" : word;
  const text = input.slice(0, match.index).replace(/[ \t]+$/, "");
  return { text, state };
};
const TRAILING_PRIORITY_RE = /\s*\[(?:priority|prio):\s*(high|medium|low)\s*\]\s*$/i;
const extractTrailingPriority = (input) => {
  const match = TRAILING_PRIORITY_RE.exec(input);
  if (!match || !match[1]) return { text: input };
  const priority = match[1].toLowerCase();
  const text = input.slice(0, match.index).replace(/[ \t]+$/, "");
  return { text, priority };
};
const TRAILING_SOMEDAY_RE = /\s*\[(?:date|due):\s*someday\s*\]\s*$/i;
const TRAILING_DATE_RE = /\s*(?:\[(?:date|due):\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s*\]|\((?:due[:\s]+)(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\)|\u{1F4C5}\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?)\s*$/u;
const extractTrailingDate = (input) => {
  const someday = TRAILING_SOMEDAY_RE.exec(input);
  if (someday) return { text: input.slice(0, someday.index).replace(/[ \t]+$/, ""), someday: true };
  const match = TRAILING_DATE_RE.exec(input);
  if (!match) return { text: input };
  const date = match[1] || match[3] || match[5];
  const time = match[2] || match[4] || match[6];
  if (!date) return { text: input };
  const text = input.slice(0, match.index).replace(/[ \t]+$/, "");
  return time ? { text, date, time } : { text, date };
};
const parseFrontMatter = (markdown) => {
  const match = markdown.match(FRONT_MATTER_RE);
  const block = match?.[1] ?? "";
  if (!match || !/^kloni-version:/m.test(block)) return { version: null, body: markdown };
  const versionMatch = block.match(/^kloni-version:\s*(\d+)\s*$/m);
  const version = versionMatch && versionMatch[1] ? Number.parseInt(versionMatch[1], 10) : null;
  const body = markdown.slice(match[0].length).replace(/^(?:\r?\n)+/, "");
  return { version, body };
};
const parseTextStructure = (markdown, options = {}) => {
  const { version, body } = parseFrontMatter(markdown);
  if (version !== null && version > KLONI_MARKDOWN_VERSION && options.onWarning) {
    options.onWarning(
      "This file was exported by a newer version of Kloni. Some content may not be preserved."
    );
  }
  const labelsEscaped = version === null || version >= LINK_LABELS_ESCAPED_SINCE;
  const readTags = version === null || version >= TAGS_QUOTED_SINCE ? extractExportedTags : extractTrailingTags;
  const isOwnExport = version !== null;
  const lines = scanLines(body);
  const inferred = !isOwnExport && options.inferStructure !== false;
  const roles = options.roles && options.roles.length === lines.length ? [...options.roles] : inferred ? inferLineRoles(lines, { inferTitle: options.inferTitle !== false }) : defaultLineRoles(lines);
  const { nodes, nodeLines } = buildNodes(lines, roles, labelsEscaped, readTags);
  if (!isOwnExport) {
    nodes.forEach((n) => {
      if (n.text.length <= LONG_LABEL_LENGTH) return;
      const { label, note: overflow } = splitTextForNode(n.text);
      n.text = label;
      if (overflow) {
        n.note = n.note ? `${overflow}

${n.note}` : overflow;
      }
    });
  }
  nodes.forEach((n) => {
    if (n.note) {
      n.note = n.note.trim();
      if (!n.note) delete n.note;
    }
  });
  return { nodes, lines, roles, inferred, nodeLines };
};
const buildNodes = (lines, roles, labelsEscaped, readTags) => {
  const nodes = [];
  const nodeMap = /* @__PURE__ */ new Map();
  const nodeLines = /* @__PURE__ */ new Map();
  let lineIndex = 0;
  const stack = [];
  let currentId = null;
  const attach = (node) => {
    nodes.push(node);
    nodeMap.set(node.id, node);
    nodeLines.set(node.id, lineIndex);
    if (node.parentId) nodeMap.get(node.parentId)?.childrenIds.push(node.id);
    currentId = node.id;
  };
  const appendNote = (id, text) => {
    const node = nodeMap.get(id);
    if (node) node.note = node.note ? node.note + "\n" + text : text;
  };
  const readNodeLine = (input) => {
    let text = input;
    const priorityExtract = extractTrailingPriority(text);
    text = priorityExtract.text;
    const dateExtract = extractTrailingDate(text);
    text = dateExtract.text;
    const statusExtract = extractTrailingStatus(text);
    text = statusExtract.text;
    const { text: afterTags, tags } = readTags(text);
    text = afterTags;
    let nodeType = "default";
    let checked;
    let url = "";
    let link = readLinkNode(text, labelsEscaped);
    const taskMatch = link ? null : text.match(TASK_MARKER_RE);
    if (taskMatch) {
      checked = taskMatch[1]?.toLowerCase() === "x";
      text = taskMatch[2]?.trim() ?? "";
      link = readLinkNode(text, labelsEscaped);
    }
    if (link) {
      nodeType = "link";
      text = link.label;
      url = link.url;
    }
    const fields = { text };
    if (tags.length > 0) fields.tags = tags;
    if (nodeType !== "default") fields.nodeType = nodeType;
    if (statusExtract.state) fields.taskState = statusExtract.state;
    else if (checked !== void 0) fields.taskState = checked ? "done" : "open";
    else if (dateExtract.someday) fields.taskState = "open";
    if (nodeType === "link") fields.url = url;
    if (dateExtract.date) {
      fields.date = dateExtract.date;
      if (dateExtract.time) fields.time = dateExtract.time;
    }
    if (dateExtract.someday) fields.someday = true;
    if (priorityExtract.priority) fields.priority = priorityExtract.priority;
    return fields;
  };
  const emitHeading = (text, level, explicit) => {
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top || top.isList || top.level >= level) stack.pop();
      else break;
    }
    const parentId = stack[stack.length - 1]?.id ?? null;
    const id = crypto.randomUUID();
    const nodeLevel = level === 0 ? 1 : level;
    attach({ id, x: 0, y: 0, parentId, childrenIds: [], level: nodeLevel, ...readNodeLine(text) });
    stack.push({ id, level, indent: -1, isList: false, explicit });
  };
  const emitItem = (indent, text, topLevel) => {
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top) {
        stack.pop();
        continue;
      }
      if (!top.isList) {
        const closableSection = topLevel && !top.explicit && top.level > 0;
        if (!closableSection) break;
      } else if (top.indent < indent) {
        break;
      }
      stack.pop();
    }
    const parentId = stack[stack.length - 1]?.id ?? null;
    const id = crypto.randomUUID();
    attach({ id, x: 0, y: 0, parentId, childrenIds: [], level: 0, ...readNodeLine(text.trim()) });
    stack.push({ id, level: 999, indent, isList: true, explicit: false });
  };
  const emitTextItem = (line, topLevel) => {
    const quote = line.kind === "quote" ? QUOTE_RE.exec(line.raw) : null;
    if (quote) emitItem(quote[1]?.length ?? 0, quote[2] ?? "", topLevel);
    else emitItem(line.indent, line.raw.slice(line.indent), topLevel);
  };
  const attachImage = (line) => {
    const imageMatch = findWholeMarkdownLink(line.raw.trim());
    if (!imageMatch || imageMatch.bang !== "!" || !currentId) return false;
    const node = nodeMap.get(currentId);
    if (!node || node.image || node.note) return false;
    const alt = imageMatch.label.replace(/\\\[/g, "[").replace(/\\\]/g, "]").replace(/\\\\/g, "\\");
    const decoded = decodeImageDestination(linkTarget(imageMatch).trim());
    if (!decoded) return false;
    node.image = decoded;
    if (alt) node.imageAlt = alt;
    return true;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const role = roles[i];
    if (!line || !role) continue;
    lineIndex = i;
    switch (role.kind) {
      case "heading": {
        const match = HEADING_RE.exec(line.raw);
        emitHeading(match?.[2]?.trim() ?? "", match?.[1]?.length ?? 1, true);
        continue;
      }
      case "title":
        emitHeading(sectionLabel(line.raw), 0, false);
        continue;
      case "section": {
        let explicitLevel = 0;
        for (let k = stack.length - 1; k >= 0; k--) {
          const entry = stack[k];
          if (entry?.explicit) {
            explicitLevel = entry.level;
            break;
          }
        }
        emitHeading(sectionLabel(line.raw), explicitLevel + 1, false);
        continue;
      }
      case "item": {
        const match = LIST_MARKER_RE.exec(line.raw);
        emitItem(match?.[1]?.length ?? 0, match?.[3] ?? "", false);
        continue;
      }
      case "textItem":
        emitTextItem(line, role.topLevel === true);
        continue;
      case "blank": {
        const node = currentId ? nodeMap.get(currentId) : void 0;
        if (node?.note) node.note += "\n";
        continue;
      }
      case "quote":
        if (currentId) appendNote(currentId, QUOTE_RE.exec(line.raw)?.[2] ?? "");
        else emitTextItem(line, false);
        continue;
      case "image":
        if (attachImage(line)) continue;
        break;
      case "detachedNote": {
        for (let k = stack.length - 1; k >= 0; k--) {
          const entry = stack[k];
          if (entry && !entry.isList) {
            currentId = entry.id;
            break;
          }
        }
        break;
      }
    }
    if (currentId) appendNote(currentId, line.raw.trim());
    else emitTextItem(line, false);
  }
  return { nodes, nodeLines };
};
const LEGACY_NOTE_HINT_KEYS = ["noteSearchQuery", "noteCheckboxHighlight", "noteForceBackdrop"];
function serializeMindMapForSave(mindmap, indent) {
  const {
    scale: _scale,
    outlineScale: _outlineScale,
    panOffset: _panOffset,
    viewMode: _viewMode,
    selectedNodeIds: _selectedNodeIds,
    editingNodeId: _editingNodeId,
    editingNoteId: _editingNoteId,
    edgeBump: _edgeBump,
    selectedCrossLinkId: _selectedCrossLinkId,
    crossLinkMode: _crossLinkMode,
    // `readOnly` is runtime document state, not map content: it is set
    // only on the two built-in maps constructed in code (Application,
    // About), never parsed back in — `MindMapStateSchema` has no such
    // field. Leaving it in meant any bundle written from a built-in was
    // flagged read-only *on disk*, permanently uneditable, which is the
    // opposite of what saving a copy should produce. `duplicateDocument`
    // has always cleared it for the same reason.
    readOnly: _readOnly,
    ...contentToSave
  } = mindmap;
  for (const key of LEGACY_NOTE_HINT_KEYS) delete contentToSave[key];
  const nodesWithoutPositions = {};
  for (const id in contentToSave.nodes) {
    const node = contentToSave.nodes[id];
    if (!node) continue;
    const { x: _x, y: _y, ...nodeRest } = node;
    nodesWithoutPositions[id] = nodeRest;
  }
  return JSON.stringify({ ...contentToSave, nodes: nodesWithoutPositions }, null, indent);
}
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december"
];
MONTH_NAMES.map((m) => m.charAt(0).toUpperCase() + m.slice(1));
MONTH_NAMES.map((m) => m.slice(0, 3));
function nowIso() {
  const d = /* @__PURE__ */ new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function isNodeResolved(node) {
  return node ? isTaskResolved(node) : false;
}
function stampCreationTimestamps(nodes) {
  const stamp = nowIso();
  for (const id in nodes) {
    const n = nodes[id];
    if (!n) continue;
    if (!n.createdAt) n.createdAt = stamp;
    if (!n.completedAt && isNodeResolved(n)) n.completedAt = stamp;
  }
}
function looksLikeMindMapData(data) {
  if (typeof data !== "object" || data === null) return false;
  const obj = data;
  return "nodes" in obj && typeof obj.nodes === "object" && obj.nodes !== null && "rootId" in obj && typeof obj.rootId === "string";
}
function firstNonObjectNodeId(nodes) {
  if (typeof nodes !== "object" || nodes === null) return null;
  for (const [id, node] of Object.entries(nodes)) {
    if (typeof node !== "object" || node === null) return id;
  }
  return null;
}
function preMigrationStructureError(data) {
  if (typeof data !== "object" || data === null) return "Mindmap data is not an object";
  const nonObjectNodeId = firstNonObjectNodeId(data.nodes);
  if (nonObjectNodeId !== null) return `node "${nonObjectNodeId}" is not an object`;
  return null;
}
function treeShapeError(nodes, startId, entered) {
  const childrenOf = (id) => {
    const node = nodes[id];
    const kids = typeof node === "object" && node !== null ? node.childrenIds : void 0;
    return Array.isArray(kids) ? kids : null;
  };
  const startKids = childrenOf(startId);
  if (startKids === null) return `node "${startId}" has no childrenIds`;
  entered.add(startId);
  const onPath = /* @__PURE__ */ new Set([startId]);
  const stack = [
    { id: startId, kids: startKids, next: 0 }
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.kids.length) {
      onPath.delete(frame.id);
      stack.pop();
      continue;
    }
    const child = lookupKey(frame.kids[frame.next++]);
    if (child === null) return `node "${frame.id}" lists a child that is not an id`;
    if (!isOwnNode(nodes, child)) {
      if (child in nodes) return `child "${child}" of node "${frame.id}" is not a node`;
      continue;
    }
    if (onPath.has(child)) return `node "${child}" is part of a childrenIds cycle`;
    if (entered.has(child)) return `node "${child}" is listed as a child more than once`;
    const kids = childrenOf(child);
    if (kids === null) return `node "${child}" has no childrenIds`;
    entered.add(child);
    onPath.add(child);
    stack.push({ id: child, kids, next: 0 });
  }
  return null;
}
function isOwnNode(nodes, id) {
  return Object.prototype.hasOwnProperty.call(nodes, id);
}
function lookupKey(id) {
  if (typeof id === "string") return id;
  try {
    return String(id);
  } catch {
    return null;
  }
}
function firstParentCycleNodeId(nodes) {
  const done = /* @__PURE__ */ new Set();
  for (const start of Object.keys(nodes)) {
    const path2 = /* @__PURE__ */ new Set();
    let id = start;
    while (id !== null && isOwnNode(nodes, id) && !done.has(id)) {
      if (path2.has(id)) return id;
      path2.add(id);
      const node = nodes[id];
      const parentId = typeof node === "object" && node !== null ? node.parentId : void 0;
      id = parentId ? lookupKey(parentId) : null;
    }
    for (const seen of path2) done.add(seen);
  }
  return null;
}
function postMigrationStructureError(data) {
  if (!looksLikeMindMapData(data)) return "Missing required `nodes` or `rootId` fields";
  const { rootId, nodes, focusedNodeId } = data;
  if (!isOwnNode(nodes, rootId) || !nodes[rootId]) {
    return `rootId "${rootId}" does not point to a node`;
  }
  const entered = /* @__PURE__ */ new Set();
  const rootError = treeShapeError(nodes, rootId, entered);
  if (rootError !== null) return rootError;
  if (focusedNodeId) {
    const focus = lookupKey(focusedNodeId);
    if (focus === null) return "focusedNodeId is not an id";
    if (!isOwnNode(nodes, focus)) {
      if (focus in nodes) return `focusedNodeId "${focus}" does not point to a node`;
    } else if (!entered.has(focus)) {
      const focusError = treeShapeError(nodes, focus, entered);
      if (focusError !== null) return focusError;
    }
  }
  const parentCycleId = firstParentCycleNodeId(nodes);
  if (parentCycleId !== null) return `node "${parentCycleId}" is part of a parentId cycle`;
  return null;
}
function mapStructureError(data) {
  return preMigrationStructureError(data) ?? postMigrationStructureError(data);
}
const LEFTOVER_ANNOTATION = /\[(?:status|state|date|due|priority|prio):[^\]]*\]/i;
const NODE_LINK = /^(?:https?:\/\/|mailto:|kloni:\/\/)/i;
const WEB_IMAGE = /^(?:https:\/\/|data:image\/)/i;
const isRealDate = (date) => {
  const parsed = /* @__PURE__ */ new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
};
function lineProblems(markdown) {
  const problems = [];
  markdown.split(/\r?\n/).forEach((line, index) => {
    if (/^ *\t\s*(?:[-*+]|\d+[.)])\s/.test(line)) {
      problems.push(`Line ${index + 1}: indented with a tab. Use 2 spaces per level.`);
    }
    if (/^\s*(?:`{3}|~{3})/.test(line)) {
      problems.push(
        `Line ${index + 1}: a code block outside a note. Start each of its lines with "> ".`
      );
    }
  });
  return problems;
}
function nodeProblems(node) {
  const problems = [];
  if (!node.text.trim()) problems.push("no label.");
  const leftover = LEFTOVER_ANNOTATION.exec(node.text);
  if (leftover) {
    problems.push(
      `"${leftover[0]}" was not read. Check its value, and the order: tags, status, date, priority, at the end of the line.`
    );
  }
  if (node.date && !isRealDate(node.date)) problems.push(`"${node.date}" is not a real date.`);
  if (node.time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(node.time)) {
    problems.push(`"${node.time}" is not a real time.`);
  }
  if (node.nodeType === "link" && !NODE_LINK.test(node.url ?? "")) {
    problems.push(`"${node.url ?? ""}" is not a web, mailto: or kloni:// address.`);
  }
  const images = findMarkdownLinks(node.note ?? "").filter((link) => link.bang === "!").map((link) => splitLinkDestination(link.destination).url.trim());
  if (node.image) images.push(node.image);
  for (const image of images) {
    if (!WEB_IMAGE.test(image)) {
      problems.push(`the image "${image}" is not an https:// address. Local images are not copied.`);
    }
  }
  return problems;
}
function buildMap(markdown) {
  const text = markdown.replace(/^\uFEFF/, "");
  const problems = lineProblems(text);
  const { nodes, nodeLines } = parseTextStructure(text, {
    inferStructure: false,
    onWarning: (warning) => problems.push(warning)
  });
  const tops = nodes.filter((node) => !node.parentId);
  const title = tops[0];
  if (!title || tops.length !== 1 || title.level !== 1) {
    problems.push('Start with one "# Title" line, and use no other "# " heading.');
    return { ok: false, problems };
  }
  if (nodes.length === 1) problems.push("There is nothing under the title.");
  for (const node of nodes) {
    const line = nodeLines.get(node.id);
    const where = `Line ${(line ?? 0) + 1}`;
    for (const problem of nodeProblems(node)) problems.push(`${where}: ${problem}`);
  }
  if (problems.length > 0) return { ok: false, problems };
  const map = JSON.parse(JSON.stringify(initialState));
  map.mapId = generateMapId();
  map.nodes = {};
  for (const node of nodes) {
    const id = node === title ? map.rootId : node.id;
    const parentId = node.parentId === title.id ? map.rootId : node.parentId;
    map.nodes[id] = { ...node, id, parentId };
  }
  const stats = { nodes: nodes.length, tasks: 0, notes: 0, links: 0, depth: 0 };
  const queue = [{ id: map.rootId, level: 0 }];
  for (let next = queue.pop(); next; next = queue.pop()) {
    const node = map.nodes[next.id];
    if (!node) continue;
    node.level = next.level;
    stats.depth = Math.max(stats.depth, next.level);
    if (node.taskState) stats.tasks++;
    if (node.note) stats.notes++;
    if (node.nodeType === "link") stats.links++;
    for (const id of node.childrenIds) queue.push({ id, level: next.level + 1 });
  }
  stampCreationTimestamps(map.nodes);
  const mapJson = serializeMindMapForSave(map);
  const broken = mapStructureError(JSON.parse(mapJson));
  if (broken) return { ok: false, problems: [`Kloni would refuse this map: ${broken}`] };
  return { ok: true, title: title.text, mapId: map.mapId, mapJson, stats };
}
const MAX_BUNDLE_NAME_BYTES = 244;
const UNTITLED_BUNDLE_NAME = "Untitled Map";
const utf8Length = (text) => {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
  }
  return bytes;
};
function truncateToBytes(text, max) {
  if (utf8Length(text) <= max) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const size = utf8Length(ch);
    if (bytes + size > max) break;
    out += ch;
    bytes += size;
  }
  return out.trimEnd();
}
function sanitizeBundleNameOrNull(title) {
  let sanitized = title.replace(/:/g, "：").replace(/[/\\*?"<>|]/g, "").trim().replace(/\s+/g, " ");
  if (!sanitized.replace(/：/g, "").trim()) return null;
  sanitized = truncateToBytes(sanitized, MAX_BUNDLE_NAME_BYTES);
  return sanitized || null;
}
function sanitizeBundleName(title) {
  return sanitizeBundleNameOrNull(title) ?? UNTITLED_BUNDLE_NAME;
}
const ICLOUD_PLACEHOLDER_SUFFIX = ".icloud";
function bundleNameFromPlaceholder(fileName) {
  const suffix = `${KLONI_EXTENSION}${ICLOUD_PLACEHOLDER_SUFFIX}`;
  if (!fileName.startsWith(".") || !fileName.endsWith(suffix)) return null;
  const stem = fileName.slice(1, -ICLOUD_PLACEHOLDER_SUFFIX.length);
  return stem.length > KLONI_EXTENSION.length ? stem : null;
}
const LIBRARY_FOLDER_NAME = "KloniMaps";
const HISTORY_FILE = "history.jsonl";
const PREFS_FILE = ".kloni-prefs.json";
const MAX_NAME_ATTEMPTS = 999;
const entriesOf = async (dir) => {
  try {
    return await promises.readdir(dir);
  } catch {
    return null;
  }
};
const holdsMaps = (entries) => entries.some(
  (name) => name === PREFS_FILE || isBundleName(name) || bundleNameFromPlaceholder(name) !== null
);
async function findLibraries(home) {
  const mounts = path.join(home, "mnt");
  const mounted = (await entriesOf(mounts) ?? []).map((name) => path.join(mounts, name));
  const named = [
    path.join(
      home,
      "Library/Mobile Documents/iCloud~co~maketrue~kloni/Documents",
      LIBRARY_FOLDER_NAME
    ),
    path.join(home, "Documents", LIBRARY_FOLDER_NAME),
    ...mounted.map((dir) => path.join(dir, LIBRARY_FOLDER_NAME))
  ];
  const found = /* @__PURE__ */ new Set();
  const unreadable = [];
  for (const dir of named) {
    try {
      await promises.readdir(dir);
      found.add(dir);
    } catch (error) {
      const code = error.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") unreadable.push(dir);
    }
  }
  for (const dir of mounted) {
    const entries = await entriesOf(dir);
    if (entries && (path.basename(dir) === LIBRARY_FOLDER_NAME || holdsMaps(entries))) {
      found.add(dir);
    }
  }
  return { found: [...found], unreadable };
}
async function lastUsed(library) {
  const bundles = (await entriesOf(library) ?? []).filter(isBundleName);
  const times = await Promise.all(
    bundles.map(
      (name) => promises.stat(path.join(library, name, HISTORY_FILE)).then(
        (stats) => stats.mtimeMs,
        () => 0
      )
    )
  );
  return times.reduce((latest, time) => Math.max(latest, time), 0);
}
async function pickLibrary(found) {
  if (found.length === 1) return found[0] ?? null;
  const ranked = await Promise.all(found.map(async (dir) => ({ dir, used: await lastUsed(dir) })));
  ranked.sort((a, b) => b.used - a.used);
  const [first, second] = ranked;
  return first && second && first.used > second.used ? first.dir : null;
}
const fold = (name) => name.normalize("NFC").toLowerCase();
async function addMap(library, title, mapJson) {
  const root = path.resolve(library);
  if (root.split(path.sep).some(isBundleName)) {
    throw new Error(`${root} is inside a map, not a library folder.`);
  }
  const entries = await entriesOf(root);
  if (!entries) throw new Error(`${root} is not a folder this session can read.`);
  const taken = new Set(entries.map((name2) => fold(bundleNameFromPlaceholder(name2) ?? name2)));
  const name = sanitizeBundleName(title).replace(/^[.\s]+/, "") || UNTITLED_BUNDLE_NAME;
  const staging = path.join(root, `.import-${randomUUID()}${KLONI_EXTENSION}`);
  await promises.mkdir(staging);
  try {
    await promises.writeFile(path.join(staging, BUNDLE_DATA_FILE), mapJson, { flag: "wx", flush: true });
    for (let n = 1; n <= MAX_NAME_ATTEMPTS; n++) {
      const bundle = `${name}${n === 1 ? "" : ` ${n}`}${KLONI_EXTENSION}`;
      if (taken.has(fold(bundle))) continue;
      const target = path.join(root, bundle);
      try {
        await promises.rename(staging, target);
        return target;
      } catch (error) {
        const code = error.code;
        if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOTDIR") throw error;
      }
    }
    throw new Error(`No free name for "${name}" in ${root}.`);
  } catch (error) {
    await promises.rm(staging, { recursive: true, force: true }).catch(() => void 0);
    throw error;
  }
}
if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
const USAGE = `Usage:
  node kloni-map.mjs check  <outline.md>
  node kloni-map.mjs create <outline.md> [--library <folder>]`;
async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { library: { type: "string" } }
  });
  const [command, file] = positionals;
  if (command !== "check" && command !== "create" || !file || positionals.length > 2) {
    console.error(USAGE);
    return 2;
  }
  const built = buildMap(await readFile(file, "utf8"));
  if (!built.ok) {
    console.error("Nothing was written. Fix the outline and run this again:");
    for (const problem of built.problems) console.error(`- ${problem}`);
    return 1;
  }
  const { nodes, tasks, notes, links, depth } = built.stats;
  const summary = `"${built.title}": ${nodes} nodes, ${depth} levels deep, ${tasks} tasks, ${notes} notes, ${links} links`;
  if (command === "check") {
    console.log(`OK. ${summary}`);
    return 0;
  }
  let library = values.library;
  if (!library) {
    const { found, unreadable } = await findLibraries(homedir());
    const picked = unreadable.length === 0 ? await pickLibrary(found) : null;
    if (!picked) {
      console.error("Nothing was written. Which folder is the Kloni library is not clear.");
      for (const dir of found) console.error(`- Possible: ${dir}`);
      for (const dir of unreadable) console.error(`- Could not be read: ${dir}`);
      console.error("Ask the user which folder it is, then pass it with --library.");
      return 3;
    }
    library = picked;
    const others = found.filter((dir) => dir !== picked);
    if (others.length > 0) {
      console.log(`Library: ${picked}, the one Kloni used last. Not used: ${others.join(", ")}`);
    }
  }
  const bundle = await addMap(library, built.title, built.mapJson);
  console.log(`Created ${bundle}`);
  console.log(summary);
  console.log(`Link: kloni://${built.mapId}`);
  return 0;
}
run().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
);
