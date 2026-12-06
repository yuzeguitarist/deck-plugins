// Turns hex colors (#RGB, #RGBA, #RRGGBB and #RRGGBBAA) into rgb() or rgba() and leaves the rest of the text as it is.
const HEX_COLOR = /(^|[^\w&\/])#([0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3,4})(?!\w)/g;

// Alpha with two decimals, or three when two do not map back to the same byte, as browsers print it.
function alpha(byte) {
  const two = Math.round((byte / 255) * 100) / 100;
  return String(Math.round(two * 255) === byte ? two : Math.round((byte / 255) * 1000) / 1000);
}

function transform(input) {
  return String(input ?? "").replace(HEX_COLOR, (color, before, hex) => {
    const digits = hex.length <= 4 ? hex.replace(/./g, "$&$&") : hex;
    const channel = (k) => parseInt(digits.slice(k * 2, k * 2 + 2), 16);
    const rgb = channel(0) + ", " + channel(1) + ", " + channel(2);
    return before + (digits.length === 6 ? "rgb(" + rgb + ")" : "rgba(" + rgb + ", " + alpha(channel(3)) + ")");
  });
}
