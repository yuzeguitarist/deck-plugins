function transform(input) {
  return input.replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
}
