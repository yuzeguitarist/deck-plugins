// Converts each line to kebab-case, splitting words at spaces, hyphens, underscores, other punctuation and case changes.
function words(line) {
  const result = [];
  const runs = line.replace(/['\u2019]/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  for (const run of runs) {
    const spaced = run.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2");
    for (const word of spaced.split(" ")) result.push(word.toLowerCase());
  }
  return result;
}

// A line without letters or digits stays as it is.
function convert(line) {
  const list = words(line);
  return list.length === 0 ? line : list.join("-");
}

function transform(input) {
  return String(input ?? "").split(/(\r\n|\r|\n)/).map((part, k) => (k % 2 === 0 ? convert(part) : part)).join("");
}
