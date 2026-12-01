// The `face-glyph` lint: a `face:` font's text checked against the character
// map of the device-resident face the device actually draws it in. Run on the
// fixture device `wfbtest` with font files written here: `RobotoCondensed-Bold`
// holds what Garmin's `Bionic_Bold_Number_Only` holds (digits and a little
// punctuation, as fenix7 publishes it under `BionicBold`) and
// `RobotoCondensed-Regular` all of printable ASCII.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { load, resolveAll, selectDevices } from "../src/build.ts";
import { DeviceDatabase } from "../src/devices/device.ts";
import { NodeDeviceFiles, REPO_ROOT } from "../src/devices/node.ts";
import { Bag, type Diagnostic } from "../src/diagnostics.ts";
import { bakeFonts } from "../src/emit/resources.ts";
import type { FontFile, FontFiles } from "../src/fonts/files.ts";
import { NodeFontFiles } from "../src/fonts/node.ts";
import { installAssets, readFontFile } from "../src/node.ts";

installAssets();
process.env["WFB_NO_GARMIN_FONTS"] = "1";

const FIXTURE_DEVICES = join(REPO_ROOT, "ts", "test", "fixtures", "devices");

/** `Bionic_Bold_Number_Only.ttf`'s character map, read from Garmin's file. */
const NUMBER_ONLY = " #%+-./0123456789:°";
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("") + "°";

/** A TrueType file holding just what `readSfnt` reads: `head`, `hhea`, `maxp`, `hmtx` and a format 4 `cmap` of `chars`. */
function sfnt(chars: string): Uint8Array {
  const codes = [...new Set(Array.from(chars, (c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  const numGlyphs = codes.length + 1;
  const u16 = (v: number): number[] => [(v >> 8) & 0xff, v & 0xff];
  const u32 = (v: number): number[] => [...u16(v >>> 16), ...u16(v & 0xffff)];
  const head = new Array(54).fill(0);
  head.splice(18, 2, ...u16(1000));
  const hhea = new Array(36).fill(0);
  hhea.splice(4, 2, ...u16(800));
  hhea.splice(6, 2, ...u16(-200 & 0xffff));
  hhea.splice(34, 2, ...u16(numGlyphs));
  const maxp = [...u32(0x00005000), ...u16(numGlyphs)];
  const hmtx = Array.from({ length: numGlyphs }, () => [...u16(500), ...u16(0)]).flat();
  // One segment per code point (glyph i + 1), then the 0xFFFF terminator.
  const segments = [...codes, 0xffff];
  const n = segments.length;
  const sub = [
    ...u16(4), ...u16(16 + 8 * n), ...u16(0), ...u16(2 * n), ...u16(0), ...u16(0), ...u16(0),
    ...segments.flatMap((c) => u16(c)), ...u16(0), ...segments.flatMap((c) => u16(c)),
    ...segments.map((c, i) => c === 0xffff ? 1 : ((i + 1 - c) & 0xffff)).flatMap((d) => u16(d)), ...segments.flatMap(() => u16(0)),
  ];
  const cmap = [...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12), ...sub];
  const tables: [string, number[]][] = [["cmap", cmap], ["head", head], ["hhea", hhea], ["hmtx", hmtx], ["maxp", maxp]];
  const out: number[] = [...u32(0x00010000), ...u16(tables.length), 0, 0, 0, 0, 0, 0];
  let offset = 12 + 16 * tables.length;
  const bodies: number[] = [];
  for (const [tag, body] of tables) {
    out.push(...Array.from(tag, (c) => c.charCodeAt(0)), ...u32(0), ...u32(offset), ...u32(body.length));
    const padded = [...body, ...new Array((4 - body.length % 4) % 4).fill(0)];
    bodies.push(...padded);
    offset += padded.length;
  }
  return Uint8Array.from([...out, ...bodies]);
}

const node = new NodeFontFiles();
/** The fixture's two faces from the files above, its `FONT_*` stand-ins from the registry; `garminFiles: false` has no Garmin root at all. */
function fonts(garminFiles = true): FontFiles {
  const files = new Map<string, FontFile>([
    ["robotocondensed-bold", { path: "<number only>/RobotoCondensed-Bold.ttf", bytes: sfnt(NUMBER_ONLY) }],
    ["robotocondensed-regular", { path: "<ascii>/RobotoCondensed-Regular.ttf", bytes: sfnt(ASCII) }],
  ]);
  return {
    garmin: (name, suffixes) => garminFiles && suffixes.includes(".ttf") ? files.get(name.toLowerCase()) : undefined,
    registry: (key) => node.registry(key),
  };
}

function diagnostics(text: string, files: FontFiles = fonts()): Diagnostic[] {
  const db = new DeviceDatabase(NodeDeviceFiles.discover(FIXTURE_DEVICES, join(FIXTURE_DEVICES, "reference")), files);
  const bag = new Bag();
  bag.registerSource("face.yaml", text);
  const face = load("face.yaml", bag, text, (p) => existsSync(join(REPO_ROOT, p)));
  assert.ok(face !== null, bag.render());
  resolveAll(face, selectDevices(face, db, bag), bag, (f, d) => bakeFonts(f, d, (p) => readFontFile(join(REPO_ROOT, p))));
  return bag.items;
}

const faceGlyph = (items: Diagnostic[]): Diagnostic[] => items.filter((d) => d.code === "face-glyph");

const DESIGN = (faces: string, element: string, more = ""): string => `
format: 2
face:
  id: 7f3c1e92-4a5b-4d81-9e6f-2b0c8d4a1f57
  name: Test
build:
  targets: [wfbtest]
resources:
  palette:
    bg: "#000000"
    fg: "#FFFFFF"
  fonts:
    big: { face: [${faces}], size: 15%r }
${more}elements:
  background:
    type: rectangle
    at: {anchor: center}
    size: {width: 100%, height: 100%}
    color: color.bg
  label:
${element}`;

const TEXT = (text: string, extra = ""): string =>
  `    type: text\n    at: {anchor: center}\n    font: font.big\n    color: color.fg\n    text: ${text}\n${extra}`;

test("letters in a face that holds digits only: a warning naming the characters, the device and a later face that has them", () => {
  const found = faceGlyph(diagnostics(DESIGN("RobotoCondensedBold, RobotoCondensedRegular", TEXT('"WED"'))));
  assert.equal(found.length, 1, found.map((d) => d.message).join("\n"));
  const [d] = found;
  assert.equal(d!.severity, "warning");
  assert.match(d!.message, /^label: /);
  assert.match(d!.message, /'RobotoCondensedBold'/);
  assert.match(d!.message, /wfbtest/);
  assert.match(d!.message, /'D', 'E', 'W'/);
  assert.ok(d!.confidence !== null && d!.confidence.startsWith("exact"), String(d!.confidence));
  assert.deepEqual(d!.devices, ["wfbtest"]);
  assert.ok(d!.notes.some((n) => n.startsWith("put 'RobotoCondensedRegular' ahead of 'RobotoCondensedBold'")),d!.notes.join("\n"));
});

test("the same text in a face that holds it: nothing", () => {
  assert.deepEqual(faceGlyph(diagnostics(DESIGN("RobotoCondensedRegular, RobotoCondensedBold", TEXT('"WED"')))), []);
});

test("digits, a colon and a degree sign in the digits-only face: nothing", () => {
  assert.deepEqual(faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", TEXT('"12:30 21°"')))), []);
});

test("a weekday the watch names: its sample's letters are drawn, so it warns", () => {
  const found = faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", TEXT('"{upper(date.day_of_week)}"'))));
  assert.equal(found.length, 1);
  assert.match(found[0]!.message, /'W'/);
});

test("a date drawn as a number: the alphabet a date may need is not required, so nothing", () => {
  assert.deepEqual(faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", TEXT('"{date.today:%d}"')))), []);
});

test("a battery percentage: digits, a minus sign and '%' are all in the face, so nothing", () => {
  assert.deepEqual(faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", TEXT('"{system.battery}%"')))), []);
});

test("no later face has the glyphs: the note offers a fallback instead", () => {
  const [d] = faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", TEXT('"WED"'))));
  assert.ok(d !== undefined);
  assert.ok(d.notes.some((n) => n.includes("fallback:")), d.notes.join("\n"));
  assert.ok(!d.notes.some((n) => n.startsWith("put ")), d.notes.join("\n"));
});

test("with no Garmin font file to read, the face's character map is unknown and nothing is reported", () => {
  assert.deepEqual(faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", TEXT('"WED"')), fonts(false))), []);
});

test("lint: {allow: [face-glyph]} accepts it", () => {
  const text = DESIGN("RobotoCondensedBold", TEXT('"WED"', "    lint: {allow: [face-glyph], reason: test}\n"));
  const items = diagnostics(text);
  assert.deepEqual(faceGlyph(items), []);
  assert.deepEqual(items.filter((d) => d.code === "lint-allow"), []);
});

const SLOT = (choices: string): string => `config:\n  slots:\n    left:\n      default: ${choices.split(",")[0]!.trim()}\n      choices: [${choices}]\n`;
const DATA = (extra = ""): string => `    type: data\n    slot: left\n    font: font.big\n    at: {anchor: center}\n    color: color.fg\n${extra}`;

test("a data reading's own characters: steps' 'K' is missing from the digits-only face", () => {
  const found = faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", DATA(), SLOT("steps"))));
  assert.equal(found.length, 1, found.map((d) => d.message).join("\n"));
  assert.match(found[0]!.message, /'K'/);
});

test("a data reading of text the watch supplies: its characters are unknown, so nothing", () => {
  assert.deepEqual(faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", DATA(), SLOT("calendar_events")))), []);
});

test("a weather condition reading draws names from a known table: their letters are required", () => {
  const found = faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", DATA(), SLOT("current_weather"))));
  assert.equal(found.length, 1, found.map((d) => d.message).join("\n"));
  assert.doesNotMatch(found[0]!.message, /'K'/);
});

test("a data label in a face with no letter at all: the label is a word, so it warns", () => {
  const found = faceGlyph(diagnostics(DESIGN("RobotoCondensedBold", DATA("    label: short\n"), SLOT("calendar_events"))));
  assert.equal(found.length, 1, found.map((d) => d.message).join("\n"));
  assert.match(found[0]!.message, /has no letter at all for the label/);
});

// fenix7 publishes `BionicBold` as `Bionic_Bold_Number_Only`; the repro needs the real device and Garmin's own font files.
const fenix7Files = (): FontFiles | null => {
  const files = new NodeFontFiles();
  return files.garminPath("Bionic_Bold_Number_Only", [".ttf"]) !== undefined ? files : null;
};

test("fenix7: BionicBold holds digits only, fr955's holds letters", (t) => {
  delete process.env["WFB_NO_GARMIN_FONTS"];
  try {
    const files = fenix7Files();
    const devices = NodeDeviceFiles.discover();
    const db = new DeviceDatabase(devices, files ?? new NodeFontFiles());
    if (files === null || !db.ids().includes("fenix7") || !db.ids().includes("fr955")) {
      t.skip("needs the fenix7 and fr955 device files and Garmin's Bionic_Bold_Number_Only.ttf");
      return;
    }
    const run = (target: string): Diagnostic[] => {
      const text = DESIGN("BionicBold, RobotoCondensedBold", TEXT('"{upper(date.day_of_week)}"')).replace("[wfbtest]", `[${target}]`);
      const bag = new Bag();
      bag.registerSource("face.yaml", text);
      const face = load("face.yaml", bag, text, (p) => existsSync(join(REPO_ROOT, p)));
      assert.ok(face !== null, bag.render());
      resolveAll(face, selectDevices(face, db, bag), bag, (f, d) => bakeFonts(f, d, (p) => readFontFile(join(REPO_ROOT, p))));
      return faceGlyph(bag.items);
    };
    const fenix7 = run("fenix7");
    assert.equal(fenix7.length, 1);
    assert.ok(fenix7[0]!.notes.some((n) => n.includes("'RobotoCondensedBold'")), fenix7[0]!.notes.join("\n"));
    assert.deepEqual(run("fr955"), []);
  } finally {
    process.env["WFB_NO_GARMIN_FONTS"] = "1";
  }
});
