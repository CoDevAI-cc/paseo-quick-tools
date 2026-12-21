import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface ClosureViolation {
  file: string;
  line: number;
  rule: string;
  snippet: string;
}

interface ExtractedLoop {
  line: number;
  body: string;
}

const REGEX_PREFIX_PUNCT = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
]);

const REGEX_PREFIX_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "new",
  "yield",
  "await",
  "else",
  "do",
]);

const DELAYED_CLOSURE_PATTERNS: ReadonlyArray<{ rule: string; pattern: RegExp }> = [
  {
    rule: "registration-api",
    pattern:
      /\b(?:addCommandCenterItem|addSlashCommand|addHeaderButton|addComposerPill|addComposerItem|addAgentPanel|addWorkspacePanel|addSettingsScreen|addAttachmentSource)\s*\(/,
  },
  {
    rule: "timer-or-promise",
    pattern:
      /\b(?:setTimeout|setInterval|queueMicrotask|requestAnimationFrame)\s*\(|\.\s*(?:then|catch|finally)\s*\(/,
  },
  {
    rule: "jsx-event-handler",
    pattern: /\bon[A-Z]\w*\s*=\s*\{/,
  },
  {
    rule: "object-method-shorthand",
    pattern: /\b(?:on[A-Z]\w*|run|action)\s*\([^)]*\)(?:\s*:\s*[^{;]+)?\s*\{/,
  },
  {
    rule: "handler-property-closure",
    pattern:
      /\b(?:on[A-Z]\w*|run|action)\s*:\s*(?:async\s+)?(?:\([^)]*\)\s*(?::\s*[^=>{;]+)?=>|[A-Za-z_$][\w$]*\s*=>|function\b)/,
  },
];

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

function canStartRegex(prevToken: string): boolean {
  return (
    prevToken === "" || REGEX_PREFIX_PUNCT.has(prevToken) || REGEX_PREFIX_KEYWORDS.has(prevToken)
  );
}

function collectClientAndSharedFiles(entryNames: readonly string[]): string[] {
  const results: string[] = [];
  for (const name of entryNames) {
    const full = path.join(pluginRoot, name);
    const st = statSync(full, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isFile()) {
      if (/\.(?:ts|tsx)$/i.test(name) && !/\.(?:test|spec)\.(?:ts|tsx)$/i.test(name)) {
        results.push(full);
      }
      continue;
    }
    if (st.isDirectory()) {
      for (const child of readdirSync(full, { withFileTypes: true })) {
        if (child.isDirectory() && child.name === "__tests__") continue;
        const childPath = path.join(full, child.name);
        if (child.isDirectory()) {
          results.push(...collectClientAndSharedFiles([path.relative(pluginRoot, childPath)]));
        } else if (
          /\.(?:ts|tsx)$/i.test(child.name) &&
          !/\.(?:test|spec)\.(?:ts|tsx)$/i.test(child.name)
        ) {
          results.push(childPath);
        }
      }
    }
  }
  return results.sort();
}

/**
 * Replaces comments, string interiors, template literal static text, and regex
 * literal interiors with spaces while preserving exact character length and newlines.
 */
function maskNonCodeSegments(source: string): string {
  const out: string[] = [];
  const templateExprDepths: number[] = [];
  let inTemplate = false;
  let prevToken = "";
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inTemplate) {
      if (ch === "\\") {
        out.push(" ");
        if (i + 1 < source.length) {
          out.push(next === "\n" ? "\n" : " ");
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }
      if (ch === "\n") {
        out.push("\n");
        i += 1;
        continue;
      }
      if (ch === "`") {
        out.push("`");
        prevToken = "`";
        inTemplate = false;
        i += 1;
        continue;
      }
      if (ch === "$" && next === "{") {
        out.push("$", "{");
        templateExprDepths.push(0);
        prevToken = "{";
        inTemplate = false;
        i += 2;
        continue;
      }
      out.push(" ");
      i += 1;
      continue;
    }

    // Line comment
    if (ch === "/" && next === "/") {
      out.push(" ", " ");
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      out.push(" ", " ");
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          out.push(" ", " ");
          i += 2;
          break;
        }
        out.push(source[i] === "\n" ? "\n" : " ");
        i += 1;
      }
      continue;
    }

    // Regex literal
    if (ch === "/" && canStartRegex(prevToken)) {
      let j = i + 1;
      let inCharClass = false;
      let closed = false;
      while (j < source.length) {
        const rc = source[j];
        if (rc === "\n") break;
        if (rc === "\\") {
          if (j + 1 >= source.length || source[j + 1] === "\n") break;
          j += 2;
          continue;
        }
        if (rc === "[") {
          inCharClass = true;
        } else if (rc === "]") {
          inCharClass = false;
        } else if (rc === "/" && !inCharClass) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (closed) {
        out.push("/");
        for (let k = i + 1; k < j; k += 1) {
          out.push(" ");
        }
        out.push("/");
        prevToken = "/";
        i = j + 1;
        continue;
      }
    }

    // Single or double quoted string (aborts on unescaped newline to avoid swallowing JSX apostrophes)
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < source.length) {
        const sc = source[j];
        if (sc === "\n") break;
        if (sc === "\\") {
          if (j + 1 >= source.length) break;
          j += 2;
          continue;
        }
        if (sc === ch) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (closed) {
        out.push(ch);
        for (let k = i + 1; k < j; k += 1) {
          out.push(source[k] === "\n" ? "\n" : " ");
        }
        out.push(ch);
        prevToken = ch;
        i = j + 1;
        continue;
      }
    }

    // Template literal start
    if (ch === "`") {
      out.push("`");
      inTemplate = true;
      i += 1;
      continue;
    }

    // Track brace depth inside template literal expressions
    if (ch === "{") {
      if (templateExprDepths.length > 0) {
        templateExprDepths[templateExprDepths.length - 1] += 1;
      }
      out.push("{");
      prevToken = "{";
      i += 1;
      continue;
    }

    if (ch === "}") {
      if (templateExprDepths.length > 0) {
        const top = templateExprDepths.length - 1;
        if (templateExprDepths[top] === 0) {
          templateExprDepths.pop();
          out.push("}");
          inTemplate = true;
          i += 1;
          continue;
        }
        templateExprDepths[top] -= 1;
      }
      out.push("}");
      prevToken = "}";
      i += 1;
      continue;
    }

    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < source.length && isIdentPart(source[j])) {
        j += 1;
      }
      const word = source.slice(i, j);
      out.push(word);
      prevToken = word;
      i = j;
      continue;
    }

    if (/\s/.test(ch)) {
      out.push(ch);
      i += 1;
      continue;
    }

    out.push(ch);
    prevToken = ch;
    i += 1;
  }

  return out.join("");
}

function findMatchingDelimiter(
  text: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === openChar) {
      depth += 1;
    } else if (text[i] === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

function extractConstLetForLoops(masked: string): ExtractedLoop[] {
  const loops: ExtractedLoop[] = [];
  let i = 0;

  while (i < masked.length) {
    if (masked.startsWith("for", i)) {
      const prev = i > 0 ? masked[i - 1] : "";
      const next = i + 3 < masked.length ? masked[i + 3] : "";
      if (!isIdentPart(prev) && prev !== "." && !isIdentPart(next)) {
        let j = i + 3;
        while (j < masked.length && /\s/.test(masked[j])) j += 1;

        if (masked.startsWith("await", j) && !isIdentPart(masked[j + 5] ?? "")) {
          j += 5;
          while (j < masked.length && /\s/.test(masked[j])) j += 1;
        }

        if (masked[j] === "(") {
          const parenEnd = findMatchingDelimiter(masked, j, "(", ")");
          if (parenEnd !== -1) {
            const header = masked.slice(j + 1, parenEnd);
            if (/\b(?:const|let)\b/.test(header)) {
              let bodyStart = parenEnd + 1;
              while (bodyStart < masked.length && /\s/.test(masked[bodyStart])) {
                bodyStart += 1;
              }
              if (masked[bodyStart] === "{") {
                const braceEnd = findMatchingDelimiter(masked, bodyStart, "{", "}");
                if (braceEnd !== -1) {
                  loops.push({
                    line: lineNumberAt(masked, i),
                    body: masked.slice(bodyStart + 1, braceEnd),
                  });
                }
              } else {
                let pDepth = 0;
                let bDepth = 0;
                let sDepth = 0;
                let bodyEnd = bodyStart;
                while (bodyEnd < masked.length) {
                  const ch = masked[bodyEnd];
                  if (ch === "(") pDepth += 1;
                  else if (ch === ")") pDepth -= 1;
                  else if (ch === "{") bDepth += 1;
                  else if (ch === "}") bDepth -= 1;
                  else if (ch === "[") sDepth += 1;
                  else if (ch === "]") sDepth -= 1;
                  else if (ch === ";" && pDepth === 0 && bDepth === 0 && sDepth === 0) {
                    break;
                  }
                  bodyEnd += 1;
                }
                loops.push({
                  line: lineNumberAt(masked, i),
                  body: masked.slice(bodyStart, bodyEnd),
                });
              }
            }
            // Advance past header so nested loops inside the body are also scanned.
            i = parenEnd + 1;
            continue;
          }
        }
      }
    }
    i += 1;
  }

  return loops;
}

function scanSourceForLoopClosures(file: string, source: string): ClosureViolation[] {
  const masked = maskNonCodeSegments(source);
  const loops = extractConstLetForLoops(masked);
  const violations: ClosureViolation[] = [];

  for (const loop of loops) {
    for (const { rule, pattern } of DELAYED_CLOSURE_PATTERNS) {
      if (pattern.test(loop.body)) {
        const snippet = loop.body.replace(/\s+/g, " ").trim().slice(0, 120);
        violations.push({ file, line: loop.line, rule, snippet });
      }
    }
  }

  return violations;
}

describe("Hermes loop closure guard", () => {
  it("finds no delayed closures inside const/let for loops across index.client.tsx, client/, and shared/", () => {
    const files = collectClientAndSharedFiles(["index.client.tsx", "client", "shared"]);
    const relPaths = files.map((filePath) => path.relative(pluginRoot, filePath));
    expect(files.length).toBeGreaterThan(0);
    expect(relPaths).toContain("index.client.tsx");

    const violations: ClosureViolation[] = [];
    for (const filePath of files) {
      const rel = path.relative(pluginRoot, filePath).replaceAll("\\", "/");
      const content = readFileSync(filePath, "utf8");
      violations.push(...scanSourceForLoopClosures(rel, content));
    }

    const report = violations.map((v) => `${v.file}:${v.line} [${v.rule}] ${v.snippet}`).join("\n");
    expect(violations, report).toEqual([]);
  });

  it("detects object method shorthand closures inside for...of loops", () => {
    const slashSample = `
      for (const item of items) {
        client.addSlashCommand({
          async onSubmit() {
            return item;
          },
        });
      }
    `;
    const slashViolations = scanSourceForLoopClosures("synthetic.tsx", slashSample);
    expect(slashViolations.map((v) => v.rule)).toContain("object-method-shorthand");
    expect(slashViolations.map((v) => v.rule)).toContain("registration-api");

    const standaloneOnSubmit = `for (const item of items) { handlers.push({ async onSubmit() { return item; } }); }`;
    expect(
      scanSourceForLoopClosures("synthetic.tsx", standaloneOnSubmit).map((v) => v.rule),
    ).toEqual(["object-method-shorthand"]);

    const standaloneOnSelect = `for (const spec of specs) { handlers.push({ onSelect(ctx) { return [spec, ctx]; } }); }`;
    expect(
      scanSourceForLoopClosures("synthetic.tsx", standaloneOnSelect).map((v) => v.rule),
    ).toEqual(["object-method-shorthand"]);

    const runAndAction = `for (const step of steps) { tasks.push({ run() { return step; }, action() { return step; } }); }`;
    expect(scanSourceForLoopClosures("synthetic.tsx", runAndAction).map((v) => v.rule)).toEqual([
      "object-method-shorthand",
    ]);
  });

  it("detects registration APIs, timers/promises, JSX handlers, handler properties, and nested loops", () => {
    const apiCases = [
      "addCommandCenterItem",
      "addHeaderButton",
      "addComposerPill",
      "addWorkspacePanel",
      "addSettingsScreen",
      "addAttachmentSource",
    ];
    for (const api of apiCases) {
      const code = `for (const item of items) { client.${api}({ id: item.id }); }`;
      expect(scanSourceForLoopClosures("synthetic.tsx", code).map((v) => v.rule)).toContain(
        "registration-api",
      );
    }

    const timerAndPromise = [
      `for (const item of items) { setTimeout(() => send(item), 10); }`,
      `for (const item of items) { setInterval(() => send(item), 10); }`,
      `for (const item of items) { fetch(item.url).then(() => done(item)); }`,
    ];
    for (const code of timerAndPromise) {
      expect(scanSourceForLoopClosures("synthetic.tsx", code).map((v) => v.rule)).toContain(
        "timer-or-promise",
      );
    }

    const jsxCase = `for (const item of items) { nodes.push(<Button onPress={() => select(item)} />); }`;
    expect(scanSourceForLoopClosures("synthetic.tsx", jsxCase).map((v) => v.rule)).toContain(
      "jsx-event-handler",
    );

    const propClosureCase = `for (const item of items) { configs.push({ onSelect: () => item }); }`;
    expect(
      scanSourceForLoopClosures("synthetic.tsx", propClosureCase).map((v) => v.rule),
    ).toContain("handler-property-closure");

    const nestedCase = `
      for (const group of groups) {
        for (const item of group.items) {
          setTimeout(() => run(item), 0);
        }
      }
    `;
    const nestedViolations = scanSourceForLoopClosures("synthetic.tsx", nestedCase);
    expect(nestedViolations.filter((v) => v.rule === "timer-or-promise")).toHaveLength(2);
  });

  it("avoids false positives on forEach, comments, strings, templates, and regex literals with backticks", () => {
    const forEachSample = `
      items.forEach((item) => {
        client.addSlashCommand({
          async onSubmit() {
            return item;
          },
        });
      });
    `;
    expect(scanSourceForLoopClosures("synthetic.tsx", forEachSample)).toEqual([]);

    const safeLoopWithText = `
      for (const item of items) {
        // addSlashCommand({ async onSubmit() {} }) setTimeout(() => {}) onPress={}
        const msg = "addSlashCommand setTimeout onPress={}";
        const tpl = \`async onSubmit() {} \${item.id}\`;
        console.log(msg, tpl);
      }
    `;
    expect(scanSourceForLoopClosures("synthetic.tsx", safeLoopWithText)).toEqual([]);

    const regexBeforeLoop = `
      const clean = input.replace(/^[*_~\`]+|[*_~\`]+$/g, "");
      for (const item of items) {
        setTimeout(() => send(clean, item), 5);
      }
    `;
    expect(scanSourceForLoopClosures("synthetic.tsx", regexBeforeLoop).map((v) => v.rule)).toEqual([
      "timer-or-promise",
    ]);
  });
});
