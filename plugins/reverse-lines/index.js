// Reverses the order of the lines, so the last line comes first.
function transform(input) {
  const text = String(input ?? "").replace(/\r\n?/g, "\n");
  if (text === "") return "";
  const end = text.endsWith("\n") ? "\n" : "";
  return (end ? text.slice(0, -1) : text).split("\n").reverse().join("\n") + end;
}
