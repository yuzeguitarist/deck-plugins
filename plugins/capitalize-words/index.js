// Makes the first letter of every word upper case and leaves the other letters as they are.
function transform(input) {
  // A word starts at a letter that follows anything but a letter, mark, digit or apostrophe. An apostrophe
  // after a letter, mark or digit stays inside the word, as in don't and 1990's.
  return String(input ?? "").replace(
    /(^|[^\p{L}\p{M}\p{N}'\u2019]|(?:^|[^\p{L}\p{M}\p{N}])['\u2019])(\p{L})/gu,
    (match, before, letter) => before + letter.toUpperCase()
  );
}
