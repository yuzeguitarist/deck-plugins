// Removes zero-width characters, soft hyphens and direction marks, and turns no-break spaces into spaces.
function transform(input) {
  // The zero-width joiner U+200D stays: emoji sequences such as families are built with it.
  return String(input ?? "")
    .replace(/[\u00ad\u061c\u200b\u200c\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "")
    .replace(/[\u00a0\u202f]/g, " ");
}
