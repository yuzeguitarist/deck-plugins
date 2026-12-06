// Puts "> " at the start of every line, as Markdown and plain-text email quote text. Empty lines get ">".
function transform(input) {
  const text = String(input ?? "").replace(/\r\n?/g, "\n");
  if (text === "") return "";
  const end = text.endsWith("\n") ? "\n" : "";
  const lines = (end ? text.slice(0, -1) : text).split("\n");
  return lines.map((line) => (line === "" ? ">" : "> " + line)).join("\n") + end;
}
