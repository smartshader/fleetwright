// What the readers of test files share.
import ts from "typescript";

/** The modifiers that skip or focus. */
export const skipping = [
  ...["skip", "only", "todo", "skipIf", "runIf"],
  ...["fails", "fixme"],
];

/**
 * The tokens alone, so that reformatting changes nothing, kept apart so that no
 * two read as one. A trailing comma is left out, but not one that marks a hole.
 */
export function canonical(node: ts.Node): string {
  const tokens: string[] = [];
  const visit = (part: ts.Node): void => {
    if (ts.isJSDoc(part)) return;
    const children = part.getChildren();
    if (children.length > 0) children.forEach(visit);
    else if (part.getText() !== "") tokens.push(part.getText());
  };
  visit(node);
  const trails = (at: number): boolean =>
    !["[", ","].includes(tokens[at - 1] ?? "") &&
    /^[)\]}]$/.test(tokens[at + 1] ?? "");
  return tokens.filter((t, at) => t !== "," || !trails(at)).join(" ");
}

/** The name `node` stands for, with any escape in it decoded. */
export const nameOf = (node: ts.Node): string =>
  "text" in node && typeof node.text === "string" ? node.text : node.getText();
