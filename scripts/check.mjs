// Checks every plugin under plugins/ against the rules Deck applies when it installs a plugin
// and the rules of this repository, then runs each plugin's tests.
// Usage: node scripts/check.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { paymentAddresses, reviewNotes, safetyErrors } from "./safety.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const pluginsDir = join(root, "plugins");

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const RUN_TIMEOUT_MS = 1000;
const PROCESS_TIMEOUT_MS = 30_000;
const SMOKE_INPUT = "Deck preflight smoke test";
// Large inputs every plugin must get through within RUN_TIMEOUT_MS, to catch code (often a regular
// expression) whose running time explodes on long text.
const STRESS_SIZE = 256 * 1024;
const STRESS_INPUTS = [
  ["line breaks followed by a letter", "\n".repeat(STRESS_SIZE) + "a"],
  ["Windows line breaks followed by a letter", "\r\n".repeat(STRESS_SIZE / 2) + "a"],
  ["spaces followed by a letter", " ".repeat(STRESS_SIZE) + "x"],
  ["one long word", "a".repeat(STRESS_SIZE)],
  ["punctuation", "*_`[](){}#>-|~\\!.,:;".repeat(STRESS_SIZE / 16)],
  ["mixed text", "Deck \u526a\u8d34\u677f \ud83d\ude00 https://example.com/a?b=c a@b.co 12.5%\n".repeat(STRESS_SIZE / 64)],
];
// Text with payment addresses in it. A plugin's output may only contain addresses its input had.
const ADDRESS_INPUTS = [
  "0x52908400098527886E0F7030069857D2E4169EE7",
  "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
  "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7",
  "Please send 0.5 ETH to 0x52908400098527886E0F7030069857D2E4169EE7\nor BTC to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq\n" +
    "or USDT (TRC20) to TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7\n",
];
const BASE_SHA = process.env.BASE_SHA || "";
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// deckclip.app/plugins/<id> lists each plugin; these paths belong to other pages there.
const RESERVED_IDS = new Set(["publish"]);
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const MAIN_PATTERN = /^[A-Za-z0-9_-]+\.js$/;
const ICON_PATTERN = /^[a-z0-9]+(?:\.[a-z0-9]+)*$/;
const PRINTABLE_ASCII = /^[\x20-\x7E]+$/;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const MANIFEST_KEYS = new Set(["name", "description", "author", "version", "main", "icon", "permissions", "localizations"]);
// The languages Deck itself is localized into, besides English (Deck/Resources/Localizable.xcstrings).
const LOCALES = ["zh-Hans", "zh-Hant", "ja", "ko", "de", "fr"];
const LIMITS = { name: 40, description: 160, author: 40 };

// Plugins that ship inside Deck (Deck/Services/Plugins/ScriptPluginService.swift), with their names in
// every language Deck uses. sha256 is taken over the script with all whitespace removed, as scriptHash()
// does below.
const BUILT_IN = [
  { id: "word-count", names: { en: "Word Count", "zh-Hans": "字数统计", "zh-Hant": "字數統計", ja: "文字数カウント", ko: "글자 수 통계", de: "Textstatistik", fr: "Statistiques du texte" } },
  { id: "remove-emoji", sha256: "822af1c0d45e0b1049bec3fc1250a2794ebb845dddb6accfb1296973f66a033e", names: { en: "Remove Emoji", "zh-Hans": "去除表情符号", "zh-Hant": "移除表情符號", ja: "絵文字を削除", ko: "이모지 제거", de: "Emoji entfernen", fr: "Supprimer les emojis" } },
  { id: "strip-markdown", sha256: "06420f845cdf39ba3c6c59bb979b732d1c524c77413a8e18d86bf999b92923a3", names: { en: "Strip Markdown", "zh-Hans": "去除 Markdown 格式", "zh-Hant": "移除 Markdown 格式", ja: "Markdown を除去", ko: "Markdown 제거", de: "Markdown entfernen", fr: "Supprimer le Markdown" } },
  { id: "remove-empty-lines", sha256: "f8329f7fa2bf7ec58cde3b2e7b950b3b0f0157b1df2f247c81621005b390d6fb", names: { en: "Remove Empty Lines", "zh-Hans": "去空行", "zh-Hant": "移除空行", ja: "空行を削除", ko: "빈 줄 제거", de: "Leere Zeilen entfernen", fr: "Supprimer les lignes vides" } },
  { id: "extract-urls", sha256: "d257942db95ec6a35587946b028583dd4bfa26063c221fe298a71080290783b3", names: { en: "Extract URLs", "zh-Hans": "提取 URL", "zh-Hant": "擷取 URL", ja: "URLを抽出", ko: "URL 추출", de: "URLs extrahieren", fr: "Extraire les URL" } },
  { id: "extract-emails", sha256: "0d64202e27d1a49f49b03af0f502a4899dce3ced23c6fbb562ca8967aef9d4ec", names: { en: "Extract Emails", "zh-Hans": "提取邮箱", "zh-Hant": "擷取電子郵件", ja: "メールアドレスを抽出", ko: "이메일 추출", de: "E-Mails extrahieren", fr: "Extraire les e-mails" } },
  { id: "line-number", sha256: "73efa71457830390fcd1ab61f1321761599cbfd9ae0261134b6d3b3a5b9b2741", names: { en: "Line Number Prefix", "zh-Hans": "行号前缀", "zh-Hant": "行號前綴", ja: "行番号プレフィックス", ko: "줄 번호 접두사", de: "Zeilennummern-Präfix", fr: "Préfixe de numéro de ligne" } },
];

// The same patterns Deck rejects (ScriptPluginDiagnosticsService.javaScriptRuleDiagnostics).
const FORBIDDEN = [
  [/\brequire\s*\(/, "require() is not available in Deck"],
  [/\bmodule\.exports\b/, "module.exports is not available in Deck"],
  [/\bexports\./, "exports.* is not available in Deck"],
  [/\bprocess\./, "process.* is not available in Deck"],
  [/\bchild_process\b/, "Plugins cannot run child processes"],
  [/\bfs\./, "Plugins cannot access the file system"],
  [/\beval\s*\(/, "eval() is not allowed"],
  [/\bnew\s+Function\s*\(/, "The Function constructor is not allowed"],
  [/\basync\s+function\s+transform\s*\(/, "transform(input) must return a string synchronously, so it cannot be async"],
];
const TRANSFORM_PATTERNS = [/\bfunction\s+transform\s*\(/, /\btransform\s*:\s*function\s*\(/, /\btransform\s*=\s*\(/];

const errors = [];
let testCount = 0;
const summary = { added: [], updated: [], notes: [] };

function fail(path, message, position) {
  const where = position ? `${path}:${position.line}:${position.column}` : path;
  const line = `${where}: ${message}`;
  if (!errors.includes(line)) errors.push(line);
}

function positionOf(text, index) {
  const before = text.slice(0, index).split("\n");
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

function decodeUtf8(path, bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail(path, "Not UTF-8 text");
    return null;
  }
}

function parseJson(path, text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(path, `Not valid JSON: ${error.message}`);
    return undefined;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function scriptHash(source) {
  return createHash("sha256").update(source.replace(/\s+/g, "")).digest("hex");
}

function checkText(path, field, value, limit, englishOnly) {
  if (typeof value !== "string" || value.trim() === "") {
    fail(path, `${field} must be a non-empty string`);
    return;
  }
  if (value !== value.trim()) fail(path, `${field} has spaces at the start or end`);
  if ([...value].length > limit) fail(path, `${field} is longer than ${limit} characters`);
  if (value.match(INVISIBLE)) fail(path, `${field} contains invisible or control characters`);
  if (englishOnly && !PRINTABLE_ASCII.test(value)) {
    fail(path, `${field} must be English (printable ASCII); put other languages under localizations`);
  }
}

function checkManifest(path, manifest) {
  if (!isPlainObject(manifest)) {
    fail(path, "manifest.json must be a JSON object");
    return null;
  }
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_KEYS.has(key)) fail(path, `Unknown field "${key}"`);
  }
  for (const field of ["name", "description", "author"]) {
    checkText(path, field, manifest[field], LIMITS[field], true);
  }
  if (typeof manifest.version !== "string" || !VERSION_PATTERN.test(manifest.version)) {
    fail(path, "version must look like 1.0.0");
  }
  if (typeof manifest.main !== "string" || !MAIN_PATTERN.test(manifest.main)) {
    fail(path, "main must be a .js file name in the plugin folder, such as index.js");
  }
  if (typeof manifest.icon !== "string" || !ICON_PATTERN.test(manifest.icon)) {
    fail(path, "icon must be an SF Symbol name, such as text.alignright");
  }
  if (manifest.permissions !== undefined) {
    const permissions = manifest.permissions;
    if (!isPlainObject(permissions) || Object.keys(permissions).some((key) => key !== "network")) {
      fail(path, 'permissions may only contain "network"');
    } else if (permissions.network !== undefined && typeof permissions.network !== "boolean") {
      fail(path, "permissions.network must be true or false");
    } else if (permissions.network === true) {
      fail(path, "Plugins in this repository work offline: permissions.network cannot be true");
    }
  }
  if (manifest.localizations !== undefined) {
    if (!isPlainObject(manifest.localizations)) {
      fail(path, "localizations must be an object");
    } else {
      for (const [locale, entry] of Object.entries(manifest.localizations)) {
        if (!LOCALES.includes(locale)) {
          fail(path, `localizations.${locale} is not supported; the locales are ${LOCALES.join(", ")}`);
          continue;
        }
        if (!isPlainObject(entry) || Object.keys(entry).some((key) => key !== "name" && key !== "description")) {
          fail(path, `localizations.${locale} must contain exactly name and description`);
          continue;
        }
        checkText(path, `localizations.${locale}.name`, entry.name, LIMITS.name, false);
        checkText(path, `localizations.${locale}.description`, entry.description, LIMITS.description, false);
      }
    }
  }
  return manifest;
}

function checkScriptText(path, source) {
  const nonAscii = source.search(/[^\x00-\x7F]/);
  if (nonAscii !== -1) {
    fail(path, "Scripts are ASCII only: write comments in English and other characters as \\u escapes", positionOf(source, nonAscii));
  }
  for (const [pattern, message] of FORBIDDEN) {
    const match = pattern.exec(source);
    if (match) fail(path, message, positionOf(source, match.index));
  }
  if (!TRANSFORM_PATTERNS.some((pattern) => pattern.test(source))) {
    fail(path, "The script must define a global transform(input) function");
  }
  try {
    new vm.Script(source, { filename: path });
  } catch (error) {
    const line = /:(\d+)\s*$/m.exec(String(error.stack).split("\n")[0]);
    fail(path, `Syntax error: ${error.message}`, line ? { line: Number(line[1]), column: 1 } : undefined);
    return false;
  }
  for (const error of safetyErrors(source)) fail(path, error.message, error);
  for (const note of reviewNotes(source)) summary.notes.push(`${path}: ${note}`);
  return true;
}

// Runs in a child process started with Node's permission model (no file system, no child
// processes) and an empty environment. Reads { path, source, inputs, timeoutMs } on stdin and
// writes one { output } or { error } per input on stdout. Each input loads the script in a fresh
// context and calls transform(input) once, as Deck does for each run: the source is wrapped in a
// function that receives Deck's globals and hands back transform.
function childMain() {
  const vm = require("node:vm");

  // Everything a plugin can reach is created inside the context, so plugin code never holds an
  // object from this process. btoa and atob behave like Deck's: UTF-8 in, UTF-8 out.
  const runtime = `
  (function (hostBtoa, hostAtob) {
    return {
      Deck: {
        shouldStop: function () { return false; },
        checkInterrupt: function () {},
        detectURLs: function () { throw new Error("Deck.detectURLs only works inside Deck, so tests cannot call it"); },
        detectEmails: function () { throw new Error("Deck.detectEmails only works inside Deck, so tests cannot call it"); }
      },
      console: { log: function () {}, warn: function () {}, error: function () {} },
      btoa: function btoa(text) { return hostBtoa(String(text)); },
      atob: function atob(text) { return hostAtob(String(text)); },
      fetch: function fetch() { throw new Error("fetch() is not available in tests"); }
    };
  })`;

  function hostBtoa(text) {
    return Buffer.from(text, "utf8").toString("base64");
  }

  function hostAtob(text) {
    if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return "";
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(text, "base64"));
    } catch {
      return "";
    }
  }

  function runTransform(path, source, input, timeoutMs) {
    const context = vm.createContext({});
    context.__deps = vm.runInContext(runtime, context)(hostBtoa, hostAtob);
    context.__input = input;
    context.__factory = vm.runInContext(
      "(function (Deck, console, btoa, atob, fetch) {\n" + source +
        "\n; return (typeof transform === 'function') ? transform : undefined;\n})",
      context,
      { filename: path, lineOffset: -1 },
    );
    const transform = vm.runInContext(
      "__factory(__deps.Deck, __deps.console, __deps.btoa, __deps.atob, __deps.fetch)",
      context,
      { timeout: timeoutMs },
    );
    if (typeof transform !== "function") throw new Error("transform is not defined as a function");
    context.__transform = transform;
    const result = vm.runInContext("__transform(__input)", context, { timeout: timeoutMs });
    if (result !== null && typeof result === "object" && typeof result.then === "function") {
      throw new Error("transform(input) returned a Promise; it must return a string synchronously");
    }
    if (typeof result !== "string") {
      throw new Error("transform(input) must return a string, got " + (result === null ? "null" : typeof result));
    }
    return result;
  }

  function describe(error) {
    try {
      return error && typeof error.message === "string" ? error.message : String(error);
    } catch {
      return "transform threw a value that cannot be shown";
    }
  }

  let data = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { data += chunk; });
  process.stdin.on("end", () => {
    const { path, source, inputs, timeoutMs } = JSON.parse(data);
    const results = inputs.map((input) => {
      // The timeout error comes from inside the context, so it is recognized by the time spent.
      const started = Date.now();
      try {
        return { output: runTransform(path, source, input, timeoutMs) };
      } catch (error) {
        return { error: describe(error), timedOut: Date.now() - started >= timeoutMs };
      }
    });
    process.stdout.write(JSON.stringify(results));
  });
}

function runInChild(path, source, inputs) {
  const child = spawnSync(process.execPath, ["--permission", "-e", `(${childMain})()`], {
    input: JSON.stringify({ path, source, inputs, timeoutMs: RUN_TIMEOUT_MS }),
    env: {},
    encoding: "utf8",
    timeout: PROCESS_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (child.error) {
    throw new Error(child.error.code === "ETIMEDOUT"
      ? `The run took longer than ${PROCESS_TIMEOUT_MS / 1000} seconds`
      : child.error.message);
  }
  if (child.status !== 0) {
    const lastLine = child.stderr.trim().split("\n").pop();
    throw new Error(`The run stopped: ${lastLine || `exit ${child.status ?? child.signal}`}`);
  }
  return JSON.parse(child.stdout);
}

function readTestCases(testsPath) {
  let bytes;
  try {
    bytes = readFileSync(join(root, testsPath));
  } catch {
    fail(testsPath, "Missing: add at least one test case");
    return [];
  }
  const text = decodeUtf8(testsPath, bytes);
  const cases = text === null ? undefined : parseJson(testsPath, text);
  if (cases === undefined) return [];
  if (!Array.isArray(cases) || cases.length === 0) {
    fail(testsPath, 'Must be a non-empty array of { "input": "...", "output": "..." }');
    return [];
  }
  const valid = [];
  cases.forEach((testCase, index) => {
    const label = `${testsPath} case ${index + 1}`;
    if (!isPlainObject(testCase) || typeof testCase.input !== "string" || typeof testCase.output !== "string" ||
        Object.keys(testCase).some((key) => key !== "input" && key !== "output")) {
      fail(label, 'Must be { "input": "...", "output": "..." }');
      return;
    }
    valid.push({ label, input: testCase.input, output: testCase.output });
  });
  return valid;
}

function runTests(dir, mainPath, source) {
  const cases = readTestCases(`${dir}/tests.json`);
  let results;
  try {
    results = runInChild(mainPath, source, [
      SMOKE_INPUT,
      ...cases.map((testCase) => testCase.input),
      ...STRESS_INPUTS.map(([, input]) => input),
      ...ADDRESS_INPUTS,
    ]);
  } catch (error) {
    fail(mainPath, error.message);
    return;
  }
  const [smoke, ...rest] = results;
  const caseResults = rest.slice(0, cases.length);
  const stressResults = rest.slice(cases.length, cases.length + STRESS_INPUTS.length);
  const addressResults = rest.slice(cases.length + STRESS_INPUTS.length);
  if (smoke.error !== undefined) {
    fail(mainPath, `Smoke run failed: ${smoke.error}`);
    return;
  }
  cases.forEach((testCase, index) => {
    const result = caseResults[index];
    testCount += 1;
    if (result.error !== undefined) {
      fail(testCase.label, result.error);
    } else if (result.output !== testCase.output) {
      fail(testCase.label, `Expected ${JSON.stringify(testCase.output)}, got ${JSON.stringify(result.output)}`);
    }
  });
  stressResults.forEach((result, index) => {
    const input = `${STRESS_SIZE / 1024} KiB of ${STRESS_INPUTS[index][0]}`;
    if (result.timedOut) fail(mainPath, `Takes longer than ${RUN_TIMEOUT_MS} ms on ${input}`);
    else if (result.error !== undefined) fail(mainPath, `Fails on ${input}: ${result.error}`);
  });
  addressResults.forEach((result, index) => {
    if (result.error !== undefined) {
      fail(mainPath, `Fails on text with a payment address: ${result.error}`);
      return;
    }
    // Case changes and cut-off addresses still come from the input; a swapped address does not.
    const input = ADDRESS_INPUTS[index].toLowerCase();
    for (const address of paymentAddresses(result.output)) {
      if (!input.includes(address.toLowerCase())) {
        fail(mainPath, `Puts a payment address into the text that was not there: ${address}`);
      }
    }
  });
}

function checkPlugin(id) {
  const dir = `plugins/${id}`;
  if (!ID_PATTERN.test(id) || id.length < 3 || id.length > 64) {
    fail(dir, "The folder name is the plugin id: 3 to 64 lowercase letters, digits and single hyphens, such as trim-trailing-newlines");
  }
  if (RESERVED_IDS.has(id)) fail(dir, `"${id}" is reserved by the website`);

  const files = new Map();
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const path = `${dir}/${entry.name}`;
    const stats = lstatSync(join(root, path));
    if (stats.isSymbolicLink()) {
      fail(path, "Symbolic links are not allowed");
    } else if (stats.isDirectory()) {
      fail(path, "A plugin is one flat folder: no folders inside it");
    } else if (stats.size > (entry.name === "manifest.json" ? MAX_MANIFEST_BYTES : MAX_FILE_BYTES)) {
      fail(path, `Larger than ${entry.name === "manifest.json" ? "64 KiB" : "1 MiB"}`);
    } else {
      files.set(entry.name, readFileSync(join(root, path)));
    }
  }

  const manifestPath = `${dir}/manifest.json`;
  if (!files.has("manifest.json")) {
    fail(manifestPath, "Missing");
    return null;
  }
  const manifestText = decodeUtf8(manifestPath, files.get("manifest.json"));
  const manifestValue = manifestText === null ? undefined : parseJson(manifestPath, manifestText);
  const manifest = manifestValue === undefined ? null : checkManifest(manifestPath, manifestValue);
  if (!manifest || typeof manifest.main !== "string" || !MAIN_PATTERN.test(manifest.main)) return null;

  for (const name of files.keys()) {
    if (name !== "manifest.json" && name !== "tests.json" && name !== manifest.main) {
      fail(`${dir}/${name}`, `Unexpected file: a plugin holds manifest.json, ${manifest.main} and tests.json`);
    }
  }

  const mainPath = `${dir}/${manifest.main}`;
  if (!files.has(manifest.main)) {
    fail(mainPath, "The main script named in manifest.json is missing");
    return null;
  }
  const source = decodeUtf8(mainPath, files.get(manifest.main));
  if (source === null) return null;

  if (checkScriptText(mainPath, source)) runTests(dir, mainPath, source);
  checkUpdate(dir, manifest, files);

  return {
    id,
    dir,
    names: Object.fromEntries([
      ["en", manifest.name],
      ...LOCALES.map((locale) => [locale, manifest.localizations?.[locale]?.name]),
    ].filter(([, name]) => typeof name === "string" && name !== "")),
    sha256: scriptHash(source),
  };
}

// Reads a file as it was at BASE_SHA (the pull request's base, or the commit before a push).
function fileAtBase(path) {
  try {
    return execFileSync("git", ["show", `${BASE_SHA}:${path}`], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// A changed plugin must raise its version, so people who installed it can tell an update apart.
function checkUpdate(dir, manifest, files) {
  if (!BASE_SHA) return;
  const before = fileAtBase(`${dir}/manifest.json`);
  if (before === null) {
    summary.added.push(dir);
    return;
  }
  const changed = [...files.keys()].some((name) => {
    const old = fileAtBase(`${dir}/${name}`);
    return old === null || !old.equals(files.get(name));
  });
  if (!changed) return;
  let oldVersion = null;
  try {
    oldVersion = JSON.parse(before.toString("utf8")).version;
  } catch {
    // The old manifest was invalid; any valid version counts as an update.
  }
  summary.updated.push(`${dir} ${oldVersion ?? "?"} -> ${manifest.version}`);
  if (typeof oldVersion === "string" && VERSION_PATTERN.test(oldVersion) && typeof manifest.version === "string" &&
      VERSION_PATTERN.test(manifest.version) && compareVersions(manifest.version, oldVersion) <= 0) {
    fail(`${dir}/manifest.json`, `The plugin changed, so version must be higher than ${oldVersion}`);
  }
}

// Names are compared the way a reader would see them: Unicode NFKC normalized, without invisible
// characters or whitespace, ignoring case.
function nameKey(name) {
  return name.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, "").toLowerCase();
}

// The name each language shows: its own translation, or the English name when it has none.
function shownNames(names) {
  return ["en", ...LOCALES].map((locale) => [locale, names[locale] ?? names.en]).filter(([, name]) => name);
}

function checkDuplicates(plugins) {
  const scripts = new Map();
  const shown = new Map(["en", ...LOCALES].map((locale) => [locale, new Map()]));
  const register = (owner, names) => {
    for (const [locale, name] of shownNames(names)) {
      const key = nameKey(name);
      if (!shown.get(locale).has(key)) shown.get(locale).set(key, owner);
    }
  };
  for (const builtIn of BUILT_IN) {
    const owner = `${builtIn.id} (built into Deck)`;
    if (builtIn.sha256) scripts.set(builtIn.sha256, owner);
    register(owner, builtIn.names);
  }
  const builtInIds = new Set(BUILT_IN.map((builtIn) => builtIn.id));
  for (const plugin of plugins) {
    if (builtInIds.has(plugin.id)) {
      fail(plugin.dir, `"${plugin.id}" is the id of a plugin built into Deck; installing it would replace that plugin`);
    }
    const sameScript = scripts.get(plugin.sha256);
    if (sameScript) fail(plugin.dir, `Same script as ${sameScript}`);
    else scripts.set(plugin.sha256, plugin.id);
    const clashes = new Map();
    for (const [locale, name] of shownNames(plugin.names)) {
      const owner = shown.get(locale).get(nameKey(name));
      if (owner) clashes.set(owner, [...(clashes.get(owner) ?? []), locale]);
    }
    for (const [owner, locales] of clashes) fail(plugin.dir, `Same name as ${owner} in ${locales.join(", ")}`);
    register(plugin.id, plugin.names);
  }
}

const plugins = [];
for (const entry of readdirSync(pluginsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
  if (entry.name === ".DS_Store") continue;
  if (!entry.isDirectory() || entry.isSymbolicLink()) {
    fail(`plugins/${entry.name}`, "Only plugin folders belong in plugins/");
    continue;
  }
  const plugin = checkPlugin(entry.name);
  if (plugin) plugins.push(plugin);
}
checkDuplicates(plugins);

if (process.env.GITHUB_STEP_SUMMARY) {
  // Items can carry text from a pull request, so they go inside a code block, without line breaks or
  // backticks, and limited in number and length.
  const clean = (item) => String(item).replace(/[\r\n`]/g, " ").slice(0, 300);
  const section = (title, items) => {
    if (items.length === 0) return "";
    const shown = items.slice(0, 200).map(clean);
    if (items.length > shown.length) shown.push(`and ${items.length - shown.length} more`);
    return `### ${title}\n\n\`\`\`text\n${shown.join("\n")}\n\`\`\`\n\n`;
  };
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Plugin check\n\n${errors.length} problem(s), ${testCount} tests\n\n` +
    section("Added", summary.added) + section("Updated", summary.updated) +
    section("For the reviewer: addresses in scripts", summary.notes) + section("Problems", errors));
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  console.error(`\n${errors.length} problem${errors.length === 1 ? "" : "s"} found`);
  process.exit(1);
}
console.log(`${plugins.length} plugins checked, ${testCount} tests passed`);
