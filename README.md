# Deck Plugins

Script plugins for [Deck](https://github.com/yuzeguitarist/Deck), a clipboard manager for macOS. A script plugin turns the text of a clipboard item into new text.

## Layout

| Path | Contents |
|---|---|
| `plugins/<id>/manifest.json` | Name, description, author, version, icon and permissions |
| `plugins/<id>/index.js` | The script (the file named by `main`) |
| `plugins/<id>/tests.json` | Inputs and the outputs the script must return |
| `scripts/check.mjs` | Checks every plugin and runs its tests |
| `scripts/safety.mjs` | The safety rules for scripts |

The folder name is the plugin id: 3 to 64 lowercase letters, digits and single hyphens. Deck installs a plugin into `~/.deck/scripts/<id>/`.

## manifest.json

```json
{
  "name": "Trim Trailing Newlines",
  "description": "Removes the line breaks at the end of the text",
  "author": "Deck",
  "version": "1.0.0",
  "main": "index.js",
  "icon": "text.alignright",
  "localizations": {
    "zh-Hans": {
      "name": "去除末尾换行",
      "description": "删除文本末尾的换行符，中间的换行保留"
    },
    "ja": {
      "name": "末尾の改行を削除",
      "description": "テキスト末尾の改行を削除します。途中の改行は残ります"
    }
  }
}
```

| Field | Required | Rule |
|---|---|---|
| `name` | yes | English, printable ASCII, up to 40 characters |
| `description` | yes | English, printable ASCII, up to 160 characters |
| `author` | yes | Printable ASCII, up to 40 characters |
| `version` | yes | `major.minor.patch` |
| `main` | yes | A `.js` file in the plugin folder |
| `icon` | yes | An SF Symbol name |
| `permissions.network` | no | Must be `false` or left out: plugins in this repository work offline |
| `localizations` | no | Name and description in other languages Deck is localized into: `zh-Hans`, `zh-Hant`, `ja`, `ko`, `de`, `fr`. Each holds `name` (up to 40 characters) and `description` (up to 160). A missing language shows the English text |

## The script

The script defines a global `transform(input)` that takes the item's text and returns a string synchronously. Scripts are ASCII only: other characters are written as `\u` escapes.

Available inside Deck: `Deck.detectURLs(text)` and `Deck.detectEmails(text)` (one match per line), `Deck.shouldStop()` and `Deck.checkInterrupt()` for long loops, `console`, and `btoa` and `atob` (UTF-8).

Not available: `require`, `module.exports`, `exports`, `process`, `child_process`, `fs`, `eval`, the `Function` constructor, and an `async` `transform`.

## Safety

Plugins in this repository work offline. `scripts/safety.mjs` also rejects a script that:

- uses `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator`, timers, `Reflect`, `Proxy`, `WebAssembly`, workers, `globalThis` or other names for the global object, `this`, `with`, `debugger`, modules or Deck's internal functions
- reaches `constructor`, `__proto__`, `caller`, `callee` or the `__define`/`__lookup` getter and setter methods, by property access, destructuring or as a string
- hides text: a `\x`, `\u` or octal escape that spells a printable ASCII character, `\u` escapes in names, `String.fromCharCode` or `fromCodePoint` with a printable character code, an array of eight or more printable character codes, `atob` of a fixed string, or a base64-like string of 40 or more characters
- contains a cryptocurrency address (Bitcoin, Ethereum-style, Litecoin, Tron, Dogecoin, XRP, Monero)
- has a line longer than 200 characters
- takes longer than one second, throws or returns something other than a string on 256 KiB of line breaks, Windows line breaks, spaces, a single word, punctuation or mixed text
- puts a payment address into text that did not contain it: the check runs the plugin on text with Ethereum, Bitcoin and Tron addresses and compares the addresses in the output with the input

URLs and email addresses in a script are listed in the check's summary for the reviewer.

## tests.json

```json
[
  { "input": "hello\n", "output": "hello" }
]
```

At least one case. Each case loads the script in a fresh context, calls `transform(input)` and compares the result with `output`. Tests run outside Deck, in a separate Node process without file system access: `Deck.detectURLs` and `Deck.detectEmails` are not available there.

## Checks

`npm ci --ignore-scripts && node scripts/check.mjs` (Node 24 or later) runs on every pull request and push. It fails when:

- the folder name is not a valid id, is `publish` (a page on the website), or is the id of a plugin built into Deck
- the folder holds anything other than `manifest.json`, the main script and `tests.json`, or holds a folder or a symbolic link
- `manifest.json` is over 64 KiB, another file is over 1 MiB, or a file is not UTF-8
- a manifest field is missing, unknown or breaks its rule, or a name or description contains invisible or control characters
- the script is not ASCII, does not compile, does not define `transform`, uses something listed under Not available, or breaks a rule under Safety
- `transform` throws, runs longer than one second, or returns something other than a string
- `tests.json` is missing or a case's output differs
- a plugin that already exists on `main` changed without a higher `version`
- the script, or the name shown in any language (its translation, or the English name when it has none), matches another plugin or a plugin built into Deck (scripts are compared with all whitespace removed; names after Unicode NFKC normalization, ignoring case and spacing)

## Adding a plugin

Open a pull request that adds `plugins/<id>/`, or publish the plugin from Deck: Deck opens [deckclip.app/plugins/publish](https://deckclip.app/plugins/publish), which fills in the issue form [Submit a plugin](.github/ISSUE_TEMPLATE/submit-plugin.yml) on this repository.

For an issue made with that form, [`submission.yml`](.github/workflows/submission.yml) runs [`scripts/submission.mjs`](scripts/submission.mjs):

1. The plugin under `### Plugin` (base64url of raw DEFLATE of the JSON `{ id, manifest, script, tests, terms }`) is written to `plugins/<id>/`, and the checks run with a read-only token.
2. If they pass, the plugin is committed under its author's GitHub name to the branch `submission/issue-<number>`, a pull request that closes the issue is opened or updated, and the checks start on it.
3. The result is a comment on the issue, rewritten when the issue is edited.

## Downloads

[`release.yml`](.github/workflows/release.yml) puts every version of every plugin on the release [`plugins`](https://github.com/yuzeguitarist/deck-plugins/releases/tag/plugins) as `<id>-<version>.zip`, the plugin's folder without `tests.json`. A zip already on the release is not replaced. Deck's Install button and the Terminal command on deckclip.app download these zips, and the website shows the sum of each plugin's `download_count`.

## License

[MIT](LICENSE)
