// Joins the text into one line: each line break (\n, \r\n or \r) becomes the two characters \n.
function transform(input) {
  return String(input ?? "").replace(/\r\n?|\n/g, "\\n");
}
