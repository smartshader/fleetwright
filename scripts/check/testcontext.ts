// Skips that are not written as a chain on a test function: through the
// context a test is given, and through the options of its call.
import ts from "typescript";
import { canonical, nameOf, skipping } from "./testsyntax.ts";

const isFunction = (
  node: ts.Node,
): node is ts.ArrowFunction | ts.FunctionExpression =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node);

// `ctx.skip` however it is taken, where the context has a name, or the local that
// `skip` is bound to.
function contextUse(
  parameter: ts.BindingName,
): ((node: ts.Node) => boolean) | undefined {
  if (ts.isIdentifier(parameter)) {
    const context = (node?: ts.Node): boolean =>
      node?.getText() === parameter.text;
    const skip = (node: ts.Node): boolean => nameOf(node) === "skip";
    return (node) => {
      if (ts.isPropertyAccessExpression(node))
        return skip(node.name) && context(node.expression);
      if (ts.isElementAccessExpression(node))
        return skip(node.argumentExpression) && context(node.expression);
      // `const { skip } = ctx`
      return (
        ts.isBindingElement(node) &&
        skip(node.propertyName ?? node.name) &&
        ts.isVariableDeclaration(node.parent.parent) &&
        context(node.parent.parent.initializer)
      );
    };
  }
  if (ts.isArrayBindingPattern(parameter)) return undefined;
  const locals = parameter.elements
    .filter((e) => nameOf(e.propertyName ?? e.name) === "skip")
    .map((e) => e.name.getText());
  return (node) => ts.isIdentifier(node) && locals.includes(node.text);
}

/** The skips a test or hook makes through the context at `position`. */
export function contextSkips(fn: ts.Node, position: number): string[] {
  if (!isFunction(fn)) return [];
  const parameter = fn.parameters[position]?.name;
  const used = parameter && contextUse(parameter);
  if (!used) return [];
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (used(node)) {
      const { parent } = node;
      const args =
        ts.isCallExpression(parent) && parent.expression === node
          ? parent.arguments
          : undefined;
      found.push(
        `context.skip${args ? `(${args.map(canonical).join(",")})` : ""}`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  return found;
}

// A property that may switch a skip on: one named for it, unless it is plainly
// `false`, or one whose name cannot be read.
function switches(property: ts.ObjectLiteralElementLike): boolean {
  const { name } = property;
  if (name === undefined || ts.isComputedPropertyName(name)) return true;
  if (!skipping.includes(nameOf(name))) return false;
  return !(
    ts.isPropertyAssignment(property) &&
    property.initializer.kind === ts.SyntaxKind.FalseKeyword
  );
}

// A number, or sums and products of numbers: a timeout.
const isNumber = (node: ts.Node): boolean =>
  ts.isNumericLiteral(node) ||
  (ts.isBinaryExpression(node) && isNumber(node.left) && isNumber(node.right));

/** The skips among the options passed to a test or suite call. */
export function optionSkips(args: readonly ts.Expression[]): string[] {
  const [, middle, last] = args;
  // After a title come options and a body, or a body and a timeout. Options
  // held elsewhere cannot be read, so a call that may take some is reported.
  if (
    middle &&
    last &&
    !ts.isObjectLiteralExpression(middle) &&
    !ts.isObjectLiteralExpression(last) &&
    !isNumber(last)
  ) {
    const unread = [middle, last].filter((a) => !isFunction(a));
    if (unread.length > 0)
      return [`options ${unread.map(canonical).join(",")}`];
  }
  return args
    .slice(1)
    .filter(ts.isObjectLiteralExpression)
    .flatMap((options) =>
      options.properties.filter(switches).map((p) => `{${canonical(p)}}`),
    );
}
