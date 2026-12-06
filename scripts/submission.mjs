// A plugin submitted through the issue form (.github/ISSUE_TEMPLATE/submit-plugin.yml), which the
// publish page on deckclip.app fills in. Under "### Plugin" the issue holds base64url of raw DEFLATE of
// the JSON { id, manifest, script, tests, terms }. Used by .github/workflows/submission.yml:
//
//   node scripts/submission.mjs read <file>
//     reads the issue body from BODY, writes plugins/<id>/ (manifest.json, the script and tests.json;
//     for an id already in the repository its other files go) and the summary as JSON to <file>
//   node scripts/submission.mjs publish <dir>
//     does the same, then, with the check's result in <dir> (passed, check.txt): puts plugins/<id>/ on
//     the branch submission/issue-<NUMBER>, opens or updates its pull request, starts its check and
//     answers on the issue; a submission that no longer passes closes its pull request. Needs NUMBER,
//     AUTHOR, AUTHOR_ID, GITHUB_REPOSITORY and GH_TOKEN.
//
// Nothing in a submission is run by this script.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
const LOCALES = ["zh-Hans", "zh-Hant", "ja", "ko", "de", "fr"];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAIN = /^[a-z0-9][a-z0-9_-]*\.js$/i;
const MAX_BLOB = 200_000;
const MAX_JSON = 2 * 1024 * 1024;
const MARKER = "<!-- deck-plugins submission -->";
// the terms the publish page shows, by the version it records
const TERMS = {
  "2026-12-05": "The plugin is licensed under the MIT License, and the author has the right to submit it.",
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isString = (v) => typeof v === "string";

// The text under "### Plugin", without its code fence and spaces
function blobOf(body) {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^###\s+Plugin\s*$/.test(l));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && /^###\s/.test(l));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .filter((l) => !/^\s*```/.test(l))
    .join("")
    .replace(/\s+/g, "");
}

function decode(blob) {
  if (!blob || blob.length > MAX_BLOB || !/^[A-Za-z0-9_-]+$/.test(blob)) throw new Error("The Plugin field does not hold what the publish page writes.");
  try {
    const bytes = inflateRawSync(Buffer.from(blob, "base64url"), { maxOutputLength: MAX_JSON });
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("The Plugin field could not be read. It may have been cut short or edited.");
  }
}

// The submission, or an error for what the checks cannot judge because the files could not be written
function shape(data) {
  if (!isObject(data)) throw new Error("The plugin data is not an object.");
  const { id, manifest: m, script, tests, terms } = data;
  if (!isString(id) || !ID.test(id) || id.length < 3 || id.length > 64) throw new Error("The id must be 3 to 64 lowercase letters, digits and hyphens.");
  if (!isObject(m)) throw new Error("The manifest is missing.");
  for (const key of ["name", "description", "author", "version", "main"]) if (!isString(m[key])) throw new Error(`The manifest has no ${key}.`);
  if (m.icon !== undefined && !isString(m.icon)) throw new Error("The manifest's icon is not text.");
  if (!MAIN.test(m.main)) throw new Error("The manifest's main must name a .js file.");
  if (m.localizations !== undefined) {
    if (!isObject(m.localizations)) throw new Error("The manifest's localizations are not an object.");
    for (const entry of Object.values(m.localizations))
      if (!isObject(entry) || !isString(entry.name) || !isString(entry.description)) throw new Error("A translation needs a name and a description.");
  }
  if (!isString(script)) throw new Error("The script is missing.");
  if (!Array.isArray(tests) || !tests.every((t) => isObject(t) && isString(t.input) && isString(t.output))) throw new Error("The tests must each have an input and an output.");
  if (!isObject(terms) || terms.accepted !== true || !isString(terms.version)) throw new Error("The submission terms were not accepted.");
  return { id, manifest: m, script, tests, terms: terms.version };
}

// The files as the repository writes them
function manifestFile(m) {
  const ordered = { name: m.name, description: m.description, author: m.author, version: m.version, main: m.main, icon: m.icon };
  const localizations = LOCALES.flatMap((l) => (m.localizations?.[l] ? [[l, { name: m.localizations[l].name, description: m.localizations[l].description }]] : []));
  if (localizations.length) ordered.localizations = Object.fromEntries(localizations);
  return JSON.stringify(ordered, null, 2) + "\n";
}

const testsFile = (tests) => "[\n" + tests.map((t) => `  { "input": ${JSON.stringify(t.input)}, "output": ${JSON.stringify(t.output)} }`).join(",\n") + "\n]\n";

// How close the submission is to each other plugin: Jaccard indexes of the words of the English name
// and description, and of the script's runs of four tokens
const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared += 1;
  return shared / (a.size + b.size - shared);
};
const words = (text) => new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
function shingles(script) {
  const tokens = script.slice(0, 32 * 1024).match(/[A-Za-z_$][\w$]*|\d+|\S/g) ?? [];
  const out = new Set();
  for (let i = 0; i + 4 <= tokens.length; i++) out.add(tokens.slice(i, i + 4).join(" "));
  return out;
}
function mostSimilar(sub) {
  const text = words(`${sub.manifest.name} ${sub.manifest.description}`);
  const script = shingles(sub.script);
  return readdirSync(join(root, "plugins"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== sub.id)
    .flatMap((d) => {
      try {
        const m = JSON.parse(readFileSync(join(root, "plugins", d.name, "manifest.json"), "utf8"));
        const s = readFileSync(join(root, "plugins", d.name, m.main), "utf8");
        return [{ id: d.name, text: jaccard(text, words(`${m.name} ${m.description}`)), script: jaccard(script, shingles(s)) }];
      } catch {
        return [];
      }
    })
    .filter((s) => s.text > 0 || s.script > 0)
    .sort((a, b) => Math.max(b.text, b.script) - Math.max(a.text, a.script))
    .slice(0, 3);
}

// Reads the issue, writes plugins/<id>/ and answers its summary
function read() {
  try {
    const sub = shape(decode(blobOf(process.env.BODY ?? "")));
    const dir = join(root, "plugins", sub.id);
    let before = null;
    try {
      before = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    } catch {
      // a new plugin
    }
    const similar = mostSimilar(sub);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), manifestFile(sub.manifest));
    writeFileSync(join(dir, sub.manifest.main), sub.script);
    writeFileSync(join(dir, "tests.json"), testsFile(sub.tests));
    const m = sub.manifest;
    return {
      ok: true,
      id: sub.id,
      name: m.name,
      description: m.description,
      author: m.author,
      version: m.version,
      tests: sub.tests.length,
      translations: LOCALES.filter((l) => m.localizations?.[l]),
      terms: sub.terms,
      before: before && { version: String(before.version ?? ""), author: String(before.author ?? "") },
      similar,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// Text as inline code, whatever backticks it holds
const code = (text) => {
  const s = String(text).replace(/\s+/g, " ");
  const run = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(run + 1);
  return `${fence}${run ? " " : ""}${s}${run ? " " : ""}${fence}`;
};
const percent = (x) => `${Math.round(x * 100)}%`;

function pullRequestBody(s, number, author) {
  const lines = [
    `Submitted by @${author} in #${number}, from https://deckclip.app/plugins/publish.`,
    "",
    s.before ? `- Update of \`plugins/${s.id}/\`, in the repository at version ${code(s.before.version)} by ${code(s.before.author)}` : `- New plugin \`plugins/${s.id}/\``,
    `- Name: ${code(s.name)}`,
    `- Description: ${code(s.description)}`,
    `- Author: ${code(s.author)}`,
    `- Version: ${code(s.version)}`,
    `- Tests: ${s.tests}`,
    `- Translations: ${s.translations.join(", ") || "none"}`,
    "",
    "### Terms",
    "",
    `The author accepted the submission terms, version ${code(s.terms)}${TERMS[s.terms] ? `: ${TERMS[s.terms]}` : "."}`,
    "",
    "### Most similar plugins",
    "",
  ];
  if (!s.similar.length) lines.push("None in the repository.");
  else {
    lines.push("| Plugin | Name and description | Script |", "|---|---|---|");
    for (const x of s.similar) lines.push(`| \`${x.id}\` | ${percent(x.text)} | ${percent(x.script)} |`);
  }
  lines.push("", `Closes #${number}`);
  return lines.join("\n") + "\n";
}

const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const git = (...args) => run("git", args);
const gh = (...args) => run("gh", args);

// The issue's open pull request, closed when the submission no longer passes
function withdraw(branch, why) {
  for (const pr of JSON.parse(gh("pr", "list", "--head", branch, "--state", "open", "--json", "number")))
    gh("pr", "close", String(pr.number), "--comment", why);
}

// A pull request opened by the workflow's token starts its check only once someone approves the run.
// The check runs with a read-only token and no secrets (check.yml), so the run is approved here; if
// none is waiting within a minute, the check is started by hand instead.
function startCheck(repo, branch) {
  const sha = git("rev-parse", "HEAD").trim();
  for (let i = 0; i < 12; i++) {
    const waiting = JSON.parse(gh("api", `repos/${repo}/actions/runs?event=pull_request&status=action_required&head_sha=${sha}`, "--jq", "[.workflow_runs[].id]"));
    for (const id of waiting) gh("api", "-X", "POST", `repos/${repo}/actions/runs/${id}/approve`);
    if (waiting.length) return;
    execFileSync("sleep", ["5"]);
  }
  gh("workflow", "run", "check.yml", "--ref", branch);
}

// One comment on the issue, rewritten each time the submission is read again
function answer(repo, number, text) {
  const body = `${MARKER}\n${text}`;
  const comments = JSON.parse(gh("api", `repos/${repo}/issues/${number}/comments?per_page=100`));
  const mine = comments.find((c) => c.user?.login === "github-actions[bot]" && c.body?.startsWith(MARKER));
  if (mine) gh("api", "-X", "PATCH", `repos/${repo}/issues/comments/${mine.id}`, "-f", `body=${body}`);
  else gh("api", "-X", "POST", `repos/${repo}/issues/${number}/comments`, "-f", `body=${body}`);
}

function publish(dir) {
  const { NUMBER: number, AUTHOR: author, AUTHOR_ID: authorId, GITHUB_REPOSITORY: repo } = process.env;
  if (!/^\d+$/.test(number ?? "") || !author || !/^\d+$/.test(authorId ?? "") || !repo) throw new Error("NUMBER, AUTHOR, AUTHOR_ID and GITHUB_REPOSITORY are needed");
  const branch = `submission/issue-${number}`;
  const s = read();
  if (!s.ok) {
    withdraw(branch, "The submission in the issue can no longer be read.");
    return answer(repo, number, `This submission could not be read: ${s.error}\n\nOpen the publish page again and continue to GitHub from there.`);
  }

  const passed = existsSync(join(dir, "passed")) && readFileSync(join(dir, "passed"), "utf8").trim() === "true";
  if (!passed) {
    const report = existsSync(join(dir, "check.txt")) ? readFileSync(join(dir, "check.txt"), "utf8").slice(0, 30_000) : "The check did not finish.";
    const fence = "`".repeat(Math.max(3, ...(report.match(/`+/g) ?? []).map((r) => r.length + 1)));
    withdraw(branch, "The submission in the issue changed and no longer passes the checks.");
    return answer(repo, number, `\`${s.id}\` did not pass the checks. Fix what is listed below in Deck, then publish it again.\n\n${fence}text\n${report}\n${fence}`);
  }

  git("add", "-A", `plugins/${s.id}`);
  if (!git("status", "--porcelain", "--", `plugins/${s.id}`).trim()) return answer(repo, number, `\`${s.id}\` is the same as the version in the repository, so there is nothing to review.`);

  const title = s.before ? `Update plugin ${s.id} to ${s.version}` : `Add plugin ${s.id}`;
  git("switch", "-C", branch);
  git(
    "-c",
    "user.name=github-actions[bot]",
    "-c",
    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    "commit",
    "--quiet",
    "--author",
    `${author} <${authorId}+${author}@users.noreply.github.com>`,
    "-m",
    title,
  );
  git("push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);

  const body = pullRequestBody(s, number, author);
  const open = JSON.parse(gh("pr", "list", "--head", branch, "--state", "open", "--json", "number,url"));
  let url;
  if (open.length) {
    gh("pr", "edit", String(open[0].number), "--title", title, "--body", body);
    url = open[0].url;
  } else {
    url = gh("pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body).trim();
  }
  startCheck(repo, branch);
  answer(repo, number, `\`${s.id}\` passed the checks and waits for review in ${url}. Once it is merged, it appears on deckclip.app/plugins.`);
}

const [command, path] = process.argv.slice(2);
if (command === "read" && path) writeFileSync(path, JSON.stringify(read(), null, 2) + "\n");
else if (command === "publish" && path) publish(path);
else {
  console.error("usage: node scripts/submission.mjs read <file> | publish <dir>");
  process.exit(1);
}
