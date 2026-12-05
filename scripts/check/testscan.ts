// The tests of a script or Svelte file, and every way it skips or focuses one,
// read from the syntax tree so that comments, strings and layout do not count.
import { parse } from "svelte/compiler";
import ts from "typescript";
import { parseScript } from "./comments.ts";

/** One skip or focus, and the title of the test it is on. */
export interface Skip {
  /** The skip as written, with its condition and the title. */
  skip: string;
  /** The title of the test or suite it is on; empty if it names none. */
  test: string;
}

/** What one file holds. */
export interface Scan {
  /** The title of each test, as written. */
  tests: string[];
  /** The titles of all test and suite calls. */
  titles: Set<string>;
  /** Each skip or focus, once per occurrence. */
  skips: Skip[];
}

/** Whether the test runner reads the file for tests, going by its name. */
export const isTestFile = (file: string): boolean =>
  /\.(test|spec)\./.test(file);

const roots = ["it", "test", "describe", "suite", "xit", "xtest", "xdescribe"];
const skipping = ["skip", "only", "todo", "skipIf", "runIf"];
const conditional = ["skipIf", "runIf"];
// With any other name between a test function and its call, as in `it.next()`,
// it is not a test.
const modifiers = [
  ...skipping,
  ...["each", "for", "concurrent", "sequential", "shuffle", "fails"],
];

/** A use of a test function, as in `it.skip.each(rows)("title", f)`. */
interface Chain {
  root: string;
  modifiers: string[];
  /** The modifiers as written, with the condition of a `skipIf` or `runIf`. */
  written: string;
  /** The call that takes the title: the last one that is not a condition. */
  titled?: ts.CallExpression;
  called: boolean;
  /** The parts that are not the chain itself and are still to be read. */
  rest: ts.Node[];
}

// The tokens alone, so that reformatting changes nothing, with a space only
// where two words would run together. A trailing comma is left out.
function canonical(node: ts.Node): string {
  const tokens: string[] = [];
  const visit = (part: ts.Node): void => {
    if (ts.isJSDoc(part)) return;
    const children = part.getChildren();
    if (children.length > 0) children.forEach(visit);
    else if (part.getText() !== "") tokens.push(part.getText());
  };
  visit(node);
  return tokens.reduce((out, token, at) => {
    if (token === "," && /^[)\]}]?$/.test(tokens[at + 1] ?? "")) return out;
    const words = /[\w$]$/.test(out) && /^[\w$]/.test(token);
    return `${out}${words ? " " : ""}${token}`;
  }, "");
}

function wrapped(node: ts.Node): ts.Expression | undefined {
  return ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isExpressionWithTypeArguments(node)
    ? node.expression
    : undefined;
}

function member(
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
): Chain | undefined {
  const chain = readChain(node.expression);
  if (!chain) return undefined;
  const key = ts.isPropertyAccessExpression(node)
    ? node.name
    : node.argumentExpression;
  if (ts.isPropertyAccessExpression(node) || ts.isStringLiteralLike(key)) {
    chain.modifiers.push(key.getText().replace(/^["'`]|["'`]$/g, ""));
    chain.written += `.${chain.modifiers.at(-1) ?? ""}`;
  } else {
    // Which modifier this is cannot be told, so it is taken for a skip.
    chain.modifiers.push("[]");
    chain.written += `[${canonical(key)}]`;
    chain.rest.push(key);
  }
  return chain;
}

function invocation(node: ts.CallExpression): Chain | undefined {
  const chain = readChain(node.expression);
  if (!chain) return undefined;
  chain.called = true;
  chain.rest.push(...node.arguments);
  const last = chain.modifiers.at(-1) ?? "";
  if (conditional.includes(last) && chain.written.endsWith(`.${last}`)) {
    chain.written += `(${node.arguments.map(canonical).join(",")})`;
  } else chain.titled = node;
  return chain;
}

function readChain(node: ts.Node): Chain | undefined {
  const inner = wrapped(node);
  if (inner) return readChain(inner);
  if (ts.isIdentifier(node)) {
    if (!roots.includes(node.text)) return undefined;
    const root = node.text;
    return { root, modifiers: [], written: "", called: false, rest: [] };
  }
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    return member(node);
  }
  if (ts.isTaggedTemplateExpression(node)) {
    const chain = readChain(node.tag);
    chain?.rest.push(node.template);
    return chain;
  }
  return ts.isCallExpression(node) ? invocation(node) : undefined;
}

function record(chain: Chain, file: string, scan: Scan): void {
  const { root, titled, called } = chain;
  const [first] = titled?.arguments ?? [];
  const title = first ? canonical(first) : "";
  // In a test file a mere mention counts, as it can be called by another name.
  const skips = root.startsWith("x")
    ? called
    : chain.modifiers.some((m) => m === "[]" || skipping.includes(m)) &&
      (called || isTestFile(file));
  if (skips) {
    const skip = `${root}${chain.written} ${title}`.trim();
    scan.skips.push({ skip, test: title });
  }
  if (!titled || !chain.modifiers.every((m) => modifiers.includes(m))) return;
  scan.titles.add(title);
  // Outside a test file `test(value)` is as likely a helper as a test.
  const named = isTestFile(file) || /^["'`]/.test(title);
  if ((root === "it" || root === "test") && named) scan.tests.push(title);
}

// Only the scripts of a Svelte file can hold a test.
function scripts(file: string, text: string): string[] | undefined {
  if (!file.toLowerCase().endsWith(".svelte")) return [text];
  try {
    const { module, instance } = parse(text, { modern: true });
    return [module, instance].flatMap((script) => {
      if (!script) return [];
      const { content } = script;
      if (!("start" in content && "end" in content)) {
        throw new TypeError("a script with no position");
      }
      return [text.slice(Number(content.start), Number(content.end))];
    });
  } catch {
    return undefined;
  }
}

/** The tests and skips in `text`; nothing at all if it cannot be parsed. */
export function scanTests(file: string, text: string): Scan | undefined {
  const scan: Scan = { tests: [], titles: new Set(), skips: [] };
  const visit = (node: ts.Node): void => {
    const chain = readChain(node);
    if (!chain) {
      ts.forEachChild(node, visit);
      return;
    }
    record(chain, file, scan);
    chain.rest.forEach(visit);
  };
  const parts = scripts(file, text);
  for (const part of parts ?? []) {
    const source = parseScript(file.replace(/\.svelte$/i, ".ts"), part);
    if (source === undefined) return undefined;
    visit(source);
  }
  return parts && scan;
}
