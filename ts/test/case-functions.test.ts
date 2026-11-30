// upper() and lower(): String.toUpper()/toLower() over a string value. A
// literal folds at build time; a ?: of literals is cased branch by branch,
// so the baked font holds exactly the cased letters; a string only the watch
// knows (a localised name) is cased on the watch, and its font then needs
// only the capitals (or small letters), not the whole alphabet. Run on the
// fixture device, so it needs no Garmin file.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { load, resolveAll, selectDevices } from "../src/build.ts";
import { CATALOG } from "../src/catalog.ts";
import { DeviceDatabase } from "../src/devices/device.ts";
import { NodeDeviceFiles, REPO_ROOT } from "../src/devices/node.ts";
import { Bag } from "../src/diagnostics.ts";
import { generate } from "../src/emit/project.ts";
import { bakeFonts, glyphSet } from "../src/emit/resources.ts";
import { compileExpression, evaluate, ExprError, OPEN_ESTIMATES, parse, Scope, stringValues, Value } from "../src/expr.ts";
import * as formatting from "../src/formatting.ts";
import { NodeFontFiles } from "../src/fonts/node.ts";
import { PlacedText } from "../src/layout.ts";
import { installAssets, readFontFile } from "../src/node.ts";
import { previewOptions, render } from "../src/preview.ts";

installAssets();
process.env["WFB_NO_GARMIN_FONTS"] = "1";

const FIXTURE_DEVICES = join(REPO_ROOT, "ts", "test", "fixtures", "devices");
const db = new DeviceDatabase(NodeDeviceFiles.discover(FIXTURE_DEVICES, join(FIXTURE_DEVICES, "reference")), new NodeFontFiles());
// Beside the slice fixture, so `assets/OpenSans-Regular.ttf` is its real TTF.
const PATH = "ts/test/fixtures/slice/case-functions.yaml";

function scope(): Scope {
  const s = new Scope();
  s.define("date.month", { value: new Value("string"), code: "dateMonth" });
  s.define("date.weekday", { value: new Value("number"), code: "dateWeekday" });
  s.define("date.today", { value: new Value("date"), code: "dateToday" });
  s.define("activity.steps", { value: new Value("number", true), code: "activitySteps" });
  s.define("complication.date", { value: new Value("string", true), code: "complicationDate" });
  return s;
}

const compiled = (text: string) => compileExpression(text, scope());
const refused = (text: string, reason: RegExp, note: RegExp): void => {
  assert.throws(() => compiled(text), (e: unknown) =>
    e instanceof ExprError && reason.test(e.message) && e.notes.some((n) => note.test(n)), text);
};

function design(text: string): string {
  return `format: 2
face: { id: 7d0c1c52-3b7e-4f0e-9a51-1f3c2b8e6a40, name: Case, version: 1.0.0 }
build: { targets: [wfbtest] }
resources:
  palette: { text: "#FFFFFF" }
elements:
  clock:
    type: text
    text: ${JSON.stringify(text)}
    font: { source: assets/OpenSans-Regular.ttf, size: 20%r }
    at: { anchor: center }
    color: color.text
`;
}

function compile(text: string) {
  const bag = new Bag();
  bag.registerSource(PATH, text);
  const exists = (p: string): boolean => { try { readFileSync(join(REPO_ROOT, p)); return true; } catch { return false; } };
  const face = load(PATH, bag, text, exists);
  assert.ok(face !== null, bag.render());
  const devices = selectDevices(face, db, bag);
  const read = (p: string) => readFontFile(join(REPO_ROOT, p));
  const [resolved] = resolveAll(face, devices, bag, (f, d) => bakeFonts(f, d, read));
  const placed = resolved.get("wfbtest")!.items.find((p) => p.id === "clock") as PlacedText;
  const view = (): string => [...new Map(generate(face, devices, read).files())].find(([name]) => name.endsWith("View.mc"))![1] as string;
  return { face, bag, resolved: resolved.get("wfbtest")!, placed, view };
}

function litIn(resolved: ReturnType<typeof compile>["resolved"], placed: PlacedText): number {
  const frame = render(resolved, previewOptions({ scale: 1, mask_shape: false }));
  let lit = 0;
  const { x, y, width, height } = placed.box;
  for (let py = y; py < y + height; py++) {
    for (let px = x; px < x + width; px++) {
      const i = (py * frame.width + px) * 4;
      if (frame.data[i]! + frame.data[i + 1]! + frame.data[i + 2]! > 0) lit++;
    }
  }
  return lit;
}

test("upper() and lower() compile to the String method, typed string and as nullable as their argument", () => {
  const [code, value] = compiled("upper(date.month)");
  assert.equal(code, "dateMonth.toString().toUpper()");
  assert.deepEqual([value.type, value.nullable], ["string", false]);
  const [lowerCode, nullable] = compiled("lower(complication.date)");
  assert.equal(lowerCode, "complicationDate.toString().toLower()");
  assert.equal(nullable.nullable, true);
  assert.equal(compiled("upper(date.weekday == 1 ? date.month : 'x')")[0], "((dateWeekday == 1) ? dateMonth : \"x\").toString().toUpper()");
});

test("upper() and lower() refuse a number and a date, saying what to write instead", () => {
  refused("upper(activity.steps)", /upper\(\) needs a string/, /no letters/);
  refused("lower(date.today)", /lower\(\) needs a string/, /date\.day_of_week/);
  assert.throws(() => parse("upper('a', 'b')"), /takes 1 argument/);
  // A number function still refuses a string, as before.
  assert.throws(() => compiled("round(date.month)"), /round\(\) needs a number/);
});

test("a literal folds at build time, and only ASCII letters change", () => {
  assert.equal(compiled("upper('Wed 3')")[0], "\"WED 3\"");
  assert.equal(compiled("lower('NOV')")[0], "\"nov\"");
  assert.equal(evaluate(parse("upper('café')"), new Map()), "CAFé");
  assert.equal(evaluate(parse("upper(date.month)"), new Map([["date.month", "Sep"]])), "SEP");
  assert.equal(evaluate(parse("upper(date.month)"), new Map()), null);
});

test("stringValues cases a ?: chain's literals, and narrows an open branch to the capitals", () => {
  assert.deepEqual(stringValues(parse("upper(x ? 'Wed' : y ? 'thu' : 'WED')")), { literals: ["WED", "THU"], estimates: [], open: false, openChars: "" });
  const open = stringValues(parse("upper(date.month)"));
  assert.deepEqual([open.estimates, open.open], [["SEP"], false]);
  assert.equal(open.openChars, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ");
  assert.equal(stringValues(parse("lower(upper(date.month))")).openChars, "abcdefghijklmnopqrstuvwxyz0123456789 ");
  // Only the branch inside the call is cased; one beside it keeps every letter.
  const mixed = stringValues(parse("x ? upper(date.month) : date.month"));
  assert.ok(mixed.openChars.includes("a") && mixed.openChars.includes("Z"), mixed.openChars);
  const glyphs = formatting.glyphs("{}", CATALOG.get("date.month")!, "string", 1.0, { strings: open });
  assert.ok(glyphs.has("S") && !glyphs.has("e"), [...glyphs].join(""));
});

test("upper() of a localised name bakes the capitals only, and the watch cases it", () => {
  const { face, bag, resolved, placed, view } = compile(design("{upper(date.day_of_week)} {upper(date.month)}"));
  assert.equal(bag.errors.length, 0, bag.render());
  const set = glyphSet(face).get("clock_font")!;
  for (const c of "WEDSP ") assert.ok(set.includes(c), `${c} not baked in ${set}`);
  assert.ok(!/[a-z]/.test(set), `small letters baked: ${set}`);
  assert.match(view(), /dateDayOfWeek\.toString\(\)\.toUpper\(\)\.toString\(\) \+ " " \+ dateMonth\.toString\(\)\.toUpper\(\)\.toString\(\)/);
  assert.ok(litIn(resolved, placed) > 20, "nothing drawn");
});

test("a cased localised name is as wide as its cased English estimate, not five digits", () => {
  const { placed, resolved } = compile(design("{upper(date.month)}"));
  assert.equal(placed.widest, "SEP");
  const width = (s: string): number => resolved.fonts.get("clock_font")!.measure(s)[0];
  assert.equal(placed.measured_width, width("SEP"));
  assert.notEqual(width("SEP"), width("88888"));
  assert.equal(compile(design("{lower(date.day_of_week)}")).placed.widest, "wed");
});

test("the estimates are the names %a and %b measure", () => {
  assert.equal(OPEN_ESTIMATES.get("date.day_of_week"), formatting.DATE_CODES.get("a")!.widest);
  assert.equal(OPEN_ESTIMATES.get("date.month"), formatting.DATE_CODES.get("b")!.widest);
});

test("upper() over a ?: of literals bakes exactly the cased letters", () => {
  const { face, bag, view } = compile(design("{upper(date.weekday == 3 ? 'tue' : 'Xyz')}"));
  assert.equal(bag.errors.length, 0, bag.render());
  assert.equal(glyphSet(face).get("clock_font"), "ETUXYZ");
  assert.match(view(), /\.toUpper\(\)/);
});
