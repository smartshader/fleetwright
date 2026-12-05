// The comments of a script or Svelte file, found by the compilers that read it,
// so a comment sign inside a string, a regex or markup text does not start one.
import { parse, type AST } from "svelte/compiler";
import ts from "typescript";

/** One comment, without its delimiters. */
export interface Comment {
  /** What stands between the delimiters. */
  text: string;
  /** Whether it is a block comment in script. */
  block: boolean;
}

/** The syntax tree of a script; none if it has a syntax error. */
export function parseScript(
  file: string,
  text: string,
): ts.SourceFile | undefined {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  // The compiler keeps syntax errors in a field its types leave out. Without
  // them, or with any, where the comments are is not certain.
  const errors: unknown =
    "parseDiagnostics" in source ? source.parseDiagnostics : undefined;
  return Array.isArray(errors) && errors.length === 0 ? source : undefined;
}

function scriptComments(file: string, text: string): Comment[] | undefined {
  const source = parseScript(file, text);
  if (source === undefined) return undefined;
  const found = new Map<number, Comment>();
  const collect = (pos: number): void => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(text, pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, pos) ?? []),
    ]) {
      const block = range.kind === ts.SyntaxKind.MultiLineCommentTrivia;
      const inner = text.slice(range.pos + 2, range.end - (block ? 2 : 0));
      found.set(range.pos, { text: inner, block });
    }
  };
  const visit = (node: ts.Node): void => {
    const { kind, pos } = node;
    if (
      kind >= ts.SyntaxKind.FirstJSDocNode &&
      kind <= ts.SyntaxKind.LastJSDocNode
    ) {
      return;
    }
    // `getChildren` reads `</` with a comment right after it as `<` and a line
    // comment, so the places in a closing tag are taken from the tree.
    if (ts.isJsxClosingElement(node) || ts.isJsxClosingFragment(node)) {
      collect(node.getStart(source) + 2);
      if (ts.isJsxClosingElement(node)) {
        visit(node.tagName);
        collect(node.tagName.end);
      }
      return;
    }
    const children = node.getChildren(source);
    children.forEach(visit);
    // Every comment precedes some token. JSX text only looks like it has them.
    if (children.length === 0 && kind !== ts.SyntaxKind.JsxText) collect(pos);
  };
  visit(source);
  return [...found.values()];
}

function markupComments(node: unknown): Comment[] {
  if (typeof node !== "object" || node === null) return [];
  if ("type" in node && node.type === "Comment" && "data" in node) {
    return [{ text: String(node.data), block: false }];
  }
  return Object.values(node).flatMap(markupComments);
}

// The Svelte parser keeps `generics="..."` as a string, though it is read as
// type parameters, so it is parsed as that.
function generics({ instance }: AST.Root): Comment[] | undefined {
  const attribute = instance?.attributes.find(
    ({ name }) => name === "generics",
  );
  if (attribute === undefined) return [];
  const [value] = Array.isArray(attribute.value) ? attribute.value : [];
  if (value?.type !== "Text") return undefined;
  return scriptComments("generics.ts", `type Generics<${value.raw}\n> = 0;`);
}

function svelteComments(text: string): Comment[] | undefined {
  try {
    const root = parse(text, { modern: true });
    const script = root.comments.map(({ type, value }) => ({
      text: value,
      block: type === "Block",
    }));
    const typed = generics(root);
    return typed && [...script, ...markupComments(root.fragment), ...typed];
  } catch {
    return undefined;
  }
}

/** The comments in `text`; none at all if the file cannot be parsed. */
export function comments(file: string, text: string): Comment[] | undefined {
  return file.toLowerCase().endsWith(".svelte")
    ? svelteComments(text)
    : scriptComments(file, text);
}
