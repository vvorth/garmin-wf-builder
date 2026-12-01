# Roadmap: what exists, what was removed, what is missing

`docs/limitations.md` §2 is the **authoritative** list of what is missing.
This file is a turn-one index: one entry per shipped feature, pointing at
the guide chapter that documents it, plus the few facts recorded nowhere
else. If this file and `limitations.md` disagree, `limitations.md` is
right.

## Shipped

Verified means a warning-free real `monkeyc` build on the three
verification devices plus `wfb preview`. Nothing config-, hands-, pattern-
or AOD-related has been observed on a watch or in the simulator.

- **Format 2** — the only format the compiler reads, and the builder reads
  its keys as written; `ts/src/lower.ts` checks what the schema cannot.
  `docs/guide/design-file.md`.
- **Every element type** — `group`, `text`, `icon`, `data`, the six
  primitives (`rectangle`, `circle`, `ellipse`, `arc`, `polygon`, `line`),
  `gauge`, `graph` (`range: {duration:}` or `{samples:}`), `hands`, `pattern`
  (`radial` turning by `step_angle:`, `linear` and `grid` moving by
  `step: {dx, dy}`, their parts' `%` measured against the pattern's
  parent box; a gauge needle's parts' `%` against that box's smaller
  side); nine internal kinds. `hands` and `pattern`
  are the two places the watch does layout arithmetic (`WfbHands.mc`,
  `WfbGeom.mc`); baked pattern copies measured ~30× the memory
  (`docs/research/probes/pattern-cost/`). `docs/guide/elements.md`,
  `shapes.md`, `analog-hands.md`, `patterns.md`. An `arc` part of a hand
  or a needle (its centre turned like a circle's, its start angle shifted
  by the hand's angle in whole degrees through `WfbArc.drawSpan`), on or
  off the axis; `examples/features/arc-hands/`.
- **Placement and drawing** — `align:` everywhere (nine anchor names and
  compass aliases), `static:` blocks, `antialias:`, `visible:`,
  `monospace:`, `min_1px:`. `rotate:` on `type: icon`, the glyph baked
  already turned (`ts/src/fonts/bake.ts`). `docs/guide/placement.md`,
  `icons.md`.
- **Data** — the full source catalogue including all 42
  `COMPLICATION_TYPE_*` values; every source is a plain per-frame pull
  (`date.month_number` is `Gregorian.Info.month` under `FORMAT_SHORT`, and
  `time.utc_offset` is `ClockTime.timeZoneOffset`; `docs/guide/data.md`);
  `position.latitude`/`longitude` off the weather report, and the ten
  computed `astro.*` sources (the sun, the moon, sidereal time), each a
  catalogue entry read through a `WfbAstro.mc` call with `ts/src/astro.ts`
  as the preview's twin (`docs/guide/data.md`, "Astronomy";
  `examples/features/astro/`).
  The weather forecasts by index, `weather.daily_forecast[n].<field>` and
  `weather.hourly_forecast[n].<field>` (`catalog.INDEXED`, each entry built
  on demand; `docs/guide/data.md`, "The forecast").
  `text:` templates (`"{expr:spec}"`, several placeholders on a `text`
  element, `segments` in `ts/src/template.ts`, `Text.more`), `absent:`
  (`hide` | `{text:}` | `{value:}`, one `$defs` entry `absence` in the schema);
  `units: auto|metric|statute` on a `text` element (`Source.quantity`,
  `ts/src/conversion.ts`) and duration formats on a number of seconds
  (`DURATION_CODES` in `ts/src/formatting.ts`, `WfbTime.durationPart`).
  `:name`/`:short` on a weather condition source (`Source.enum`,
  `NAME_SPECS` in `ts/src/formatting.ts`), drawn from the slot's own
  condition names through the generated `ConditionText.mc`
  (`docs/guide/text.md`, "Format specs").
  A conditional value written as a rule list (`[{when:, value:}, ...,
  {else:}]`) wherever an expression is taken, rewritten to the `?:` chain
  by `ts/src/lower.ts`. `docs/guide/data.md` ("Rules").
  `upper()`/`lower()` over a string (`String.toUpper`/`toLower`, `method:`
  in `FUNCTIONS`, `ts/src/expr.ts`), folded on a literal and cased through
  a `?:`'s literals by `stringValues`, which narrows a watch-only string's
  glyphs to one case (`openChars`). `docs/guide/data.md` ("Expressions").
- **Interactivity** — `on_hold:` (including `on_hold: auto`) on every
  element, a group's `auto` following the one slot inside it;
  `Complications.exitTo`. `docs/guide/modes-and-interaction.md`.
- **Configuration: all four native axes** — `accent_color`, `data_color`,
  Styles with `theme: schemes:` and `layouts:` (form A), the Data axis as
  `config: slots:` drawn by `type: data`, a gauge, a graph or an icon with `slot:`
  (the reading, a gauge and an icon round the bezel in
  `examples/features/curved-slot/`);
  one `color.<name>` namespace for
  swatches and roles; a face the native editor started asks for a redraw
  once a second (not yet seen to reach the screen while a slot pulses).
  `docs/guide/configuration.md`, `styles-and-layouts.md`.
- **A slot's reading per complication type** — times of day, durations,
  paces, rounded temperatures, hours, `K` counts and condition names,
  following the watch's units and clock; `unit:` adds each type's unit,
  `prefix:` its tag in front (`HR 72`, `PREFIX` in `ts/src/complications.ts`) and
  `short:` keeps to seven characters; a weather slot's icon follows the
  condition, a notification count's empties at zero and a battery's or
  solar input's fills with the reading (`READING` in `ts/src/complications.ts`, generated `SlotText.mc`
  and `ConditionText.mc`, `runtime-lib/WfbReading.mc`). `docs/guide/configuration.md`.
- **Dynamic icons** — `icon: {for:}` follows a weather condition, fills with
  a 0-100 level (`system.battery`, `complication.battery`,
  `complication.solar_input`), empties at zero (`device.notification_count`,
  `complication.notification_count`, `device.alarm_count`), switches with
  do-not-disturb or the phone connection (`device.do_not_disturb`,
  `device.phone_connected`, read as off/on) or steps round the moon's eight
  phases (`astro.moon_age`, cyclic bands centred on each phase); the
  status row is `examples/features/status/`; `wfb
  sources` prints each source's rule; without a reading it draws the
  rule's plain glyph, `weather_unknown` for a condition, or what its
  `absent: hide | {icon:}` says, on a `slot:` icon too; every rule is one
  entry in `icons.json`'s `rules`, and its chooser is generated
  (`IconGlyphs.<rule>Icon` in `IconGlyphs.mc`). `docs/guide/icons.md`.
- **Battery icon variants** — `variant: fill | bars | classic` on
  `icon: {for:}` and on a battery slot choice: upright Material Design
  fills (the default, and the catalogue's plain `battery`), upright bars,
  or the horizontal Font Awesome set (`battery_classic` its plain glyph);
  a rule's variants live in its `icons.json` entry and each becomes a
  rule of its own (`batteryBarsIcon`); the editor offers them on the
  Battery row and on a battery slot choice. `docs/guide/icons.md`.
- **Your own glyphs** — `icons:` on `icon: {for:}` and on a slot choice
  gives a dynamic icon the author's glyph per state: band starts for a
  level or a count (the keys are the bands), `off`/`on`, or built-in glyph
  names as an overlay on weather and the moon; `absent:` (`hide` or
  `{icon:}`) on a slot choice too; equal sets share one generated chooser
  (`batteryCustom1Icon`); `wfb sources` prints each built-in set's keys,
  and the editor edits a set band by band. `docs/guide/icons.md`.
- **`system.awake`** — a boolean source, `false` while the watch sleeps
  (the view's `_sleeping`, the flag `seconds: awake` reads), so `visible:
  system.awake` hides a digital seconds readout asleep; `wfb preview
  --asleep`/`--aod` read it as false (`docs/guide/modes-and-interaction.md`).
- **The recommended MIP colours** — 37 of the 64 that look good and apart
  on a MIP panel (`MIP_RECOMMENDED`, `ts/src/palette.ts`; why each other
  one is left out, `MIP_LEFT_OUT`, shown in the editor's colour picker): what a colour axis's
  `choices: any` offers on the native editor and the menu alike, by name,
  instead of `allowAny`; an unlabelled listed colour is named after its
  swatch or by its MIP name (`docs/guide/mip-palette.md`,
  `docs/guide/configuration.md`).
- **The `config:` settings menu** — on a watch without the native editor
  but with `getSettingsView` (fr955), the `config:` axes as one list per
  axis (`ts/src/emit/monkeyc/config_menu.ts`), a data slot titled by its
  optional `label:`; stored as `Application.Properties`
  indices; `choices: any` offers the recommended 37 MIP colours or every
  complication type the device has (per-device `Layout` arrays). `config-unsupported` fires
  only with neither (`fenix5`/`fenix5x`). The mechanism was seen working on
  `fr955`; the `config:` menu itself not yet. `docs/guide/configuration.md`.
- **Phone settings for a Store export** — `wfb export` ships
  `resources-<device>/settings/settings.xml` for the `config:` axes on each
  device that uses the settings menu, and prints a `phone settings:` line
  (`ts/src/export_summary.ts`); a sideload never sees them, and nothing
  phone-side has been seen on a watch. `docs/guide/configuration.md`
  ("Phone settings, for a Store install").
- **Per-device API gating** — manifest floor 3.1.0, a device below it is a
  friendly error (`selectDevices` in `ts/src/build.ts`); complication, weather and
  field touches are `has`-guarded (`ts/src/availability.ts`). Data a device
  can never provide fails the build there by default (`source-unsupported`,
  `slot-unsupported`; `--all-devices` drops the device), and
  `unsupported: hide` on the element, group or slot opts in to the guarded,
  absent reading (`api-gated`); `api-gated-unguardable` for an unguardable
  call. UNVERIFIED on a real pre-4.2.0
  device: that a guarded reference to an absent module is harmless at load
  time.
- **Fonts** — system fonts measured and previewed from the device's own
  files, `.cft` included (`docs/research/10-system-fonts.md`); vector fonts
  (`face:`) and `curve:` on `text`, `data` and pattern text parts, 44 of 136
  devices; a `face:` font's baked `fallback:` for upright text on the rest,
  from the author's file or, with `fallback: auto`, from the free-font
  registry's stand-in for the face (note `font-fallback`, naming the
  stand-in, its match and licence; `examples/features/font-fallback/`), its
  digits baked tabular where the face's are (Bionic); `tabular_digits:` on any
  baked font (the ten digits at one advance, the colon its own); a radial run's spacing along its baseline circle (lints and
  preview); a curved `data` reading's `icon:` in the text's own frame (any
  angled pair; a radial one at the run's fixed end, baked at one exact turn
  per device, or at the free end or beside a centred run, placed on the
  watch from the measured width and baked at 3° steps per device;
  `upright:`); `outline:` (the stamped ring) with lint
  `text-outline-interior`; lint `face-glyph`, a `face:` font's text against
  the character map of the face each device draws it in (fenix7's
  `BionicBold` is digits only), from Garmin's own font files.
  `docs/guide/fonts.md`, `text.md`, `lints.md`.
- **`outline:` everywhere** (research 19) — a 1–3 px ring on
  shapes, icons, `hands` (each hand whole), `pattern` (each copy whole),
  `arc`/`bar`/`needle` gauges and `group` (the members' union): grown
  where one copy is exactly the dilation (filled circle, rectangle, a bar),
  stamped otherwise. `docs/guide/outlines.md`.
- **Gauge styles** — `arc`, `bar`, `needle` (a hand's `parts:` turned
  to `start_angle + fraction × sweep`; `Builder.build_hand_part`),
  `segments` and `scale` (`checkProgressSegments` in `ts/src/lint.ts`); `absent:
  hide` keeps the track (`keepsTrack` in `ts/src/kinds/gauge.ts`).
  `docs/guide/progress-and-graphs.md`.
- **Gauges on a slot, and `max: auto`** (research 24) — `slot:` on a gauge
  shows the wearer's pick against its own scale, and `max: auto` on a bare
  `complication.<type>` takes the same: `SCALE` in `ts/src/complications.ts` (0-100,
  the watch's goals, a day, the wearer's heart-rate zones and VO2 max row),
  generated into `SlotScale.mc` over `runtime-lib/WfbScale.mc` and
  `WfbProfileScale.mc`; a pick with no scale hides the gauge whole. The
  editor treats a slot as every element drawing it
  (`editorSlots` in `ts/src/emit/monkeyc/common.ts`). Zone colouring by a metric's
  own bands is not built. `docs/guide/progress-and-graphs.md`.
- **Graphs on a slot** — `slot:` on a graph plots the history of the
  wearer's pick over that pick's own span (`SLOT_SERIES` in
  `ts/src/series.ts`: heart rate over 4 hours, steps, calories, floors and
  active minutes over 7 days, the temperature forecast over 12 hours),
  rebuilt once a minute and when the pick changes (`rebuild<Id>(type)` in
  `ts/src/emit/monkeyc/graph.ts`); any other pick hides the graph.
  `on_hold: auto` opens the pick. `examples/features/slot-graph/`,
  `docs/guide/progress-and-graphs.md`.
- **Always-on display** — one `aod:` block shape on elements, groups and
  `defaults:`, resolved key by key element > group > face default,
  restyled by inline ternaries; a cascading `dim:`; the pixel `mask:`
  (on by default, +279 B on `examples/features/aod/`); the
  `getDisplayMode` early exit; lints `aod-unreachable`, `aod-empty`,
  `aod-burn-in`; `wfb preview --aod/--minute/--heatmap`. An all-MIP build
  is byte-identical with or without `aod:`. The burn-in lint costs about
  40–70 ms per AMOLED target (two full-frame renders plus one per shown
  element). `jitter:` was built and removed on 2026-09-23 in favour of the
  mask. `docs/guide/always-on-display.md`, `docs/research/11`, `15`.
- **Per-device `overrides:`** (ADR 0004 §4) -- an element's `at:`,
  `size:`, `radius:`, `align:`, `color:`, `track_color:` and `visible:`
  replaced whole per device id, `shape:<s>` or `display:<amoled|mip|lcd>`
  (device over shape over display over the element, key by key), parsed in
  `buildOverrides` into `Element.overrides` and applied per
  device by `Resolver.forDevice`, so only `Layout.mc` changes: geometry
  as layout constants, `visible: false` as `<ID>_SHOWN`, a colour as
  `<ID>_VARIANT` choosing one branch of a shared ternary. The
  selectors are checked by `lint.checkOverrideSelectors` (an unknown
  device is an error, `override-unreachable` a warning).
  `docs/guide/placement.md`.
- **SDK version recorded** (ADR 0009 §4) -- the device reference records
  its SDK (`sdk-version.txt`); `wfb build` warns on a mismatch
  (`ts/src/build.ts`) and writes `build-info.json`; `wfb doctor`
  reports it. `docs/guide/getting-started.md`.
- **One draw program** — each element is lowered once into a program of
  drawing steps over `Layout` constants and readings (`wfb/draw/`), its
  guards included: the view prints it, the preview evaluates it with the
  barrel's arithmetic transcribed, and a frame is per-element layers with
  the program as JSON (`ts/src/draw/layers.ts`, `ts/src/draw/jsonform.ts`): text and
  icons as placed tiles, which the editor's browser draws itself
  (with the preview's own rasteriser, bundled for the page: Garmin's own rules where
  captures pin them, Pillow's elsewhere). A grown outline ring is drawn
  grown in the preview as on the watch (research 28 §7). What still
  differs from the watch is in `docs/limitations.md`.
  `docs/development.md`, "Element kinds".
- **Measuring builds** — `wfb build --profile` (each element's draw time
  and code size, `ts/src/emit/monkeyc/profile.ts`) and `--trace` (a
  `System.println` opening every lifecycle and config-editor callback,
  `ts/src/emit/monkeyc/trace.ts`). `docs/guide/preview-and-cli.md`.
- **Store export** — `wfb export` packages one release-built, signed
  `.iq` for the Connect IQ Store with `monkeyc -e -r` (`exportApp` in
  `ts/src/node_build.ts`): the design's targets, `-d`, or `--all-devices`,
  which drops each device whose errors are all its own lack
  (`Diagnostic.devices`, `dropUnsupported` in `ts/src/build.ts`) or whose
  memory is over its limit, and reports it (`device-dropped`, the
  `dropped` line, `export-info.json`); `--id` for a beta app; an app id
  another example uses, or one that is not a random v4 UUID, warns. `docs/guide/preview-and-cli.md`.
- **Preview in the watch** — `wfb preview --skin` sets the render into
  the simulator skin the device files ship, at its `display.location`
  (`frameInSkin` in `ts/src/preview.ts`); a device without a skin renders the bare
  screen with one warning. `docs/guide/preview-and-cli.md`.
- **Preview at chosen readings** — `wfb preview --sample NAME=VALUE`
  overrides a complication type's sample (a slot's reading and icon, and
  every source of the same quantity) or any source's (`previewSamples` in
  `ts/src/cli.ts`). `docs/guide/preview-and-cli.md`.
- **The editor offline** — a service worker (`ts/src/studio/sw.ts`) keeps
  what the page and its worker fetched and answers from it when the server
  or its proxy cannot be reached; installable (`ts/app/manifest.webmanifest`);
  every path relative, for a proxy's sub-path. `docs/guide/studio.md`.
- **The editor** (`wfb studio`) — a web app run in the browser, compiler
  and all, over a small Node server that sends the watches' files and fonts
  and builds (`ts/src/studio/`, `ts/app/`): new from a template,
  open and download a bundle (`.zip` with `face.yaml` and `assets/`, or a
  plain `.yaml`), the canvas's drags (move, resize, an arc's angles, a
  line's ends, snapping) written in the author's units to the key the
  viewed watch reads, every key in an inspector, an element's own id
  renamed there too (nothing else names it, so only its one YAML key
  changes; refused on a face-wide duplicate), targets, colours (a
  picker over the face's colours, the 64 named MIP colours and custom
  ones, each picked colour a named swatch, `ts/src/edit/colors.ts`;
  **+ All 64** adds the ones missing in one change), the
  accent and data colour settings as explicit lists, schemes (made,
  added, renamed and removed with their roles and styles as one patch
  each, `ts/src/edit/schemes.ts`; a colour bound to a role names it and
  jumps here from Properties), hand sets (from four presets, drawn
  alone, renamed with every `set:`, `ts/src/edit/hands.ts`; parts in the
  YAML; the same card shows on a `hands` element placing one), slots (one
  card in the Face tab and on the element drawing it,
  types labelled and grouped, the face drawn showing any one choice,
  `PreviewOptions.picks`), a `text` element's `curve:` as a small widget
  (style, angle, radius), a pattern's `parts:` as a read-only count and
  shapes, a non-geometry override (`color:`/`track_color:`/`visible:`)
  shown read-only — each with a jump to its lines in the YAML tab —
  styles and layouts (`+ Layout` bootstraps a style naming it when none
  exists yet, and points every style that picks no layout at it) and
  fonts. Each section has its own "? Guide" link to the
  matching guide chapter. The Face tab is a row of sections, one shown at
  a time, the browser remembering which; Ctrl+K opens a fuzzy-find over
  every element, colour, role, font, slot, hand set and style name,
  picking one exactly as clicking it already would.
  Faces are kept per browser in its own storage (IndexedDB), structure (add any type, reorder, static and
  dynamic, groups; Layers listed in draw order), copy and paste of
  elements as YAML between faces (`ts/src/edit/structure.ts` `paste`),
  keyboard shortcuts with a "?" list (`ts/app/keys.ts`), a YAML tab with
  the schema, a history with undo and snapshots that survives reloads
  and keeps each face's newest 500 changes, Build for one watch (on the
  server, the `.prg` downloaded), a continuous zoom with real size
  from the device's ppi (calibrated in the browser), and the skin. Every edit but typed text is a
  patch of the text checked by the full load (`ts/src/edit/`). The browser
  draws the frame's layers from their JSON (`ts/src/raster/canvas.ts`), hit-tests by
  their ink, redraws a move from them, and draws a resize or an angle
  live where the kind declares the result exact
  (`ElementKind.liveHandle`); it decides nothing. `docs/guide/studio.md`.
- **TypeScript on Node** (2026-10-06, `v0.4`): the compiler, the CLI
  (`./wfb`), the preview, the editor and its server, the setup tools and
  the Docker image, with no Python (ADR 0001, amended). Every output was
  held equal to the Python compiler while it was ported, then frozen as the
  goldens (`ts/test/CLAUDE.md`). The preview draws most shapes by rules
  fitted to simulator captures (`docs/limitations.md`).

## Removed outright (no shim; the old spelling is an ordinary error)

- `type: carousel`.
- `on_tap:`, now `on_hold:`. `WatchFaceDelegate.onTap` never fires on a live
  face.
- A font `size:` given as a bare number, and `scale:`. Lengths are always
  `%r`/`px`.
- A pasted raw character in `icon:`, and later the `"U+XXXX"` string. Use a
  catalogue name or `icon: {codepoint: "U+XXXX"}`.
- Refresh tiers (`WfbCache.mc`, `catalog.Tier`).
- `config: colors:`. Use `config: style:`.
- `vertical_align: baseline`, renamed `bottom`.
- `modes: [always_on]`. Use `aod:` -- the schema error names
  the replacement.
- **Format 1** and `wfb migrate` (removed 2026-10-04): `format: 1` is an
  error. Every format 1 key is gone with it, among
  them the list form of `elements:` (`- id:`), `targets:`/`fonts:`/
  `palette:`/`hands:` at the top level, `color_scheme:`, `palette.x`/
  `config.colors.x` references, `type: shape`/`progress`/
  `complication_slot`, `rounded_rectangle`, `value:`+`format:` on text,
  `when_absent:`/`placeholder:`/`fallback:`, `vertical_align:`,
  `if_unavailable:`, `modes:`, the `static: true` flag, `glyph:`/
  `icon_for:` and the `icon_*` keys; a format 1 key in a format 2 file is
  a schema error naming its replacement.

## Not implemented

See `docs/limitations.md` §2 for the full table and why each item is not
built.

1. `image` elements and the `raw` escape hatch (ADR 0007). Both give a
   friendly error.
2. `overrides:` of a font, part colours or a `visible:` condition, the
   `touch:`/`api:` selectors, and `align:` on `text`/`icon`/`data`, whose
   justification is shared code: build errors.
3. Ticks drawn by a `style: scale` gauge itself (a radial `pattern`
   does them today).
4. `units:` on an expression or a `data` element.
5. **Phone-side settings beyond the export.** A Store export carries them
   for the `config:` axes on settings-menu watches. Phone settings on a
   native-editor device, wearer settings beyond `config:` and a `.SET`
   writer were decided against (ADR 0006 amendments). Do not revisit them
   without asking the user.
6. Catalogue generation from the SDK (ADR 0005 §1).
7. `catalog.Source.requires` is set on no source. ADR 0008's check 2 is
   otherwise built (`api-gated`: modules, fields, complication types); the
   hook is read by `sourceUnavailable` in `ts/src/availability.ts` for a future
   source whose read needs an extra function.
8. Sideloading from the editor (`wfb studio`): it builds and downloads a
   watch's `.prg`; copying it to the watch is by hand (as `wfb install`,
   item 10, is unbuilt).
9. CI runs only what needs no Garmin file: the type check and part of the
   fast suite, on the fixture device (`docs/development.md`, "Continuous
   integration"). The rest of the fast suite, the browser suite and the
   slow suite (`npm test`, `npm run test:browser`, `npm run test:slow` in
   `ts/`) run by hand.
10. `wfb install`.
11. A `pattern`'s or `data` element's own `aod: {font: ...}` override,
    any `font:` override naming a `face:` (vector) font, and
    `aod: {filled: ...}` on `type: polygon` (every other override key and
    a `text` element's baked-font override are built) -- all three are friendly build errors, whether the element writes
    the key or inherits it from a group (`Builder.aod_refusal`), never a
    silent no-op.
12. **Non-round screens** (research 16): rectangles resolve, lint,
    preview and build against real device files; every non-round
    shape's visible area is its simulator skin; 2-colour panels
    are black and white only, `palette-mono`; `anchor: subscreen`
    places an element in the Instinct window; `overrides:` patches an
    element's geometry per device id or shape.

13. **Reserved by format 2**, each a friendly "not
    implemented" error today: `components`/`use:`/`with:`, `effects:`, `outline:` on parts, the
    data widget's `parts:`/`arrange:`/`requires:`/`fallback:`, and an
    advisory `static-candidate` lint.
    `docs/limitations.md` §2. `outline:` on the element (every kind but
    `data`, `graph` and a ticked gauge) and on a group is built;
    only the per-part form stays reserved.
