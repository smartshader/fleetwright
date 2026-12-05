// The tests of a script or Svelte file, and every way it skips or focuses one,
// read from the syntax tree so that comments, strings and layout do not count.
import { parse } from "svelte/compiler";
import ts from "typescript";
import { parseScript } from "./comments.ts";
import { contextSkips, optionSkips } from "./testcontext.ts";
import { canonical, nameOf, skipping } from "./testsyntax.ts";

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
  /** The title of each test and suite call. */
  titles: string[];
  /** Each skip or focus, once per occurrence. */
  skips: Skip[];
}

/** Whether the file is named as a test file, whether or not a runner runs it. */
export const isTestFile = (file: string): boolean =>
  /\.(test|spec)\./.test(file);

const roots = ["it", "test", "describe", "suite", "xit", "xtest", "xdescribe"];
const hooks = ["beforeEach", "beforeAll"];
const runners = ["vitest", "@playwright/test"];
const conditional = ["skipIf", "runIf"];
// With any other name between a test function and its call, as in `it.next()`,
// it is not a test.
const modifiers = [
  ...skipping,
  ...["each", "for", "concurrent", "sequential", "shuffle"],
];

interface Names {
  /** Local name to the test function or hook it stands for. */
  roots: Map<string, string>;
  /** Names that a whole module is imported under. */
  modules: Set<string>;
  /** Local names that certainly come from a test runner. */
  imported: Set<string>;
}

/** A use of a test function, as in `it.skip.each(rows)("title", f)`. */
interface Chain {
  local: string;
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

function wrapped(node: ts.Node): ts.Expression | undefined {
  return ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isExpressionWithTypeArguments(node)
    ? node.expression
    : undefined;
}

const start = (local: string, root: string): Chain => ({
  local,
  root,
  modifiers: [],
  written: "",
  called: false,
  rest: [],
});

// `it` taken from a whole module, as in `vitest.it`.
function fromModule(node: ts.Node, names: Names): Chain | undefined {
  if (!ts.isPropertyAccessExpression(node)) return undefined;
  const { expression, name } = node;
  return ts.isIdentifier(expression) &&
    names.modules.has(expression.text) &&
    roots.includes(name.text)
    ? start(expression.text, name.text)
    : undefined;
}

function member(
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  names: Names,
): Chain | undefined {
  const chain = readChain(node.expression, names);
  if (!chain) return undefined;
  const dot = ts.isPropertyAccessExpression(node);
  const key = dot ? node.name : node.argumentExpression;
  // `text` has any escape decoded, as the name is when the code runs.
  if (ts.isStringLiteralLike(key) || (dot && ts.isIdentifier(key))) {
    chain.modifiers.push(key.text);
    chain.written += `.${key.text}`;
  } else {
    // Which modifier this is cannot be told, so it is taken for a skip.
    chain.modifiers.push("[]");
    chain.written += `[${canonical(key)}]`;
    chain.rest.push(key);
  }
  return chain;
}

function invocation(node: ts.CallExpression, names: Names): Chain | undefined {
  const chain = readChain(node.expression, names);
  if (!chain) return undefined;
  chain.called = true;
  chain.rest.push(...node.arguments);
  const last = chain.modifiers.at(-1) ?? "";
  if (conditional.includes(last) && chain.written.endsWith(`.${last}`))
    chain.written += `(${node.arguments.map(canonical).join(",")})`;
  else chain.titled = node;
  return chain;
}

function readChain(node: ts.Node, names: Names): Chain | undefined {
  const inner = wrapped(node);
  if (inner) return readChain(inner, names);
  if (ts.isIdentifier(node)) {
    const root = names.roots.get(node.text);
    return root === undefined ? undefined : start(node.text, root);
  }
  const whole = fromModule(node, names);
  if (whole) return whole;
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    return member(node, names);
  }
  if (ts.isTaggedTemplateExpression(node)) {
    const chain = readChain(node.tag, names);
    chain?.rest.push(node.template);
    return chain;
  }
  return ts.isCallExpression(node) ? invocation(node, names) : undefined;
}

function bind(
  names: Names,
  local: string,
  root: string,
  certain: boolean,
): void {
  names.roots.set(local, root);
  if (certain) names.imported.add(local);
}

function readImport(node: ts.ImportDeclaration, names: Names): void {
  const from = node.moduleSpecifier;
  const certain = ts.isStringLiteral(from) && runners.includes(from.text);
  const bindings = node.importClause?.namedBindings;
  if (!bindings) return;
  if (ts.isNamespaceImport(bindings)) {
    names.modules.add(bindings.name.text);
    if (certain) names.imported.add(bindings.name.text);
    return;
  }
  for (const { name, propertyName } of bindings.elements) {
    const root = (propertyName ?? name).text;
    if (roots.includes(root) || hooks.includes(root))
      bind(names, name.text, root, certain);
  }
}

function readConstant(node: ts.VariableDeclaration, names: Names): void {
  if (!ts.isIdentifier(node.name) || !node.initializer) return;
  const chain = readChain(node.initializer, names);
  if (!chain) return;
  const plain = chain.called
    ? chain.modifiers.at(-1) === "extend"
    : chain.modifiers.length === 0;
  if (plain)
    bind(names, node.name.text, chain.root, names.imported.has(chain.local));
}

// Names that stand for a test function: imports under another name, and
// constants set to one or to an extension of one.
function readNames(source: ts.SourceFile): Names {
  const names: Names = {
    roots: new Map([...roots, ...hooks].map((name) => [name, name])),
    modules: new Set(["globalThis"]),
    imported: new Set(),
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) readImport(node, names);
    if (ts.isVariableDeclaration(node)) readConstant(node, names);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

function isSkip(chain: Chain, names: Names, file: string): boolean {
  if (chain.root.startsWith("x")) return chain.called;
  if (!chain.modifiers.some((m) => m === "[]" || skipping.includes(m)))
    return false;
  // A mere mention counts only where the name is surely a test function.
  return chain.called || isTestFile(file) || names.imported.has(chain.local);
}

function record(chain: Chain, names: Names, file: string, scan: Scan): void {
  const { root, written, titled } = chain;
  const args = titled?.arguments ?? [];
  const [first] = args;
  // A hook has no title, and its first argument is its body.
  const hook = hooks.includes(root);
  const title = first && !hook ? canonical(first) : "";
  const add = (...found: string[]): void => {
    for (const skip of found)
      scan.skips.push({ skip: `${skip} ${title}`.trim(), test: title });
  };
  if (hook) {
    // Counted under the empty title, so a skip only leaves with its hook.
    if (chain.called) scan.titles.push(title);
    add(
      ...args.flatMap((fn) => contextSkips(fn, 0)).map((s) => `${root} ${s}`),
    );
    return;
  }
  if (isSkip(chain, names, file)) add(root + written);
  if (!titled || !chain.modifiers.every((m) => modifiers.includes(m))) return;
  scan.titles.push(title);
  const position = chain.modifiers.includes("for") ? 1 : 0;
  const context = chain.modifiers.includes("each")
    ? []
    : args.flatMap((fn) => contextSkips(fn, position));
  add(
    ...[...optionSkips(args), ...context].map((s) => `${root}${written} ${s}`),
  );
  // Outside a test file `test(value)` is as likely a helper as a test.
  const named = isTestFile(file) || /^["'`]/.test(title);
  if (/^x?(it|test)$/.test(root) && named) scan.tests.push(title);
}

// `const { skip } = it` takes a skip without writing `it.skip`.
function destructured(node: ts.Node, names: Names, scan: Scan): void {
  if (!ts.isVariableDeclaration(node) || !node.initializer) return;
  if (!ts.isObjectBindingPattern(node.name)) return;
  const chain = readChain(node.initializer, names);
  if (!chain || chain.called) return;
  for (const { name, propertyName } of node.name.elements) {
    const key = nameOf(propertyName ?? name);
    if (skipping.includes(key)) {
      scan.skips.push({
        skip: `${chain.root}${chain.written}.${key}`,
        test: "",
      });
    }
  }
}

// Only the scripts of a Svelte file can hold a test.
function scripts(file: string, text: string): string[] | undefined {
  if (!file.toLowerCase().endsWith(".svelte")) return [text];
  try {
    const { module, instance } = parse(text, { modern: true });
    return [module, instance].flatMap((script) => {
      if (!script) return [];
      const { content } = script;
      if ("start" in content && "end" in content)
        return [text.slice(Number(content.start), Number(content.end))];
      throw new TypeError("a script with no position");
    });
  } catch {
    return undefined;
  }
}

/** The tests and skips in `text`; nothing at all if it cannot be parsed. */
export function scanTests(file: string, text: string): Scan | undefined {
  const scan: Scan = { tests: [], titles: [], skips: [] };
  const read = (source: ts.SourceFile): void => {
    const names = readNames(source);
    const visit = (node: ts.Node): void => {
      destructured(node, names, scan);
      const chain = readChain(node, names);
      if (!chain) {
        ts.forEachChild(node, visit);
        return;
      }
      record(chain, names, file, scan);
      chain.rest.forEach(visit);
    };
    visit(source);
  };
  const parts = scripts(file, text);
  for (const part of parts ?? []) {
    const source = parseScript(file.replace(/\.svelte$/i, ".ts"), part);
    if (source === undefined) return undefined;
    read(source);
  }
  return parts && scan;
}
