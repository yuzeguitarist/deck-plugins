// Turns every run of spaces and tabs into a single space. Line breaks stay as they are.
function transform(input) {
  return String(input ?? "").replace(/[ \t]+/g, " ");
}
