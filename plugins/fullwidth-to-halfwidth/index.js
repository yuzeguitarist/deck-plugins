// Turns full-width letters, digits and symbols into ASCII and the ideographic space into a space.
function transform(input) {
  // Full-width ! ( ) , : ; ? ~ stay: Chinese and Japanese text uses them as its own punctuation.
  const keep = "\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f\uff5e";
  return String(input ?? "").replace(/[\u3000\uff01-\uff5e]/g, (char) => {
    if (char === "\u3000") return " ";
    return keep.includes(char) ? char : String.fromCharCode(char.charCodeAt(0) - 0xfee0);
  });
}
