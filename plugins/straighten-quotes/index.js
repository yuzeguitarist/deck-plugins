// Turns curly quotes and apostrophes into straight ones: single quotes become ' and double quotes become ".
function transform(input) {
  return String(input ?? "").replace(/[\u2018\u2019\u201a\u201b]/g, "'").replace(/[\u201c-\u201f]/g, '"');
}
