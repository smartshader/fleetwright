import { describe, expect, it } from "vitest";
import { scanTests } from "./testscan.ts";

const skips = (text: string, file = "a.test.ts"): string[] | undefined =>
  scanTests(file, text)?.skips.map(({ skip }) => skip);
const tests = (text: string, file = "a.test.ts"): string[] | undefined =>
  scanTests(file, text)?.tests;

describe("skip forms", () => {
  it.each([
    "it.skip('x', f)",
    "xit('x', f)",
    "xtest('x', f)",
    "xdescribe('x', f)",
    "describe.only('x', f)",
    "describe.skip('x', f)",
    "test.todo('x')",
    "it.only('x', f)",
    "it.fails('x', f)",
    "it.skip.each([1])('x', f)",
    "test.skipIf(true)('x', f)",
    "it.runIf(false)('x', f)",
    "it.concurrent.skip('x', f)",
    "it.skip(\n  'x',\n  f,\n)",
    "test.skip.each`\n  a\n  ${1}\n`('x', f)",
    "describe.shuffle.only('x', f)",
    "test.describe.skip('x', f)",
    "it.skip<Ctx>('x', f)",
    "it.each<Row>(rows).skip('x', f)",
    "u.replace(/\\/*$/, ''); it.only('x', f) /* c */",
    "const tick = /`/g; it.only('x', f); const t = `y`;",
    "if (a) /`/.test(s); it.only('x', f)",
    "it . skip /* why */ <Ctx> ('x', f)",
    "it['skip']('x', f)",
    "it[mode]('x', f)",
    "(ci ? it.skip : it)('x', f)",
    "describe.shuffle.skip('x', f)",
    "it.skip.each<Row>(rows)('x', f)",
    "const re = /^https:\\/\\//; it.only('x', f)",
    "it.skip\n  ('x', f)",
    "it.skip.each ([1]) ('x', f)",
    "test.skip.each `\n  a\n  ${1}\n` ('x', f)",
  ])("reads %j", (text) => {
    expect(skips(text)).toHaveLength(1);
  });

  it.each([
    "process.exit(1);",
    "items.skip(1)",
    "it('x', f)",
    "const example = \"it.skip('x', f)\";",
    "const other = `xit('x', f)`;",
    "// it.skip('x', f)",
    "/* describe.only('x', f) */",
    "const pattern = /it.skip(foo)/;",
    "function xit(value) {}",
  ])("passes %j", (text) => {
    expect(skips(text)).toEqual([]);
  });

  it("counts a mere mention only in a test file", () => {
    expect(skips("const a = test.todo;", "a.ts")).toEqual([]);
    expect(skips("const a = test.todo;")).toEqual(["test.todo"]);
  });
});

describe("skip identity", () => {
  it("writes a skip as its call, condition and title", () => {
    expect(skips("it.skip.each ([1]) ('x', f)")).toEqual(["it.skip.each 'x'"]);
    expect(skips("test.skipIf(\n  os === 'win',\n)('x', f)")).toEqual([
      "test.skipIf(os==='win') 'x'",
    ]);
  });

  it.each([
    "it.skipIf(\n  win ||\n    ci ||\n    musl([a, b,], { c, }),\n)('x', f)",
    "it.skipIf(win || /* linux */ ci || musl([a, b], { c }))(\n  // title\n  'x',\n  f,\n)",
  ])("reads a reformatted condition as the same: %j", (text) => {
    expect(skips(text)).toEqual(
      skips("it.skipIf(win || ci || musl([a, b], { c }))('x', f)"),
    );
  });

  it.each([
    ["os === 'win 32'", "os === 'win32'"],
    ["os === `win\n32`", "os === `win32`"],
    ["/win 32/.test(os)", "/win32/.test(os)"],
  ])("keeps what a literal holds: %j", (spaced, joined) => {
    expect(skips(`it.skipIf(${spaced})('x', f)`)).not.toEqual(
      skips(`it.skipIf(${joined})('x', f)`),
    );
  });
});

describe("tests", () => {
  it("names a test by its title wherever it sits", () => {
    const text =
      "test(\n  \"wrapped\",\n  async () => {},\n);\nit.each([[1]])('adds_%i', f);\n" +
      "it.concurrent\n  .skipIf(ci)(`slow`, f);\ntest(name, f);\n" +
      "it.each`\n  a\n  ${1}\n`('table', f);\ntest.for<{ a: string; b: number }>(rows)('typed', f);";
    const titles = `"wrapped" 'adds_%i' \`slow\` name 'table' 'typed'`;
    expect(tests(text)).toEqual(titles.split(" "));
  });

  it.each([
    "it.next();",
    "test.value = 1;",
    "const it = 3;",
    "// it('x', f)",
    "s = \"it('x', f)\";",
    "export function test(value: string) {}",
    "const ok = /it('x', f)/.test(s);",
    "if (it < 3 && n > (2)) {}",
    "describe('x', f)",
    "it < 3; n > (2);",
    "if (it < 3 && n > 2) (f)();",
    "if (it < 3 || n > (2)) {}",
    "it<Row>;",
    "function it<T>(value: T) {}",
  ])("finds none in %j", (text) => {
    expect(tests(text)).toEqual([]);
  });

  it.each([
    "<{\n  a: string;\n  b: { c: Array<string> };\n}>",
    "<Map<string, Array<number>>>",
    "<[n: number, f: (x: number) => void]>",
    "<{ f: (x: number) => Promise<void>; g: 'a;b' }>",
    "<'x' | 'y', Row[]>",
  ])("reads past the type arguments %j", (types) => {
    const text = `it.each${types}(rows)('a', f);\nit.skip${types}('a', f);`;
    expect(tests(text)).toEqual(["'a'", "'a'"]);
    expect(skips(text)).toEqual(["it.skip 'a'"]);
  });

  it("needs a literal title outside a test file", () => {
    expect(tests("if (test(input)) {}\nit('x', f);", "a.ts")).toEqual(["'x'"]);
  });

  it("reads the scripts of a Svelte file and not its markup", () => {
    const text =
      "<script lang=\"ts\">\n  it.only('x', f);\n</script>\n<p>it.skip('y', f)</p><!-- test.todo('z') -->";
    expect(skips(text, "a.svelte")).toEqual(["it.only 'x'"]);
  });

  it.each(["a.ts", "a.svelte"])("reads nothing from a broken %s", (file) => {
    expect(scanTests(file, "<script>\n  it(\n</script>")).toBeUndefined();
  });
});
