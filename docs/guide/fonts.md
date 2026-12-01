# Fonts

A watch face cannot ship its own TTF/OTF, so a `font:` naming a
`.ttf`/`.otf` and a size is how an author's own typeface reaches the wrist
anyway: the compiler bakes it into a bitmap sheet, per device, at build
time. A `text` element writes its font inline (`font: {source:, size:}`),
names a shared `resources: fonts:` entry with `font.<name>`, or names one of
the device's own built-in `FONT_*` fonts directly. `wfb fonts [DEVICE...]`
lists a device's fonts — both the system (bitmap) fonts and any
device-resident scalable faces reachable with `face:` (below).

![two-tone clock](../screenshots/showcase-clock.png)
*A monospaced custom font, coloured per digit, from `examples/showcase/face.yaml`.*

## At a glance

| Key | Where | Values | Default | Meaning |
|---|---|---|---|---|
| `font:` | a `text` or `data` element, a pattern's text part | `{source:, size:, …}` or `{face:, size:, …}` inline, `font.<name>`, or a system name (`FONT_MEDIUM`, …) | — | [Fonts](#fonts) |
| `fonts.<name>.source:` | `resources:` | path to a `.ttf`/`.otf` | — | [Fonts](#fonts) (baked font, relative to the design file) |
| `fonts.<name>.size:` | `resources:` | `Length` (`px`/`%r`) | — | [`size:` is a `Length`](#size-is-a-length) |
| `fonts.<name>.glyphs:` | `resources:` | a string of characters | derived from the design | [Everything else](#everything-else) |
| `fonts.<name>.antialias:` | `resources:` | `true`/`false` | `false`, or `defaults: {antialias:}` | [Everything else](#everything-else) |
| `fonts.<name>.monospace:` | `resources:` | `true`/`false` | `false` | [`monospace:`](#monospace-stops-a-clock-from-jittering) |
| `fonts.<name>.align:` | `resources:` | `left`/`center`/`right` | `center` | [`monospace:`](#monospace-stops-a-clock-from-jittering) (needs `monospace: true`) |
| `fonts.<name>.tabular_digits:` | `resources:` | `true`/`false` | `false` (`auto`: the face's own) | [`tabular_digits:`](#tabular_digits-lines-the-digits-up-and-leaves-the-colon-narrow) (not beside `monospace: true`) |
| `fonts.<name>.face:` | `resources:` | a face name, or a list tried in order | — | [Vector (`face:`) fonts](#vector-face-fonts-device-resident-scalable-and-turnable) |
| `fonts.<name>.unsupported:` | `resources:`, or a `text` element | `error`/`hide` | `error` | [`unsupported:`](#unsupported--and-what-error-actually-promises) |
| `fonts.<name>.fallback:` | a `face:` entry | `auto`, or `{source:, size:, glyphs:, antialias:, monospace:, align:, tabular_digits:}` (`source:` a path or `auto`) | none | [`fallback:`](#fallback--a-baked-stand-in-for-a-missing-face) (`size:` defaults to the entry's) |

## Example

```yaml
elements:
  date:
    type: text
    text: "{date.day_of_week} {date.day}"
    font:                           # this element's own font, baked at build time
      source: assets/ChivoMono-Bold.ttf
      size: 12%r                    # scales with each watch's screen
    at: { anchor: center, dy: 35% }
    color: color.dim
  # two elements sharing one font: declare it once under resources: fonts:
  hours: { type: text, text: "{time.hour:02d}", font: font.digitalclock, at: { anchor: center, dx: -1%, dy: 7% }, align: right, color: color.fg, sleep_update: true } # also redrawn every second while asleep
  minutes: { type: text, text: "{time.minute:02d}", font: font.digitalclock, at: { anchor: center, dx: 1%, dy: 7% }, align: left, color: color.accent, sleep_update: true }

resources:
  fonts:
    digitalclock:
      source: assets/ChivoMono-Bold.ttf
      size: 60%r
      monospace: true       # "11" and "00" take the same width: no jitter
      antialias: true
```

A `text` element's `font:` takes the font itself — the same
`{source:, size:, …}` (or `{face:, size:, …}`) object a `fonts:` entry
takes — when only that element uses it. `FONT_XTINY` … `FONT_NUMBER_THAI_HOT`
name the watch's built-in fonts. A `font.<name>` reference uses one of your
own from `fonts:`, the shared form for a font several elements draw with.

Every element is redrawn every second while the watch is awake and once a
minute while it is asleep. `sleep_update: true` also redraws it every second
while asleep. That works on MIP screens only, and it costs battery, so `wfb`
warns when the redrawn area gets large. See [Power modes and touch and
hold](modes-and-interaction.md) for `sleep_update:`.

![built-in system fonts](../screenshots/system-fonts.png)
*`FONT_XTINY` through `FONT_LARGE`, from `examples/system-fonts/text/face.yaml` — a
calibration face with no data bindings, used to check `wfb preview` against a
real device.*

## Fonts

```yaml
resources:
  fonts:
    clock:
      source: assets/OpenSans-Regular.ttf   # relative to the design file
      size: 18%r                            # or 12px -- see below
      glyphs: "0123456789:"                 # optional -- see below
      antialias: false
      monospace: false                      # one cell width for every glyph
      align: center                         # where the ink sits in that cell
      tabular_digits: false                 # or one cell width for the digits alone
```

The compiler rasterises the TrueType source into a BMFont sheet at build time,
per device.

### A text's own font

The same object, written as a `text` element's (or a pattern text part's)
`font:`, is that element's own font:

```yaml
elements:
  clock:
    type: text
    text: "{time.clock:%H:%M}"
    font: { source: assets/OpenSans-Regular.ttf, size: 18%r, monospace: true }
    at: { anchor: center }
    color: color.fg
```

It is the `fonts:` entry `clock_font` (`<element id>_font`; a pattern
part's is `<element id>_<part id>_font`, so the `numeral` part of a
`hour_ticks` pattern gets `hour_ticks_numeral_font`), and the build is
byte for byte what that entry would have given: the same sheet, the same
`fonts.xml` line, the same Monkey C. Two elements writing the identical
object share one entry, named after the first; a name a declared entry
already holds gets the first free `_2`, `_3`, … suffix. A mistake inside
the object is reported on its own line inside the element, under the
generated name (`font 'clock_font': size must be …`). Every key of a
`fonts:` entry is accepted inline, `face:` and `unsupported:` included.
Reach for a named entry when several elements share a font and one
place should change them all, or to name a font a `data` element or an
`aod: {font:}` override reads (those take `font.<name>` only).

### `size:` is a `Length`

| Written | Means | Per device |
|---|---|---|
| `size: 18%r` | 18% of **this device's own minor radius** | 23 px on a 260×260 screen, 25 px on a 280×280 one |
| `size: 12px` | exactly twelve pixels | 12 px everywhere |

**Prefer `%r`.** It says the thing a design actually means — "this font is a
fixed fraction of the dial" — directly, per device, in the same unit `at:`,
`radius:` and an `icon`'s `size:` already use, and it scales transparently: a
device joining or leaving the target list never changes what an existing
device renders. `px` is for the rarer case where you deliberately want the
same pixel count everywhere.

A bare number (`size: 68`) is not a length. It is a build error naming the
conversion rule — `size / (smallest target's minor
radius) * 100`, expressed as a `%r` length — since this stage of the compiler
has no device knowledge to compute an actual number from; e.g. 68 on a 130 px
minor radius (the fēnix 8 Solar 47 mm / fr955) is `52.3076923077%r`, carried to
enough decimal places to bake to the identical pixel size on every device.
There is no `scale:` key.

* **Only `px` and `%r` are allowed.** `%` is of a parent box and `pt` is of a
  font, and a sheet is rasterised before any element is placed — there is no box
  yet, and for a font's own size `pt` would be measuring against itself. Both
  are a build error naming `%r`.
* **A font's declared size is the nominal em size**, handed to the rasteriser as
  written. It is deliberately *not* normalised to a measured ink height the way
  an `icon`'s `size:` is: an icon draws one glyph on its own, where ink height
  is the whole of what a size can mean, while a typeface's characters are drawn
  against a shared baseline and their relative proportions are the point.
  See `ts/src/icons.ts`'s `bake_size` docstring for the full reasoning.

### `monospace:` stops a clock from jittering

```yaml
resources:
  fonts:
    clock:
      source: assets/OpenSans-Regular.ttf
      size: 22%r
      monospace: true
      align: center      # or left, or right
```

`monospace: true` bakes **every glyph at the same advance** -- the widest the
baked set needs, and never narrower than the widest ink. Nothing changes at
runtime: the device simply reads those advances out of the `.fnt`.

Why it matters: a centred clock in a proportional face **moves as its digits
change**. Measured on Open Sans at 33 px, `Fri 11:11` is 111 px wide and
`Wed 00:00` is 125 px, so a centred element shifts seven pixels between two
Fridays. Monospaced, both are 217 px and every character sits in the same
column it sat in a second ago.

* It works on a **proportional source as well as a monospaced one**, because
  the cell is measured from the glyphs actually baked rather than read off the
  font's own `post` table. A face whose figures are already tabular (Open Sans
  is one -- every digit is exactly the same width) still gains a fixed column
  for the *colon*, which is otherwise about half a digit wide.
* The row gets **wider**, not narrower: the narrow characters are padded up to
  the cell, never the reverse. `wfb`'s text-overflow and safe-area checks
  measure the baked advances, so they see that width without being told about
  it -- but a design that was already close to the bezel may start warning.
* **`align:` places the ink inside the cell** -- `center` (the default) is what
  a digital readout wants; `left` and `right` line up the edges of a column of
  readings. A glyph with no ink at all, such as a space, keeps a zero offset.
* **`align:` without `monospace: true` is a build error.** A proportional font
  has no cell for the ink to sit in, so honouring it would mean doing nothing
  silently.
* This is a **custom-font** feature. A system font (`FONT_NUMBER_HOT`, ...) is
  the device's own, already rasterised, and cannot be rebaked -- see
  `docs/limitations.md`.

Vertical placement is deliberately not part of this: baseline and line height
are the font's own metrics, and a `text` element already has `align:`.

### `tabular_digits:` lines the digits up and leaves the colon narrow

```yaml
resources:
  fonts:
    clock:
      source: assets/Rajdhani-SemiBold.ttf
      size: 22%r
      tabular_digits: true
```

`tabular_digits: true` bakes **the ten digits `0`–`9` at one advance**, the
widest digit's, each digit's ink centred in it; every other glyph, the colon,
the space and the letters among them, keeps its own advance. It is what a
font with tabular figures has built in, and what a clock wants: in a face
whose figures are proportional, such as Rajdhani (its `1` is little more than
half as wide as its `0`), `11:11` is a quarter narrower than `00:00`, so a
centred clock moves as the minutes change. `monospace: true` stops that too,
but pads the colon out to a digit's width as well; tabular digits keep the
clock's own shape.

* The cell is measured from the font's own advances for `0`–`9` at the size
  being baked, whichever digits the sheet holds, so a sheet with only some of
  them still gives them the width the others would have.
* **Beside `monospace: true` it is a build error**: every glyph already shares
  one cell, the digits among them.
* A face whose figures are already tabular (Open Sans, Roboto) gains nothing.
* **`fallback: auto` turns it on for a face that has tabular digits** and a
  stand-in that does not: Garmin's Bionic faces are Rajdhani with the digits
  redrawn to one width, so their stand-in's sheet is baked with
  `tabular_digits: true` and draws a clock as the face does (see
  [`fallback:`](#fallback--a-baked-stand-in-for-a-missing-face)).

### Everything else

* **Omit `glyphs` and the compiler derives the set** from every format spec and
  literal string the design can render, each string literal a `?:` in a
  placeholder can pick among them; a string only the watch knows
  (`date.month`) brings every letter, digit and the space. The example face's clock font carries
  eleven glyphs rather than a character set — on a 128 KB budget that is the
  difference between a large font fitting and not.
* **Glyphs are rasterised at 16x and averaged down**, not drawn straight at the
  target size. At single-digit sizes FreeType's hinting fits the outline to the
  pixel grid and breaks the shape's own symmetry — measured across 99
  provably-symmetric glyphs from the icon font, **16.8% of ink pixels landed
  asymmetrically**: a plain square baked to 7x7 ink inside an 8x8 tile, and a
  ring came out lopsided in every row. Rasterising large and box-averaging
  recovers real per-pixel coverage before the 1-bit threshold sees it, which
  brings that to **1.1%**. Advances and line metrics are untouched, so this
  changes how a glyph looks, never where it sits.
* **`antialias` defaults to false**, or to `defaults: {antialias:}`
  when there is one -- Bitmap fonts are 1-bit by default because anti-aliasing
  costs runtime RAM. See [`antialias:` — soften an edge](elements.md#antialias--soften-an-edge) for the full
  picture, including the icon and primitive-drawing elements that share this
  same key.

A glyph the design can render but the font does not contain is a **build error**,
checked against the baked sheet's own character map.

Alternatively name a system font directly: `font: FONT_MEDIUM`,
`font: FONT_NUMBER_HOT`, and so on.

### Vector (`face:`) fonts: device-resident, scalable, and turnable

A `fonts:` entry can name a **device-resident scalable face** instead of
baking one from your own file — `face:` instead of `source:`:

```yaml
resources:
  fonts:
    clock:
      source: assets/ChivoMono-Bold.ttf     # unchanged: baked from your own file
      size: 30%r
    bezel:
      face: [RobotoCondensedBold, RobotoCondensedRegular]   # device-resident
      size: 6%r
      unsupported: hide                     # default: error -- see below
```

`source:` and `face:` are **mutually exclusive and jointly required** — an
entry naming neither, or both, is rejected naming the missing half rather
than reading as an unknown key.

* **`face:` is a name, or a list of names tried in author order.** It reaches
  `Toybox.Graphics.getVectorFont` at draw time instead of a baked `<font>`
  resource — nothing is rasterised for it at build time. The list is
  resolved **per target device, at build time**, to the one face that
  device actually publishes; `:face` is emitted as that single resolved
  string, never the array. Garmin's own runtime array fallback (trying each
  name in turn on the watch itself) is deliberately not used: it picks a
  face at draw time, so the build could not say which one renders, or
  measure a layout box against it.
* **`size:` works exactly like a baked font's** — `px` or `%r`, resolved per
  device. Unlike a baked font, nothing is rasterised at this size at build
  time: `Graphics.getVectorFont` takes it directly, in pixels, so one face
  serves any number of sizes with no extra sheets.
* **`glyphs:`, `monospace:`, `align:`, `tabular_digits:` and `antialias:` are
  all build errors on a `face:` entry**, each naming why: every one of the
  five is a property of baking a bitmap sheet, and a vector font has no sheet.
* **Reach is narrow and cannot be extended.** Only Garmin's own fixed
  catalogue of on-device faces is reachable this way — about 14 Latin ones —
  and only **44 of the 136** watch-face-capable devices in the reference
  publish any scalable face at all. `RobotoCondensedBold`/
  `RobotoCondensedRegular` are on 41 of those 44 and are the closest thing to
  a dependable choice; nothing can add a face to the list, so an author's own
  typeface can never be one.
  `wfb fonts <device>` shows exactly which faces one device publishes and
  whether it can pair `Graphics.getVectorFont` with `curve: {style: radial}`
  or `curve: {style: angled}`. Where the face is missing, a
  [`fallback:`](#fallback--a-baked-stand-in-for-a-missing-face) draws a
  free stand-in for the face, or your own font, instead.
* **A published face may not hold every glyph.** One name can be a
  different file per device: fenix7's `BionicBold` holds digits and a little
  punctuation only, fr955's the whole alphabet. The
  [`face-glyph`](lints.md#face-glyph-one-face-name-different-glyphs) warning
  names the characters the chosen face lacks on each device and a later face
  in the list that has them; list a face that covers your text ahead of one
  that may not.

#### `fallback:` — a baked stand-in for a missing face

A `face:` entry, named or written inline, can carry a `fallback:`: a baked
font for the devices that cannot draw any listed face, baked from a free
stand-in for the face (`fallback: auto`) or from your own file.

```yaml
resources:
  fonts:
    numbers:
      face: RobotoCondensedBold
      size: 12%r
      fallback: auto        # the free Roboto Condensed Bold, baked only where the face is missing
```

```yaml
resources:
  fonts:
    dial:
      face: BionicSemiBold
      size: 12%r
      fallback:
        source: assets/ChivoMono-Bold.ttf   # baked only where the face is missing
        antialias: true
```

![the face on fenix8solar47mm](../screenshots/font-fallback.png)
![the fallback on fr255](../screenshots/font-fallback-fr255.png)
*`examples/features/font-fallback/face.yaml`: `fenix8solar47mm` draws the
face, the curved rim text included; `fr255` has no `Graphics.getVectorFont`,
so it draws the upright text from the baked sheet and leaves the curve out,
and draws the clock, in a second Bionic font with `fallback: auto`, from the
registry's Rajdhani SemiBold, its digits baked tabular as Bionic's are.*

* **Each device takes one of three paths, decided at build time.** A device
  with `Graphics.getVectorFont` that publishes a listed face draws the face,
  exactly as without a fallback. A device that lacks either draws the
  fallback: a sheet baked for that device alone, the way a `source:` font
  is. With no fallback, the font is unavailable there, and `unsupported:`
  decides. A build note, `font-fallback`, names the devices each fallback is
  baked for.
* **`auto` picks the free stand-in for the face.** The compiler carries a
  registry of free fonts standing in for Garmin's device-resident faces,
  each pinned to a download with its licence. `auto` takes the first listed
  face, in the order written, that the registry knows, and bakes the
  registry's file for it: the very face where its file is free (Roboto and
  Roboto Condensed are Google's, and Garmin ships them unchanged, so the
  sheet has the device's own letterforms), or, for a proprietary face such
  as Garmin's own Bionic, a free face of similar look. The `font-fallback`
  note names the stand-in, whether it is `exact`, the same `family` or a
  `substitute`, and its licence; the registry itself,
  `ts/src/data/font-registry.json`, lists every face it knows and the
  stand-in for each. `auto`
  never bakes Garmin's own font files, even where they are installed: the
  sheet ships inside the built app, and only a redistributable file may.
  The stand-ins are downloaded by `./tools/setup-env.sh` (or
  `node ts/tools/fetch-system-fonts.ts --registry`); a build that needs one
  that is missing is an error naming it and those commands. A face the
  registry does not know (`KosugiRegular`, today) is a build error at the
  `fallback:` key: write `fallback: {source: <your own file>}` instead.
  `fallback: auto` is short for `fallback: {source: auto}`, and the mapping
  takes the keys below beside it.
* **`auto` keeps the face's digits tabular.** Where the face's digits share
  one advance and the stand-in's do not (Bionic, stood in for by Rajdhani),
  the sheet is baked with `tabular_digits: true`, so `11:11` is as wide as
  `00:00` there as on the face, and the note adds "digits tabular as the
  face's are". `fallback: {source: auto, tabular_digits: false}` keeps the
  stand-in's own proportional digits, and `monospace: true` replaces them
  with its one cell. A path fallback takes only what you write. In `wfb studio`, the server sends the
  stand-in's file, and a downloaded bundle holds no file for it.
* **Its keys are a baked font's**: `source:` (required: a path, or `auto`), `size:` (a
  `Length`, `px` or `%r`; omit it to bake at the entry's own `size:`; it is a
  **line height**, as the entry's is -- the height `Graphics.getVectorFont`
  draws the face at -- so the sheet is baked at the em that gives that line
  height from the file's own ascent and descent, and the stand-in's text
  stands as tall as the face would, where a `source:` font's `size:` is its em),
  `glyphs:`, `antialias:`, `monospace:`, `align:` (which needs
  `monospace: true`) and `tabular_digits:`, each meaning what it means on a `source:` entry, and a
  missing file is the same error, at the fallback's own line. `face:`,
  `unsupported:` and `fallback:` are not accepted inside it, and `fallback:`
  on a `source:` entry is a build error: a baked font is never missing, so it
  has nothing to fall back from.
* **Upright text only.** `Dc.drawAngledText` and `Dc.drawRadialText` take a
  `VectorFont` and refuse a baked one, so a `curve:` element in this font
  still needs the face. On a device drawing the fallback it is unavailable,
  and its `unsupported:` applies as below: `error` fails the build naming the
  curve, `hide` leaves the element out there. A fallback cannot draw it any
  more than a `source:` font can.
  A `fallback:` on a font that only curved elements use would never be
  drawn, so it is a build error at the `fallback:` key: drop it, or use the
  font upright somewhere.
* **The layout measures against what the device draws**: the sheet's own
  advances on a fallback device, so `text-overflow` and the other placement
  lints read the real box, and `wfb preview` draws from the sheet. Without
  `glyphs:`, the sheet holds the characters of the font's upright texts.
* **An `outline:` ring is stamped** around a text in a fallback font on
  every device, as it is around any `face:` text: no ring sheet is baked.
* An `aod: {font:}` override naming a `face:` font is still refused,
  fallback or not.

#### `unsupported:` — and what `error` actually promises

`error` (the default) or `hide`, set on a `face:` font entry and,
independently, on any `text` or `data` element that uses one — **the element's own
value wins outright** over the font's, the same "a descendant's own value
wins over its group's" rule `antialias:` already follows.

* **`error`**: if *any* target device cannot draw the element -- it does not
  publish one of the requested faces and the font has no `fallback:`, or the
  element is curved and that device would draw the fallback -- the build
  fails, naming the device, the face(s) asked for, and the faces that device
  does publish. This is the default because a missing clock is not a
  cosmetic problem.
* **`hide`**: the element simply does not draw on the devices that fail
  (a `data` element's icon included).
  Every other device is unaffected. Where it does not draw, it has no
  `on_hold:` region either, and the placement lints (`off-screen`,
  `safe-area`, `text-overflow`, ...) say nothing about it: the one
  `font-unavailable` warning names those devices.
* `unsupported:` on a **baked** font entry, or on an element whose font is
  baked or a system font, is a build error: there is nothing that can be
  unavailable, so accepting it would promise a check that never runs. The
  one exception is an element anchored to the
  [subscreen window](placement.md#the-subscreen-window), where the same key
  says what to do on a target without one.

**The honest limit of `error`: it is a build-time guarantee only.**
`Graphics.getVectorFont` can return `null` at runtime even when every
build-time gate passed — the platform offers no way to fail loudly at draw
time — so the generated code *always* null-checks before drawing, in both
modes, and a null font simply draws nothing. `error` guarantees the face was
published at build time; it does not, and cannot, guarantee the element is
never missing from the wrist.

## See also

- [`examples/showcase/face.yaml`](../../examples/showcase/face.yaml) — the two-tone monospaced clock shown above.
- [`examples/system-fonts/text/face.yaml`](../../examples/system-fonts/text/face.yaml) — every system font, one per row.
- [`examples/features/vector-text/face.yaml`](../../examples/features/vector-text/face.yaml) — `face:` fonts paired with `curve:`.
- [`examples/features/font-fallback/face.yaml`](../../examples/features/font-fallback/face.yaml) — `face:` fonts with a baked `fallback:` from a file and with `fallback: auto`, on a device of each path.
- [Text](text.md#curve--rotated-and-radial-text) — `curve:`, which requires a `face:` font.
- [Elements: common keys and groups](elements.md#antialias--soften-an-edge) — `antialias:`'s face-wide default.
