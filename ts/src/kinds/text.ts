// `type: text`: a bound or literal string, optionally curved onto a
// `face:` (vector) font.
import * as catalog from "../catalog.ts";
import * as conversion from "../conversion.ts";
import { type StringValues, stringValues } from "../expr.ts";
import type { Data, DataKey } from "../edit/yaml.ts";
import * as formatting from "../formatting.ts";
import type { Builder } from "../ir/builder/index.ts";
import { type Element, type Expression, readsData, Text, TextSegment } from "../ir/model.ts";
import {
  bakedHalfLine, HIDDEN_BY_FONT, justify, longer, type Placed, PlacedText, replaceFields, type Resolver, resolvedCurve, textInk,
  withoutVcenter,
} from "../layout.ts";
import { quoted, str } from "../py.ts";
import { type Box, roundPx as round } from "../units.ts";
import type { Reading } from "../template.ts";
import { type Common, ElementKind, type Refusal, register, ringFont, TextRun } from "./base.ts";
import {
  AodDimmed, AodRestyled, AodStr, Bin, Blank, Color, Comment, Concat, Const, type DrawContext, Font,
  IfAod, IfAwake, IfNotNull, LetText, LoadFont, Local, type Op, type Paint, Reading as ReadingOp, RingColor, SetColor, Shifted,
  type Str, StrLit, Text as DrawText,
} from "../draw/program.ts";
import { flt } from "../draw/barrel.ts";
import { type AodStyle, aodFontField, constPrefix, fontField, vectorFontField } from "../emit/monkeyc/common.ts";
import type { Constants } from "../emit/monkeyc/layout_constants.ts";
import { aodOutlineChoice, discPerimeterOffsets, type Face, type Outline } from "../ir/model.ts";
import { formatG } from "../py.ts";
import * as vocab from "../vocab.ts";

type Node = Map<DataKey, Data>;

/** `antialias:` on a `text` element: a per-element key on a shared font resource. */
function rejectTextAntialias(b: Builder, node: Node, element: Text): void {
  const span = b.doc.span(node, "antialias");
  const notes = element.font_is_custom
    ? [`put it on 'fonts: ${element.font}: antialias:' instead -- the font this element references`]
    : [`this element uses the system font ${quoted(element.font)}, which `
      + "has no 'antialias:' of its own to set -- only a custom 'fonts:' entry does"];
  b.bag.error("text-antialias", `${element.id}: 'antialias:' is not accepted on a 'text' element`, span, { notes });
}

type Units = [Expression, string, Expression, string[], number];

/** `units:`: the bound value rewritten to display in the wearer's units, or `null` once reported. */
function applyUnits(b: Builder, node: Node, value: Expression | null, reading: Reading | null): Units | null {
  const system = str(node.get("units"));
  const elementId = str(node.get("id") ?? "?");
  const span = b.doc.span(node, "units");
  if (value === null || reading === null) {
    if (reading === null) {
      b.bag.error("units", `${elementId}: 'units:' converts the reading in a placeholder, and this text is fixed`, span);
    }
    return null;
  }
  const raw = reading.expr.trim();
  const source = catalog.CATALOG.get(raw);
  const found = conversion.conversionFor(source);
  if (found === null) {
    const convertible = [...catalog.CATALOG].filter(([, s]) => conversion.conversionFor(s) !== null).map(([path]) => path).sort();
    const what = source !== undefined && source.unit
      ? `${quoted(raw)} is in ${source.unit}, which 'units:' does not convert`
      : `${quoted(raw)} is not a single source with a unit 'units:' converts`;
    b.bag.error("units", `${elementId}: ${what}`, b.doc.span(node, "text"), {
      notes: ["'units:' converts a placeholder that is exactly one of: " + convertible.join(", "),
        "write the bare source; the conversion replaces any "
        + "hand-written scaling such as 'activity.distance / 100000.0'"],
    });
    return null;
  }
  const converted = b.readingExpression(node, reading, "text", conversion.convertedText(raw, found, system));
  const label = b.compileExpression(conversion.labelText(found, system), span, "units");
  if (converted === null || label === null) return null;
  return [converted, system, label, conversion.labels(found, system), found.digits];
}

/** A duration `format:` reads seconds, so a bare source in minutes, hours or days is rewritten to seconds. */
function inSeconds(b: Builder, node: Node, value: Expression, reading: Reading): Expression {
  const spec = reading.format;
  if (spec === null || !formatting.isDuration(spec, value.value.type)) return value;
  const raw = reading.expr.trim();
  const source = catalog.CATALOG.get(raw);
  const factor = source !== undefined ? conversion.SECONDS_PER_UNIT.get(source.unit ?? "") ?? null : null;
  if (factor === null || factor === 1) return value;
  const scaled = b.readingExpression(node, reading, "text", `${raw} * ${factor}`);
  return scaled === null ? value : scaled;
}

/** The readings after the first of a template with several placeholders. */
function buildMore(b: Builder, node: Node, element: Text, entries: Reading[]): TextSegment[] {
  if (entries.length === 0) return [];
  if (node.has("units")) {
    b.bag.error("format", `${element.id}: 'units:' converts the reading of a text with `
      + `one placeholder, and this text has ${entries.length + 1}`, b.doc.span(node, "units"),
    { notes: ["give the converted reading a text element of its own"] });
  }
  const absent = node.get("absent");
  if (absent instanceof Map && absent.has("value")) {
    b.bag.error("format", `${element.id}: 'absent: {value:}' substitutes the reading of `
      + `a text with one placeholder, and this text has ${entries.length + 1}`, b.fallbackSpan(node), {
      notes: ["write 'absent: hide' or a text to draw instead "
        + "('absent: {text: \"--\"}'); the text is absent when any reading is"],
    });
  }
  const out: TextSegment[] = [];
  for (const entry of entries) {
    let value = b.readingExpression(node, entry);
    if (value === null) continue;
    value = inSeconds(b, node, value, entry);
    const fmt = entry.format ?? "{}";
    b.checkFormat(node, value, fmt);
    out.push(TextSegment.create({ value, format: fmt }));
  }
  return out;
}

/** `{unit}` in a template (or its `aod:` twin) is the label of a `units:` conversion, so it needs one. */
function checkUnitField(b: Builder, node: Node, element: Text): void {
  if (node.has("units")) return;
  const aod = node.get("aod");
  const ownAod = element.aod_own ?? new Map<string, unknown>();
  const checks: [string, unknown, ReturnType<Builder["doc"]["span"]>][] = [
    ["text", element.format, b.doc.span(node, "text")],
    ["aod.text", ownAod.get("text"), aod instanceof Map ? b.doc.span(aod, "text") : null],
  ];
  for (const [where, spec, span] of checks) {
    if (spec && formatting.hasUnitField(str(spec))) {
      b.bag.error("format", `${element.id}.${where}: '{unit}' is the label of a `
        + "'units:' conversion, and this element has no 'units:'", span,
      { notes: ["add 'units: auto' to show the wearer's own units"] });
    }
  }
}

function source(value: Expression): catalog.Source | null {
  return value.sources.length > 0 ? catalog.get(value.sources[0]!) ?? null : null;
}

/** The widest label `{unit}` can show, or `""` without `units:`. */
function widestLabel(element: Text): string {
  let best = "";
  for (const label of element.unit_labels) if (Array.from(label).length > Array.from(best).length) best = label;
  return best;
}

/** The strings a string-typed value can yield (`stringValues`), or `null` for any other type. */
function strings(value: Expression): StringValues | null {
  return value.value.type === "string" && value.ast !== null ? stringValues(value.ast) : null;
}

/** The widest string a `fallback:` could render, through the value's own format spec. */
function fallbackWidest(fallback: Expression, spec: string, unitWidest = ""): string {
  if (fallback.value.type === "string" && fallback.constant !== null) return str(fallback.constant);
  return formatting.widest(spec, source(fallback), fallback.value.type, fallback.scale, { unitWidest, strings: strings(fallback) });
}

/**
 * The widest string this text can draw: its literal, or its readings,
 * placeholder and fallback. `measure`, the font's width, picks among the
 * literals a string `?:` can yield; without it the longest wins.
 */
function widestText(element: Text, measure: ((text: string) => number) | null = null): string {
  if (element.literal !== null) return element.literal;
  if (element.value === null) return "";
  const spec = element.format || "{}";
  let widest = formatting.widest(spec, source(element.value), element.value.value.type, element.value.scale,
    { digits: element.unit_digits, unitWidest: widestLabel(element), strings: strings(element.value), measure });
  for (const [value, moreSpec] of element.segments().slice(1)) {
    widest += formatting.widest(moreSpec, source(value), value.value.type, value.scale, { strings: strings(value), measure });
  }
  if (element.absent === "placeholder" && element.placeholder) widest = longer(widest, element.placeholder);
  if (element.absent === "fallback" && element.fallback !== null) widest = longer(widest, fallbackWidest(element.fallback, spec, widestLabel(element)));
  return widest;
}

/**
 * The characters the element's font must hold, and those its `aod: {font:}`
 * override must; `open: false` without the alphabets for text only the watch
 * knows (`formatting.glyphs`).
 */
function textGlyphs(element: Text, open = true): [Set<string>, Set<string>] {
  if (element.literal !== null) return [new Set(element.literal), new Set(element.literal)];
  if (element.value === null) return [new Set(), new Set()];
  const spec = element.format || "{}";
  const options = { digits: element.unit_digits, unitLabels: element.unit_labels, strings: strings(element.value), open };
  const valueGlyphs = formatting.glyphs(spec, source(element.value), element.value.value.type, element.value.scale, options);
  const glyphs = new Set(valueGlyphs);
  const aod = element.aod;
  const aodSpec = aod !== null && aod.format !== null ? aod.format : spec;
  const aodGlyphs = aodSpec === spec ? new Set(valueGlyphs)
    : formatting.glyphs(aodSpec, source(element.value), element.value.value.type, element.value.scale, options);
  for (const [value, moreSpec] of element.segments().slice(1)) {
    for (const c of formatting.glyphs(moreSpec, source(value), value.value.type, value.scale, { strings: strings(value), open })) glyphs.add(c);
  }
  if (element.placeholder) for (const c of element.placeholder) glyphs.add(c);
  if (element.absent === "fallback" && element.fallback !== null) {
    const fallback = element.fallback;
    const more = fallback.value.type === "string" && fallback.constant !== null ? new Set(str(fallback.constant))
      : formatting.glyphs(spec, source(fallback), fallback.value.type, fallback.scale, { strings: strings(fallback), open });
    for (const c of more) glyphs.add(c);
  }
  return [glyphs, aodGlyphs];
}

/** `aodOutlineChoice` for this element's AOD frame; `null` when it is not drawn in AOD. */
function aodRing(element: Text): Outline | null {
  if (element.aod === null) return null;
  return aodOutlineChoice(element.outline, element.aod);
}

/** The ring font this element draws its `width` px ring with, or `null` when it stamps. */
export function bakedRing(element: Element, face: Face, width: number): string | null {
  const found = ringFont(element, face, width);
  return found !== null ? found[0] : null;
}

/** The local a `width` px ring font is read into. */
export function bakedRingLocal(width: number): string {
  return width === 1 ? "ringFont" : `ringFont${width}`;
}

/**
 * Whether the text is a centred upright line in a baked font, drawn
 * top-justified from `<ID>_HALF` above its `y` rather than with
 * `TEXT_JUSTIFY_VCENTER` (`bakedHalfLine`). A system or `face:` font keeps
 * VCENTER (a `face:` font with a baked `fallback:` too: the shared call is
 * the vector one), and so does a text whose `aod: {font:}` swaps the font,
 * whose line height differs between the frames.
 */
function centredBaked(p: PlacedText): boolean {
  const element = p.element;
  return p.font.is_custom && !p.font.is_vector && element.vertical_align === "center" && p.curve.style === null
    && (element.aod === null || element.aod.font === null);
}

class TextKind extends ElementKind<Text> {
  readonly name = "text";
  readonly irClass = Text;
  override readonly ringed = true;

  build(b: Builder, node: Node, common: Common): Element {
    const [literal, readings] = b.textReadings(node);
    const first = readings[0] ?? null;
    let value = first !== null ? b.readingExpression(node, first) : null;
    let units: Units | null = null;
    if (node.has("units")) {
      units = applyUnits(b, node, value, first);
      if (units !== null) value = units[0];
    } else if (value !== null && first !== null) {
      value = inSeconds(b, node, value, first);
    }
    const [align, verticalAlign] = b.alignment(node);
    const color = b.colorExpression(node, "color");
    const element = Text.create({
      ...common, value, literal, format: first !== null ? first.format : null, color, align, vertical_align: verticalAlign,
      ...b.absence(node),
    });
    if (units !== null) [, element.units, element.unit_label, element.unit_labels, element.unit_digits] = units;
    if (value !== null) element.more = buildMore(b, node, element, readings.slice(1));
    checkUnitField(b, node, element);
    const fontOk = b.resolveFont(node, element);
    if (node.has("antialias")) rejectTextAntialias(b, node, element);
    const fontIsVector = b.isVectorFont(element.font, element.font_is_custom);
    const fontNote = b.fontKindNote(element.font, element.font_is_custom);
    if (node.has("curve")) {
      element.curve = b.buildCurve(node, element.id, { verticalAlign: element.vertical_align, fontOk, fontIsVector, fontNote });
    }
    // On a text reading data, `unsupported:` also governs a source the device lacks.
    if (fontOk && node.has("unsupported") && !element.inSubscreen && !readsData(element)) b.checkUnsupported(node, element.id, fontIsVector, fontNote);
    if (node.has("outline")) element.outline = b.buildOutline(node, "outline", element.id, element);
    const ownAodFormat = element.aod_own !== null && element.aod_own.has("text");
    const aodFormatSpan = ownAodFormat ? b.doc.span(node.get("aod"), "text") ?? b.doc.span(node, "aod") : null;
    if (value !== null) {
      const nullable = element.segments().find(([v]) => v.nullable)?.[0] ?? value;
      b.checkAbsence(node, element, nullable, element.absent, element.placeholder, element.fallback);
      b.checkFormat(node, value, element.format);
      if (ownAodFormat && element.aod_own !== null) {
        // An `aod: {text:}` inherited from a group is checked once inheritance is resolved.
        b.checkFormatSpec(value, str(element.aod_own.get("text")), aodFormatSpan);
      }
    } else if (first === null) {
      // A fixed `text:` has no reading for its `aod:` twin to restyle.
      const refusal = b.aodRefusal("text", "text", null, true);
      if (ownAodFormat && refusal !== null) {
        const [code, what, notes] = refusal;
        b.bag.error(code, `${element.id}.aod.text: ${what}`, aodFormatSpan, { notes });
      }
    }
    b.checkOtherAbsence(node, element, "color", element.color);
    b.checkReachableSubstitute(node, element, "'color'", element.segments().map(([v]) => v), [element.color]);
    return element;
  }

  override textRuns(element: Text): TextRun[] {
    const aod = element.aod;
    const aodFont = aod !== null && aod.font_is_custom ? aod.font : null;
    if (!element.font_is_custom && aodFont === null) return [];
    const [glyphs, aodGlyphs] = textGlyphs(element);
    // With no font of its own, the AOD frame draws its `aod: {text:}` in this one, which then needs its glyphs too.
    if (aod !== null && aodFont === null) for (const c of aodGlyphs) glyphs.add(c);
    const [known, aodKnown] = textGlyphs(element, false);
    if (aod !== null && aodFont === null) for (const c of aodKnown) known.add(c);
    const runs: TextRun[] = [];
    if (element.font_is_custom) {
      const widest = widestText(element);
      // Every literal a string `?:` can pick must be in the font, not only the widest.
      const picks = element.segments().flatMap(([value]) => strings(value)?.literals ?? []);
      runs.push(new TextRun(element.id, element.font, {
        glyphs, known, samples: [widest, ...picks], sample_note: `the widest rendering of this element is ${quoted(widest)}`,
        span: element.span, unsupported: element.unsupported, curve: element.curve,
      }));
    }
    // Whatever the element's own font is, this baked one draws asleep, and it needs the glyphs.
    if (aodFont !== null) runs.push(new TextRun(element.id, aodFont, { glyphs: aodGlyphs, span: element.span, aod_only: true }));
    return runs;
  }

  override hiddenReason(placed: Placed): string | null {
    return (placed as PlacedText).font.available ? null : HIDDEN_BY_FONT;
  }

  override resolve(r: Resolver, element: Text, parent: Box, depth: number): Placed {
    const font = r.textFont(element.font, element.font_is_custom, element.curve);
    const widest = widestText(element, (text) => font.width(text));
    const width = font.width(widest);
    const lineHeight = font.lineHeight;
    const [x, y] = r.point(element.at, parent);
    let curve = resolvedCurve(element.curve);
    if (element.curve !== null && curve.style === "radial" && element.curve.radius !== null) {
      curve = replaceFields(curve, {
        radius_px: round(r.extent(element.curve.radius, parent, "minor", 0, null, element.resolved_min_1px, "curve.radius")),
      });
    }
    // The box holds whichever ring is wider, awake or AOD.
    const aodRing = element.aod !== null ? element.aod.outline : null;
    const ringPx = Math.max(...[element.outline, aodRing].map((ring) => (ring !== null ? ring.width : 0)));
    const box = textInk(x, y, width, lineHeight, element.align, element.vertical_align, {
      curveStyle: curve.style, angleGarmin: curve.angle_garmin, radiusPx: curve.radius_px, direction: curve.direction,
      metric: font.metric, pad: ringPx, device: r.device,
    }).box();
    return PlacedText.create({
      element, box: box.rounded(), center: [round(x), round(y)], depth, anchor_point: [round(x), round(y)],
      justify: justify(element), font: font.resolved(), widest, measured_width: round(width),
      width_is_estimated: font.baked === null, curve, line_height: lineHeight,
    });
  }

  override aodRefusal(key: string, _shape: string | null, literalText: boolean): Refusal | null {
    if (key === "text" && literalText) return ["format", "'aod: {text:}' restyles a placeholder, and this text is fixed", []];
    return null;
  }

  override lower(ctx: DrawContext, placed: Placed): Op[] {
    const p = placed as PlacedText;
    const element = p.element;
    const aod = ctx.aod;
    const prefix = constPrefix(p.id);
    const ops: Op[] = [];
    const text = TextKind.text(ctx, element, ops);
    const x = Const(`${prefix}_X`, p.anchor_point[0]), y = Const(`${prefix}_Y`, p.anchor_point[1]);
    const curve = p.curve;
    const angle = curve.style !== null ? Const(`${prefix}_ANGLE`, flt(curve.angle_garmin)) : null;
    const radius = curve.style === "radial" ? Const(`${prefix}_RADIUS`, curve.radius_px) : null;
    const main = TextKind.font(ctx, p, ops);
    // A centred baked line: top-justified from `_HALF` above `_Y`, never VCENTER (`bakedHalfLine`). Its ring font shares the line.
    const half = centredBaked(p) ? Const(`${prefix}_HALF`, bakedHalfLine(p.line_height)) : null;
    const [lineY, flags, valign] = half !== null ? [Bin("-", y, half), withoutVcenter(p.justify), "top"]
      : [y, p.justify, element.vertical_align];
    const draw = (font: Font, dx = 0, dy = 0): DrawText => {
      const interior = dx === 0 && dy === 0 && font === main;
      return DrawText(Shifted(x, dx), Shifted(lineY, dy), font, text, flags, valign, {
        align: element.align, style: curve.style, angle, radius, direction: curve.direction, box: interior ? p.innerBox : null,
      });
    };
    const ringOps = (paint: Paint, width: number): Op[] => {
      const baked = p.font.is_vector ? null : bakedRing(element, ctx.resolved.face, width);
      if (baked === null) return [SetColor(paint), ...discPerimeterOffsets(width).map(([dx, dy]) => draw(main, dx, dy))];
      const local = bakedRingLocal(width);
      const ring = Font(local, { baked, metric: p.font.metric });
      return [LoadFont(local, `_${fontField(baked)}`, { onNull: "none" }), IfNotNull(local, [SetColor(paint), draw(ring)])];
    };
    const body: Op[] = [];
    if (ctx.ring !== null) {
      body.push(...ringOps(RingColor(), ctx.ring.width));
    } else {
      body.push(...TextKind.ring(element, aod, ringOps));
      body.push(SetColor(AodRestyled(element, "color")), draw(main));
    }
    if (p.font.is_vector) {
      const field = vectorFontField(ctx.resolved.face, p.font.reference, curve.style !== null);
      ops.push(LoadFont("font", `_${field}`, { onNull: "none" }), IfNotNull("font", body));
    } else {
      ops.push(...body);
    }
    return ops;
  }

  /** The string drawn, appending the `placeholder:`/`fallback:` local it needs to `ops`. */
  private static text(ctx: DrawContext, element: Text, ops: Op[]): Str {
    if (element.literal !== null) return StrLit(element.literal);
    const value = element.value!;
    const unit = element.unit_label;
    const segments = element.segments();
    const first = ReadingOp(element.format || "{}", value, unit);
    let text: Str = segments.length === 1 ? first : Concat([first, ...segments.slice(1).map(([v, spec]) => ReadingOp(spec, v))]);
    if (ctx.aod.on && element.aod !== null && element.aod.format !== null) {
      text = AodStr(ReadingOp(element.aod.format, value, unit), text);
    }
    if ((element.absent === "placeholder" || element.absent === "fallback") && ctx.value_guards.length > 0) {
      let initial: Str;
      ops.push(Comment(vocab.absent(element as never)));
      if (element.absent === "placeholder") initial = StrLit(element.placeholder ?? "");
      else initial = ReadingOp(element.format || "{}", element.fallback!, unit);
      ops.push(LetText(initial, text, ctx.value_guards), Blank());
      return Local("text");
    }
    return text;
  }

  /** The font every draw names, appending its loading to `ops`. */
  private static font(ctx: DrawContext, placed: PlacedText, ops: Op[]): Font {
    const element = placed.element;
    const aod = ctx.aod;
    const metric = placed.font.metric;
    // A `face:` font drawn from its baked `fallback:` here: the same code, the sheet in the preview.
    if (placed.font.fallback) return Font("font", { baked: placed.font.reference, metric });
    if (placed.font.is_vector) return Font("font", { metric, vector: true });
    let overrideCode: string | null = null;
    let asleep: Font | null = null;
    if (aod.on && element.aod !== null && element.aod.font !== null) {
      const override = element.aod.font;
      if (!element.aod.font_is_custom) {
        overrideCode = `Graphics.${override}`;
        asleep = Font(overrideCode, { metric: ctx.resolved.device.systemFonts.get(override) ?? null });
      } else {
        const spec = ctx.resolved.face.fonts.get(override);
        if (spec !== undefined && !spec.isVector && override !== placed.font.reference) {
          overrideCode = `_${aodFontField(override)}`;
          asleep = Font(overrideCode, { baked: override });
        }
      }
    }
    if (!placed.font.is_custom) {
      const code = aod.value(overrideCode, `Graphics.${placed.font.reference}`);
      return Font(code, { metric, asleep: asleep !== null ? { ...asleep, code } : null });
    }
    const field = `_${fontField(placed.font.reference)}`;
    if (overrideCode !== null) {
      const final = "fontFinal";
      ops.push(LoadFont("font", field, { onNull: "none" }),
        LoadFont(final, `_aod ? ${overrideCode} : font`, { note: "no font resource for this frame" }), Blank());
      return Font(final, { baked: placed.font.reference, metric, asleep: { ...asleep!, code: final } });
    }
    ops.push(LoadFont("font", field), Blank());
    return Font("font", { baked: placed.font.reference, metric });
  }

  /** The `outline:` ring ahead of the interior, for the awake frame and the always-on one. */
  private static ring(element: Text, aod: AodStyle, ringOps: (paint: Paint, width: number) => Op[]): Op[] {
    const awake = element.outline;
    if (!aod.on || element.aod === null) return awake !== null ? [...ringOps(Color(awake.color), awake.width), Blank()] : [];
    const asleep = aodRing(element);
    if (awake === null && asleep === null) return [];
    if (awake === null || asleep === null) {
      const only = (asleep ?? awake)!;
      const drawn = ringOps(Color(only.color), only.width);
      return [awake === null ? IfAod(drawn) : IfAwake(drawn), Blank()];
    }
    if (asleep.width !== awake.width) {
      return [IfAod(ringOps(Color(asleep.color), asleep.width), ringOps(Color(awake.color), awake.width)), Blank()];
    }
    return [...ringOps(AodDimmed(element, asleep.color, awake.color), awake.width), Blank()];
  }

  override layoutConstants(prefix: string, placed: Placed): Constants {
    const p = placed as PlacedText;
    let note = `widest rendering "${p.widest}" is ${p.measured_width} px`;
    if (p.width_is_estimated) note += " (estimated)";
    const out: Constants = [
      [`${prefix}_X`, p.anchor_point[0], ""],
      [`${prefix}_Y`, p.anchor_point[1], ""],
      [`${prefix}_WIDTH`, p.measured_width, note],
    ];
    if (centredBaked(p)) {
      out.push([`${prefix}_HALF`, bakedHalfLine(p.line_height),
        `the line is drawn from this far above Y: half its ${p.line_height} px line rounded up, plus the 1 px a baked glyph drops`]);
    }
    if (p.curve.style !== null) {
      const authorNote = p.curve.style === "radial"
        ? `${formatG(p.curve.angle_degrees)}deg clockwise from 12 o'clock`
        : `${formatG(p.curve.angle_degrees)}deg clockwise rotation from upright`;
      out.push([`${prefix}_ANGLE`, flt(p.curve.angle_garmin), `${authorNote}, in Garmin's convention`]);
      if (p.curve.style === "radial") out.push([`${prefix}_RADIUS`, p.curve.radius_px, ""]);
    }
    return out;
  }

  override ringDraws(element: Text, face: Face): number {
    return bakedRing(element, face, 1) !== null ? 1 : super.ringDraws(element, face);
  }

  override describe(placed: Placed): string {
    return (placed as PlacedText).element.value !== null ? "text" : "fixed text";
  }
}

register(new TextKind());
