// Static safety rules for plugin scripts. Deck gives a script no file system and no processes, and
// gives it fetch() only when the plugin declares network access and the user allows it. Plugins in
// this repository work offline, so these rules target what an offline text plugin can still do to
// the person running it: hide what it does, or quietly change what they copy.
import { parse } from "acorn";

const MAX_LINE_LENGTH = 200;

// Identifiers a plugin may not use or declare.
const BANNED_NAMES = new Map(Object.entries({
  eval: "eval is not allowed",
  Function: "The Function constructor is not allowed",
  globalThis: "The global object is not available to plugins",
  window: "The global object is not available to plugins",
  self: "The global object is not available to plugins",
  global: "The global object is not available to plugins",
  require: "require is not available in Deck",
  module: "module is not available in Deck",
  exports: "exports is not available in Deck",
  process: "process is not available in Deck",
  fetch: "Plugins in this repository work offline: fetch is not allowed",
  XMLHttpRequest: "Plugins in this repository work offline",
  WebSocket: "Plugins in this repository work offline",
  EventSource: "Plugins in this repository work offline",
  navigator: "Plugins in this repository work offline",
  importScripts: "Plugins in this repository work offline",
  Worker: "Workers are not available to plugins",
  SharedWorker: "Workers are not available to plugins",
  setTimeout: "transform(input) runs synchronously: timers are not allowed",
  setInterval: "transform(input) runs synchronously: timers are not allowed",
  setImmediate: "transform(input) runs synchronously: timers are not allowed",
  queueMicrotask: "transform(input) runs synchronously: timers are not allowed",
  Reflect: "Reflect is not allowed",
  Proxy: "Proxy is not allowed",
  WebAssembly: "WebAssembly is not allowed",
  Atomics: "Atomics is not allowed",
  SharedArrayBuffer: "SharedArrayBuffer is not allowed",
}));

// Properties that reach constructors, prototypes or callers, which is how code builds and runs
// other code at run time.
const BANNED_PROPERTIES = new Set([
  "constructor", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
  "caller", "callee",
]);

// Strings that only make sense as a way around the rules above.
const BANNED_STRINGS = new Set([...BANNED_PROPERTIES, "eval", "Function", "globalThis"]);

// Cryptocurrency addresses: a text plugin that carries one can swap it into what the user copies.
const CRYPTO_ADDRESSES = [
  ["an Ethereum-style address", /\b0x[0-9a-fA-F]{40}\b/],
  ["a Bitcoin address", /\b(?:bc1|tb1)[ac-hj-np-z02-9]{11,71}\b/],
  ["a Bitcoin address", /\b[13](?=[1-9A-HJ-NP-Za-km-z]*[A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{25,34}\b/],
  ["a Litecoin address", /\b(?:ltc1[ac-hj-np-z02-9]{11,71}|[LM][1-9A-HJ-NP-Za-km-z]{26,33})\b/],
  ["a Tron address", /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/],
  ["a Dogecoin address", /\bD[5-9A-HJ-NPU-Z][1-9A-HJ-NP-Za-km-z]{32}\b/],
  ["an XRP address", /\br[1-9A-HJ-NP-Za-km-z]{24,34}\b/],
  ["a Monero address", /\b[48][0-9AB][1-9A-HJ-NP-Za-km-z]{93}\b/],
];

// Address formats with enough structure that ordinary transformed text never forms one by chance.
const STRUCTURED_ADDRESSES = [
  /\b0x[0-9a-fA-F]{40}\b/g,
  /\b(?:bc1|tb1)[ac-hj-np-z02-9]{11,71}\b/g,
  /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g,
];

// The payment addresses found in a text, used to check at run time that a plugin never puts an
// address into its output that was not in its input.
export function paymentAddresses(text) {
  return new Set(STRUCTURED_ADDRESSES.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0])));
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'`)<>\\]+/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BASE64_PATTERN = /^[A-Za-z0-9+/]{40,}={0,2}$/;

function walk(node, parent, visit) {
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === "loc") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === "string") walk(child, node, visit);
    } else if (value && typeof value.type === "string") {
      walk(value, node, visit);
    }
  }
}

function isReference(node, parent) {
  if (parent.type === "MemberExpression" && parent.property === node && !parent.computed) return false;
  if ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") &&
      parent.key === node && !parent.computed && !parent.shorthand) return false;
  if ((parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement") &&
      parent.label === node) return false;
  return true;
}

// The string a node always evaluates to, when it is a literal: "x", 'x' or `x` without ${}.
function literalString(node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

function propertyName(node, computed) {
  if (!computed && node.type === "Identifier") return node.name;
  if (!computed && node.type === "Literal") return String(node.value);
  return literalString(node);
}

// Finds an escape (\x41, A, \u{41}, \101) that spells a printable ASCII character, which
// only serves to hide text from a reader.
function hiddenEscape(raw) {
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== "\\") continue;
    const rest = raw.slice(i + 1);
    let match;
    let code = null;
    if ((match = /^x([0-9a-fA-F]{2})/.exec(rest))) code = parseInt(match[1], 16);
    else if ((match = /^u\{([0-9a-fA-F]+)\}/.exec(rest))) code = parseInt(match[1], 16);
    else if ((match = /^u([0-9a-fA-F]{4})/.exec(rest))) code = parseInt(match[1], 16);
    else if ((match = /^[0-7]{1,3}/.exec(rest))) code = parseInt(match[0], 8);
    if (code !== null && code >= 0x20 && code <= 0x7e) return { offset: i, char: String.fromCharCode(code) };
    i += match ? match[0].length : 1;
  }
  return null;
}

function hasRepeatedCharacter(text) {
  return new Set(text).size < text.length;
}

// Returns [{ message, line, column }] for everything in the script that breaks a rule.
export function safetyErrors(source) {
  const errors = [];
  const at = (index, message) => {
    const before = source.slice(0, index).split("\n");
    errors.push({ message, line: before.length, column: before[before.length - 1].length + 1 });
  };

  let lineStart = 0;
  for (const line of source.split("\n")) {
    if (line.length > MAX_LINE_LENGTH) {
      at(lineStart, `Line is longer than ${MAX_LINE_LENGTH} characters: format the code so it can be reviewed`);
    }
    lineStart += line.length + 1;
  }

  for (const [label, pattern] of CRYPTO_ADDRESSES) {
    const match = pattern.exec(source);
    if (match) at(match.index, `Contains ${label}: plugins may not carry payment addresses`);
  }

  let ast;
  try {
    ast = parse(source, { ecmaVersion: "latest", sourceType: "script", locations: true });
  } catch (error) {
    errors.push({ message: `The checker cannot parse this script: ${error.message}`, line: error.loc?.line ?? 1, column: (error.loc?.column ?? 0) + 1 });
    return errors;
  }

  walk(ast, null, (node, parent) => {
    switch (node.type) {
      case "Identifier": {
        if (source.slice(node.start, node.end) !== node.name) {
          at(node.start, "Names may not be written with \\u escapes");
        }
        if (parent && isReference(node, parent)) {
          if (BANNED_NAMES.has(node.name)) at(node.start, BANNED_NAMES.get(node.name));
          if (node.name.startsWith("__deck")) at(node.start, "Deck's internal functions are not available to plugins");
        }
        break;
      }
      case "ThisExpression":
        at(node.start, "this is not allowed: refer to variables directly");
        break;
      case "WithStatement":
        at(node.start, "with is not allowed");
        break;
      case "DebuggerStatement":
        at(node.start, "debugger is not allowed");
        break;
      case "ImportExpression":
      case "MetaProperty":
        at(node.start, "Modules are not available in Deck");
        break;
      case "MemberExpression": {
        const name = propertyName(node.property, node.computed);
        if (name !== null && BANNED_PROPERTIES.has(name)) at(node.property.start, `.${name} is not allowed`);
        break;
      }
      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition": {
        const name = propertyName(node.key, node.computed);
        if (name !== null && BANNED_PROPERTIES.has(name)) at(node.key.start, `${name} is not allowed as a property name`);
        break;
      }
      case "Literal":
      case "TemplateElement": {
        const raw = source.slice(node.start, node.end);
        const hidden = hiddenEscape(raw);
        if (hidden) {
          at(node.start + hidden.offset, `This escape spells "${hidden.char}": write the character itself`);
        }
        const text = node.type === "Literal" ? (typeof node.value === "string" ? node.value : null) : node.value.cooked;
        if (text !== null && text !== undefined) {
          if (BANNED_STRINGS.has(text)) at(node.start, `The string "${text}" is not allowed`);
          if (BASE64_PATTERN.test(text) && hasRepeatedCharacter(text)) {
            at(node.start, "Looks like base64-encoded data: plugins may not carry hidden data");
          }
        }
        break;
      }
      case "CallExpression": {
        const callee = node.callee;
        const calleeName = callee.type === "Identifier" ? callee.name
          : callee.type === "MemberExpression" ? propertyName(callee.property, callee.computed) : null;
        if (calleeName === "atob" && node.arguments.some((argument) => literalString(argument) !== null)) {
          at(node.start, "Decoding a fixed base64 string hides text: write the text itself");
        }
        if ((calleeName === "fromCharCode" || calleeName === "fromCodePoint") &&
            node.arguments.some((argument) => argument.type === "Literal" && typeof argument.value === "number" &&
              argument.value >= 0x20 && argument.value <= 0x7e)) {
          at(node.start, `${calleeName} with a printable character code hides text: write the character itself`);
        }
        break;
      }
      case "ArrayExpression": {
        const codes = node.elements.filter((element) => element && element.type === "Literal" &&
          Number.isInteger(element.value) && element.value >= 0x20 && element.value <= 0x7e);
        if (node.elements.length >= 8 && codes.length === node.elements.length) {
          at(node.start, "An array of printable character codes hides text: write the text itself");
        }
        break;
      }
      default:
        break;
    }
  });

  return errors;
}

// Things a reviewer should look at but that are not errors on their own.
export function reviewNotes(source) {
  const notes = [];
  for (const match of source.matchAll(URL_PATTERN)) notes.push(`URL ${match[0]}`);
  for (const match of source.matchAll(EMAIL_PATTERN)) notes.push(`Email address ${match[0]}`);
  return [...new Set(notes)];
}
