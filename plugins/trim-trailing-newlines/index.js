// Removes the line breaks at the end of the text. Line breaks inside the text are kept.
function transform(input) {
  const text = String(input ?? "");
  let end = text.length;
  while (end > 0 && (text[end - 1] === "\n" || text[end - 1] === "\r")) {
    end -= 1;
  }
  return text.slice(0, end);
}
