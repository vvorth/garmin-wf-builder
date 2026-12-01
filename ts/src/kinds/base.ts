// The per-element-kind interface and its registry.
//
// Every element kind is one `ElementKind` subclass in its own module, which
// registers an instance here (`register`). `./index.ts` imports all nine,
// in schema order, so importing it fills the registry.
import type { Data, DataKey } from "../edit/yaml.ts";
import type { Builder } from "../ir/builder/index.ts";
import { discPerimeterOffsets, type Element, type Expression, type Face } from "../ir/model.ts";
import { ringGroups } from "../ir/rings.ts";
import type { Placed, PlacedPattern, ResolvedFont, Resolver } from "../layout.ts";
import type { Span } from "../diagnostics.ts";
import type { Curve } from "../ir/model.ts";
import type { PinnedTurn, SteppedTurn } from "../icons.ts";
import type { Box, Length } from "../units.ts";
import type { DrawContext, Op } from "../draw/program.ts";
import type { Constants } from "../emit/monkeyc/layout_constants.ts";

/** How to bake a synthetic icon font: its declared size, its glyphs, the glyph its size is measured on, and anti-aliasing. */
export class IconFont {
  readonly size: Length | null;
  readonly glyphs: string;
  readonly reference: string;
  readonly antialias: boolean;
  /**
   * Degrees clockwise every glyph is baked turned (0 is upright), or a radial
   * pair's turn resolved per device: one pinned turn, or a free-end icon's
   * steps, each step its own font.
   */
  readonly rotate: number | PinnedTurn | SteppedTurn;

  constructor(size: Length | null, glyphs: string, reference: string, antialias: boolean, rotate: number | PinnedTurn | SteppedTurn = 0) {
    this.size = size;
    this.glyphs = glyphs;
    this.reference = reference;
    this.antialias = antialias;
    this.rotate = rotate;
  }
}

/** One thing an element draws in a font it names: a custom `fonts:` entry or a synthetic icon font. */
export class TextRun {
  /** The element id, or `<pattern id>.parts.<part id>`. */
  label: string;
  /** A `fonts:` name, or an icon font key. */
  font: string;
  glyphs: Set<string> = new Set();
  /**
   * `glyphs` without the alphabets added for text only the watch knows: the
   * characters it can draw by this compiler's own rules. `null` when that is
   * `glyphs` itself.
   */
  known: Set<string> | null = null;
  /** It draws words the device supplies (a data element's `label:`): letters, though which is unknown. */
  draws_words = false;
  samples: string[] = [];
  sample_note: string | null = null;
  part_index: number | null = null;
  span: Span | null = null;
  unsupported: string | null = null;
  curve: Curve | null = null;
  /** Drawn only in the always-on frame. */
  aod_only = false;
  icon: IconFont | null = null;
  /** The runtime glyph chooser's table, key to glyph. */
  glyph_table: Map<string, string> | null = null;
  /** The rule names (built in, or the face's own: `Face.iconRule`) whose generated chooser (`IconGlyphs.<name>Icon`) picks this run's glyph on the watch. */
  rules: readonly string[] = [];

  constructor(label: string, font: string, init: Partial<Omit<TextRun, "label" | "font">> = {}) {
    this.label = label;
    this.font = font;
    Object.assign(this, init);
  }

  isVector(face: Face): boolean {
    return this.icon === null && face.fonts.get(this.font)!.isVector;
  }
}

/** Kind names, in schema order. */
export const NAMES = ["group", "shape", "text", "gauge", "icon", "graph", "data", "hands", "pattern"] as const;

/** The `type:`s one kind, `shape`, draws. */
export const PRIMITIVES: readonly string[] = ["rectangle", "circle", "line", "arc", "ellipse", "polygon"];

type Node = Map<DataKey, Data>;

/** The kind that builds an element node: its `type:`, except that every primitive is the `shape` kind's. */
export function kindOf(node: Node): string {
  const written = node.get("type");
  return PRIMITIVES.includes(written as string) ? "shape" : (written as string);
}

/** A primitive's shape, its `type:`; `null` for any other kind. */
export function shapeOf(node: Node): string | null {
  const written = node.get("type");
  return PRIMITIVES.includes(written as string) ? (written as string) : null;
}

/** `[code, what, notes]` when an `aod:` override key cannot apply to a kind. */
export type Refusal = [string, string, string[]];

/** The fields every kind shares, which `Builder` reads off the node before the kind builds the rest. */
export type Common = Pick<Element, "id" | "kind" | "at" | "modes" | "sleep_update" | "z" | "span" | "lint_allow"
  | "lint_reason" | "on_hold" | "visible" | "static" | "antialias" | "min_1px" | "aod_own_hide" | "aod_own" | "unsupported">;

/** A schema path: keys and list indices. */
export type SchemaPath = readonly (string | number)[];

/** One element kind's behaviour; every method has a default meaning "nothing to do here". */
/** A drag handle, as `liveHandle` reads it. */
export interface LiveHandleInput {
  kind: string;
  key?: string | string[];
  gain?: number;
}

export type LiveHandle = { consts: Record<string, number> } | { angle: string };

export abstract class ElementKind<E extends Element = Element> {
  /** The schema's own discriminator (`type: <name>`). */
  abstract readonly name: string;
  /** The IR class this kind builds. */
  abstract readonly irClass: abstract new () => E;
  /** Extra Monkey C symbols this kind's generated code may own, reserved per id. */
  readonly extraSymbols: readonly ((id: string) => string)[] = [];
  /** `[phrase, note]` when this kind can never be `static:`. */
  readonly staticForbidden: readonly [string, string] | null = null;
  /** Draws primitives, so `antialias:` reaches it as a runtime `Dc.setAntiAlias`. */
  readonly antialiased: boolean = false;
  /** Draws an `outline:` ring. */
  readonly ringed: boolean = false;

  /** Why this element, of a `ringed` kind, cannot draw an `outline:` ring yet, or `null`. */
  ringRefusal(_element: E): string | null {
    return null;
  }

  /** Build the IR element from a schema-valid node; `path` is its schema path. */
  abstract build(b: Builder, node: Node, common: Common, path: SchemaPath): Element | null;

  /** `[code, what, notes]` when an `aod:` override's `key` cannot apply to this kind. */
  aodRefusal(_key: string, _shape: string | null, _literalText: boolean): Refusal | null {
    return null;
  }

  // -- layout --

  /** Resolve one element for one device, inside its parent's box. */
  resolve(_r: Resolver, _element: E, _parent: Box, _depth: number): Placed {
    throw new Error(`${this.name}: resolve`);
  }

  /** Why this device does not draw `placed` at all, or `null` when it draws. */
  hiddenReason(_placed: Placed): string | null {
    return null;
  }

  /** Everything this element draws in a font it names. */
  textRuns(_element: E, _face: Face): TextRun[] {
    return [];
  }

  /** `[cx, cy, radius]` for a genuinely round element, else `null`. */
  circularExtent(_placed: Placed): [number, number, number] | null {
    return null;
  }

  // -- drawing --

  /** A short phrase for generated doc comments. */
  describe(placed: Placed): string {
    return placed.element.kind;
  }

  /** The element's drawing as one draw program (`draw/`); a group does not lower. */
  lower(_ctx: DrawContext, _placed: Placed): Op[] {
    throw new Error(`${this.name}: lower`);
  }

  /** Whether `absent: hide` still draws the value-independent parts, the program guarding the value itself. */
  drawsWhileAbsent(_element: E): boolean {
    return false;
  }

  /** The element's own `Layout` constants on one device. */
  layoutConstants(_prefix: string, _placed: Placed): Constants {
    return [];
  }

  /**
   * What the editor may redraw by itself while `handle` (one of
   * `studio/drag.ts`'s handles) is dragged: `{consts: {name: perPx}}`, each
   * `Layout` constant moving by `perPx` for every pixel the extent grows, or
   * `{angle: name}`, the arc constant a turn sets. `null` wherever the
   * outcome depends on layout the editor does not have; it then draws an
   * outline. Every declaration must predict the edit exactly.
   */
  liveHandle(_placed: Placed, _handle: LiveHandleInput): LiveHandle | null {
    return null;
  }

  // -- lint --

  /** How many extra draws of the element its widest ring costs: one per stamp offset, 1 for a grown copy or ring font. */
  ringDraws(element: E, face: Face): number {
    const widths = ringWidths(element, face);
    return discPerimeterOffsets(widths.length > 0 ? Math.max(...widths) : 1).length;
  }

  /**
   * Every `[label, colour, ring, allowBackdropMatch]` this element draws,
   * for the contrast lint: by default its own ink (or ring), then a data
   * element's icon colour. A gauge's track is decoration and not judged.
   */
  contrastSubjects(placed: Placed): ContrastSubject[] {
    const nonAod = placed.element.colorRoles().filter((r) => !r.aod);
    const ink = nonAod.find((r) => r.role === "ink");
    const ring = nonAod.find((r) => r.role === "ring");
    const allow = ink !== undefined ? !ink.is_glyph : placed.kind === "shape";
    const out: ContrastSubject[] = [[placed.id, ink?.expression ?? null, ring?.expression ?? null, allow]];
    for (const r of nonAod) if (r.role === "icon") out.push([`${placed.id}.icon.color`, r.expression, null, false]);
    return out;
  }
}

/** One colour a contrast check judges: `[label, colour, ring, allowBackdropMatch]`. */
export type ContrastSubject = [string, Expression | null, Expression | null, boolean];

/** The kind that handles a placed element. */
export function forPlaced(placed: Placed): ElementKind {
  return forElement(placed.element);
}

/**
 * Every width `element` draws a ring at, in first-seen order: its own
 * `outline:`, a text's `aod: {outline:}`, and its share of each outlined
 * group it sits in.
 */
export function ringWidths(element: Element, face: Face): number[] {
  const out: number[] = [];
  const rings = [element.outline];
  if (element.kind === "text" && element.aod !== null) rings.push(element.aod.outline);
  for (const outline of rings) if (outline !== null && !out.includes(outline.width)) out.push(outline.width);
  for (const ring of ringGroups(face.elements)) {
    if (ring.ids.has(element.id)) {
      const width = ring.widthOf(element.id);
      if (!out.includes(width)) out.push(width);
    }
  }
  return out;
}

const BY_NAME = new Map<string, ElementKind>();
const BY_CLASS = new Map<Function, ElementKind>();

export function register<E extends Element>(kind: ElementKind<E>): void {
  BY_NAME.set(kind.name, kind as unknown as ElementKind);
  BY_CLASS.set(kind.irClass, kind as unknown as ElementKind);
}

export function get(name: string): ElementKind {
  const kind = BY_NAME.get(name);
  if (kind === undefined) throw new Error(`no element kind ${name}`);
  return kind;
}

export function forElement(element: Element): ElementKind {
  const kind = BY_CLASS.get(element.constructor);
  if (kind === undefined) throw new Error(`no element kind for ${element.constructor.name}`);
  return kind;
}

export function names(): readonly string[] {
  return NAMES;
}

/** Every `[element, run]` in the design. */
export function faceTextRuns(face: Face): [Element, TextRun][] {
  return face.walk().flatMap((element) => forElement(element).textRuns(element, face).map((run): [Element, TextRun] => [element, run]));
}

/** The companion font a baked font's ringed glyphs are dilated into by `width` px. */
export function ringFontName(font: string, width = 1): string {
  return width === 1 ? `${font}_ring_glyphs` : `${font}_ring${width}_glyphs`;
}

/** `[ring font, base font, glyphs]` when `element`'s `width` px ring is one draw in a baked ring font. */
export function ringFont(element: Element, face: Face, width: number): [string, string, Set<string>] | null {
  const aod = element.aod;
  if (element.kind === "text" && aod !== null && aod.font !== null) return null;
  for (const run of forElement(element).textRuns(element, face)) {
    if (run.part_index !== null || run.aod_only) continue;
    if (run.icon !== null) return [ringFontName(run.font, width), run.font, new Set(run.icon.glyphs)];
    if (element.kind === "text" && !run.isVector(face)) return [ringFontName(run.font, width), run.font, run.glyphs];
  }
  return null;
}

/** Every ring font the design needs: ring font to `[base font, glyphs, width]`. */
export function ringFonts(face: Face): Map<string, [string, Set<string>, number]> {
  const out = new Map<string, [string, Set<string>, number]>();
  for (const element of face.walk()) {
    for (const width of ringWidths(element, face)) {
      const found = ringFont(element, face, width);
      if (found === null) continue;
      const [name, base, glyphs] = found;
      const seen = out.get(name)?.[1] ?? new Set<string>();
      out.set(name, [base, new Set([...seen, ...glyphs]), width]);
    }
  }
  return out;
}

/** Every `[placed, run]` of one device's placed items, in draw order. */
export function placedTextRuns(items: readonly Placed[], face: Face): [Placed, TextRun][] {
  return items.flatMap((placed) => forElement(placed.element).textRuns(placed.element, face).map((run): [Placed, TextRun] => [placed, run]));
}

/** The `ResolvedFont` layout decided for `run` on this device: a pattern part's, or the element's own. */
export function placedFont(placed: Placed, run: TextRun): ResolvedFont {
  if (run.part_index !== null) {
    const part = (placed as PlacedPattern).parts[run.part_index]!;
    if (part.shape !== "text") throw new Error(run.label);
    return part.font;
  }
  return (placed as unknown as { font: ResolvedFont }).font;
}
