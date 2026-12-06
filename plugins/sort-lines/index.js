// Sorts the lines from A to Z, ignoring case and accents. Lines that compare equal keep their order.
function transform(input) {
  const text = String(input ?? "").replace(/\r\n?/g, "\n");
  if (text === "") return "";
  const end = text.endsWith("\n") ? "\n" : "";
  const lines = (end ? text.slice(0, -1) : text).split("\n");
  // NFD splits accents off their letters so they can be dropped. Comparing code units instead of using
  // locale rules gives the same order in every JavaScript engine.
  const keys = lines.map((line) => line.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
  const order = lines.map((line, index) => index);
  order.sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : a - b));
  return order.map((index) => lines[index]).join("\n") + end;
}
