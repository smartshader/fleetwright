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

function scriptComments(file: string, text: string): Comment[] | undefined {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  // The compiler keeps syntax errors in a field its types leave out. Without
  // them, or with any, where the comments are is not certain.
  const errors: unknown =
    "parseDiagnostics" in source ? source.parseDiagnostics : undefined;
  if (!Array.isArray(errors) || errors.length > 0) return undefined;
  const found = new Map<number, Comment>();
  const visit = (node: ts.Node): void => {
    const { kind, pos } = node;
    if (
      kind >= ts.SyntaxKind.FirstJSDocNode &&
      kind <= ts.SyntaxKind.LastJSDocNode
    ) {
      return;
    }
    const children = node.getChildren(source);
    children.forEach(visit);
    // Every comment precedes some token. JSX text only looks like it has them.
    if (children.length > 0 || kind === ts.SyntaxKind.JsxText) return;
    for (const range of [
      ...(ts.getLeadingCommentRanges(text, pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, pos) ?? []),
    ]) {
      const block = range.kind === ts.SyntaxKind.MultiLineCommentTrivia;
      const inner = text.slice(range.pos + 2, range.end - (block ? 2 : 0));
      found.set(range.pos, { text: inner, block });
    }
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
// type script, so the whole attribute counts as a comment.
function generics(root: AST.Root, text: string): Comment[] {
  return (root.instance?.attributes ?? [])
    .filter(({ name }) => name === "generics")
    .map(({ start, end }) => ({ text: text.slice(start, end), block: false }));
}

function svelteComments(text: string): Comment[] | undefined {
  try {
    const root = parse(text, { modern: true });
    const script = root.comments.map(({ type, value }) => ({
      text: value,
      block: type === "Block",
    }));
    return [
      ...script,
      ...markupComments(root.fragment),
      ...generics(root, text),
    ];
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
