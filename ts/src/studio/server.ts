// `wfb studio`: the editor's server. Node only.
//
// The editor runs in the browser: the compiler, previews, the history
// (IndexedDB) and bundles in and out are all in its worker. The server
// sends what only this computer has, and builds:
//
// - the app (`ts/app/`, from `main.ts`), the worker and the canvas's
//   rasteriser (`src/raster/canvas.ts`), each bundled at start and served
//   under `/dist/`; `/static/` serves the page's files as they are, and
//   `/sw.js` the service worker that keeps them for working offline
//   (`src/studio/sw.ts`);
// - `GET /api/devices`: every installed device's `compiler.json`,
//   `simulator.json` and a digest of its `api.debug.xml` (the symbol tags
//   the compiler reads, a few percent of the file), and the SDK device
//   reference;
// - `GET /api/devices/<id>/extras`: the device's simulator skin and every
//   font file its metrics read, recorded as the compiler looks them up, so
//   the browser answers the same lookups the same way;
// - `GET /api/schema`, `GET /api/icon-font`;
// - `GET /help/<path>`: the README, `LICENSE`, `docs/` and `examples/`,
//   read-only, for the Help popup;
// - `POST /api/build?device=&stem=`: a face's bundle in, built with
//   `monkeyc`, its log and memory out; `GET /api/builds/<id>` its `.prg`,
//   for the newest builds;
// - `GET /api/sdk`: the SDK found (or none), whether Garmin lists a newer
//   one (`?refresh=1` asks Garmin again), a download under way, and where
//   the SDK Manager's downloads are; `GET /api/sdk/agreement`: Garmin's
//   Connect IQ Developer Agreement as its SDK page carries it; `POST
//   /api/sdk/download` (`{accept: true, version?}`): fetch the newest
//   Linux SDK (or `version`) into the folder `wfb init --download-sdk`
//   uses, the devices read again with the reference it gives, once it is in;
// - `GET /api/doctor`: `wfb doctor` as data.
//
// Every path the page and its workers ask for is relative, so the editor
// also works behind a proxy serving it under a sub-path (which strips it).
//
// Every request must name an IP address, `localhost`, the listening host or
// an `--allow-host` name in `Host`, and a build must come from the server's
// own page (`allowed`).
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { createGzip, gunzipSync, gzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import { DeviceDatabase } from "../devices/device.ts";
import { REPO_ROOT } from "../devices/node.ts";
import { Bag } from "../diagnostics.ts";
import { type FontFile, type FontFiles, locate, REGISTRY } from "../fonts/files.ts";
import { NodeFontFiles } from "../fonts/node.ts";
import { ICON_FONT, SCHEMA } from "../node.ts";
import { prgName } from "../build.ts";
import { doctorReport } from "../doctor.ts";
import { checkForNewerSdk, detectHost, downloadSdk, fetchAgreement, HOST_NAMES, SDK_MANAGER_DOWNLOADS, SDK_MANAGER_FOLDERS, SDK_PAGE, sdkDownloadFolder } from "../init.ts";
import { build as runBuild, Toolchain } from "../node_build.ts";
import { formatFixed } from "../py.ts";
import { MAX_UPLOAD_BYTES } from "./bundle.ts";
import { devices as listDevices } from "./inspect.ts";
import type { BuildResult, SdkDownload, SdkStatus } from "./protocol.ts";

const TS = join(REPO_ROOT, "ts");
const APP = join(TS, "app");

/**
 * A browser module, bundled at start from the sources (`entry` relative to
 * `ts/`), so a checkout serves its own. `external` names imports left for
 * the browser to fetch as they are.
 */
async function bundle(entry: string, external: string[] = [], format: "esm" | "iife" = "esm"): Promise<Uint8Array> {
  const esbuild = await import("esbuild");
  const built = await esbuild.build({
    entryPoints: [join(TS, entry)], bundle: true, format, platform: "browser", target: "es2023", write: false, logLevel: "silent", external,
  });
  return built.outputFiles[0]!.contents;
}
const LOOPBACK = ["127.0.0.1", "localhost", "::1"];
/** The builds kept for download; an older one's files are removed. */
const KEPT_BUILDS = 20;

/** `Host`'s name, brackets off an IPv6 address; null when it is missing or unreadable. */
function hostName(header: string | undefined): string | null {
  if (!header) return null;
  try {
    return new URL(`http://${header}`).hostname.replace(/^\[(.*)\]$/, "$1");
  } catch {
    return null;
  }
}

/**
 * `--allow-host`'s values as names: each value one name or several, comma
 * separated. A name is letters, digits, dots and dashes; anything else (a
 * port, a path, a space) is refused, since no request would ever match it.
 */
export function allowHostList(values: readonly string[]): string[] {
  const names = values.flatMap((v) => v.split(",")).map((n) => n.trim()).filter(Boolean);
  const bad = names.filter((n) => !/^[A-Za-z0-9.-]+$/.test(n));
  if (bad.length > 0) throw new Error(`--allow-host takes host names, comma separated; not ${bad.map((n) => `'${n}'`).join(", ")}`);
  return names;
}

/** The names `allowed` answers besides an IP address: `localhost`, the listening host and every `--allow-host`, as `hostName` reads them. */
export function hostNames(listenHost: string, allowHosts: readonly string[] = []): Set<string> {
  return new Set(["localhost", ...[listenHost, ...allowHosts].map((h) => hostName(h)).filter((h): h is string => h !== null)]);
}

/**
 * Whether a request may be answered: addressed to an IP address or one of
 * `names` (`hostNames`; null, any name: `--allow-any-host`; another name
 * only a DNS answer could point here is how a web page elsewhere reaches a
 * loopback server: DNS rebinding), and,
 * for a build, sent by this server's own page (a browser names the page's
 * origin on a cross-site POST).
 */
export function allowed(request: IncomingMessage, names: ReadonlySet<string> | null): boolean {
  const name = hostName(request.headers.host);
  if (name === null || !(names === null || isIP(name) !== 0 || names.has(name))) return false;
  const origin = request.headers.origin;
  if (request.method !== "GET" && request.method !== "HEAD" && origin !== undefined) {
    try {
      return new URL(origin).host === new URL(`http://${request.headers.host}`).host;
    } catch {
      return false;
    }
  }
  return true;
}
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".map": "application/json", ".ttf": "font/ttf", ".png": "image/png", ".svg": "image/svg+xml",
  ".md": "text/markdown; charset=utf-8", ".yaml": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".jpg": "image/jpeg", ".gif": "image/gif", "": "text/plain; charset=utf-8",
};
/** What `/help/` serves: the files a doc links to, never the compiler or the user's licensed `vendor/`. */
const HELP = /^(README\.md|LICENSE|docs\/.+|examples\/.+)$/;
/** The `api.debug.xml` tags `Device` reads: a function, a scope, a module, and a field (a symbol-table entry). */
const DIGEST_TAG = /<(functionEntry|apiScopeEntry|dataEntry)\b[^>]*>|<entry\b[^>]*\bfield="true"[^>]*>/g;
const ENTRY_SYMBOL = /\bsymbol="([^"]*)"/;

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/** A digest tag as `Device` needs it: a field entry cut to its symbol, every other tag whole. */
function digestTag(tag: string): string {
  if (!tag.startsWith("<entry")) return tag;
  const symbol = ENTRY_SYMBOL.exec(tag);
  return symbol === null ? "" : `<entry field="true" symbol="${symbol[1]}"/>`;
}

/** One device's files as the browser's `MemoryDeviceFiles` takes them: `compiler.json`, `simulator.json` and its `api.debug.xml` cut to the tags `Device` reads. */
function digestDevice(db: DeviceDatabase, id: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of ["compiler.json", "simulator.json"]) {
    const bytes = db.files.file(id, name);
    if (bytes !== undefined) files[name] = new TextDecoder().decode(bytes);
  }
  const xml = db.files.file(id, `${id}.api.debug.xml`);
  if (xml !== undefined) files[`${id}.api.debug.xml`] = [...new TextDecoder().decode(xml).matchAll(DIGEST_TAG)].map((m) => digestTag(m[0])).filter(Boolean).join("\n");
  return files;
}

/** The digest's tail, shared by every device: the SDK device reference, and the listing. */
function digestShared(db: DeviceDatabase): { references: Record<string, unknown>; listing: ReturnType<typeof listDevices> } {
  const references: Record<string, unknown> = {};
  for (const id of db.files.referenceIds()) references[id] = db.files.reference(id);
  // Listed here, where every skin and font file is at hand: the browser loads those per device, when needed.
  return { references, listing: listDevices(db) };
}

/** Every installed device's files (or the `only` named) and the reference, as the browser's `MemoryDeviceFiles` takes them. */
export function digest(db: DeviceDatabase, only?: readonly string[]): {
  devices: Record<string, Record<string, string>>; references: Record<string, unknown>; listing: ReturnType<typeof listDevices>;
} {
  const devices: Record<string, Record<string, string>> = {};
  for (const id of only ?? db.ids()) devices[id] = digestDevice(db, id);
  return { devices, ...digestShared(db) };
}

/**
 * `digest(db)` as JSON, gzipped, the form `GET /api/devices` keeps and
 * sends. It is written through a gzip stream one device at a time, so each
 * device's `api.debug.xml` (megabytes) is read, cut to its digest and let go
 * before the next is opened, and what the server keeps is the compressed
 * form alone: digesting every device at once and holding the JSON left the
 * server a hundred megabytes larger for the rest of its life.
 */
export async function gzippedDigest(db: DeviceDatabase): Promise<Buffer> {
  const gzip = createGzip();
  const chunks: Buffer[] = [];
  gzip.on("data", (chunk: Buffer) => chunks.push(chunk));
  const ended = new Promise<void>((done, fail) => {
    gzip.once("end", done);
    gzip.once("error", fail);
  });
  // The callback runs once the chunk is compressed, so one device's text is garbage before the next is read.
  const write = (text: string): Promise<void> => new Promise((done, fail) => gzip.write(text, (error) => (error ? fail(error) : done())));
  await write('{"devices":{');
  let first = true;
  for (const id of db.ids()) {
    await write(`${first ? "" : ","}${JSON.stringify(id)}:${JSON.stringify(digestDevice(db, id))}`);
    first = false;
  }
  const { references, listing } = digestShared(db);
  await write(`},"references":${JSON.stringify(references)},"listing":${JSON.stringify(listing)}}`);
  gzip.end();
  await ended;
  return Buffer.concat(chunks);
}

/** `files` with every lookup recorded: `[kind, argument, path or null]`, and the bytes once per path. */
class Recording implements FontFiles {
  readonly calls: [string, string, string | null][] = [];
  readonly bytes = new Map<string, Uint8Array>();
  private readonly files: FontFiles;

  constructor(files: FontFiles) {
    this.files = files;
  }

  private readonly seen = new Set<string>();

  private note(kind: string, argument: string, file: FontFile | undefined): FontFile | undefined {
    if (!this.seen.has(`${kind}\0${argument}`)) this.calls.push([kind, argument, file?.path ?? null]);
    this.seen.add(`${kind}\0${argument}`);
    if (file !== undefined) this.bytes.set(file.path, file.bytes);
    return file;
  }

  garmin(name: string, suffixes: readonly string[]): FontFile | undefined {
    return this.note("garmin", `${name}\0${suffixes.join(",")}`, this.files.garmin(name, suffixes));
  }

  registry(key: string): FontFile | undefined {
    return this.note("registry", key, this.files.registry(key));
  }
}

/**
 * One device's skin and the font files the compiler looks up for it: its
 * system fonts, measured through a database whose font files record every
 * lookup, the vector faces `faces` names, and the free-font registry's
 * `standIns` a `fallback: auto` bakes.
 */
export function extras(db: DeviceDatabase, id: string, fonts: FontFiles, faces: readonly string[], standIns: readonly string[] = []): unknown {
  const recording = new Recording(fonts);
  const recorded = new DeviceDatabase(db.files, recording);
  const device = recorded.get(id);
  for (const metric of device.systemFonts.values()) recorded.measure.systemFace(metric);
  for (const face of faces) {
    if (device.scalableFaces.includes(face)) locate(recording, device.scalableFaceFiles.get(face) ?? face, face);
  }
  for (const key of standIns) if (Object.hasOwn(REGISTRY.fonts, key)) recording.registry(key);
  const files: Record<string, string> = {};
  for (const [path, bytes] of recording.bytes) files[path] = base64(bytes);
  const skin = device.skinName;
  const skinBytes = skin !== null ? db.files.file(id, skin) : undefined;
  return { calls: recording.calls, files, skin: skin !== null && skinBytes !== undefined ? { name: skin, data: base64(skinBytes) } : null };
}

interface Built {
  prg: string;
  name: string;
  work: string;
}

function readBody(request: IncomingMessage): Promise<Uint8Array> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) {
        fail(new Error("too large"));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => done(new Uint8Array(Buffer.concat(chunks))));
    request.on("error", fail);
  });
}

interface Options {
  host: string;
  /** More names a request may address the server by: a remote machine's, a proxy's (`--allow-host`). */
  allowHosts?: readonly string[];
  /** Answer whatever name a request is addressed by (`--allow-any-host`): for debugging, open to DNS rebinding. */
  allowAnyHost?: boolean;
  port: number;
  db: DeviceDatabase;
  /** The devices read again, once an SDK installed from the editor gives them their reference. */
  reopenDb?: () => DeviceDatabase;
  devicesDir?: string | null;
  fontsDir: string | null;
}

/** Garmin's newest SDK fetched in the background; one at a time. */
class SdkInstaller {
  state: SdkDownload | null = null;
  installed = false;
  private readonly folder: string;
  private readonly onInstalled: () => void;
  constructor(folder: string, onInstalled: () => void) {
    this.folder = folder;
    this.onInstalled = onInstalled;
  }

  get busy(): boolean {
    return this.state !== null && (this.state.phase === "downloading" || this.state.phase === "unpacking");
  }

  /** Begin, unless one is under way. */
  start(version?: string): boolean {
    if (this.busy) return false;
    const state: SdkDownload = { phase: "downloading", received: 0, total: null, version: version ?? null, message: "" };
    this.state = state;
    downloadSdk(this.folder, {
      version,
      log: (line) => { state.message = line; console.log(`wfb: ${line}`); },
      progress: (received, total) => { state.received = received; state.total = total; },
      unpacking: () => { state.phase = "unpacking"; },
    }).then((sdk) => {
      state.phase = "done";
      state.version = sdk.version;
      state.message = `installed SDK ${sdk.version} at ${sdk.root}`;
      this.installed = true;
      this.onInstalled();
    }, (error: unknown) => {
      state.phase = "failed";
      state.message = (error as Error).message;
      console.error(`wfb: the SDK download failed: ${state.message}`);
    });
    return true;
  }
}

/** Run the server until Ctrl-C. */
export async function serve(options: Options): Promise<void> {
  const { host, port } = options;
  const inContainer = process.env["WFB_CONTAINER"] === "1";
  // The container's entrypoint answers any name on purpose: there, the published port is the boundary.
  if (options.allowAnyHost && !inContainer) {
    console.error("warning: --allow-any-host answers requests addressed by any name, so a web page whose name points at this "
      + "computer can read the editor; use --allow-host NAME for a name you trust");
  }
  const running = await start(options);
  const shown = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host;
  console.log(`wfb studio on http://${shown}:${running.port}/  (faces are kept in the browser)`);
  if (!LOOPBACK.includes(host)) {
    if (inContainer) {
      console.log(`in a container: anyone who reaches the published port can run builds, so publish it to the host's loopback (-p 127.0.0.1:${port}:${port}) or behind a proxy you trust`);
    } else {
      console.error(`warning: listening on ${host}, not loopback: anyone who can reach this port can run builds on this computer`);
    }
  }
  await new Promise<void>((done) => process.once("SIGINT", () => done()));
  await running.close();
}

/** The server listening (`port` 0: any free port); `close` stops it and removes its builds. */
export async function start({ host, allowHosts = [], allowAnyHost = false, port, db: initialDb, reopenDb, devicesDir = null, fontsDir }: Options): Promise<{ port: number; close: () => Promise<void> }> {
  let db = initialDb;
  const fonts = new NodeFontFiles(fontsDir);
  let digested: Promise<Buffer> | null = null;
  const extrasCache = new Map<string, Buffer>();
  const inContainer = process.env["WFB_CONTAINER"] === "1";
  const hostOs = detectHost(inContainer);
  // The container is Linux whatever runs it, and the Linux SDK is what Garmin lets a script fetch.
  const canDownload = inContainer || hostOs === "linux";
  const installer = new SdkInstaller(sdkDownloadFolder(inContainer), () => {
    // The SDK gives the devices their reference: read them again, and send fresh digests.
    if (reopenDb === undefined) return;
    try {
      db = reopenDb();
      digested = null;
      extrasCache.clear();
    } catch (error) {
      console.error(`wfb: the devices could not be read again: ${(error as Error).message}`);
    }
  });
  const sdkStatus = async (refresh: boolean): Promise<SdkStatus> => {
    const toolchain = Toolchain.discover();
    const newer = toolchain === null ? null : await checkForNewerSdk(toolchain.version, refresh ? { maxAgeMs: 0 } : {});
    return {
      sdk: toolchain === null ? null : { version: toolchain.version, install: toolchain.install, copied: toolchain.copied },
      newer: newer === null ? null : { version: newer.version },
      download: installer.state, canDownload, downloadFolder: sdkDownloadFolder(inContainer), inContainer,
      manager: { downloads: SDK_MANAGER_DOWNLOADS, folders: SDK_MANAGER_FOLDERS, names: HOST_NAMES, page: SDK_PAGE },
      reloadNeeded: installer.installed,
      devices: { root: (db.files as { root?: string }).root ?? "", count: db.ids().length },
    };
  };
  // WFB_ACCEPT_LICENSE=1 is the user's acceptance given up front: with no SDK, fetch one as the server starts.
  if (process.env["WFB_ACCEPT_LICENSE"] === "1" && canDownload && Toolchain.discover() === null) {
    console.log("wfb: no Connect IQ SDK found; WFB_ACCEPT_LICENSE=1, so downloading the newest from Garmin");
    installer.start();
  }
  const builds = new Map<string, Built>();
  const names = allowAnyHost ? null : hostNames(host, allowHosts);
  let building = false;
  const scratch = mkdtempSync(join(tmpdir(), "wfb-studio-builds-"));
  const worker = await bundle("src/studio/worker.ts");
  const raster = await bundle("src/raster/canvas.ts");
  // the page imports the rasteriser as `./raster.js`, which the browser fetches as `dist/raster.js`
  const app = await bundle("app/main.ts", ["./raster.js"]);
  // a classic script, which every browser runs as a service worker
  const serviceWorker = await bundle("src/studio/sw.ts", [], "iife");
  // esbuild runs as a child process it keeps for later builds, about 100 MB
  // resident; nothing here bundles again until the next start, so it is
  // stopped (a later `bundle` would start it afresh).
  await (await import("esbuild")).stop();

  const send = (response: ServerResponse, status: number, body: string | Uint8Array, type: string, headers: Record<string, string> = {}): void => {
    response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
    response.end(body);
  };
  const sendJson = (response: ServerResponse, status: number, value: unknown): void => send(response, status, JSON.stringify(value), "application/json");
  const sendFile = (response: ServerResponse, root: string, relative: string): void => {
    const path = normalize(join(root, relative));
    if (!path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) {
      sendJson(response, 404, { error: "not found" });
      return;
    }
    send(response, 200, readFileSync(path), TYPES[extname(path)] ?? "application/octet-stream");
  };

  const build = async (zip: Uint8Array, device: string, stem: string): Promise<BuildResult> => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const work = join(scratch, id);
    const files = unzipSync(zip);
    for (const [path, bytes] of Object.entries(files)) {
      const target = resolve(work, "face", path);
      if (!target.startsWith(join(work, "face") + sep)) throw new Error(`${path} points outside the bundle`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    const started = performance.now();
    const bag = new Bag();
    const cwd = process.cwd();
    let result;
    try {
      // Paths in the log read as the face's own, relative to its folder.
      process.chdir(join(work, "face"));
      result = await runBuild("face.yaml", { output: join(work, "out"), bag, devicesOnly: [device], db, toolchain: Toolchain.discover() });
    } finally {
      process.chdir(cwd);
    }
    const prg = result?.products.get(device) ?? null;
    const stats = result?.memory.get(device);
    const ok = result !== null && bag.ok() && prg !== null;
    const log = bag.render({ verbose: true }) + (result !== null && result.products.size === 0 && bag.ok() ? "\n\nthe build left no .prg" : "");
    if (ok) {
      builds.set(id, { prg: prg!, name: prgName(stem, result!.face.version, device), work });
      // a Map keeps insertion order: the first is the oldest
      for (const [old, kept] of [...builds].slice(0, Math.max(0, builds.size - KEPT_BUILDS))) {
        rmSync(kept.work, { recursive: true, force: true });
        builds.delete(old);
      }
    } else rmSync(work, { recursive: true, force: true });
    return {
      ok, device, log: log.trim(), seconds: Number(formatFixed((performance.now() - started) / 1000, 1)),
      memory: stats ? `${stats.total.toLocaleString("en-US")} B / ${stats.limit.toLocaleString("en-US")} B (${formatFixed(100 * stats.total / stats.limit, 1)}%)` : null,
      download: ok ? `api/builds/${id}` : null,
    };
  };

  const server = createServer(async (request, response) => {
    try {
      if (!allowed(request, names)) {
        return sendJson(response, 403, { error: "this server answers only its own page, at an IP address, localhost, --host or an --allow-host name" });
      }
      const url = new URL(request.url ?? "/", "http://wfb");
      const path = url.pathname;
      if (path === "/" || path === "/index.html") return sendFile(response, APP, "index.html");
      if (path.startsWith("/static/")) return sendFile(response, APP, path.slice("/static/".length));
      if (path === "/dist/app.js") return send(response, 200, app, "text/javascript; charset=utf-8");
      if (path === "/dist/worker.js") return send(response, 200, worker, "text/javascript; charset=utf-8");
      if (path === "/dist/raster.js") return send(response, 200, raster, "text/javascript; charset=utf-8");
      if (path === "/sw.js") return send(response, 200, serviceWorker, "text/javascript; charset=utf-8");
      if (path.startsWith("/help/")) {
        // Folded the host's way (a `\` is a separator on Windows), then
        // matched against HELP slash-separated.
        const relative = normalize(decodeURIComponent(path.slice("/help/".length)));
        return HELP.test(relative.split(sep).join("/")) ? sendFile(response, REPO_ROOT, relative) : sendJson(response, 404, { error: "not found" });
      }
      if (path === "/api/schema") return send(response, 200, readFileSync(SCHEMA), "application/schema+json");
      if (path === "/api/sdk") return sendJson(response, 200, await sdkStatus(url.searchParams.get("refresh") === "1"));
      if (path === "/api/sdk/agreement") {
        const agreement = await fetchAgreement();
        return agreement === null
          ? sendJson(response, 404, { error: `the agreement could not be read from Garmin's page; it is at ${SDK_PAGE}`, url: SDK_PAGE })
          : sendJson(response, 200, agreement);
      }
      if (path === "/api/sdk/download" && request.method === "POST") {
        const body = JSON.parse(Buffer.from(await readBody(request)).toString("utf8") || "{}") as { accept?: unknown; version?: unknown };
        if (body.accept !== true) return sendJson(response, 400, { error: "the download needs Garmin's Connect IQ Developer Agreement accepted (accept: true)" });
        if (!canDownload) return sendJson(response, 403, { error: `the Linux SDK is what can be fetched here; on ${hostOs === "unknown" ? "this computer" : HOST_NAMES[hostOs]} the SDK Manager installs the SDK` });
        if (!installer.start(typeof body.version === "string" ? body.version : undefined)) return sendJson(response, 409, { error: "an SDK download is already under way" });
        return sendJson(response, 202, { started: true });
      }
      if (path === "/api/doctor") return sendJson(response, 200, await doctorReport({ devicesDir, fontsDir }));
      if (path === "/api/icon-font") {
        if (!existsSync(ICON_FONT)) return sendJson(response, 404, { error: "the icon font is not installed: run ./tools/setup-env.sh" });
        return send(response, 200, readFileSync(ICON_FONT), "font/ttf", { "Cache-Control": "private, max-age=86400" });
      }
      if (path === "/api/devices") {
        // One promise, so requests arriving together digest once, and the gzipped form is all that stays; a failure is not kept.
        digested ??= gzippedDigest(db).catch((error: unknown) => {
          digested = null;
          throw error;
        });
        const compressed = await digested;
        const gzip = /\bgzip\b/.test(String(request.headers["accept-encoding"] ?? ""));
        return send(response, 200, gzip ? compressed : gunzipSync(compressed), "application/json", {
          ...(gzip ? { "Content-Encoding": "gzip" } : {}), "Cache-Control": "private, max-age=3600",
        });
      }
      const extra = /^\/api\/devices\/([^/]+)\/extras$/.exec(path);
      if (extra) {
        const id = decodeURIComponent(extra[1]!);
        const faces = (url.searchParams.get("faces") ?? "").split(",").filter(Boolean).sort();
        const standIns = (url.searchParams.get("stand_ins") ?? "").split(",").filter(Boolean).sort();
        const cacheKey = `${id}\0${faces.join(",")}\0${standIns.join(",")}`;
        if (!extrasCache.has(cacheKey)) extrasCache.set(cacheKey, gzipSync(JSON.stringify(extras(db, id, fonts, faces, standIns))));
        return send(response, 200, extrasCache.get(cacheKey)!, "application/json", { "Content-Encoding": "gzip", "Cache-Control": "private, max-age=3600" });
      }
      if (path === "/api/build" && request.method === "POST") {
        if (building) return sendJson(response, 409, { error: "a build is already running; wait for it to finish" });
        building = true;
        try {
          const body = await readBody(request);
          return sendJson(response, 200, await build(body, url.searchParams.get("device") ?? "", url.searchParams.get("stem") || "face"));
        } finally {
          building = false;
        }
      }
      const download = /^\/api\/builds\/([0-9a-f]+)$/.exec(path);
      if (download) {
        const done = builds.get(download[1]!);
        if (done === undefined || !existsSync(done.prg)) return sendJson(response, 404, { error: `there is no such build; the newest ${KEPT_BUILDS} builds last until the editor stops` });
        return send(response, 200, readFileSync(done.prg), "application/octet-stream", { "Content-Disposition": `attachment; filename="${done.name}"` });
      }
      sendJson(response, 404, { error: "not found" });
    } catch (error) {
      sendJson(response, 400, { error: (error as Error).message });
    }
  });

  await new Promise<void>((done) => server.listen(port, host, done));
  return {
    port: (server.address() as { port: number }).port,
    close: () => new Promise<void>((done) => server.close(() => {
      rmSync(scratch, { recursive: true, force: true });
      done();
    })),
  };
}

