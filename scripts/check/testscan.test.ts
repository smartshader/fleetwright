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
    "it[\"sk\\u0069p\"]('x', f)",
    "it.sk\\u0069p('x', f)",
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
});

describe("less direct skip forms", () => {
  it.each([
    "test.fixme('x', f)",
    "const { only } = it;",
    "globalThis.it.skip('x', f)",
    "import { it as spec } from 'vitest'; spec.skip('x', f)",
    "import * as v from 'vitest'; v.test.only('x', f)",
    "const mine = test.extend({}); mine.skip('x', f)",
    "it('x', { skip: true }, f)",
    "describe('x', { only: true }, f)",
    "it('x', f, { todo: true })",
    "it('x', { fails: true }, f)",
    'it("x", { "sk\\u0069p": true }, f)',
    "const { sk\\u0069p } = it;",
    "it('x', ({ sk\\u0069p: s }) => s())",
    "it('x', { ...shared }, f)",
    "it('x', shared, async () => {})",
    "it('x', shared, f)",
    "it('x', f, shared)",
    "it('x', async () => {}, shared)",
    "it('x', (ctx) => { ctx.skip(); })",
    "it('x', (ctx) => { ctx['skip'](); })",
    "it('x', (ctx) => { const { skip: s } = ctx; s(); })",
    "it('x', ({ skip }) => { skip('why'); })",
    "it.for(rows)('x', (row, context) => context.skip())",
    "beforeEach((ctx) => { ctx.skip(); })",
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
    "it('x', { timeout: 5, skip: false }, f)",
    "it.each(rows)('x', (row) => row.skip)",
    "it('x', () => list.skip(1))",
    "it('x', f, 30_000)",
    "it('x', async () => {}, 60 * 1000)",
  ])("passes %j", (text) => {
    expect(skips(text)).toEqual([]);
  });

  it("counts a mere mention only in a test file", () => {
    expect(skips("const a = test.todo;", "a.ts")).toEqual([]);
    expect(skips("const a = test.todo;")).toEqual(["test.todo"]);
  });
});

describe("names from elsewhere", () => {
  it("counts a mention of an imported test function in any file", () => {
    const text = "import { it } from 'vitest'; export const a = it.skip;";
    expect(skips(text, "a.ts")).toEqual(["it.skip"]);
  });
});

describe("skip identity", () => {
  it("writes a skip as its call, condition and title", () => {
    expect(skips("it.skip.each ([1]) ('x', f)")).toEqual(["it.skip.each 'x'"]);
    expect(skips("test.skipIf(\n  os === 'win',\n)('x', f)")).toEqual([
      "test.skipIf(os === 'win') 'x'",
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
    ["[,].length", "[].length"],
    ["[a, ,]", "[a,]"],
    ["a + ++b", "a++ + b"],
  ])("keeps conditions apart: %j", (spaced, joined) => {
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

  it("counts a test that is declared skipped", () => {
    expect(tests("xit('x', f);\nxtest('y', f);")).toEqual(["'x'", "'y'"]);
  });

  it("needs a literal title outside a test file", () => {
    expect(tests("if (test(input)) {}\nit('x', f);", "a.ts")).toEqual(["'x'"]);
  });

  it("reads the scripts of a Svelte file and not its markup", () => {
    const text =
      "<script lang=\"ts\">\n  it.only('x', f);\n</script>\n<p>it.skip('y', f)</p><!-- test.todo('z') -->";
    expect(skips(text, "a.svelte")).toEqual(["it.only 'x'"]);
  });

  it("reads nothing from a broken file", () => {
    expect(scanTests("a.ts", "it(")).toBeUndefined();
  });

  it("reads nothing from a broken Svelte file", () => {
    expect(scanTests("a.svelte", "<script>\n  it(\n</script>")).toBeUndefined();
  });
});
