# Limitations

Two different kinds of limit, kept apart on purpose:

1. **What the platform will not do.** These are not going to be fixed. Knowing
   them early is worth more than discovering them on a wrist.
2. **What this tool does not do yet.** Scope, not physics.

A third section records **what the linter does not check**, because a linter's
credibility rests on being clear about its own edges.

---

## 1. Platform limits

### There is no filled-arc primitive

No `fillArc`, `fillSector` or `drawSector` exists anywhere in the Connect IQ API.
A ring is `setPenWidth` plus `drawArc`, and nothing else.

Consequences, all of them permanent:

* thickness is a **pen width**, not an inner and outer radius;
* **cap style is not selectable** — you get whatever the firmware draws;
* **no gradient sweeps**, and no true annulus;
* a `gauge` with `style: arc` therefore does not offer `inner_radius` or
  `outer_radius`. Offering them would be a lie.

`type: arc` is the same primitive without a binding, and for the same reason
**`filled:` is a build error on it** rather than a silently-ignored key. The
nearest achievable thing to a filled sector is a `type: polygon` approximating
the wedge; the nearest thing to a solid disc is `type: circle`.

### There is no `drawPolygon`

`Toybox.Graphics.Dc` has `fillPolygon` and no outline counterpart — checked in
`$CIQ_SDK/doc/Toybox/Graphics/Dc.html` and in each target's own
`<id>.api.debug.xml`. So `filled: false` is a build error on `type: polygon`,
naming the gap; an outline has to be drawn as `type: line` edges, which is
exactly what a generated `drawPolygon` would have had to compile to anyway.

`fillPolygon` also documents a hard **64-point limit**, which the schema
enforces as `maxItems` on `points:`.

A `graph` element with `style: area` inherits the same limit: closing the
outline costs two corners, so the usable sample count is 62, checked at
build time (`ts/src/ir/model.ts`'s `GRAPH_AREA_MAX_SAMPLES`) against `style: line`
as the named alternative.

### There is no rotated-primitive draw call, so analog hands rotate in Monkey C

`Toybox.Graphics.Dc` draws axis-aligned rectangles, circles, ellipses, arcs,
lines and polygons — nothing takes a rotation angle (checked in
`Dc.html` and every target's own `api.debug.xml`, `docs/research/probes/
analog-hands/`). An analog hand's shape and axis are still resolved to
whole pixels at build time (ADR 0004), but the hand's *angle* is the time,
so the device rotates the resolved vertices itself every frame — one
`sin`/`cos` pair per hand, via `runtime-lib/WfbHands.mc`. This is the one
piece of layout arithmetic this compiler lets the watch do (ADR 0004),
along with patterns below, and its CPU/battery cost is unmeasured (no simulator,
no watch in this container).

**No second hand while asleep.** Showing one would need `onPartialUpdate`
with a clip that moves with the hand every second, repainted from a
full-frame buffer redrawn every minute — a different buffer architecture
from `static:`'s paint-once one, and not built (`seconds: always` is a
friendly "not implemented yet" error; see §2). `seconds:
awake` (the default) hides the second hand while asleep instead; `seconds:
never` drops it entirely.

**No sweep**: the face redraws at most once a second, same as everything
else here. **Five primitives only** (`polygon`/`rectangle`/`line`/`circle`/
`arc`) — no rounded-rectangle or ellipse hand parts, no bitmap hands, and no
outlined polygon (the same "no `drawPolygon`" limit above). **An arc part
turns in whole degrees**: `dc.drawArc` takes whole degrees, so an arc's
start angle on the watch is the author's plus the hand's angle, rounded
half up (`WfbArc.drawSpan`), while the hand's polygons, lines and circles
turn by the exact angle. The hour hand sits on a half degree every other
minute, and a needle on any fraction, so an arc part then lags or leads
the rest of its hand by up to half a degree: at a radius of 100 px that is
under a pixel, and a sweep of the preview through every hour-hand angle
found no part breaking apart and every arc keeping its pixel count within
three pixels (`ts/test/arc-parts.test.ts` holds the shape of it). **Arcs
that meet end to end are the one place the preview found breaks**: each
arc's turned centre is truncated to whole pixels on its own, so chained
bends that merely touch come apart by a pixel at some angles, with any pen
and at whole degrees too. The smallest overlap that held was about half a
pixel of arc past each joint, the same at 180°, 120° and 90° bends and at
pens 2 and 3 (the guide asks for a pixel, `60 / radius` degrees, computed for the
smallest target, since an angle is written once and a `%r` radius grows
with the screen); so overlapped, with a pen of 2 px or more, serpentines of
four to twelve bends held through every second and every half-degree hour
angle, and 1 px bends never held at any overlap (`docs/guide/analog-hands.md`; the evidence is
`docs/research/probes/arc-hand-parts/`). An arc's
end pixels are the one piece of the preview not fitted to the simulator
(`docs/lore/rendering.md`), so where an arc part meets another part, the
simulator is the authority on the seam. **Coordinates
resolve to whole pixels in the hand's own frame**, so a hand thinner than
about 2 px may lose its taper. **Edges of a rotated polygon alias on a
64-colour MIP panel** — `antialias:` is the lever, with the usual
`antialias-dither` tradeoff (`examples/features/analog/`'s `classic` layout pulls
it), and what it looks like is unobserved: `wfb preview` draws hands
aliased either way. **Hand
colours cannot read data**, only palette, literal and `config.*` — a hand
has no `absent:`. **12-hour dial only**: the hour hand turns twice a
day; there is no 24-hour (GMT) hand. **Hands cannot be held** (`on_hold:`
is not a key on `type: hands`), although a `group` around them can be.

**Patterns turn in Monkey C too** (`type: pattern`).
A radial pattern's copies are the build-time-resolved template rotated on
the watch, one `sin`/`cos` pair per copy, and a linear pattern's are
translated by a whole-pixel step. Both go through the same
`runtime-lib/WfbGeom.mc` helpers hands use. Baking the copies instead was
measured and costs roughly 30x more of the 128 KB budget
(`docs/research/probes/pattern-cost/`). The time is paid once for a
pattern in `static:`, and once a frame for one outside it. That per-frame
cost is unmeasured. How the firmware rasterises the Float coordinates of a
turned copy without anti-aliasing is unobserved, the same open question
hands have.

- **Parts:** the hands' four primitives, an `arc` centred on the pattern's
  centre, and `text`.
- **Text parts:** a bitmap font cannot turn, so by default only the anchor
  turns or steps. `WfbGeom.rotatedX`/`rotatedY` round the transformed point
  half up and the glyphs are drawn upright. They are two 5-argument helpers
  because Connect IQ 3.x devices (`fenix6`, `fenix6xpro`, `fr245`) reject a
  method with more than 9 parameters (`docs/lore/monkeyc.md`;
  `ts/test/parameter-limits.test.ts` guards it). The value may read only
  `copy`, so every copy's string is known at build time. The per-copy
  `formatting.emit` call on the device is unmeasured, and costs nothing
  inside `static:`. **A `type: text` part can turn too**, the same way a `text` **element** already could (below, "A face
  cannot ship its own TTF, and vector fonts are Garmin's only"): give the
  part a device-resident `face:`
  font and its own `curve:`. The one thing genuinely different from a
  standalone element is the angle's frame — a pattern part's `curve.angle`
  is authored once, in the **template's own local frame** (for copy 0), and
  a radial pattern composes it with each copy's own rotation at codegen/
  preview time, the same way a pattern `arc` part's `start_angle:` already
  composes with `start:`/`step_angle:` — so twelve hour numerals, each tangent to
  its own radius, are one authored angle (`curve: {style: angled, angle:
  0deg}`), not twelve. A linear pattern never rotates, so its copies simply
  keep the part's own angle unchanged. `docs/guide/patterns.md`'s ["Text
  parts"](guide/patterns.md#text-parts) has the full rules and the worked example.
- **Colours** may read `copy` (the index of the copy being drawn) and any
  source that is never absent, such as `date.weekday`. `examples/features/patterns/`'s
  row of dots lights today's this way. They may read a source that **can**
  be absent only when the pattern has `absent: hide`: absence then
  hides the whole pattern, checked once per frame before the loop.
- **Part `visible:`** is a boolean expression evaluated per copy, with `copy`
  bound as in a colour, and hides just that part for that copy
  (`examples/features/patterns/`'s `test_visibility`).

The device cost of the per-copy colour, the per-frame absence check and the
per-copy `visible:` is unmeasured.

### `SensorHistory` is closed to a watch face, and solar has no history API at all

The obvious route to pressure, stress, elevation and Body Battery **as a
time series** is `Toybox.SensorHistory` — a real iterator, with a period and
an order, for exactly this purpose. A watch face may not use it:
`Core_Topics/Manifest_and_Permissions.html`'s permission table has a "Watch
Face" column, and the `SensorHistory` row's cell is empty. It still
compiles — a watchface manifest declaring the permission and calling
`SensorHistory.getPressureHistory({...})` builds warning-free on all three
targets — and a permission a face may not hold fails *silently* at runtime
(see "A missing permission fails silently" below), so the only symptom
would be an empty graph on the wrist. `ts/src/series.ts`'s catalogue therefore has no entry that reads
`SensorHistory` at all, and never will without a platform change.

**Solar is a stronger negative still: there is no solar history API
anywhere in Connect IQ.** Only two current-value reads exist
(`System.Stats.solarIntensity`, `Complications.
COMPLICATION_TYPE_SOLAR_INPUT`), and neither is a series. The solar chart on
a stock fēnix face is native firmware; the remaining route — sampling
`solarIntensity` into the face's own rolling buffer — is a different design
with its own unmeasurable risks (flash-write frequency, coverage gaps
whenever the face is not the active one) and was deferred by decision, not
attempted. `docs/research/08-graphs-and-configuration.md` §1 and
`docs/research/probes/graph-series/` have the full evidence.

What is open — every `graph` `series:` there is, all needing **no
permission** (`Toybox.ActivityMonitor` and `Toybox.Weather` are both absent
from the same permission table, the same no-permission situation
`Toybox.Activity` is already in for `heart_rate.current`): `heart_rate`;
the daily activity family `steps`/`calories`/`distance`/`floors_climbed`/
`active_minutes` (`ActivityMonitor.getHistory()`, at most 7 days); the
hourly forecast family `forecast_temperature`/
`forecast_precipitation_chance`/`forecast_cloud_cover`/`forecast_uv_index`/
`forecast_wind_speed`/`forecast_humidity`; and the daily forecast family
`daily_high_temperature`/`daily_low_temperature`/
`daily_precipitation_chance`. Run `wfb series` for the current, authoritative
list.

**The CPU cost of acquiring and drawing a graph every minute is
unmeasured**, the same standing every other feature in this repository
without a simulator or a watch has (below, "The simulator does not run in a
headless Linux container"). The generated code rebuilds its cached series
only when the clock minute changes, which is a cheap precaution, not a
measurement.

### The memory limit is per device (48 KB – 1 MB), and 28 devices cannot run a watch face at all

A watch face gets **131 072 bytes** on the three verification devices — one
sixth of the 786 432 bytes the same hardware gives a watch app — but that
figure is **not** the platform's. Across the 136 documented devices that can
run a face, 62 are at 131 072 B, 38 at 98 304 B, 19 at 65 536 B, 10 at
524 288 B, and the floor is **49 152 B**: a 21× spread. A design that is
comfortable on a fēnix 8 may not fit on the 21 devices at or below 64 KB, so
check `--build-stats` on each device actually named in `targets:`. Of the 164
documented devices, **28 cannot run a watch face at all**.

The build reports measured usage per device. It is measured by
`monkeyc --build-stats`, not estimated — see §3 for what that figure does and
does not include.

### `onPartialUpdate` overrun is permanent

Exceeding the partial-update power budget calls `onPowerBudgetExceeded` and
**disables partial updates for the remainder of the app's lifecycle**. Nothing
re-enables them; the face falls back to once-a-minute updates until it is
restarted.

`setClip` is charged by **region area**: every pixel inside the clip counts as
modified whenever any of them does. A wide clip is expensive even when almost
nothing inside it changed.

### AMOLED forbids `onPartialUpdate` entirely

MIP and AMOLED are structurally different low-power paths, not a styling
difference. All three verification targets are MIP; **74 of 164 devices are
AMOLED-class** and need an `aod:` sleep frame instead
(`docs/guide/always-on-display.md`): overrides on the one design,
not a second element set.

One generated view serves every target in a build (only `Layout.mc` is per
device), so a build that mixes AMOLED and MIP targets compiles the AOD frame
into the MIP ones too, where it never runs. Their measured memory includes
it, and the `shared-view` note names them; building the MIP targets on
their own (`-d`) leaves it out. The reverse cannot happen: low-power
elements on an AMOLED target are a `partial-update` error, so no build
carries `onPartialUpdate` onto a device that cannot run it.

### A face cannot ship its own TTF, and vector fonts are Garmin's only

An author's typeface is **always** rasterised to a bitmap sheet at build time.
Connect IQ has no way to carry an outline font inside a `.prg`: a `<font>`
resource accepts only a BMFont `.fnt`, and no API anywhere loads font bytes.

`Graphics.getVectorFont` (API 4.2.1) draws scalable text at any pixel size,
but only from faces **already on the watch** — about 14 Latin faces, of which
only `RobotoCondensedBold`/`Regular` is widely present, on **44 of the 136**
watch-face-capable devices. That reach is a limitation in its own right, not
just a stepping stone to something wider: the catalogue cannot be extended,
so the typefaces this project's own examples use (Chivo Mono, Dynalight,
Questrial) can never be vector fonts, and a design that leans on one has
opted out of most of the fleet by construction, whatever `unsupported:`
it chooses.

`Dc.drawAngledText`/`Dc.drawRadialText` accept scalable fonts only and
explicitly refuse resource fonts, so **text drawn with an author's baked
font still cannot be rotated or curved, and never will be** — that part of
the practical consequence is permanent. What *is* built
(`docs/guide/text.md`'s `curve:` section): a `fonts:` entry can name a
device-resident face instead of baking one (`face:` instead of `source:`),
and a `text` **element**, a slot's `type: data` reading, or a pattern's
own `type: text` part, can bend it along a line (`style: angled`) or
around a circle (`style: radial`). A `face:` font draws from the face only
on the 44 of 136 watch-face devices that publish one. On any other target,
an entry with a `fallback:` draws upright text from a sheet baked for that
device from the author's own file, or with `fallback: auto` from the
free-font registry's stand-in for the face (`docs/guide/fonts.md`), and a curved
element in it is unavailable there, since the sheet is a resource font;
without a `fallback:` every element in the font is unavailable. An
unavailable element fails the build, or with `unsupported: hide` is left out
on that device. One honest limit on that, not to be glossed over:

* **`unsupported: error` is a build-time guarantee only.**
  `Graphics.getVectorFont` returns `null` rather than throwing, and the
  platform offers no way to fail at runtime, so the generated code *always*
  null-checks before drawing and a null font simply draws nothing —
  identically in `error` and `hide` mode. `error` guarantees a usable face
  was published at build time on every target; it does not, and cannot,
  guarantee the element is never missing from the wrist.
* **A face's name does not promise its glyphs.** Each device's
  `simulator.json` maps a published face name to a font file, and one name
  can map to different files: fenix7 (and fenix7s/pro/x) publishes
  `BionicBold` from `Bionic_Bold_Number_Only.ttf`, whose character map is
  only ` #%+-./0123456789:°`, while fr955's `BionicBold` is `Bionic_Bold.ttf`
  with the full Latin set (read from the SDK Manager's `Fonts` folder,
  2026-12-01). The `face-glyph` lint checks text against the chosen file
  (§3); without Garmin's font files it cannot.
* **A radial run's glyphs are spaced along their baseline circle**, not
  the circle `radius:` names: under `TEXT_JUSTIFY_VCENTER` on a clockwise
  run the baseline sits `ascent - lineHeight/2` inside it, so a run sweeps
  `width / (radius - that)`. Measured once, in the simulator, on
  `fenix8solar47mm` (RobotoCondensedBold 28 px, clockwise, `VCENTER`; the
  curved-slot probe, `docs/lore/rendering.md`). The lints, the preview and
  a free-end icon's angle all use this rule; for a counter-clockwise run,
  `top`/`bottom`, other faces and other sizes it is inferred, not measured.
* **A radial slot reading takes its icon before or after the run**
  (`position: left`/`right`, any `align:`); `top`/`bottom` is a build
  error. At the free end and beside a centred run the icon's angle is
  computed on the watch from the reading's measured width by the rule
  above, and its glyph snaps to the nearest of the turns baked at 3°
  steps. That pairing has been seen only in `wfb preview`; how it lines up
  on a watch is §4's. An angled pair takes the icon on any side.

The radial glyph-facing model — `curve: {style: radial, direction:
clockwise}` faces glyphs outward, `counter_clockwise` faces inward, so text
running along the bottom of a dial reads right-side up — is confirmed
against the real simulator, not just inferred, for **both directions**: the
user built `examples/features/vector-text/face.yaml` on `fenix8solar47mm`
on their host (2026-09-21), which authors `wordmark`/`top_ccw`
(`counter_clockwise`) and `left_cw`/`top_cw` (`clockwise`) — `top_ccw` and
`top_cw` share one `angle:`/`radius:` and differ only in `direction:`, the
controlled comparison that isolates facing from position — and it matches
`wfb preview` on facing, angular position and the twelve tangent hour
numerals, in both directions. Evidence:
`docs/research/probes/vector-fonts/radial-facing-both-directions.png` (full
dials, simulator vs. preview),
`docs/research/probes/vector-fonts/radial-facing-top-pair.png` (the
`top_cw`/`top_ccw` pair magnified),
`docs/research/probes/vector-fonts/README.md`. Glyph *shape* fidelity
remains approximate (preview uses a located stand-in face, not the real
one) — unrelated to and unchanged by this. Still just one device
(`fenix8solar47mm`) and the simulator, not physical hardware.

**Rotated (`angled`/`radial`) ink is closer, not exact.** Garmin rotates the outline and rasterises the result; the
preview used to draw the run upright and `Image.rotate(...,
resample=Image.BICUBIC)` the already-rasterised bitmap, which softened and
thinned stems well beyond what the device actually draws.
`ts/src/preview.ts` now renders that throwaway layer
through the same `fonts:` `face:` at 4x the preview's own scale, rotates
the larger layer, and downsamples with `Image.LANCZOS` before compositing
— closer to a true rotated-outline rasterisation, at real cost (a run's
layer stays well under 800x320 px even supersampled) but still a bitmap
rotation, not an outline one, so it is an improvement in stem weight and
edge sharpness, not a claim of exactness. The anchor/placement maths is
unchanged by this — only ink weight moved, confirmed by a centre-of-mass
comparison — so it does not affect
anything above about facing or position.

It is *not* a memory limitation either way — a baked sheet loads into the
separate graphics pool, not the watch-face budget (measured in
`docs/research/probes/vector-fonts/`). Full analysis:
`docs/research/12-vector-fonts.md`. §2's "Text parts" bullet above has the
pattern-part-specific rules (the local-angle-composed-with-the-copy design).

### Single-colour bitmap fonts

A custom font's PNG is a single-channel grayscale image, so a glyph has exactly
one colour, applied at draw time. Two-colour lettering requires two fonts drawn
on top of each other. Icons inherit this too: an icon element is a glyph from a
baked bitmap font (`ts/src/icons.ts`), so a two-tone icon is not possible without
splitting it into two overlaid glyphs, the same as two-colour text.

### The watch draws a baked font 1 px low, and centres it by no single rule

On every device measured (nine, 218 to 454 px, in the Connect IQ simulator,
2026-11-14; `docs/research/probes/icon-vcenter/`) the watch draws every
baked (BMFont) glyph 1 px below where its `.fnt` places it, and
`TEXT_JUSTIFY_VCENTER` on a baked font puts its line a further 0 or 1 px
low by no rule that the line height, `base` or screen explains. A vector
font under `VCENTER` lands where predicted. So a vertically centred line in
a baked font -- an icon, a text, a data reading beside its icon, a
pattern's text part -- is not drawn with `VCENTER`: it is drawn
top-justified from its anchor less half its line height rounded up, less
that 1 px, a per-device build-time number, so its cell lands at
`y - ceil(lineHeight / 2)`. The preview pastes every baked glyph 1 px low
too, so preview and watch agree.

Still drawn with `VCENTER`, and so up to 1 px lower on the watch than in
the preview: a centred text whose `aod: {font:}` swaps its font (the two
frames' line heights differ), and text in a system font (`FONT_*`), which
no probe has measured. A `top`- or `bottom`-aligned baked line lands 1 px
below its anchor's edge on the watch, which the preview now shows too. Real
hardware is unmeasured. The details are in `docs/lore/rendering.md`.

### `monospace:` and `tabular_digits:` only reach a font the compiler bakes

`fonts.<name>.monospace` (`docs/guide/fonts.md`) gives every glyph in a
**custom** font one shared advance, and `tabular_digits` the ten digits alone,
which is what stops a digital clock shifting as its digits change. A **system** font — `FONT_MEDIUM`,
`FONT_NUMBER_HOT` and the rest — is already rasterised on the device, so there
is nothing to rebake and no way to offer the same guarantee. A clock in a
system font jitters exactly as much as that font's own figures do. `wfb`
measures that width with the device's own font file when Garmin's fonts are
installed (exact for a `.cft` bitmap font), and otherwise against a free
stand-in or Pillow's default face, so how much it jitters is only as good as
the text-overflow check (§3, "Text overflow").

Deliberately not offered, on either kind of font: a *vertical* equivalent of
`align:`. Baseline and line height are the font's own metrics and are what make
a line of text sit together; a `text` element's `align:` already says
where that line goes.

### A font's `size:` cannot be `%` or `pt`, and is not normalised to ink height

`fonts.<name>.size` takes a `px`/`%r` length (`docs/guide/fonts.md`), and not
the other two units the coordinate model has. This is a real
restriction, and it is structural rather than an omission: a bitmap sheet is
rasterised **before** any element is placed, so a `%` has no parent box to be a
fraction of, and a `pt` — which is defined as a multiple of a font's own pixel
height — would be measuring a font's size against itself. Both are a build
error naming `%r`, which is what an author reaching for `%` on a font almost
always wants.

Separately, and deliberately: a font's declared size is the **nominal em size**
handed to the rasteriser, not a measured ink height. Two different typefaces
declared at the same `size:` can therefore render visibly different heights,
because how much of the em-square a face's ink fills is a property of the face.
An `icon`'s `size:` *is* normalised that way (`ts/src/icons.ts`'s `bake_size`),
because an icon is one glyph placed on its own and ink height is the whole of
what its size can mean; a typeface's characters share a baseline and a line
height, and their relative proportions are the typeface, so normalising against
one chosen reference character would distort every other one. Nothing checks
that two fonts at one declared size look the same height — they will not,
in general.

### The resource compiler's font `filter` cannot represent a codepoint above U+FFFF

`icon: {codepoint: "U+XXXX"}` accepts any glyph in the Nerd Fonts icon font, not
only the named catalogue entries, including codepoints above the Basic
Multilingual Plane — all of Material Design Icons' ~7,000 glyphs live up
there, and the catalogue now uses several of them (`heart`, `flame`, `alarm`,
`dnd`, `notification`, `floors`, `distance`, `temperature`).

The one real, reproduced problem: the generated `<font filter="...">`
resource attribute is parsed by the (Java) resource compiler as UTF-16 code
units, so a codepoint needing a surrogate pair splits into two halves that
match no real glyph, failing the build with "does not have characters in the
given filter". `ts/src/emit/resources.ts` works around this by omitting `filter`
entirely for any font that needs such a glyph — the `.fnt` file it points at
is already subsetted to exactly the right glyphs by this project's own font
baking, so `filter` was redundant protection for that font in the first place.
Confirmed against a real build (`BUILD SUCCESSFUL`) and in `wfb preview`,
not just compiled: a supplementary-plane glyph renders correctly.

### No alpha blending

`alphaBlendingSupport` is **false** on all three targets. There is no
transparency and no compositing; `COLOR_TRANSPARENT` as a background means "do
not paint the background", not "blend".

### A `BufferedBitmap` is opaque here, because transparency could not be established

`static:` (see [`docs/guide/elements.md`](guide/elements.md)) draws fixed content once into a
`Graphics.BufferedBitmap` and blits it every frame. The attractive version of
that feature lets a static group sit **anywhere** in draw order: clear the buffer
to `COLOR_TRANSPARENT` and its untouched pixels leave what is under them alone.

That could not be established. `Dc.clear()` is documented to honour
`COLOR_TRANSPARENT` since 3.1.0, and the example it gives is the WatchUi overlay
layer, not a buffered bitmap; `createBufferedBitmap`'s default is
`ALPHA_BLENDING_FULL`, which is about drawing *into* the surface; the only place
the SDK explains where a transparent index comes from is about **resource
compiler** bitmaps; `alphaBlendingSupport` is `false` on all three targets and
appears nowhere in the SDK documentation at all. Pointing the other way, the
same device files say `pixelFormat: ARGB2222`, so the display's own pixel does
carry alpha bits. Suggestive on both sides, decisive on neither — and the
simulator does not run here (below), so it cannot be tried.

So the shipped design is the provable one: **the buffer is opaque, and static
content is a contiguous prefix of draw order.** One consequence worth naming:
there is exactly **one** buffer per face, because a second opaque full-screen
blit would erase the first. Several `static:` groups are allowed, and they share
that one buffer.

The author does not have to write them at the front, though. Since there is no
order in which anything can be *under* an opaque full-screen blit, "static
content first" is not a choice the design can express, so the compiler makes it
rather than rejecting a design that wrote it otherwise: static elements are
hoisted to the front of draw order (`drawSortKey` in `ts/src/ir/model.ts`), each `static:` root
kept as one unbroken run. What that costs is honesty about which element ends up
on top, and the suppressible `static-overlap` warning pays it — it names the
pairs the hoist actually swapped *and* whose boxes overlap on that device, and
says nothing about swaps that cannot change the picture. It is stated in
bounding boxes rather than ink, and says so: two boxes can intersect while
nothing drawn inside them does.

If someone demonstrates transparency on real hardware, the hoist and its warning
are the only things that have to relax. The full evidence is in
[`docs/research/probes/static-buffer/`](research/probes/static-buffer/README.md).

### The benefit of `static:` is unmeasured, and must not be claimed

`static:` exists to spend less CPU and therefore less battery per frame. **That
has not been measured anywhere in this repository, and cannot be**: there is no
simulator in this container and no watch. What *is* verified is that the
generated shape compiles warning-free under `-l 3` on all three targets, that
the no-buffer fallback path draws the same content through the same method, and
what it costs in bytes: **+9 B data, +147 B code** for the idiom on its own,
**+27 B data, +183 B code** on a real design (the since-removed `examples/static/`, 2,769 B ->
2,979 B of the 131,072 B limit), plus one full-screen surface in the graphics
pool (67,600 B at 260x260, 78,400 B at 280x280, of 1,048,576 B) that is *not*
charged against the watch-face limit. Anyone reading a speedup into this feature is reading something nobody
here established.

The pool figure is itself an **estimate**: bytes per pixel for a
`BufferedBitmap` is not published, so the `graphics-pool` lint uses the
display's own `bitsPerPixel` from the device files and ignores per-surface
overhead. It says so in its own `confidence:` line.

### 64 colours, and everything else dithers

Each channel must be `0x00`, `0x55`, `0xAA` or `0xFF`. Anything else is dithered
by the firmware and looks grainy at close range.

Anti-aliasing a primitive, `gauge`, `graph` or `hands` element (`antialias:`,
`docs/guide/elements.md`)
manufactures exactly the intermediate values this rule is about: a soft edge
is a blend, by construction, and every value in between is off the 64-colour
grid. `lint.check_antialias_palette` (`antialias-dither`) says so once per
device, against the first element that draws anti-aliased, and is
suppressible — an author who wants the softer look on a MIP panel is
accepting dithering at the edge on purpose. All three of this project's
current targets are 64-colour, so this fires on every face that turns the
feature on for any of those elements. (What `wfb preview` shows for
that same soft edge is a separate gap — see "the simulator does not run in a
headless Linux container" below.)

**A 2-colour panel shows black and white only.** The Instinct family's panel
is monochrome MIP, and its `compiler.json` palette is exactly `#000000` and
`#FFFFFF`. Anything else is `palette-mono`. How the firmware shows another
colour (the nearest by luminance, a threshold, or dithering) is
**unverified**: there is no simulator here and no Instinct to look at. The
nearest colour the warning names, and the preview's black-and-white snap,
both use the contrast-ratio crossover (relative luminance about 0.179), and
the preview says it is guessing. These panels have no `setAntiAlias`, so no
soft edge arises there. 8- and 14-colour panels (12 face-capable devices,
none installed) have no known rule, and are reported "not checked".

**Of the 64, some look alike and some look poor on the watch.** A MIP panel
reflects ambient light. Each subpixel makes its four levels from two bits
over areas weighted 2:1, so the levels are steps of reflected light (0, ⅓,
⅔, all), not a monitor's gamma steps, and a 64-colour MIP module measures a
gamut of about 8% of NTSC at a 25:1 contrast. Modelled from that module's
datasheet, `55` and `AA` read much lighter than a monitor draws them, a
pastel (`FF` with `AA`) reads as a tinted white, a muted mix (`AA` with
`55`) as gray, a colour with no channel above `55` as a dim copy of a
brighter one, and a dark orange, yellow or yellow-green as brown or olive,
the colours people like least. Many pairs one step apart, `FF0000` and
`AA0000` for one, looked hard to tell apart in that model
(`docs/research/37-mip-colour-appearance.md`). Photos of all 64 on a
fēnix 8 Solar confirm the linear steps, put the gamut at about 23% to 32%
of NTSC, wider than the module's, and bear out the pastel and muted
rules; on the watch the `AA` and `55` colours stand further apart than
the model said (`docs/research/38-mip-colours-on-a-watch.md`). The
recommended 37 that `choices: any` offers (`docs/guide/mip-palette.md`)
leave out the pastels, the muted mixes, `rust`, `citrus`,
`tyrian_purple`, `mosque` and eleven look-alikes; the dark colours on it
were judged by eye on the watch (§4, "Data, config and the AOD heat
map").
With the **backlight** on in room light, the screen takes a cool cast:
yellows and oranges go peach, reds pink and greens mint, and a few kept
pairs (`aqua`/`azure_radiance`, `conifer`/`silver_chalice`) merge. The list
is chosen for ambient light.

### On-device configuration: four axes, four configurations, and a menu on fr955

The native watch-face editor is **API 5.1.0, fēnix 8 and newer**, and exposes
exactly four axes: Styles, complication slots, **one** data colour and **one**
accent colour. At most **four saved configurations** per face. There is no
per-element colour editing and no arbitrary data rebinding.

**All four axes are implemented, as `config:`** (`docs/guide/configuration.md`
"Configuration"; ADR 0006 §1): the two colour axes,
**Styles**, which carries no colour of its own but is the only axis Garmin
gives no meaning to at all — a declared scheme (`theme: schemes:`, a named
role -> colour set) rides it as `color.<role>` — and **Data**: `config: slots:`
declares named complication slots, and `type: data` draws one,
choosing its icon on-device from the wearer's picked *type* alone. A slot
also accepts `on_hold: auto` (only), opening whichever glance the wearer's
*current* pick belongs to, and the editor's own **animated highlight** on a
slot (`AppBase.onStart`'s edit-mode flag, `WatchFaceDelegate.onTap` +
`setSelectedComplication`, `getComplicationDrawable` returning a generated
`SlotDrawable`) is built and emitted automatically for any design with at
least one `data` element — see §2 below for what "built" does
and does not mean here.

**The Forerunner 955 has no native editor.** It gets the same `config:` axes
from a generated settings menu instead, opened from its Watch Face menu
(`AppBase.getSettingsView`; `docs/guide/configuration.md`, "The settings
menu"). What that cannot give it: the four saved configurations (a menu choice
is one value for the whole face). `choices: any` on a colour axis is the same
list of 27 named MIP colours on both editors (`docs/guide/configuration.md`):
the fēnix 8 editor's own colour list (`allowAny`) is not used, because the
compiler can neither name nor order what the firmware offers there. A watch with neither editor nor menu
(`fenix5`/`fenix5x`) keeps every `config:` entry's declared `default:`
forever, and the suppressible `config-unsupported` warning says so at build
time rather than leaving it to be discovered on the wrist.

**No behaviour of the editor is verified anywhere in this project.** There is
no simulator in this container and no watch (§4 below, "The simulator crashes
when an app is pushed"), so everything claimed about `config:` is a compile-time result — the
schema accepts or rejects a design, a real `monkeyc` build succeeds or fails,
`--build-stats`/file size report a byte cost — never a description of what the
editor's UI actually shows or does. `docs/research/probes/watchface-config/`'s
own "What it deliberately does NOT settle" section is explicit about the same
boundary.

**The Data axis shipped as `config: slots:` + `type: data`**
(`docs/guide/configuration.md` "Configuration → The Data axis";
`docs/research/09-data-library-and-config-axes.md`,
`docs/research/probes/config-axes/`). What the research settled, and what is
still true of the shipped feature:

* **The Data axis can never hold author-defined content.** `<complication>`'s
  children are `Complications.COMPLICATION_TYPE_*` values or `allowAny`, per
  `resources.xsd`. Author-defined selectable content rides **Styles** instead
  (a scheme's roles are exactly this, spent on a colour scheme
  rather than arbitrary content), whose `styleId` Garmin gives no meaning to
  -- and which is a *single* number, so several independent author-defined
  axes multiply into one flat list.
* **There is no way to ask which saved configuration is active.**
  `getSettings(null)` returns the active `Settings`, which carries no id, and
  `Id` exposes only `equals`. So the four axes are per-configuration while
  anything the face persists itself (`Application.Storage`, properties) is
  global across all four of the wearer's saved faces.
* **`getComplicationDrawable` -- the editor's animated highlight -- is now
  built**: a generated `<Face>SlotDrawable` per face delegates straight back
  to the view's own per-slot draw method, so there is exactly one
  implementation of what a slot looks like, and the view hides the slot the
  editor is currently animating (a private `_pulsing` field, checked at the
  top of every `data` element's draw method) — the SDK sample's own
  comment on this exact hazard ("This prevents the complication from being
  drawn on the watch face while it is pulsing") is what makes this mandatory,
  not optional. The drawable reaches that same draw method through the
  view's `drawSlot`, which lifts `_pulsing` for its own call, and the
  delegate clears `_pulsing` once an edit's `:type` is not a complication
  (null is the end of editing) — the SDK sample's `setVisible` dance and
  `_editingComplication` reset. Traced on a fenix8solar47mm, each move in
  the Data step asks for the drawable twice, draws it once and redraws the
  face once, the editor does not redraw the face while a step is held, and
  the move past the last slot to "Done" fires no callback, only a redraw.
  So `onUpdate` lifts the skip at the editor's second redraw after a
  drawable request (`_pulseFresh`), deciding before it draws, and the edit
  ticker's own redraws (below) are not counted. **A face the editor
  started ticks once a second while awake** (`startEditTicks`), so its
  second hand and seconds keep the active frame's rate instead of standing
  still between the wearer's moves: a `Timer.Timer` that only asks for a
  redraw, started in `onShow` and `onExitSleep`, stopped in `onHide` and
  `onEnterSleep`, because `Timer.start` "will cause an app crash if called
  from a watch face app while in low power mode"
  (`$CIQ_SDK/doc/Toybox/Timer/Timer.html`). The editor's own power mode
  is undocumented. The frozen second hand was still drawn, and an awake-only
  second hand is hidden once `onEnterSleep` runs, so the face had not been
  told it was asleep. **It does not work yet, seen on a fēnix 8
  (2026-10-18):** while a slot, or one of its choices, is pulsing, the
  second hand still stands still. Whether the ticker never starts, is
  stopped (`onHide`), or ticks while the editor ignores the redraws it asks
  for is not yet known; `wfb build --trace` logs each of those
  (`docs/guide/preview-and-cli.md`, "Tracing"). Also unverified: that a
  redraw coinciding with a tick cannot hold the skip (the "Done" redraw
  arriving between a tick and its `onUpdate` would keep the slot hidden
  until the editor's next move). Measured on
  `examples/features/slots/face.yaml` and `examples/features/config/face.yaml`,
  `fenix8solar47mm`: +90 B data and about +250 B code each. Without these, the selected slot was drawn
  by nobody: seen on a fenix8solar47mm, it vanished while selected, showed
  no preview while scrolling its choices, and stayed hidden until another
  slot was selected. Measured on `examples/features/slots/face.yaml` at a fixed path,
  `fenix8solar47mm`: the editor machinery alone (no `on_hold:`) costs +161 B
  data / +693 B code over the same design without it; `on_hold: auto` on one
  slot adds a further +9 B data / +90 B code on top of that. The editor
  clips the drawable to the box it is handed, so that box is not the lints'
  estimate (which leaves out label and unit, and cut "STEPS 5068" to
  "TEPS 506" on a fenix8solar47mm) but a per-device `_HIGHLIGHT` box
  spanning every screen column the pair can reach from its anchor;
  `onTap` still hit-tests the estimate. Entering the editor's Data list
  starts the face afresh and draws the preselected slot's drawable before
  `onLayout` runs (seen on a fenix8solar47mm: no icon, its font not yet
  loaded), so `drawableFor` first runs `loadResources` -- the fonts and
  first config read `onLayout` also calls -- when it has not run yet.
  **Seen on a fenix8solar47mm:** the
  highlight animates over the selected slot and previews each choice as the
  wearer scrolls, and with the wider box the reading shows in full. **While
  a slot is selected the editor dims the whole screen**, static and
  per-frame content alike: on MIP, `#555555` goes black, so a dark-grey
  card behind a slot (showcase's registers) disappears until editing ends,
  and 1px detail thins out. Platform behaviour; nothing is cleared. A
  static shape that must stay visible while editing needs a brighter colour.
  Not yet seen: whether `onTap`'s hit regions read correctly on the
  touchscreen. It
  compiles warning-free on every target, including `fr955`, which has no
  native editor and never calls any of it.
* **A slot's icon is chosen on-device from the wearer's picked *type***
  (`Complications.Id.getType()`), except a weather type's, which follows
  a condition (the weather icon rule's generated `IconGlyphs.weatherIcon`,
  the mapping `icon: {for: weather.condition}` uses): the weather and forecast types their own
  pulled condition, `current_temperature` the current one and
  `high_low_temperature` today's forecast one, read beside the reading
  (`Weather.getCurrentConditions()`, `getDailyForecast()[0]`). With no
  condition it falls back to the type's own catalogue icon. Any other
  type whose `complication.<type>` source has an icon rule (`rules` in
  `ts/src/data/icons.json`) follows that rule: `battery` and `solar_input`
  fill with the pulled 0-100 reading, a step per equal band
  (`IconGlyphs.<rule>Icon`, generated), and `notification_count` empties
  at zero; each is its plain icon without a reading. The alarm,
  do-not-disturb, phone and moon rules follow `device.*` and `astro.*`
  sources, which no complication type carries, so they reach `icon:
  {for:}` only, never a slot. Every native type has a catalogue icon
  (`COMPLICATION_ICON` in `ts/src/icons.ts` covers all 42), an
  author can override any choice's icon per-design (`choices:`'s
  mapping form `{type:, icon:}`, with a name, `{codepoint: "U+XXXX"}` or `none`),
  give a type that follows a reading its own glyph per state (`icons:`) and
  what it draws without one (`absent:`), and
  `icon: {position:, gap:, color:}` place, space and colour it --
  `docs/guide/configuration.md`'s "The Data axis" has the full account.
* **A slot's reading is formatted per complication type**
  (`READING` in `ts/src/complications.ts`, the generated `SlotText.mc`), following
  the watch's own units and clock. Each rule rests on the SDK's documented
  unit (`doc/Toybox/Complications.html`), on the raw values a fenix 8
  solar reported in the simulator (2026-09-28), and on every raw value a
  real fr955 reported (2026-10-01, `docs/research/24-complication-full-scale.md`
  §2.4). The rules themselves are not yet seen drawing on a watch. On the
  fr955: the training status is English capitals (`PRODUCTIVE`; the
  short-form lookup ignores case, and a localised status draws as
  reported, even under `short: true`); no calendar event today reads as
  null, drawn as absent; VO2 max bike read 0 beside a run VO2 max of 49,
  consistent with 0 meaning "nothing recorded" (drawn as absent); the
  high/low temperature is `H 19 / L 13`, as documented; and a native
  type's `unit` is not dependable (Body Battery, sunrise and sunset carry
  one in the simulator and none on the watch), so each rule takes its
  unit from the type; the device's own is read only to keep a count's
  `"K"`, and as the suffix for an app's complication.
  Still unverified: that a real watch, like the simulator, hands steps
  past 10,000 over as a Float in thousands with the unit `"K"` (the fr955
  run had 150 steps). Either way a whole-number `complication.*`
  binding reads the full count (`WfbComplications.count` multiplies a
  `"K"` value back, rounding: truncating would read one low for 1,384
  counts from 10,000 to 199,999, research 24 §5), and a slot draws any
  count from 10,000 up as thousands with one decimal (`10.0K`), the tenth
  cut rather than rounded (`WfbReading.thousands`), so 7,960 steps under
  `short:` is `7.9K`, not a goal of 8,000 met.
  **Measured** (`--build-stats`, fenix8solar47mm): `examples/features/
  complications/` 2,700 B → 2,861 B and `examples/features/slots/`
  16,436 B → 16,631 B for the helper and the one-decimal rule. The weather
  condition names are this compiler's English, since the platform names
  none; the date, weekday and event strings are the device's own.
  **Measured** (`--build-stats`, fenix8solar47mm): the rules cost what the
  slots can show, so `choices: any` carries all of them --
  `examples/features/slots/face.yaml` grew from 6,559 B to 13,505 B, of
  which about 2.9 KB is the weather icon following the condition (the
  condition-to-icon table and 29 more icon glyphs); showcase grew from
  23,041 B to 27,207 B. The condition names are packed into one string
  per variant (the generated `ConditionText` module, which a
  `{weather.condition:name}` placeholder shares), 1,246 B smaller than a
  54-way `switch`.
* **A complication carries no scale of its own, so a slot gauge's comes
  from a table.** `Complication.ranges` (API 4.2.0) is documented as an
  ordered set of values breaking a reading into ranges, but every native
  type leaves it null: all 40 an fr955 offered and all 41 the simulator
  offered, with steps, floors and intensity minutes past their goals
  (`docs/research/24-complication-full-scale.md` §2.4). A gauge with
  `slot:` therefore scales by `SCALE` in `ts/src/complications.ts`, every figure
  with its source: the SDK's "0 to 100" for battery, pulse ox, solar input
  and sleep score; Garmin's manuals' "from 0 to 100" for Body Battery and
  stress; the device's own goal fields (`stepGoal`, `floorsClimbedGoal`,
  `activeMinutesWeekGoal`, `pushGoal` -- `pushGoal` is missing on all
  three verification devices, so every goal read is `has`-guarded);
  `UserProfile.getHeartRateZones` for heart rate; and, for VO2 max, the
  Cooper Institute table in Garmin's fēnix 8 manual (research 24 §7.1).
  That table has no floor or ceiling, so **the VO2 max scale's ends are
  this compiler's, not Garmin's**: Poor and Superior each extend past
  Fair and Superior by the average width of the three bands between them.
  The wearer's age is this year less `birthYear` (the profile has no birth
  date), so it can read a year high until the birthday, and that
  `birthYear` is a full year is assumed, UNVERIFIED on a watch. Only an
  app's complication is scaled by its own `ranges`, read as first value to
  last, an inference from the documentation's example. Garmin's band
  edges for Body Battery, stress and sleep score are recorded in the table
  and drawn by nothing yet (§2). **Measured** (`--build-stats`,
  fenix8solar47mm): one arc gauge on `examples/features/slots/`' `top`
  slot (steps, heart rate, calories) is 16,631 B → 18,104 B.
  `max: auto` on a bare `value: complication.<type>` uses the same
  table, with the type known at build time. The
  heart-rate and VO2 max reads live in their own barrel module
  (`WfbProfileScale`): `monkeyc` refuses any `Toybox.UserProfile`
  reference without the `UserProfile` permission, so a face whose slot
  gauges cannot show either ships none of it and declares no permission.
* **The native editor treats a slot as every element drawing it.** Its
  tap target and highlight are the union of their boxes
  (`CONFIG_DATA_<SLOT>_BOX`/`_HIGHLIGHT` in `Layout`), and where two
  slots' boxes overlap a tap selects the smallest box holding it -- a
  ring round the face would otherwise make any slot inside it
  unselectable. The union is a rectangle: a tap in a ring's empty middle,
  outside every smaller slot, still selects the ring's slot. Seen on a
  watch for a single `data` element per slot only; a slot drawn by a
  gauge and a reading, and the overlap rule, are UNVERIFIED on a watch.
  **Measured** (`--build-stats`, fenix8solar47mm):
  `examples/features/slots/` 16,631 B → 16,733 B for the per-slot draw
  methods and the overlap rule.
* **`choices: any` + `icon: {size:}` is accepted.** A Connect IQ-app
  complication picked there draws no icon.
* **monkeyc 9.2.0 crashes on two different string literals with the same
  Java hash code** (`docs/lore/toolchain.md`). The compiler rewrites a
  colliding `IconGlyphs` glyph to `Number.toChar` at runtime, and reports
  any other collision as a `string-label` build error. The known remaining
  case is two static `icon` elements whose glyphs collide (for example
  `distance` and `temperature`); change one of them. **Unverified on a
  device:** that a `toChar`-built supplementary-plane glyph draws
  correctly.
* **A slot's geometry lints are sized from its value alone, never `label:`/
  `unit:`.** Both are localised device strings with no documented upper
  bound; padding for them was tried and produced a spurious `off-screen`
  warning on an ordinary slot (confirmed directly), which is worse than the
  gap it would have closed. `docs/guide/configuration.md`'s "What this compiler cannot
  tell you" records this the same way this file does.
* **A `text` reading a string source (`date.month`, `date.day_of_week`, a
  string complication) is sized by a five-digit estimate.** Its text is
  localised by the firmware with no published upper bound, so its box is
  approximate and a baked font holds every letter, digit and the space for
  it. A `?:` over string literals is exact: the box is its widest literal in
  the element's font, and the font holds every literal's characters.
* **Nothing checks a string's letters against a `FONT_NUMBER_*` face.** The
  SDK documents those four as "number only" fonts
  (`Toybox/Graphics.html`), but neither the device files nor the reference
  list a system font's character set, so a letter drawn in one passes every
  lint and the watch draws whatever its font lacks as it chooses.

### A live watch face receives exactly one gesture: touch and hold

Not one gesture *per device* — one gesture, full stop. `WatchFaceDelegate`
declares no swipe, the physical keys belong to the system on the watch-face
screen, and `WatchUi.configureTouchEvents` is documented "only allowed for
Watch Apps and Audio Content Providers". `WatchFaceDelegate.onTap` does exist
on the fēnix 8 targets, but the SDK documents it **"Only available in WatchFace
config mode"**: it is how the on-device editor learns which complication slot
the user picked, and it never fires on a face that is merely being looked at.

So `onPress` is the whole input surface, `ClickEvent.getCoordinates()` is the
only way to give one hold more than one meaning, and anything modelled on a
stock Garmin face's tap behaviour is modelled on native firmware this API does
not expose. `docs/research/07-carousel-interaction.md` §1 has the evidence.

### Animation exists, but only while the watch is awake

`WatchUi.animate()` **crashes the app** if called "from watch face while in low
power mode", and a watch face has access to timers and animations only during
the roughly ten seconds of high power mode that follow a gesture or a return
from another app (`doc/Toybox/WatchUi/WatchFace.html`). Since a touch is itself
one of the things that keeps the face awake, an animation driven by user input
is workable — but it must be guarded on the sleep state and degrade to an
instant change, never assumed.

### API level does not determine availability

`fr955` runs API **5.2.0**, above `onTap`'s documented "since" of **5.1.0**, and
still does not have `WatchFaceDelegate.onTap`. Availability is resolved against
each device's own `<id>.api.debug.xml`, never against `minApiLevel`. (`fr955`
*does* have `InputDelegate.onTap`, which is a different symbol — a bare grep is
not enough.)

### A missing permission fails silently

The API returns null and the element never appears, with no diagnostic anywhere.
This tool derives the permission set from the bindings so the failure cannot
happen; it is listed here because it is the single most surprising thing about
the platform.

### `onSettingsChanged` does not fire for on-watch edits

It fires only for Garmin Connect pushes. Any cached property must be invalidated
explicitly or an on-watch change silently does not take effect. The generated
`config:` settings menu does this: a picked option writes its property and
then runs the view's `applyStoredConfig` itself.

### Garmin Connect edits a Store install's settings, never a sideload's

Garmin Connect edits an app's settings only for a Connect IQ Store install,
private beta included (SDK `Core_Topics/Properties_and_App_Settings.html`).
A sideloaded face never sees phone settings, so `wfb build` generates none
and says nothing about them. `wfb export` ships `settings.xml` for the
`config:` axes on each exported watch that uses the settings menu (those
with `AppBase.getSettingsView` and no native editor, fr955 among them), and
prints a `phone settings:` line. Phone settings beside the native editor are
deliberately not built: a fēnix 8 keeps Garmin's editor as its one editing
surface, so no precedence between a phone push and `WatchFaceConfig` has to
be invented, and a watch with neither (`fenix5`/`fenix5x`) keeps the
defaults. There is no `.SET` writer: the file format is undocumented.

On a watch without the native editor, a sideload edits `config:` in the
generated on-watch menu, opened from the Watch Face menu
(`AppBase.getSettingsView`), which `fenix5`/`fenix5x` lack. **The mechanism
was seen working on `fr955`** by the user (2026-09-27, with the since-removed
`settings:` block): the menu opens and a change applies. **Not verified on a
watch:** the `config:` menu and its lists of options, which memory limit the
menu runs under, and everything phone-side: that Garmin Connect lists the
axes, that a change applies without a restart, that the menu and the phone
agree afterwards, and that a fēnix 8 shows no phone settings. Those need a
Store beta on a watch and a phone.

---

## 2. Not implemented yet

In scope and not built. Each row says what stands in the way or where it is
specified; a key that is not built is a friendly build or schema error, never
silently ignored. What was considered and turned down is under "Declined"
below, and what is built but not yet seen on a watch is §4.

The dashboard face (`examples/other/dashboard/`, in the `examples/other`
submodule) reproduces the reference face in
`garmin-watchface-protomolecule` (the "can the schema express Dashboard?"
question ADR 0004 poses). What it cannot have is a platform limit, not
missing work: history graphs of Body Battery, stress, pressure or elevation
are `Toybox.SensorHistory`-backed, which a watch face may not use (§1,
"`SensorHistory` is closed to a watch face...").

| Missing | What stands in the way |
|---|---|
| `image` elements | ADR 0004 |
| The `raw` escape hatch to hand-written Monkey C | ADR 0007 |
| `overrides:` of fonts, data, a `pattern`'s or `hands` set's part colours, a `visible:` condition (only `true`/`false`), the `colors:`/`touch:`/`api:` selectors, and an `align:` override on `text`, `icon` or `data` | ADR 0004 §4. Geometry (`at:`, `size:`, `radius:`, `align:`), `color:`/`track_color:` and `visible:` are built, by device id, `shape:` and `display:`; the others are a schema error. A glyph kind's alignment is its `drawText` justification, one flag in the view every target shares, so overriding it is a build error. A colour override's readings are read on every target: a nullable colour another target picks can hide the element where it is not drawn in |
| Colouring or segmenting a slot gauge by its picked metric's own bands (heart-rate zones, Body Battery and stress levels, sleep-score and VO2 max ratings) | the band edges are in `SCALE` in `ts/src/complications.ts`; drawing them needs band geometry computed on the watch each frame, where `bands:` today are build-time constants |
| Choosing a slot graph's span or bounds per pick (`range:`, `min:`, `max:` beside `slot:`), and graphing a pick with no plottable series (Body Battery, stress, pulse ox, altitude, pressure, solar) | each pick's span and bounds are fixed in `SLOT_SERIES` in `ts/src/series.ts` ([Graphs on a slot](guide/progress-and-graphs.md#graphs-on-a-slot)); the missing histories are `Toybox.SensorHistory`'s, closed to a watch face, or do not exist (above) |
| `wfb install`; exporting from `wfb studio`; uploading to the Connect IQ Store | not built; a sideload is copied by hand ([getting started](guide/getting-started.md)), and `wfb export`'s `.iq` is uploaded by hand on Garmin's developer dashboard, which also asks for the version ([Exporting for the Store](guide/preview-and-cli.md#exporting-for-the-connect-iq-store)) |
| In `wfb studio`: putting the `.prg` on the watch, running in a browser on another computer, and sharing faces between browsers | the `.prg` is copied to the watch by hand; the editor listens on this computer only unless `--host` says otherwise, and then warns; each browser keeps its own faces, moved by download and upload (`docs/guide/studio.md`, "What it does not do") |
| In `wfb studio`: a text's inline `font:` (`docs/guide/fonts.md`, "A text's own font") | Properties writes one (**own font…**) and edits its file and size, and its size handle resizes it, but the Face tab's Fonts section lists `resources: fonts:` only, and a download does not bundle an inline font's `source:` file |
| In `wfb studio`: a scheme's `base:` and a layout's `label:` (`docs/guide/colors.md`, "Colour schemes"; `docs/guide/styles-and-layouts.md`) | the Face tab sets a scheme's base and a layout's label, and shows the roles a scheme inherits, but the scheme operations read each scheme's own `colors:` only, so copying a derived scheme (+ Scheme, "like") is refused for its missing roles, and renaming its base leaves `base:` behind |
| In `wfb studio`: a condition the rows cannot hold (`docs/guide/studio.md`, "A value that follows data: rows") | a row is one comparison of one source with a literal, so a condition joining several with `and`, a `?:` whose branch is computed, or a colour computed by an expression is edited as its expression, in a text box |
| Catalogue generation from the SDK | ADR 0005 §1; the catalogue is hand-written |
| An SDK check outside `wfb build` (`validate`, `preview`) | `wfb build` warns when the device reference came from another SDK than the one it compiles with, and records both in `build-info.json`; `wfb doctor` reports the mismatch too. `validate` and `preview` compile nothing, so they do not check |
| ADR 0008's check 2, **unsupported API for a targeted device**: a source-level extra function dependency | modules, fields and complication types are checked per device (`api-gated`, §3 below); `catalog.Source.requires`, the hook for a source whose read needs a function beyond its reader's, is honoured by `sourceUnavailable` in `ts/src/availability.ts` but set on no source, because none needs it today |
| CI with real devices | CI runs on every pull request and push to `main` and `release` with no Garmin file: the type check and the fast suite's files that need no real device, on the fixture device `wfbtest` (`.github/workflows/check.yml`, `docs/development.md`), and a smoke test of the Docker image that generates and previews a face on `wfbtest` but compiles nothing (`tools/image-smoke-test.sh`). The files that name a real device, the browser suite and the slow suite (`npm run test:slow`) run only by hand, where the owner's device files are installed |
| `seconds: always` (a second hand while asleep) | needs a full-frame buffer repainted every minute plus a per-second `onPartialUpdate` clip around the hand's own bounding box, a different buffer architecture from `static:`'s paint-once one |
| Data-driven hand colours | a hand has no `absent:` to fall back through if the bound reading were absent |
| 24-hour (GMT) hands; a minute hand that creeps with the seconds | not built |
| Text on more than one line | a line break, tab or other control character in drawn text (`text:`, an `absent:` placeholder, a pattern's text part) is a build error on its line: a text is measured and previewed as one line. Each line is its own element |
| A pattern `text` part whose placeholder reads data (a data source or a colour) | every copy's string must be known at build time for the font's glyph subset and the pattern's extent, and a reading would need `absent:`. Text parts reading only `copy` are built |
| Per-copy variation other than `skip:`/`skip_every:`, colour and visibility | a longer or differently-shaped copy is a second pattern element today |
| A true typographic-baseline value for `align:` (glyph ascent, so a descender like the tail of a "g"/"y" hangs below it) | `bottom` is the line box's bottom (ascent + descent); a real baseline needs a new value |
| `aod: {text: ...}` on a `text` element with several placeholders | an AOD restyle would pair each placeholder with its own; the text draws its awake template in the always-on frame (`docs/guide/text.md`) |
| A `pattern`'s own `aod: {font: ...}` override, and a `data` element's | the other AOD overrides are built (`color`, `track_color`, icon `color`, `thickness`, `bar_width`, `filled`, `text`, and a `text` element's `font:`); these two are refused, whether written on the element or inherited from a group (`aodRefusal` in `ts/src/ir/builder/aod.ts`) |
| An `aod: {font: ...}` override naming a `face:` (vector) font, with a `fallback:` or not | the vector-font path has no AOD-aware second face and size constant yet |
| `outline:` on a `data` or `graph` element, or on a `segments`/`scale` gauge | a `data` and a `graph` have no ring op (and so cannot sit in an outlined group either), and a ticked gauge's cells would need their own; refused on the element and on an outlined group containing it |
| `outline:` on a pattern whose `type: text` part has its own `outline:` | the part's ring inside the pattern's would be a stamp inside a stamp, N x M draws per copy |
| `aod: {outline: ...}` on anything but `text` | every other kind's awake ring carries over into the AOD frame, dimmed like every AOD colour, but cannot be replaced there |
| A group `outline.color` that reads data | the group's ring is drawn from the frame methods, which read only what the members bind |

**Reserved by format 2**: the vocabulary is fixed now, and
writing any of these is a friendly "not implemented" error naming what it
will be, never an unknown key. Each needs its own plan before it is built.

| Reserved | What it will be |
|---|---|
| `resources: {components:}`, and `use:`/`with:` on an element | reusable element groups with parameters, `$name` standing for a whole value |
| `effects:` on an element (`effects: {shadow: {color:, dx:, dy:}}`) | drop shadows, replacing duplicated shadow elements |
| `outline:` on a single hand, pattern or needle part (other than a pattern's `type: text` part) | a ring round one part; the element-level `outline:` already rings each hand, copy or needle whole (`docs/guide/outlines.md`) |
| `parts:`, `arrange:`, `requires:`, `fallback:` on `type: data` | a data widget built from an icon, value, label, graph or gauge |
| An advisory `static-candidate` lint | not a format change; may be built at any time |

### Declined

Considered and turned down, each for a reason that still holds. Each is a
friendly error where an author could write it.

| Declined | Why, and what to write instead |
|---|---|
| `layouts:` form B (membership written on each element, not the container form) | declined by the user |
| A `data` element, or a gauge, graph or icon with `slot:`, inside a `layouts:` body | the Data axis is face-wide, so a slot stays in the shared top-level `elements:` |
| `on_hold: auto` on a gauge with `slot:` | the slot's `type: data` element carries it |
| `units:` on an expression or a `data` element, and `units:` or `absent: {value:}` beside several placeholders | a conversion needs the unit its value is in, which only one bare source states. A slot's reading already follows the watch's own metric/statute settings (`docs/guide/configuration.md`, "The Data axis") |
| Ticks drawn by a `style: scale` gauge itself | a radial `pattern` sharing the scale's `start_angle`/`sweep` draws them, rather than a second tick mechanism |
| `on_hold:` and `sleep_update: true` on a `pattern` | hold a `group` around it; a fixed pattern gains nothing from `onPartialUpdate` |
| Rounded-rectangle (`corner_radius:`) or `ellipse` parts in a linear pattern, and an `arc` part off the pattern's centre | patterns keep one part vocabulary for both arrangements |
| Aligning a linear `pattern`'s drawn-ink box | its `at:` is the pivot every copy steps from (and refuses `align:`); a second meaning, the row's own box, would make `at:` mean two things |
| Pixel shifting in the AOD frame (`aod: jitter:`) | `defaults: {aod: {mask: ...}}`, a moving 2×2 pixel mask on by default, protects the panel without moving the design (`docs/research/15-aod-pixel-masks.md` §7) |
| The alpha route for `aod: dim:` (`Dc.setStroke`'s `0xAARRGGBB`, blending toward black) | nothing renders through it, so the burn-in lint could not measure it; `dim:` is channel arithmetic instead, at build time or on the device (`dimChannel` in `ts/src/palette.ts`, `WfbColor.dim`) |
| Per-layout fonts, and a per-layout `onPartialUpdate` clip | every layout's fonts load in `onLayout` (measured, not a problem); the sleep clip unions `sleep_update: true` elements across every layout, conservatively (`clipFor` in `ts/src/layout.ts`) |
| Stripping an unreachable layout's code on fr955 (`excludeAnnotations`) | needs a probe, and is worth one only if fr955 runs short of memory |

## 3. What the linter does not check

The linter is this project's main claim to being better than hand-writing, so its
edges matter more than its coverage.

### Checks that are exact

Data-source spelling; palette legality; anti-aliasing legality on a 64-colour
panel (`antialias-dither` -- the same channel-quantization fact `palette-dither`
checks, reached from the other direction); geometry against the framebuffer and
the visible area (round and rectangle only); glyph coverage of a subsetted
font; contrast arithmetic; a relative length resolving below 1 px with
`min_1px:` off (`sub-pixel-length` -- resolved device geometry, not an
estimate, same as the safe-area/overlap checks); an arc whose start or sweep
is off a whole degree (`whole-degree` -- the angles the generated code passes
to `WfbArc.drawSpan`, every copy of a pattern and every cell of a gauge;
`Dc.drawArc` truncates every argument, per its own note in SDK 9.2.0's
`bin/api.debug.xml`); glyph coverage of the device-resident face a `face:`
font resolves to on each device (`face-glyph` -- the face file's own
character map, read from Garmin's font files; with none installed it is not
checked at all, since a stand-in's coverage says nothing about the device's,
and text only the watch knows is held to having letters, not to particular
ones).

**Per-device API availability is checked by symbol table, by version
comparison, and by module/field lookup, because the data supports only one
of them in each case.**

*By symbol table, for `on_hold:` and for `config:`.* `check_hold_targets` resolves
`WatchFaceDelegate.onPress` against each target's own `<id>.api.debug.xml` —
the only honest way to answer it, since an API level settles nothing here: the
sibling symbol `onTap` is documented "since 5.1.0" and genuinely absent on
`fr955` at 5.2.0. (`onTap` is deliberately *not* consulted: it is documented
"Only available in WatchFace config mode" and never fires on a live face, so
checking for it would report a capability the author can never reach — see
`docs/research/07-carousel-interaction.md` §1.) `check_config_support` resolves
`WatchFaceConfig.getSettings` the same way, for the same reason: `fr955`
reports ConnectIQ 5.2.0, above the editor's own documented 5.1.0, and still
has no editor at all. Before warning, it resolves `AppBase.getSettingsView`
the same way: a device with it gets the `config:` settings menu, so only
`fenix5`/`fenix5x`, which lack both, get `config-unsupported`.

*By the symbol table, for complication types too.* `checkComplicationSince`
in `ts/src/lint.ts` asks `hasComplicationType` in `ts/src/availability.ts`,
which reads the type's constant out of the device's own `api.debug.xml`: a
`COMPLICATION_TYPE_*` constant is a bare `<entry field="true" symbol="...">`
there (no owning class, but the names are unique to `Toybox.Complications`).
The API level does not decide this either: a `choices: any` slot whose list
was built from fr955's level named `COMPLICATION_TYPE_SLEEP_SCORE`, which
fr955's table lacks, and `monkeyc` refused the export. Only a device with no
symbol table falls back to comparing the type's `since`
(`Toybox/Complications.html`) with its `Device.apiLevel`, which estimates
and never decides. The same answer picks each device's slot lists
(`slotTypes` in `ts/src/emit/monkeyc/config_menu.ts`).

*A type left out of a device's lists is still named in the shared code*,
which serves every target, and a device whose table lacks the constant
throws Symbol Not Found when execution reaches a reference to it, even
inside `if (Toybox has :Complications)` (VERIFIED on `fr255` in the user's
simulator, `docs/lore/platform-constraints.md` 6d). So every reference to
such a type (`Guards.gated_types` in `ts/src/availability.ts`) is preceded
by its own `(Complications has :COMPLICATION_TYPE_X)` check, a `switch`
case on one becoming an `if` before the switch, and `generate` refuses a
build whose sources name one outside such a check (a `shared-source`
error). The check is textual over the printed source: it recognises a
`has :<constant>` earlier in the same statement or in an enclosing `if`
condition, and does not reason about negation.

*By module and field, for every catalogue path.* `ts/src/availability.ts`
resolves *any* catalogue path (`value:`/`color:`/etc, not just
`complication.*`) against a target device's own `api.debug.xml` for a missing
`Toybox` **module** (`Device.has_module`) or a missing **field**
(`Device.has_field`, bare-name matched -- exact when the name is absent,
approximate when present, since the symbol table records no owning class;
see that method's own docstring). The generalised lint, `check_api_gated`
(code `api-gated`), reports these
per element per device, folded together with the existing complication-type-
since check so each gap is reported once, at its most fundamental cause (a
missing module subsumes a too-new type; `hold-unsupported` subsumes a
missing module too, when the device also lacks `onPress` -- "the hold never
fires" is true either way). **`config-unsupported` is the one exception,
deliberately not deduped:** a `config: slots:` slot's own declared default is
itself read through `Toybox.Complications`, so on a device that lacks that
module as well as the editor (fenix6, fenix6xpro, fr245 today),
`config-unsupported`'s "keeps its declared default" claim would be false for
that slot -- the default cannot resolve either, so the slot shows its absent
state instead. Both warnings fire there, each naming a genuinely different
fact, and `check_config_support`'s own wording is adjusted per-slot to say
so rather than repeating the (here false) "keeps its default" line.
`manifest.xml`'s `minApiLevel` stays at the
generator's own base floor (`3.1.0`) regardless -- it is one number shared by
every target device in a build, so a per-feature bump would lock out any
device that never touches the feature (`docs/research/probes/api-gating/`). A device missing something a design
binds gets a runtime `has`-guard in the shared generated view instead
(`computeGuards` in `ts/src/availability.ts`, `wfb/emit/monkeyc/`), and the binding
reads as absent there -- but only when the element opts in with
`unsupported: hide`: by default a read the device can never satisfy is a
`source-unsupported` build error naming the device (and `wfb export
--all-devices` leaves it out), so a face never silently loses data on a
watch. The lint is `api-gated` (warning) under `hide`.

**A device whose own ConnectIQ ceiling sits below 3.1.0 is unsupported.**
Every generated manifest declares `minApiLevel="3.1.0"`, so such a device
cannot build at all, regardless of whether the design uses anything that
floor actually needs. `selectDevices` in `ts/src/build.ts` reports this as a
targeted `target` build error naming the device and its own ceiling,
rather than letting it reach `monkeyc` as `Device '<id>' does not support
API Level '3.1.0'`. No installed device is currently below this floor
(`fenix5`/`fenix5x`, ConnectIQ 3.1.6, are this project's lowest installed
ceiling).

**What this still does not cover: a missing *function* symbol.** The
generated code only ever guards a module or a field at runtime -- there is no
guard for an individual function (`Reader.requires`/`Source.requires`'s own
namespace). If `sourceUnavailable` in `ts/src/availability.ts` ever reports a function
gap, `check_api_gated` raises it as a build **error**
(`api-gated-unguardable`), not a warning, because the call would otherwise
run unguarded and crash on that device. No installed device has such a gap
today. `fenix5`/`fenix5x` (ConnectIQ 3.1.6) lack `Toybox.Weather`
outright, but that is a whole-module gap: both weather readers set
`Reader.requires_module = "Weather"`, so every `weather.*` read and every
forecast `graph`'s acquisition sits behind `Toybox has :Weather`: a
`source-unsupported` error there by default, or, under `unsupported: hide`,
absent there with an `api-gated` warning
(`ts/test/availability.test.ts`).

**The bare-field-name approximation is a real, if currently unrealised,
risk.** `Device.has_field` cannot tell two different classes' same-named
fields apart (its docstring's own caveat); every field this project's
catalogue currently binds happens to be unique enough among installed
devices that this has not produced a false positive, but a future catalogue
entry is not guaranteed the same luck.

**Runtime behaviour on a real sub-4.2.0 device is unverified in this
container.** The simulator cannot run here (§4), so "a device without
`Toybox.Complications` silently treats `Toybox has :Complications` as
`false` and does not crash merely importing the module or referencing its
type in an annotation" is the SDK docs' documented idiom, not an observed
fact on real hardware -- confirm in the host simulator (or on a real
`fenix6`/`fr245`) before relying on it for a face that must work there.

### Checks that are explicitly weaker, and say so in their own output

| Check | What it actually knows |
|---|---|
| **Memory** | *Measured*, not estimated — but the figure is the **static foreground** total from `monkeyc --build-stats`. Resources loaded at runtime (fonts, bitmaps) add to it and are **not** measured. A face near the limit needs checking on device. |
| **Partial-update power budget** | **A heuristic, and now the only guard.** Garmin does not publish the numeric budget; the docs say only "strict limits". The check flags relative cost — clip area and operation count — and is labelled a heuristic until measured empirically against `onPowerBudgetExceeded`. Until the refresh-tier deletion (§2 above) this was backed by a hard, unsuppressible compile error barring `weather.*`/`complication.*` from `low_power`; that error is gone, so this suppressible heuristic is now the *entire* build-time defence against overrunning a budget whose overrun is **permanent**. Treat a warning here on a `sleep_update: true` element more seriously than its "heuristic" label alone would suggest. |
| **Text overflow** | Exact for a baked custom font (real glyph advances from the TrueType source), a `face:` font's `fallback:` sheet included on a device that draws it. A system font (`FONT_TINY` and so on) is measured with the device's own font file when `vendor/fonts/` holds Garmin's fonts: a `.ttf` scaled to the device's published metrics (`ts/src/fonts/fallback.ts`), or on the fenix 6/7 family, fr245 and fr255 a decoded `.cft` bitmap font, exact to the pixel (`ts/src/fonts/cft.ts`). Without them it is **an estimate** against a pinned free stand-in (`exact`/`family`/`substitute` match, `docs/research/10-system-fonts.md`), then Pillow's default face, then a flat 0.55 em/character. Every system-font width is labelled `(estimated)` in the generated code regardless. UNVERIFIED for `.cft` devices (`docs/research/10-system-fonts.md` §10.6–10.7): whether `getFontHeight` reports the file's `height` or `height − 1`, whether the simulator quantises the antialias blend to the 64-colour palette, and which glyph an unmapped character draws (glyph 0 is assumed). **A device the SDK's scraped reference has no page for at all** (the fenix 9 family) gets a `size_px` *derived* from a located real `.ttf`/`.otf`'s own `head`/`hhea` tables (`Device.systemFonts` in `ts/src/devices/device.ts`'s third source, `docs/research/10-system-fonts.md` §3.1) for the 9 standard `FONT_*` symbols, but only when the user's own licensed Garmin fonts are installed and locatable -- otherwise it stays "not checked", same as before. A `.cft` symbol on such a device, and its palette-size check (also scrape-only, `display_colors` below), stay unavailable either way: there is no verified height model for a bitmap font (§10.6). |
| **Contrast** | The arithmetic is exact WCAG; the 3.0 threshold is a judgement call, which is why it is a warning and is suppressible. |
| **`graphics-pool`** | The pool size is exact (`graphicsResourcePoolSize`, straight from the device file) and so is the pixel count. **Bytes per pixel is not.** The SDK publishes no figure for a `BufferedBitmap`, so this uses the display's own `bitsPerPixel` as a proxy and ignores per-surface overhead; the check labels itself an estimate. It also does not account for the fonts and bitmaps the face loads at runtime, which share the same pool -- so the *fraction* it reports is a floor, not a total. |
| **`aod-burn-in`** (research 11 §6 D, ADR 0008 check 8) | *Measured*, not estimated, for the one rendered frame it actually scores -- the same renderer `wfb preview --aod` uses (`render` in `ts/src/preview.ts`), at device resolution, with the round bezel excluded from the denominator on a round screen. Two things keep it from being exact overall: (1) it renders only a **worst-case sample** -- two clock times (`10:08`, `20:08`) with full battery, `SAMPLE` in `ts/src/preview.ts`'s other defaults unchanged, not an exhaustive scan of every minute and data value the simulator's own Screen Heat Map would cover (research 11 §1.5, unreachable in this container); (2) the **luminance formula is this compiler's own choice** (`Color.relative_luminance`, WCAG/Rec. 709 over sRGB-decoded channels), since Garmin's own integral is unpublished (research 11 §5). It checks both AMOLED generations' 10% rules (lit-pixel share and luminance share) at once, since the device files do not say which generation a target is. **With the pixel mask on (the default), the reported figures are the masked frame's, taken as the worst of the 4 mask phases at each sampled time** (`examples/features/aod/face.yaml`: 4.0% lit / 0.3% luminance unmasked, 1.0% lit / 0.1% luminance masked), and the 3-minute static-pixel rule -- a property of a *sequence* of frames that a single rendered frame otherwise can't see -- **now holds by construction**, since no pixel the mask allows through is ever lit two minutes running. `defaults: {aod: {mask: false}}` turns both back into exactly what they were before the mask existed: the unmasked figures, and the old caveat that this check cannot see the 3-minute rule at all (`wfb preview --heatmap` approximates that sequence question separately, above). |

**AOD, more broadly, has no real AMOLED hardware behind any of it.** Every
AOD claim in this project -- the lint above, `dim:`, the pixel mask, and the
`getDisplayMode` ladder that decides when the sleep
frame draws at all -- is checked against a host-side render or a real
`monkeyc` compile, never against a real panel or the simulator's own Screen
Heat Map (no simulator in this container, root `CLAUDE.md` §3). Things stay
open specifically because of that: whether `onEnterSleep`/`onExitSleep`
and a `DISPLAY_MODE_LOW_POWER`/`_HIGH_POWER` transition ever land at
different moments on a real device (research 11 §5 -- the `DISPLAY_MODE_OFF` check narrows the window
*inside* it; it does not verify the
window's own edges), whether `System.getDisplayMode`/`DISPLAY_MODE_*`
genuinely move together on every AMOLED device the way they do on the two
installed here (research 11 §2's table is two devices, not Garmin's whole
fleet), and, with the pixel mask: whether ~454
`Dc.fillRectangle` calls a minute fit inside the AOD update's unpublished
watchdog budget, the real per-frame cost of drawing them, and whether the
once-a-minute moving grain is visible on the panel as texture, crawl or
moiré against its subpixel layout. **None of the mask has run on a watch or
in the host simulator's Screen Heat Map** -- the user checks all of these
(`docs/research/15-aod-pixel-masks.md` §7, §8). See research 11 §5 for the
complete, current list of the rest.

### Suppression, and what it can reach

`lint: {allow: [<code>], reason: "..."}` on an element silences a suppressible
check for that element. Four of the suppressible codes are not element-scoped
diagnostics at all, so their suppression is scoped to the elements that *cause*
them rather than to an arbitrary one:

* **`palette-dither`** is about a `palette:` entry, and `palette:` is a flat
  mapping with nowhere to hang a `lint:` block. The allow is honoured on any
  element that draws exactly that `color.<name>` -- as its `color:`,
  `track_color:` or `icon: {color:}`, a text's `outline: {color: ...}`, or an
  `aod:` override's colour, its `outline:` ring's included (a hand's or pattern's folded part colours count
  too) -- the match is on the author's own expression text, so an element that merely
  *mentions* the entry inside a larger conditional does not count. When no
  element references the entry that way, the warning says so instead of printing
  instructions that would not work.
* **`partial-update-budget`** is about the whole face's clip rectangle, so the
  allow is honoured on any element with `sleep_update: true` -- the elements that
  the clip is computed from and that pay its cost.
* **`graphics-pool`** is about the one buffer the whole face shares, so the
  allow is honoured on any element inside a `static:` block -- there is no
  per-element figure to acknowledge separately.
* **`antialias-dither`** is about the whole device's panel, not one element's
  colour, so the allow is honoured on the first element (in draw order) whose
  `antialias:` resolves to `true` on that device.
* **`config-unsupported`** is about the whole `config:` block, which -- like
  `palette:` -- is a flat mapping with nowhere of its own to hang a `lint:`
  block. It is one combined warning per device regardless of what each axis
  actually does there -- keep a compiled-in default (colours, and a slot on
  a device that still has `Toybox.Complications`) or show as absent (a slot
  with `unsupported: hide` on a device that also lacks it, see "Per-device
  API availability" above; without `hide` that is a `slot-unsupported`
  build error instead) --
  so one `allow:` anywhere among the elements it names suppresses it entirely --
  the allow is honoured on any element that draws (the same fields as
  above) exactly a role a colour axis or scheme binds (`color.accent`,
  `color.data`, a scheme role), or a `data` element whose slot is affected,
  the same exact-text match `palette-dither` uses and for the same reason.
  `palette-dither` reached through a scheme role is scoped narrower,
  per-role like every other `palette-dither` case: the allow is honoured
  only on an element naming that specific `color.<role>`.

`dead-element`, `static-overlap`, the two `hold-*` codes and
`sub-pixel-length` are ordinary element-scoped diagnostics, so `lint:` on
the element itself reaches them -- for `static-overlap`, on the element
that ends up on top; for `sub-pixel-length`, on the element even when the
finding is actually about one of its hand/pattern **parts**, since a part
has no `lint:` block of its own to hang an `allow:` on. `text-outline-
interior` is scoped the same way as `static-overlap` -- on the
`outline:`-bearing element itself, never the earlier-drawn element(s) it
may overlap.

A code in `allow:` that this compiler does not emit, or that is deliberately not
suppressible, is now an **error** naming which of the two it is. Before that, both
were ignored without a word, and the author had no way to tell a typo from a
check that refuses suppression on purpose.

### `visible:` is a runtime fact, and the linter reasons about build-time geometry

A hidden element still **occupies its box** for every geometric check: safe
area, off-screen, text overflow, the partial-update clip rectangle, and
`hold-overlap`. Two elements that are `visible:` on mutually exclusive
conditions, deliberately stacked in the same place, both still count toward
the clip, and two such hold targets are still reported as overlapping.

`aod-burn-in` is the one exception to "occupies its
box regardless": it is not a static-geometry check at all, but a render, so
an element whose resolved `aod: {visible: ...}` evaluates false at the
sampled worst-case reading genuinely draws nothing and contributes nothing
to the count -- exactly matching what `wfb preview --aod` would show at that
same reading. The limitation this trades in for is the opposite one: a
*different* reading than the one or two this check happens to sample could
make a different element visible instead, and that combination is not
checked (see the `aod-burn-in` row above).

This is a real limitation, not an oversight, and the alternative is worse: the
linter would have to decide whether two conditions can be true at the same time,
which is a satisfiability question over arbitrary expressions on readings whose
values are unknown at build time. Sizing the clip and the safe area for "every
element that *could* draw" is the conservative answer, and conservative is the
right direction for a budget whose overrun is permanent (§1). Suppress the
warning on the element with `lint: {allow: [safe-area], reason: "..."}` (or
`hold-overlap`) where the placement is intended.

The one thing that *is* folded is a condition with no readings in it at all:
`visible:` that reduces to a constant `false` is the suppressible `dead-element`
warning, reported once against the outermost dead element (a group's condition
is conjoined into its subtree, so warning per descendant would repeat one
mistake N times).

### A hold on a static element ignores its `visible:`

A hold reaches a target only while the last frame drew it: the view sets one
bit per hold target as it passes its `visible:` test, clears them at the start
of each `onUpdate`, and the delegate tests the bit. A static subtree is painted
into its buffer outside `onUpdate`, so a hold target that is static, or holds a
static element, is not gated, though a `visible:` there can read no data
anyway. A face may gate at most 32 hold targets, one `Number`'s bits.

### Not checked at all

* **Element overlap.** Two elements may be placed on top of each other with no
  complaint. Building the dashboard face ran into this repeatedly: a
  separator drawn through a row of text validates cleanly, and only the preview
  shows it. A dense design is where this gap is felt.
* **The rendered width of a computed value.** The overflow check knows the digit
  range of a bound *source* and now accounts for a constant scale factor
  (`activity.steps / 1000`), but not for arithmetic in general. A value derived
  by anything more involved is sized from its source's full range, which
  over-estimates.
* **Visual quality.** Nothing judges whether a design is legible or attractive.
* **`raw` element runtime allocation.** The escape hatch does not exist yet; when
  it does, its memory contribution will be compiled and therefore measured, but
  its *runtime* allocation will not be modelled.
* **Safe area on a semi-shaped device without a simulator skin.** Reported as
  "not checked".
* **Whether a device's firmware actually behaves as its files describe.** The
  device files are the best available ground truth, not a guarantee.
* **Device gating for a source is only partly enforced** — ADR 0008's check
  2. Modules, fields and complication types are checked and runtime-guarded
  ("Per-device API availability" above). Two gaps remain:

  * a missing reader *function* symbol (as opposed to a module or a field)
    has no runtime guard, so it is a build error rather than a warning;
  * `catalog.Source.requires` (`Parent.name` function symbols a binding
    needs beyond its reader's call) is set on no source. It is read
    (`sourceUnavailable` in `ts/src/availability.ts`), so an entry added later is
    checked, but nothing needs one today.

  The complication check does **not** go through `Device.has_symbol`, and
  could not: `COMPLICATION_TYPE_*` are constants, absent from
  `api.debug.xml`'s `<functionEntry>` symbols (checked directly, including
  for `COMPLICATION_TYPE_BATTERY`), so a version comparison is the only thing
  the data supports.

  Underneath, a device that lacks a type returns `null` from `valueOf`,
  `subscribe()` swallows both ways a device can decline, and the design
  renders as though the value were simply absent -- the same "absence is
  normal" contract every nullable source has. The check exists so that is a
  decision the author makes knowingly.


## 4. Built, and not yet seen on a watch

The simulator cannot run where this project is developed, and no watch is
attached to it, so some built behaviour has been checked only as far as a
warning-free `monkeyc` build, `--build-stats` and `wfb preview` can check it.

### Screen shapes

A round screen's visible area is the inscribed circle. Every other shape's
is the device's own simulator skin: the `safe-area` lint, the preview crop
and the `aod-burn-in` denominator all read the skin's alpha channel
(research 16 §3). That covers the Instinct's octagon and the ring round its
subscreen window, and a rectangle's rounded corners (`venux1` hides about
2% of its framebuffer). The skin is the simulator's picture of the device,
not a measurement of the glass; the lint allows one pixel of tolerance. A
non-round device without a skin falls back to its framebuffer (rectangle)
or "not checked" (semi-shapes). No semi-round device is installed.

Rectangles are exercised against real device files (`venusq`, `venusq2`,
`venux1`), and `examples/features/align/`
targets `venusq2`, and `examples/features/instinct/` targets the four installed
semi-octagons, with its battery gauge in the subscreen window
(`at: {anchor: subscreen}`). No non-round face has been seen on a real watch,
and nothing here has confirmed that `WatchUi.getSubscreen()` returns the box
the device files declare.
`docs/research/16-screen-shapes.md` has the fleet (13 non-round devices are
realistic targets) and a route to exact geometry from the simulator skin.
Where a relative unit is not enough on one shape, `overrides:` patches an
element's geometry for it (`docs/guide/placement.md`).

### The simulator crashes when an app is pushed

`wfb simulate` works where the Connect IQ simulator does. On macOS it does:
`wfb simulate` opens the SDK's `ConnectIQ.app` itself, with no display
setup, and runs the face there. On Windows it does too: `wfb simulate`
starts the SDK's `simulator.exe` and runs the face there (seen on Windows 11
with SDK 9.3.0). In the Linux container this project is
developed in, the simulator's app-load path is broken in this SDK build.
A Linux desktop is untested. The simulator is a
GUI application, and on
Linux it links against `libwebkit2gtk-4.0`, `libsoup-2.4` and
`libjavascriptcoregtk-4.0`, which current distributions no longer ship.

Supplying them is not enough. On an `ubuntu:22.04` base — which still
packages all three natively, so every one of the simulator's 27 otherwise-missing
shared libraries resolves — the simulator **starts**: it opens its window under
Xvfb and sits there. It then **segfaults the moment a `.prg` is pushed to it**
with `monkeydo`, which is the "on app load" failure, and it does so with an
unmodified SDK sample `.prg` — an environment limitation, not a property of
generated faces.

The faulting frame is on a worker thread the simulator spawns during app load,
**entirely inside its own stripped executable**; GTK, WebKit and JavaScriptCore
appear nowhere on the stack. `libGL` is not among the loaded objects at all, so
this is not a software-OpenGL problem. Ruled out by direct test, each varied on
its own: `/dev/shm` at 64 MB and at 2 GB; Docker's default seccomp profile and
`--security-opt seccomp=unconfined`; running as uid 1000 and as root; the device
definitions mounted read-only and copied in writable; and WebKit's
`DISABLE_COMPOSITING_MODE` / `DISABLE_SANDBOX` escape hatches.

**It is not a container or distro artifact.** On a real Ubuntu 22.04 desktop
(Xwayland, no Docker, no Xvfb) the window genuinely renders, and `monkeydo`
still segfaults it at the byte-identical crash, across two devices and two
example faces, with `GDK_BACKEND=x11` and WebKit's JIT env vars set. Under an
Ubuntu 20.04 container (glibc 2.31, before `libpthread` was folded into
`libc`) it crashes identically too. Full account in
`docs/research/probes/simulator/README.md`.

`wfb preview` is the answer: it renders from the same resolved geometry the
generated code uses, so the two cannot disagree about position. What it does
*not* claim to reproduce is glyph rasterisation for system fonts (except
`.cft` bitmap fonts, drawn from the device's own glyphs), arc cap shape, the
transflective panel's real appearance, or — a deliberate scope decision —
**a primitive/`gauge`/`graph`/`hands` element's own anti-aliasing**
(`antialias:`, `docs/guide/elements.md`):
that side of the feature is a runtime `Dc.setAntiAlias` call, and
the preview draws every primitive aliased (`ts/src/raster/garmin.ts`, Garmin's
own rules fitted to simulator captures, and `ts/src/raster/pillow.ts`), and was
not changed to match. ADR 0004 exists precisely so the
preview and the device cannot disagree about what a design looks like, and a
second renderer's idea of a soft edge is not Garmin's. Turning `antialias:` on
for a primitive/`gauge` element changes what the device draws with no
visible difference in `wfb preview`. **The font and icon half of the same key
is not this gap** — it previews correctly, for free: `pasteGlyph` already
pastes a baked glyph tile as a mask, so a multi-grey-level (anti-aliased)
sheet blends into the background exactly the way `drawText` does on the
device, while a 1-bit sheet cannot, because its mask has only two values. For
the primitive gap, the simulator is authoritative.

**The preview draws the program the watch is sent.** Every element is
lowered once into a draw program that the view prints and the preview
evaluates (`ts/src/draw/`), guards included, with the barrel's arithmetic
transcribed (`ts/src/draw/barrel.ts`): arcs start on the watch's whole degree,
graphs and data elements land on its whole pixels, and an `outline:` ring is
the same grown copy, shifted polygon or stamp on both. What remains is
rasterisation:

- **The preview draws by rules fitted to simulator captures**
  (`docs/research/probes/garmin-raster/`), on the MIP verification
  devices. Exact: `fillCircle`, `drawCircle`, `fillEllipse`,
  `drawEllipse`, `fillRectangle`, `drawRectangle`, `fillRoundedRectangle`,
  `drawRoundedRectangle`, `fillPolygon`, `drawLine` at pens 1-4 in every
  direction, Float coordinates (truncated, as on the watch), and baked
  text. `drawArc` is 0-5 pixels a shape off at its ends. From radius
  about 40, a circle, ellipse or arc is a few edge pixels off (about 1-2%
  of a ring's): Garmin steps a circle incrementally, which no distance
  test reproduces (`docs/lore/rendering.md`). A corner
  radius of 1 is square on the watch
  (`docs/research/probes/ring-on-device/`), as the fitted rules draw it.
  The AMOLED `fenix847mm` anti-aliases every edge, which the preview does
  not. For those pixels, the simulator is authoritative.

### A curved reading's icon at the free end

A radial `data` reading with its icon at the run's free end, or beside a
centred run (`docs/guide/configuration.md`, "A curved reading"), builds
warning-free on the three verification devices and previews as designed.
Not yet seen on a watch or in the simulator: whether the gap between the
reading's last glyph and the icon holds for short and long readings alike
(the baseline-spacing rule in §1 was measured on plain runs, not on this
pair), and how often a reading that changes width (a heart rate) makes the
watch load a different step's font.

### Data, config and the AOD heat map

**`system.awake` is checked by a build and the preview, not on a watch.** It
reads the same `_sleeping` field `seconds: awake` does, set in
`onEnterSleep`/`onExitSleep`; a face reading it builds warning-free on the
three targets and an AMOLED one (`ts/test/awake.test.ts`), but no watch has
been seen hiding an element by it yet.

**The recommended 37 MIP colours were chosen on one fēnix 8 Solar.** The
list `choices: any` offers comes from a model of a measured MIP module
(§1, "64 colours, and everything else dithers"), checked against photos
of `docs/research/probes/mip-colour-appearance/face.yaml` on a fēnix 8
Solar and then by the user's eye on that watch, square-on with the
backlight off (`docs/research/38-mip-colours-on-a-watch.md`). Seen at an
angle or under the backlight, the greens and cyans wash toward each other.
`fr955` and the other MIP panels are not photographed yet.

**Every source is a plain per-frame read; there are no refresh tiers or TTL
caches.** Every value comes from a Garmin API that caches on its own side
(`Toybox/Weather.html`'s `getCurrentConditions()` is "get the most
**recently cached** weather conditions"), so a cache inside the memory budget
would buy nothing (`docs/guide/data.md`'s "How data is read"). So a `weather.*` or
`complication.*` binding may be used from a `sleep_update: true` element (or
an AMOLED sleep frame's `aod:` `visible:`); that is the author's
responsibility, backed only by the suppressible `partial-update-budget`
warning (§3, `docs/guide/modes-and-interaction.md`'s "Sleep updates").

**Complications are read by pull, not by subscription callback**:
`WfbComplications.valueOf` is called from `onUpdate` exactly like any other
reader, cast to the source's declared type because `Complication.value` is a
union type. A `Float` source is read as `Numeric?` and converted with
`.toFloat()` rather than cast: `ALTITUDE` and `CURRENT_TEMPERATURE` were
Numbers before API 5.1.0/5.0.0, and a cast only asserts a type. A subscription is still registered once per bound type in
`onLayout`, but only to call `WatchUi.requestUpdate()` on change -- it is not
a cache. Whether a pulled value would *stay* fresh with no subscription at all
is **unverified** (no working simulator, "The simulator crashes when an app is
pushed" above). All 42 `COMPLICATION_TYPE_*` values are data sources under
`complication.*`; nine older path names (`body_battery.current` and others)
raise a `source-renamed` build error naming the replacement (`docs/guide/data.md`'s
"The `complication.*` namespace", `WfbComplications.mc`).
`complication.sleep_score` needs ConnectIQ 6.0.2, above `fr955`'s 5.2.0
ceiling, so it never updates there; the `api-gated` lint warns about it on
that target (§3, "Device gating for a source is only partly enforced").

**None of `layouts:`/`config: style:`'s on-device editor *behaviour* is
verified anywhere in this project** (the same standing "no simulator in this container, no watch" caveat every
`config:` feature carries): whether the editor lists a
`<style>` entry's label and previews it live as the wearer scrolls, whether
the static buffer repaints promptly on a style edit, and whether a
layout-scoped `on_hold:` hit region reads correctly on a real touchscreen
are all open questions. What *is* verified is what this project always
verifies for a feature like this: a warning-free real `monkeyc` build on
all three targets, the measured `--build-stats` figure, and `wfb preview
--style`/`--all-styles` rendering from the same resolved geometry the
generated code draws from.

**`wfb preview --heatmap` approximates the simulator's Screen Heat Map, and
only approximates it.** It sums the design's rendered AOD frame over every
minute of the day at the design's default sample data (no per-minute data
variation, unlike a real day on a wrist) and reports how *persistently* any
one pixel stays lit -- closer to Garmin's 3-minutes-on-the-same-pixel rule
than to its 10% rule. It is not the burn-in lint (`aod-burn-in`, §3),
which scores one worst-case frame's lit-pixel/luminance share, and it is not
the simulator's own tool, which is unreachable in this environment and
would also vary sensor data over its 24-hour run. **With the pixel mask on
(the default, `defaults: {aod: {mask: ...}}`), `--heatmap` applies the same
masked frame the device draws, so its peak persistence figure is capped at
25% by construction** -- on `examples/features/aod/face.yaml` it falls from
100% (unmasked) to 25.0%. `defaults: {aod: {mask: false}}` restores the unmasked figure
and the old caveat above in full.
