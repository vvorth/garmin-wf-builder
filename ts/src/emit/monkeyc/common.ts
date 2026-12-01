// Shared small helpers and types for the Monkey C generation.
import type { AodOverride, Element, Expression, Face } from "../../ir/model.ts";
import { DataElement, slotOf, walkElements } from "../../ir/model.ts";
import { configDataIds, elementConstPrefix } from "../../ir/naming.ts";
import { SteppedTurn } from "../../icons.ts";
import * as kinds from "../../kinds/index.ts";
import { type Placed, PlacedText, type ResolvedFace } from "../../layout.ts";
import { stringLiteral } from "../../mcsource.ts";
import { VERSION } from "../../version.ts";
import type { WatchNumber } from "../../draw/program.ts";
import { isFloat, val } from "../../draw/barrel.ts";
import { Color } from "../../palette.ts";
import { floatRepr, truthy } from "../../py.ts";

export { type Guards, NO_GUARDS } from "../../availability.ts";

/** A layout constant whose value is not a plain number: a polygon's point array. */
export class McLiteral {
  readonly type: string;
  readonly code: string;

  constructor(type: string, code: string) {
    this.type = type;
    this.code = code;
  }
}

export const constPrefix = elementConstPrefix;

/** The view field a `fonts:` entry is loaded into, less its leading underscore. */
export function fontField(name: string): string {
  const parts = name.replaceAll("-", "_").split("_").filter((p) => p);
  return "font" + parts.map((p) => p.slice(0, 1).toUpperCase() + p.slice(1)).join("");
}

/**
 * The view field a `face:` font's draw reads. A font with a `fallback:` holds
 * a `Graphics.FontType` (the face, or the baked sheet) in its plain field, so
 * a curved draw reads its second, `VectorFont`-typed field instead: null
 * wherever the face is not built, which is every device drawing the fallback.
 */
export function vectorFontField(face: Face, name: string, curved: boolean): string {
  return curved && face.fonts.get(name)!.fallback !== null ? `${fontField(name)}Vector` : fontField(name);
}

/** The `Layout` function returning a `face:` font's loaded `fallback:` sheet, or null where the device builds the face. */
export function fallbackFontFunction(name: string): string {
  return `${fontField(name)}Fallback`;
}

/** The view field a baked font used only by an `aod: {font: ...}` override is loaded into. */
export function aodFontField(name: string): string {
  return `${fontField(name)}Aod`;
}

/** A colour expression's Monkey C, or `Graphics.COLOR_WHITE` when there is none. */
export function mcColor(expression: Expression | null): string {
  return expression === null ? "Graphics.COLOR_WHITE" : expression.code;
}

/** `aod: {dim: ...}` as an integer ratio, or `null` for no dimming. */
export type AodDim = [number, number] | null;

/** A colour dimmed: a pre-dimmed literal for a constant, else `WfbColor.dim`. */
function dimColorCode(expression: Expression | null, code: string, dim: [number, number]): string {
  const [num, den] = dim;
  if (expression === null || (expression.isConstant && !expression.varies)) {
    const value = expression !== null ? expression.constant : 0xffffff;
    return Color.parse(value).dim(num, den).asMonkeyc();
  }
  return `WfbColor.dim(${code}, ${num}, ${den})`;
}

/**
 * How this build restyles a draw call for the AMOLED always-on frame: every
 * override becomes an inline `_aod ? <aod> : <awake>` ternary. With `on`
 * false every method hands back the awake code unchanged.
 */
export class AodStyle {
  readonly on: boolean;

  constructor(on = false) {
    this.on = on;
  }

  /** `(_aod ? <override> : <awake>)`, or `awakeCode` alone with no override. */
  value(override: string | null, awakeCode: string): string {
    if (!this.on || override === null) return awakeCode;
    return `(_aod ? ${override} : ${awakeCode})`;
  }

  /** `Layout.<P>_<suffix>`, ternary against `Layout.<P>_AOD_<suffix>` when overridden. */
  layout(prefix: string, suffix: string, hasOverride: boolean): string {
    return this.value(hasOverride ? `Layout.${prefix}_AOD_${suffix}` : null, `Layout.${prefix}_${suffix}`);
  }

  /** One colour argument of an element shown in AOD: its override, else unchanged, either dimmed by its `dim:`. */
  color(element: Element, key: "color" | "track_color" | "icon_color", awakeCode: string | null = null): string {
    const expression = ((element as unknown as Record<string, unknown>)[key] ?? null) as Expression | null;
    const awake = awakeCode ?? mcColor(expression);
    if (!this.on || element.aod === null) return awake;
    return this.render(element.aod, element.aod[key], expression, awake);
  }

  /** `color`'s rule for one `hands`/`pattern` part. */
  partColor(element: Element, colorExpr: Expression | null): string {
    const awake = mcColor(colorExpr);
    if (!this.on || element.aod === null) return awake;
    return this.render(element.aod, element.aod.color, colorExpr, awake);
  }

  /** `asleep` (by default the awake colour) dimmed by the element's `dim:` in the AOD frame; `awake` otherwise. */
  dimmed(element: Element, asleep: Expression | null, awake: Expression | null = asleep): string {
    const awakeCode = mcColor(awake);
    if (!this.on || element.aod === null) return awakeCode;
    return this.render(element.aod, asleep !== awake ? asleep : null, awake, awakeCode);
  }

  private render(aod: AodOverride, override: Expression | null, expression: Expression | null, awakeCode: string): string {
    const asleep = override ?? expression;
    const asleepCode = override !== null ? override.code : awakeCode;
    if (aod.dim !== null) return this.value(dimColorCode(asleep, asleepCode, aod.dim), awakeCode);
    return override !== null ? this.value(asleepCode, awakeCode) : awakeCode;
  }
}

/** No AOD code at all. */
export const NO_AOD = new AodStyle();

/** One `outline:` ring for a kind's draw program to paint instead of its interior. */
export class RingPass {
  readonly color: string;
  readonly width: number;

  constructor(color: string, width = 1) {
    this.color = color;
    this.width = width;
  }

  get widthCode(): string {
    return String(this.width);
  }
}

/** `expr` grown by `times * amount`, folded to one literal when `amount` is one. */
export function plus(expr: string, amount: string, times = 1): string {
  if (/^\d+$/.test(amount.replace(/^-+/, ""))) {
    const value = times * Number(amount);
    return value >= 0 ? `${expr} + ${value}` : `${expr} - ${-value}`;
  }
  const sign = times > 0 ? "+" : "-";
  return Math.abs(times) === 1 ? `${expr} ${sign} ${amount}` : `${expr} ${sign} ${Math.abs(times)} * ${amount}`;
}

/** A bare `Float` literal: Python's `repr`, with a decimal point. */
export function mcFloat(value: number): string {
  const text = floatRepr(value);
  return text.includes(".") || text.includes("e") ? text : `${text}.0`;
}

/** The `y` a glyph draw hands `dc.drawText`: `bottom` subtracts the font's own height. */
export function glyphYExpr(yExpr: string, verticalAlign: string, fontExpr: string): string {
  if (verticalAlign !== "bottom") return yExpr;
  return `${yExpr} - dc.getFontHeight(${fontExpr})`;
}

/** `noun` with `a` or `an` before it. */
export function article(noun: string): string {
  return `${"aeiou".includes(noun.slice(0, 1).toLowerCase()) && noun.length > 0 ? "an" : "a"} ${noun}`;
}

/** `expr` moved `d` pixels, as Monkey C. */
export function shifted(expr: string, d: number): string {
  if (d === 0) return expr;
  return `${expr} ${d > 0 ? "+" : "-"} ${Math.abs(d)}`;
}

/** `a`, `a and b`, `a, b and c`, for a generated comment. */
export function andList(items: Iterable<string>): string {
  const list = [...items];
  if (list.length <= 1) return list.join("");
  return list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
}

/** One generated file, and where it belongs in the project. */
export interface SourceFile {
  path: string;
  text: string;
}

/** The design's path as a generated header names it: relative when it is, else the bare file name. */
export function sourceLabel(path: string): string {
  if (path.startsWith("/") || /^[A-Za-z]:\//.test(path) || path.startsWith("..")) return path.slice(path.lastIndexOf("/") + 1);
  return path.replace(/^\.\//, "");
}

export function header(face: Face, extra = ""): string {
  const lines = [
    `Generated by garmin-wf-builder ${VERSION} -- do not edit.`,
    `Source:    ${sourceLabel(face.source_path)}`,
    `Face:      ${face.name} (format ${face.format})`,
  ];
  if (extra) lines.push(extra);
  lines.push("Regenerate with `wfb build`.  Edits here are lost on the next build;");
  lines.push("hand-written Monkey C belongs in a `raw` element instead (ADR 0007).");
  return lines.join("\n");
}

/** Elements a hold does something with, in draw order. */
export function holdTargets(face: Face): Element[] {
  return face.walk().filter((e) => e.on_hold !== null);
}

/** The view's public bit mask of the hold targets drawn on the last frame. */
export const HOLDS_SHOWN = "holdsShown";

/**
 * Hold targets a `visible:` can hide, each owning one bit of `HOLDS_SHOWN`
 * in this order. A target that is or holds a static element is left out:
 * the static buffer is painted outside `onUpdate`, which resets the mask.
 */
export function gatedHolds(face: Face): Element[] {
  const statics = new Set(walkElements(face.staticRoots()));
  const gated = holdTargets(face).filter((target) => {
    const visible = target.visible;
    if (visible === null || (visible.constant !== null && truthy(visible.constant))) return false;
    return !walkElements([target]).some((e) => statics.has(e));
  });
  // ponytail: one 32-bit Number; a Long or a second field if a face ever needs more.
  if (gated.length > 32) throw new Error(`${gated.length} hold targets with 'visible:'; at most 32 are supported`);
  return gated;
}

/** The `HOLDS_SHOWN` bits `element` sets once its `visible:` holds: its own, and every enclosing target's. */
export function shownMask(face: Face, element: Element): number {
  let mask = 0;
  gatedHolds(face).forEach((target, bit) => {
    if (walkElements([target]).includes(element)) mask |= 1 << bit;
  });
  return mask >>> 0;
}

/** A `HOLDS_SHOWN` mask as Monkey C. */
export const maskLiteral = (mask: number): string => `0x${mask.toString(16)}`;

/** Every `data` element, in draw order. */
export function dataElements(face: Face): DataElement[] {
  return face.walk().filter((e): e is DataElement => e instanceof DataElement);
}

/** A delegate is needed for a hold target or for `config:`'s re-read. */
export function needsDelegate(face: Face): boolean {
  return holdTargets(face).length > 0 || face.hasConfig;
}

/** One declared slot the native editor can select, with every element that draws it. */
export class EditorSlot {
  readonly name: string;
  readonly unique: number;
  readonly elements: Element[];

  constructor(name: string, unique: number, elements: Element[]) {
    this.name = name;
    this.unique = unique;
    this.elements = elements;
  }

  get constPrefix(): string {
    return `CONFIG_DATA_${this.name.toUpperCase()}`;
  }

  get drawMethod(): string {
    return "drawSlot" + this.name.split("_").map((part) => part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase()).join("");
  }
}

/** Every slot some element draws, each with all its elements, in document order. */
export function editorSlots(face: Face): EditorSlot[] {
  const ids = configDataIds(face);
  const groups = new Map<string, Element[]>();
  for (const element of face.walk()) {
    const name = slotOf(element);
    if (name !== null && ids.has(name)) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(element);
    }
  }
  return [...groups].map(([name, elements]) => new EditorSlot(name, ids.get(name)!, elements));
}

/** The view's public accessor for its layout field. */
export const CONFIG_LAYOUT_METHOD = "configLayout";

/** Every bitmap font resource this view loads in `onLayout`, in first-appearance draw order, each ring font after its base. */
export function loadedFonts(resolved: ResolvedFace): string[] {
  const face = resolved.face;
  const loaded = [...new Set(kinds.placedTextRuns(resolved.items, face)
    .filter(([, run]) => !run.aod_only && !run.isVector(face) && !(run.icon?.rotate instanceof SteppedTurn)).map(([, run]) => run.font))];
  const after = new Map<string, number>();
  for (const [ring, [base]] of kinds.ringFonts(face)) {
    if (!loaded.includes(base)) continue;
    after.set(base, (after.get(base) ?? 0) + 1);
    loaded.splice(loaded.indexOf(base) + after.get(base)!, 0, ring);
  }
  return loaded;
}

/** Free-end radial icons' fonts: each a field holding the one step in use, loaded on the frame the step changes. */
export function steppedFonts(resolved: ResolvedFace): string[] {
  return [...new Set(kinds.placedTextRuns(resolved.items, resolved.face).filter(([, run]) => run.icon?.rotate instanceof SteppedTurn)
    .map(([, run]) => run.font))];
}

/** Baked fonts named only by a text's `aod: {font:}` override, loaded on entering sleep. */
export function aodOnlyFonts(resolved: ResolvedFace): string[] {
  const awake = new Set(loadedFonts(resolved));
  const out: string[] = [];
  for (const placed of resolved.items) {
    if (!(placed instanceof PlacedText)) continue;
    const aod = placed.element.aod;
    if (aod === null || aod.font === null || !aod.font_is_custom) continue;
    if (aod.font === placed.font.reference || awake.has(aod.font) || out.includes(aod.font)) continue;
    const spec = resolved.face.fonts.get(aod.font);
    if (spec === undefined || spec.isVector) continue;
    out.push(aod.font);
  }
  return out;
}

/** Every `face:` font a text or pattern text part draws with, in first-appearance draw order. */
export function vectorFontsUsedIn(resolved: ResolvedFace): string[] {
  const face = resolved.face;
  return [...new Set(kinds.placedTextRuns(resolved.items, face).filter(([, run]) => !run.aod_only && run.isVector(face)).map(([, run]) => run.font))];
}

/** The `face:` fonts with a `fallback:` that some element draws curved: each needs its `VectorFont`-typed second field. */
export function curvedFallbackFontsUsedIn(resolved: ResolvedFace): Set<string> {
  const face = resolved.face;
  return new Set(kinds.placedTextRuns(resolved.items, face)
    .filter(([, run]) => !run.aod_only && run.isVector(face) && run.curve !== null && face.fonts.get(run.font)!.fallback !== null)
    .map(([, run]) => run.font));
}

export function describe(placed: Placed): string {
  return kinds.forPlaced(placed).describe(placed);
}

/** A `Layout` constant's declared Monkey C type. */
export function mcType(value: WatchNumber | string | boolean | McLiteral): string {
  if (value instanceof McLiteral) return value.type;
  if (typeof value === "boolean") return "Boolean";
  if (typeof value === "string") return "String";
  return isFloat(value) ? "Float" : "Number";
}

export function mcBool(value: boolean): string {
  return value ? "true" : "false";
}

/** A `Layout` constant's value as Monkey C: a Float with a trailing `f`. */
export function mcNumber(value: WatchNumber | string | boolean | McLiteral): string {
  if (value instanceof McLiteral) return value.code;
  if (typeof value === "boolean") return mcBool(value);
  if (typeof value === "string") return stringLiteral(value);
  if (isFloat(value)) return `${floatRepr(val(value))}f`;
  return String(Math.trunc(val(value)));
}

