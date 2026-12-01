// `wfb`, run as a user runs it: `node src/cli.ts …` from the repository's
// root, without the user's own Garmin fonts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { compareVersions } from "../src/devices/device.ts";
import { REPO_ROOT } from "../src/devices/node.ts";
import { decodePng } from "../src/png.ts";
import { formatBuilt } from "../src/cli.ts";
import * as series from "../src/series.ts";
import { db, MINIMAL } from "./designs.ts";

const CLI = join(REPO_ROOT, "ts", "src", "cli.ts");
const ESC = "\x1b";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Run { code: number; stdout: string; stderr: string; bytes: Buffer }

function wfb(args: string[], { cwd = REPO_ROOT, env = {} }: { cwd?: string; env?: Record<string, string | undefined> } = {}): Run {
  const done = spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, WFB_NO_GARMIN_FONTS: "1", WFB_NO_UPDATE_CHECK: "1", ...env }, maxBuffer: 64 * 1024 * 1024 });
  return { code: done.status ?? -1, stdout: done.stdout.toString(), stderr: done.stderr.toString(), bytes: done.stdout };
}

const scratch = (): string => mkdtempSync(join(tmpdir(), "wfb-cli-"));
/**
 * A home of its own for one run: `HOME`, and on Windows `USERPROFILE` (what
 * `os.homedir()` reads there) and `APPDATA` (where the SDK Manager keeps its
 * folder), so nothing of the machine's own install is found through either.
 */
const homeAt = (home: string): Record<string, string> => ({ HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming") });
const plain = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, "");
const SUN = "examples/features/sun/face.yaml";

describe("the command line", { concurrency: true }, () => {
  test("doctor: ready here; names what is missing elsewhere; container advice", () => {
    const ok = wfb(["doctor"]);
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
    assert.ok(ok.stdout.includes("ready"));
    const home = scratch();
    const bare = wfb(["doctor"], { env: { WFB_DEVICES: join(home, "nothing-here"), ...homeAt(home), CIQ_SDK: undefined } });
    assert.equal(bare.code, 1);
    assert.ok(bare.stdout.includes("not ready") && bare.stdout.includes("401") && bare.stdout.includes("Connect IQ SDK") && bare.stdout.includes("wfb init"), bare.stdout);
    const fonts = join(scratch(), "fonts");
    const inContainer = wfb(["doctor"], { env: { WFB_FONTS: fonts, WFB_CONTAINER: "1" } }).stdout;
    assert.ok(inContainer.includes(`-v <SDK Manager's Fonts dir>:${fonts}:ro`) && !inContainer.includes("vendor/fonts/"));
    const onHost = wfb(["doctor"], { env: { WFB_FONTS: fonts, WFB_CONTAINER: undefined } }).stdout;
    assert.ok(onHost.includes("vendor/fonts/") && !onHost.includes(":ro"));
  });

  test("init: the steps for what is missing, the container's mounts, ready once the SDK and devices are there, and the licence gate on --download", () => {
    const home = scratch();
    const bare = wfb(["init"], { env: { WFB_DEVICES: join(home, "nothing-here"), ...homeAt(home), CIQ_SDK: undefined, WFB_CONTAINER: undefined } });
    assert.equal(bare.code, 1, bare.stdout + bare.stderr);
    const text = plain(bare.stdout);
    assert.ok(text.includes("MISSING devices") && text.includes("MISSING Connect IQ SDK"), text);
    assert.ok(text.includes("developer.garmin.com/downloads/connect-iq/sdk-manager/") && text.includes("Developer Agreement"), text);
    assert.ok(text.includes("1. Download") && text.includes("2. Open it") && text.includes("3. Run `wfb doctor`"), text);
    assert.ok(!text.includes("docker run"), "no docker line unless asked");

    const inContainer = plain(wfb(["init"], { env: { WFB_DEVICES: join(home, "nothing-here"), ...homeAt(home), CIQ_SDK: join(home, "no-sdk"), WFB_CONTAINER: "1" } }).stdout);
    assert.ok(inContainer.includes(`nothing mounted at ${join(home, "nothing-here")}`) && inContainer.includes(`nothing mounted at ${join(home, "no-sdk")}`), inContainer);
    for (const needle of ["connectiq-sdk-manager.dmg", "connectiq-sdk-manager-linux.zip", "connectiq-sdk-manager-windows.zip", "ConnectIQ:/vendor:ro", "wfb-cache:/cache", "%APPDATA%"]) {
      assert.ok(inContainer.includes(needle), needle);
    }

    // A pretend SDK and the fixture device: ready, and --docker prints the mounts for this computer.
    const sdk = join(home, "Sdks", "connectiq-sdk-lin-9.3.0-x");
    mkdirSync(join(sdk, "bin"), { recursive: true });
    writeFileSync(join(sdk, "bin", "monkeybrains.jar"), "jar");
    writeFileSync(join(sdk, "bin", "version.txt"), "9.3.0\n");
    const ready = wfb(["init", "--docker"], { env: { WFB_DEVICES: join(REPO_ROOT, "ts", "test", "fixtures", "devices"), ...homeAt(home), CIQ_SDK: join(home, "Sdks"), WFB_CONTAINER: undefined } });
    assert.equal(ready.code, 0, ready.stdout + ready.stderr);
    const readyText = plain(ready.stdout);
    assert.ok(readyText.includes("ready") && readyText.includes("9.3.0") && readyText.includes("1 at "), readyText);
    assert.ok(readyText.includes("docker run --rm") && readyText.includes(":/vendor:ro"), readyText);

    for (const flag of ["--download-manager", "--download-sdk"]) {
      const gated = wfb(["init", flag, "--into", join(home, "dl")], { env: { ...homeAt(home), WFB_CONTAINER: undefined } });
      assert.equal(gated.code, 2, flag);
      assert.ok(gated.stderr.includes("--accept-license") && gated.stderr.includes("Developer Agreement"), gated.stderr);
    }
    assert.ok(!existsSync(join(home, "dl")));
    const container = wfb(["init", "--download-manager", "--into", join(home, "dl"), "--accept-license"], { env: { ...homeAt(home), WFB_CONTAINER: "1" } });
    assert.equal(container.code, 2);
    assert.ok(container.stderr.includes("desktop application"), container.stderr);
  });

  test("it works from an unrelated directory", () => {
    const r = wfb(["devices"], { cwd: scratch() });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.stdout.includes("fenix8solar47mm"));
  });

  test("devices --targets: ids only, one section per API level from the oldest up, pasteable", () => {
    const fixture = plain(wfb(["devices", "--targets"], { env: { WFB_DEVICES: join(REPO_ROOT, "ts", "test", "fixtures", "devices") } }).stdout);
    assert.equal(fixture, "# API 5.2.0 (1 device)\nwfbtest\n");
    const r = wfb(["devices", "--targets"]);
    assert.equal(r.code, 0, r.stderr);
    const text = plain(r.stdout);
    assert.ok(!text.includes("screen") && !text.includes("KB"), text);
    const headers = text.split("\n").filter((line) => line.startsWith("# API ")).map((line) => line.slice("# API ".length).split(" ")[0]!);
    assert.ok(headers.length >= 2, text);
    assert.deepEqual(headers, [...headers].sort((a, b) => compareVersions(a, b)));
    const section = text.split("\n\n").find((block) => block.includes("fenix8solar47mm"))!;
    assert.ok(section.startsWith("# API 6.0.3 ("), section);
    const sub = section.split("## ").find((block) => block.includes("fenix8solar47mm"))!;
    assert.ok(sub.startsWith("mip round ("), section);
    assert.ok(sub.split("\n").slice(1).join(" ").split(", ").includes("fenix8solar47mm"), section);
    assert.ok(section.includes("## amoled round ("), section);
    // A filter keeps only its devices, in both views, and one display and shape left drops the subsections.
    const mip = plain(wfb(["devices", "--targets", "--display", "mip", "--shape", "round"]).stdout);
    assert.ok(mip.includes("fenix8solar47mm") && !mip.includes("fenix847mm") && !mip.includes("venusq") && !mip.includes("## "), mip);
    const table = plain(wfb(["devices", "--shape", "rectangle", "--shape", "semi-octagon"]).stdout);
    assert.ok(table.includes("venusq") && table.includes("instinct2") && !table.includes("fenix8solar47mm"), table);
    // An empty filter says so; the fixture device is round, whatever this machine has installed.
    assert.equal(plain(wfb(["devices", "--targets", "--shape", "semi-round"], { env: { WFB_DEVICES: join(REPO_ROOT, "ts", "test", "fixtures", "devices") } }).stdout), "no installed semi-round devices found\n");
    assert.equal(wfb(["devices", "--display", "oled"]).code, 2);
  });

  test("new: lists, refuses to overwrite, reads only its own templates, mints an id each", () => {
    const list = wfb(["new", "--list"]);
    assert.ok(list.code === 0 && list.stdout.includes("dashboard") && list.stdout.includes("minimal"));
    const dir = scratch();
    writeFileSync(join(dir, "taken.yaml"), "existing");
    const taken = wfb(["new", "Taken", "-o", join(dir, "taken.yaml")]);
    assert.equal(taken.code, 1);
    assert.ok(taken.stderr.includes("already exists"));
    assert.equal(readFileSync(join(dir, "taken.yaml"), "utf8"), "existing");
    writeFileSync(join(dir, "outside.yaml"), "format: 2\nface: {name: MARKER}\n");
    for (const name of [join(dir, "outside"), "../../outside"]) {
      const escape = wfb(["new", "Escape", "--template", name, "-o", join(dir, "out.yaml")]);
      assert.ok(escape.code !== 0 && escape.stderr.includes("no template"), name);
      assert.ok(!existsSync(join(dir, "out.yaml")));
    }
    const ids = ["One", "Two"].map((name) => {
      assert.equal(wfb(["new", name, "-o", join(dir, `${name}.yaml`)]).code, 0);
      return /id: (\S+)/.exec(readFileSync(join(dir, `${name}.yaml`), "utf8"))![1];
    });
    assert.notEqual(ids[0], ids[1]);
    assert.ok(!ids.includes("__UUID__"));
  });

  test("schema --path names a real file", () => {
    const r = wfb(["schema", "--path"]);
    assert.ok(r.code === 0 && existsSync(r.stdout.trim()));
  });

  test("fonts: the summary, one device, -d, both, a duplicate once, and nothing for an unknown name", () => {
    const device = db.get("fenix8solar47mm");
    const summary = wfb(["fonts", "--color", "never"]);
    assert.equal(summary.code, 0, summary.stderr);
    for (const id of db.ids()) assert.ok(summary.stdout.split("\n").some((l) => l.startsWith(`${id} (`)), id);
    const lines = summary.stdout.split("\n");
    const start = lines.findIndex((l) => l.startsWith(`${device.id} (`));
    const block = lines.slice(start, lines.findIndex((l, i) => i > start && !l.trim())).join("\n");
    assert.ok(block.includes("vector text:") && block.includes("drawRadialText") && device.scalableFaces.some((f) => block.includes(f)));
    for (const args of [[device.id], ["-d", device.id]]) {
      const one = wfb(["fonts", ...args, "--color", "never"]);
      assert.ok(one.stdout.includes("Scalable (vector) fonts"));
      for (const face of device.scalableFaces) assert.ok(one.stdout.includes(face));
      for (const metric of device.systemFonts.values()) assert.ok(one.stdout.includes(metric.symbol));
      for (const other of db.ids()) if (other !== device.id) assert.ok(!one.stdout.includes(`${other} (`), other);
    }
    const both = wfb(["fonts", device.id, "-d", "fr955", "--color", "never"]);
    assert.ok(both.stdout.split("\n").some((l) => l.startsWith(`${device.id} (`)) && both.stdout.split("\n").some((l) => l.startsWith("fr955 (")));
    const twice = wfb(["fonts", device.id, "-d", device.id, "--color", "never"]);
    assert.equal(twice.stdout.split("\n").filter((l) => l.startsWith(`${device.id} (`)).length, 1);
    const novector = db.ids().find((id) => !db.get(id).hasSymbol("Graphics.getVectorFont"));
    if (novector !== undefined) {
      const r = wfb(["fonts", novector, "--color", "never"]);
      assert.ok(r.stdout.includes("Graphics.getVectorFont: not available on this device"));
      assert.ok(!r.stdout.split("Scalable (vector) fonts")[1]!.split("System fonts")[0]!.includes("Face Name"));
    }
    const unknown = wfb(["fonts", device.id, "non_existent_device_xyz", "--color", "never"]);
    assert.equal(unknown.code, 1);
    assert.ok(unknown.stderr.includes("unknown device 'non_existent_device_xyz'"));
    assert.equal(unknown.stdout, "");
  });

  test("sources, complications and series list what they should", () => {
    const sources = wfb(["sources"]).stdout;
    assert.ok(!sources.includes("tier") && sources.includes("complication.body_battery") && sources.includes("complication.sleep_score"));
    assert.ok(sources.split("complication.").length - 1 >= 42);
    assert.ok(sources.includes("on_hold: auto -> heart_rate"));
    assert.ok(!sources.includes("body_battery.current") && !sources.includes("device.next_calendar_event"));
    assert.ok(sources.includes("date.month_number") && sources.includes("time.utc_offset"));
    // a source with an icon rule is followed by the rule's glyphs, in order
    assert.match(sources, /\n  device\.phone_connected +boolean [^\n]*\n    icon rule: phone — phone_disconnected \/ phone_connected \(off \/ on\)\n/);
    assert.match(sources, /\n  astro\.moon_age [^\n]*\n    icon rule: moon — moon_new, moon_waxing_crescent, [^\n]*, moon_waning_crescent \(8 bands over 0–29\.53 days, cyclic\)\n/);
    assert.match(sources, /\n  device\.alarm_count [^\n]*\n    icon rule: alarm — alarm_off \/ alarm \(0 \/ 1\+\)\n/);
    assert.match(sources, /\n  device\.do_not_disturb [^\n]*\n    icon rule: dnd — bell \/ dnd \(off \/ on\)\n/);
    assert.match(sources, /\n  system\.battery [^\n]*\n    icon rule: battery [^\n]*\n    keys: 0: battery_20, 20: battery_40, 40: battery_60, 60: battery_80, 80: battery\n/);
    assert.match(sources, /\n    variant bars: [^\n]*\n    keys: 0: battery_outline, 20: battery_low, 40: battery_medium, 60: battery_high, 80: battery\n/);
    assert.match(sources, /\n    icon rule: dnd [^\n]*\n    keys: off: bell, on: dnd\n/);
    assert.match(sources, /\n    keys: weather_sunny, weather_partly_cloudy, /);
    assert.doesNotMatch(sources, /\n  activity\.steps [^\n]*\n    icon rule:/, "a source with no rule has no line");
    const complications = wfb(["complications"]).stdout;
    assert.ok(complications.includes("42 complication types") && complications.includes("on_hold: auto") && !complications.includes("invalid"));
    const list = wfb(["series"]).stdout;
    for (const name of series.names()) assert.ok(list.includes(name), name);
    for (const word of ["solar", "pressure", "body_battery", "stress"]) assert.ok(!list.toLowerCase().includes(word), word);
    assert.ok(list.split("\n").find((l) => l.trim().startsWith("steps "))!.includes("max 7"));
  });

  test("help: bare, leading topic, trailing word, an unknown topic, and no command at all", () => {
    assert.equal(wfb(["help"]).stdout, wfb(["--help"]).stdout);
    assert.equal(wfb([]).code, 2);
    assert.equal(wfb(["help", "build"]).stdout, wfb(["build", "--help"]).stdout);
    assert.equal(wfb(["build", "help"]).stdout, wfb(["build", "--help"]).stdout);
    const nope = wfb(["help", "nope"]);
    assert.ok(nope.code === 1 && nope.stderr.includes("no such command 'nope'") && nope.stderr.includes("validate"));
  });

  test("preview: --sample sets a slot's reading, and refuses an unknown name or a wrong value", () => {
    const frame = (...extra: string[]): Buffer => wfb(["preview", "examples/showcase/face.yaml", "-d", "fenix8solar47mm", "-o", "-", ...extra]).bytes;
    const plainFrame = frame();
    assert.ok(frame("--sample", "steps=8432").equals(plainFrame), "the sample value itself changes nothing");
    assert.ok(!frame("--sample", "steps=5432").equals(plainFrame), "the steps slot draws the given reading");
    // The showcase's badge reads device.notification_count, no slot: the type reaches the source too.
    assert.ok(frame("--sample", "notification_count=4").equals(frame("--sample", "device.notification_count=4")));
    assert.ok(!frame("--sample", "notification_count=4").equals(plainFrame));
    for (const [given, message] of [
      ["foo=1", "neither a complication type nor a catalogue path"], ["steps=1.5", "steps takes a whole number"],
      ["steps", "is not NAME=VALUE"], ["device.is_24_hour=maybe", "takes a boolean"],
    ]) {
      const r = wfb(["preview", "examples/showcase/face.yaml", "-d", "fenix8solar47mm", "-o", "-", "--sample", given!]);
      assert.equal(r.code, 1);
      assert.ok(r.stderr.includes(message!), r.stderr);
    }
  });

  test("preview: a bad time, a non-target device, stdout, -d, quiet, conflicts (a heat map is in slow/)", () => {
    const bad = wfb(["preview", "examples/features/analog/face.yaml", "--time", "not-a-time", "-d", "fenix8solar47mm", "-o", join(scratch(), "p")]);
    assert.ok(bad.code === 1 && bad.stderr.includes("not-a-time") && bad.stderr.includes("HH:MM"));
    const out = scratch();
    const other = wfb(["preview", SUN, "-d", "fenix7pro", "-o", out, "--color", "never"]);
    if (db.ids().includes("fenix7pro")) {
      assert.equal(other.code, 0, other.stderr);
      assert.ok(existsSync(join(out, "fenix7pro.png")) && (other.stdout + other.stderr).includes("not one of this design's targets"));
    }
    for (const marker of ["-", "--"]) {
      const r = wfb(["preview", SUN, "-o", marker]);
      assert.equal(r.code, 0, r.stderr);
      assert.ok(r.bytes.subarray(0, 8).equals(PNG));
      assert.equal(r.bytes.toString("latin1").split(PNG.toString("latin1")).length - 1, 1);
    }
    const size = (...extra: string[]): number[] => {
      const png = decodePng(new Uint8Array(wfb(["preview", SUN, "-o", "-", "--scale", "1", ...extra]).bytes))!;
      return [png.width, png.height];
    };
    assert.deepEqual(size(), [260, 260]);
    assert.deepEqual(size("-d", "fenix8solar51mm"), [280, 280]);
    const quietDir = scratch();
    const quiet = wfb(["preview", SUN, "-q", "-o", quietDir, "--color", "never"]);
    assert.ok(quiet.code === 0 && quiet.stdout === "" && existsSync(join(quietDir, "fenix8solar47mm.png")));
    for (const [extra, named] of [
      [["--time", "10:00", "--minute", "5"], "--time and --minute"], [["--heatmap", "--minute", "5"], "--minute and --heatmap"],
      [["--heatmap", "--time", "10:00"], "--time and --heatmap"], [["--style", "x", "--all-styles"], "--style and --all-styles"],
      [["--heatmap", "--all-styles"], "--all-styles"], [["--minute", "1440"], "--minute 1440"],
    ] as const) {
      const r = wfb(["preview", SUN, "-o", "--", ...extra]);
      assert.ok(r.code === 1 && r.stderr.includes(named), named);
    }
    const watch = wfb(["preview", SUN, "-o", "--", "--watch"]);
    assert.ok(watch.code === 1 && watch.stderr.includes("--watch"));
  });

  // fenix6's FONT_NUMBER_MILD is Bionic Cond, whose stand-in is a substitute (another typeface).
  test("a stand-in font is warned of even with -o -, and --fonts silences it", () => {
    const dir = scratch();
    const design = join(dir, "face.yaml");
    writeFileSync(design, `
format: 2
face:
  id: 8f4c1e92-4a5b-4d81-9e6f-2b0c8d4a1f58
  name: FontWarningTest
build:
  targets: [fenix6]
resources:
  palette:
    bg: "#000000"
    fg: "#FFFFFF"
elements:
  label:
    type: text
    text: "88"
    font: FONT_NUMBER_MILD
    align: center
    at: {anchor: center}
    color: color.fg
`);
    const warned = wfb(["preview", design, "-d", "fenix6", "-o", "-"]);
    assert.equal(warned.code, 0, warned.stderr);
    assert.ok(warned.stderr.includes("drawn with a stand-in"), warned.stderr);
    const root = join(dir, "fonts");
    mkdirSync(root);
    writeFileSync(join(root, "FNT_FENIX6_BIONIC_COND_BOLD_NUMBER_30.ttf"), readFileSync(join(REPO_ROOT, "ts/test/fixtures/slice/assets/OpenSans-Regular.ttf")));
    const quiet = wfb(["preview", design, "-d", "fenix6", "-o", "-", "--fonts", root]);
    assert.ok(quiet.code === 0 && !quiet.stderr.includes("warning:"), quiet.stderr);
  });

  test("colour: always, never, NO_COLOR, before or after the command", () => {
    assert.ok(wfb(["doctor", "--color", "always"]).stdout.includes(ESC));
    assert.ok(!wfb(["doctor", "--color", "never"]).stdout.includes(ESC));
    assert.ok(!wfb(["doctor"], { env: { NO_COLOR: "1" } }).stdout.includes(ESC));
    assert.ok(wfb(["--color", "always", "doctor"]).stdout.includes(ESC));
    assert.ok(!wfb(["--color", "always", "doctor", "--color", "never"]).stdout.includes(ESC));
    for (const value of ["auto", "always", "never"]) for (const args of [["devices"], ["sources"], ["series"]]) assert.equal(wfb([...args, "--color", value]).code, 0);
  });

  test("validate and build summaries, coloured and plain", () => {
    const dir = scratch();
    const design = join(dir, "face.yaml");
    writeFileSync(design, MINIMAL);
    const okColour = wfb(["validate", design, "--color", "always"]);
    assert.ok(okColour.code === 0 && okColour.stdout.includes(ESC) && plain(okColour.stdout).includes("ok --"));
    const okPlain = wfb(["validate", design, "--color", "never"]);
    assert.ok(!okPlain.stdout.includes(ESC) && okPlain.stdout.includes(`${design}: ok -- no diagnostics`));
    const broken = join(dir, "broken.yaml");
    writeFileSync(broken, "not: valid: yaml: at: all: [");
    const invalid = wfb(["validate", broken, "--color", "always"]);
    assert.ok(invalid.code === 1 && invalid.stderr.includes(ESC) && plain(invalid.stderr).includes("invalid --"));
    const built = wfb(["build", design, "--no-compile", "-o", join(dir, "out"), "--color", "always"]);
    assert.ok(built.code === 0 && built.stdout.includes(ESC) && plain(built.stdout).includes("build succeeded --"), built.stderr);
    const builtPlain = wfb(["build", design, "--no-compile", "-o", join(dir, "out2")]);
    assert.ok(!builtPlain.stdout.includes(ESC) && builtPlain.stdout.includes("build succeeded --"));
  });
});

test("built lines align whatever the .prg names' lengths, and the share is coloured by how close it is", () => {
  const memory = { total: 1000, limit: 100000, data: 0, code: 0, prg: null };
  const lines = formatBuilt(new Map([["short", "a.prg"], ["long", "a-much-longer-device-name.prg"]]), new Map([["short", memory], ["long", memory]]), false);
  assert.equal(lines[0]!.indexOf("("), lines[1]!.indexOf("("));
  const share = (total: number): string => formatBuilt(new Map([["d", "a.prg"]]), new Map([["d", { ...memory, total, limit: 100 }]]), true)[0]!;
  assert.ok(share(50).includes(`${ESC}[32m`) && share(80).includes(`${ESC}[33m`) && share(95).includes(`${ESC}[31m`));
  assert.ok(formatBuilt(new Map([["d", "a.prg"]]), new Map([["d", { ...memory, total: 95, limit: 100 }]]), false)[0]!.endsWith("(95.0%)"));
});
