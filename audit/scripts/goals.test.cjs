const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  amount,
  format,
  progress,
  remaining,
  read,
} = require("../../source/web/goals");
test("exact token units, including tiny balances", () => {
  for (const [coin, value] of [
    ["BTC", "0.00000001"],
    ["ETH", "123456789.000000000000000001"],
    ["USDT", "0.000001"],
  ])
    assert.equal(format(amount(value, coin), coin), value);
  assert.equal(amount("١٢٫٣٤", "USD"), 1234n);
  assert.equal(amount("۰٫۰۰۱", "IQD"), 1n);
});
test("reject ambiguous amounts and excess precision", () => {
  for (const value of ["", "1,000", "-5", "1e9", "0.0000001", "Infinity"])
    assert.equal(amount(value, "USDC"), null);
});
test("no early completion or overflow", () => {
  assert.equal(progress(999999999999999999n, 1000000000000000000n), 99);
  assert.equal(progress(120n, 100n), 100);
});
test("calendar days ignore time of day and daylight savings", () => {
  const now = new Date(2028, 1, 28, 23, 59);
  assert.equal(remaining("2028-03-01", now), 2);
  assert.equal(remaining("2028-02-28", now), 0);
  assert.equal(remaining("2028-02-27", now), -1);
  assert(Number.isNaN(remaining("2027-02-29", now)));
});
test("corrupt records do not silently become empty lists", () => {
  assert.deepEqual(read(null), []);
  for (const bad of ["{}", "[null]", '[{"target":"0"}]', "broken"])
    assert.throws(() => read(bad));
});
