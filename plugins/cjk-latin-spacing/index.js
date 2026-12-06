// Puts a space between Chinese or Japanese characters and Latin letters or digits where they touch.

// Han ideographs, kana and bopomofo. Hangul is left out: Korean attaches particles directly to Latin words.
const CJK = "\u2e80-\u2fdf\u3005-\u3007\u3040-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3100-\u312f\u31a0-\u31bf\u31f0-\u31ff" +
  "\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{3ffff}";
const LATIN = "0-9A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff";
const TOUCHING = new RegExp("[" + CJK + "](?=[" + LATIN + "])|[" + LATIN + "](?=[" + CJK + "])", "gu");

function transform(input) {
  return String(input ?? "").replace(TOUCHING, "$& ");
}
