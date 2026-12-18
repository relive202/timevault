const Goals = (() => {
  const units = {
    USD: 2,
    EUR: 2,
    GBP: 2,
    IQD: 3,
    SAR: 2,
    AED: 2,
    KWD: 3,
    USDC: 6,
    USDT: 6,
    BTC: 8,
    ETH: 18,
  };
  const cryptoUnits = ["USDC", "USDT", "BTC", "ETH"];
  function amount(input, unit) {
    const n = units[unit];
    const s = String(input)
      .trim()
      .replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632)
      .replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 1776)
      .replace(/[٫]/, ".");
    if (!Number.isInteger(n) || !/^(?:\d{1,15}(?:\.\d*)?|\.\d+)$/.test(s))
      return null;
    const [whole, frac = ""] = s.split(".");
    if (frac.length > n) return null;
    return BigInt(whole + frac.padEnd(n, "0"));
  }
  function format(value, unit) {
    const n = units[unit],
      s = value.toString().padStart(n + 1, "0");
    const fraction = s.slice(-n).replace(/0+$/, "");
    return s.slice(0, -n) + (fraction ? "." + fraction : "");
  }
  function day(s) {
    if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(s)) return NaN;
    const d = new Date(s + "T00:00:00Z");
    return Number.isFinite(+d) && d.toISOString().startsWith(s)
      ? +d / 86400000
      : NaN;
  }
  function remaining(s, now = new Date()) {
    return (
      day(s) -
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
    );
  }
  function valid(g) {
    return (
      g &&
      typeof g.id === "string" &&
      typeof g.name === "string" &&
      g.name.trim() &&
      typeof g.saved === "string" &&
      typeof g.target === "string" &&
      amount(g.saved, g.unit) !== null &&
      amount(g.target, g.unit) > 0n &&
      (g.date === "" || Number.isFinite(day(g.date))) &&
      typeof g.archived === "boolean"
    );
  }
  function read(raw) {
    const list = raw === null ? [] : JSON.parse(raw);
    if (
      !Array.isArray(list) ||
      !list.every(valid) ||
      new Set(list.map((g) => g.id)).size !== list.length
    )
      throw Error("Invalid goals");
    return list;
  }
  function progress(saved, target) {
    return saved >= target ? 100 : Number((saved * 100n) / target);
  }
  return { units, cryptoUnits, amount, format, remaining, read, progress };
})();
if (typeof module !== "undefined") module.exports = Goals;
