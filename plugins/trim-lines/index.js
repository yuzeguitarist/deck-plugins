// Removes spaces and tabs at the start and end of every line.
function transform(input) {
  const lines = String(input ?? "").replace(/\r\n?/g, "\n").split("\n");
  return lines.map((line) => {
    let start = 0;
    let end = line.length;
    while (start < end && (line[start] === " " || line[start] === "\t")) start += 1;
    while (end > start && (line[end - 1] === " " || line[end - 1] === "\t")) end -= 1;
    return line.slice(start, end);
  }).join("\n");
}
