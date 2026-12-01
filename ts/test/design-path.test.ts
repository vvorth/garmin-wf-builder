// A design path spelled the host's way (backslashes on Windows) resolves a
// baked font's `source:` exactly as the same path with forward slashes does.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { REPO_ROOT } from "../src/devices/node.ts";
import { Bag } from "../src/diagnostics.ts";
import { render as renderJungle } from "../src/emit/jungle.ts";
import { sourceLabel } from "../src/emit/monkeyc/common.ts";
import { dirname, joinPath, normalizePath } from "../src/ir/builder/fonts.ts";
import { installAssets } from "../src/node.ts";
import { loadDesign, posixPath } from "../src/node_build.ts";

installAssets();
const SLICE = join(REPO_ROOT, "ts", "test", "fixtures", "slice", "face.yaml");

test("a design path in the host's own spelling finds its baked font beside it", () => {
  const bag = new Bag();
  const face = loadDesign(SLICE, bag);
  assert.deepEqual(bag.items.filter((d) => d.severity === "error").map((d) => d.message), []);
  assert.ok(face !== null);
  assert.ok(!face.source_path.includes("\\"), face.source_path);
  const source = face.fonts.get("clock")?.source ?? "";
  assert.ok(source.endsWith("/ts/test/fixtures/slice/assets/OpenSans-Regular.ttf"), source);
  assert.match(renderJungle(face, []), /from face\.yaml -- do not edit/);
});

test("posixPath turns a Windows path's backslashes into slashes, and leaves a POSIX path alone", () => {
  assert.equal(posixPath("C:\\Users\\me\\faces\\crest.yaml", "\\"), "C:/Users/me/faces/crest.yaml");
  assert.equal(posixPath("faces\\crest.yaml", "\\"), "faces/crest.yaml");
  assert.equal(posixPath("faces/odd\\name.yaml", "/"), "faces/odd\\name.yaml");
});

test("a drive-letter path is absolute to the path helpers", () => {
  assert.equal(dirname("C:/faces/crest.yaml"), "C:/faces");
  assert.equal(joinPath("C:/faces", "assets/a.ttf"), "C:/faces/assets/a.ttf");
  assert.equal(joinPath("faces", "D:/fonts/a.ttf"), "D:/fonts/a.ttf");
  assert.equal(joinPath("faces", "/fonts/a.ttf"), "/fonts/a.ttf");
  assert.equal(normalizePath("C:/faces/../fonts/./a.ttf"), "C:/fonts/a.ttf");
  assert.equal(sourceLabel("C:/Users/me/faces/crest.yaml"), "crest.yaml");
  assert.equal(sourceLabel("/home/me/crest.yaml"), "crest.yaml");
  assert.equal(sourceLabel("./faces/crest.yaml"), "faces/crest.yaml");
});
