// Turns each non-empty line, without the spaces around it, into a string in a JSON array.
function transform(input) {
  const lines = String(input ?? "").split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line !== "");
  return JSON.stringify(lines, null, 2);
}
