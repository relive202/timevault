const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
  });
  try {
    const p = await browser.newPage({ viewport: { width: 360, height: 800 } });
    p.setDefaultTimeout(3000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text());
    });
    const wallet = "0x" + "a".repeat(40),
      addr = "0x" + "b".repeat(40);
    const legacy = {
      "tv3.my.spend.2020-01": "[1]",
      "tv3.my.goal": "1000",
      "tv3.lang": "en",
      ["tv3.locks." + wallet]: JSON.stringify([{ addr, name: "Vault" }]),
      ["tv3.cache." + wallet]: JSON.stringify({
        t: 1700000000000,
        l: [
          {
            addr,
            balance: "1234567",
            sym: "USDC",
            goal: "5000000",
            kind: "goal",
          },
        ],
      }),
    };
    await p.goto(
      pathToFileURL(path.resolve(__dirname, "../../index.html")).href,
    );
    await p.evaluate((data) => Object.assign(localStorage, data), legacy);
    await p.reload();
    await p.click("#cards button");
    assert.equal(await p.inputValue("#target"), "1000");
    await p.click("#close");
    await p.click("#crypto");
    assert.match(await p.innerText("#cards"), /1.234567 USDC/);
    await p.click("#create");
    await p.fill("#title", "<b>Trip</b>");
    await p.fill("#target", "١٠٠");
    await p.fill("#saved", "٤٢٫٥");
    await p.fill("#date", "2030-10-03");
    await p.click(".primary");
    await p.waitForSelector("dialog", { state: "hidden" });
    assert.equal(
      await p.locator("progress").first().getAttribute("value"),
      "42",
    );
    await p.click("article button");
    await p.evaluate(() =>
      localStorage.setItem(
        "timevault.goals.v1",
        localStorage.getItem("timevault.goals.v1") + " ",
      ),
    );
    await p.click(".primary");
    assert.match(await p.innerText("#problem"), /Reload/);
    await p.reload();
    await p.click("#language");
    await p.reload();
    assert.equal(await p.getAttribute("html", "dir"), "rtl");
    assert.equal(await p.innerText("article h2"), "<b>Trip</b>");
    for (const width of [320, 390, 1100]) {
      await p.setViewportSize({ width, height: 780 });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await p.click("article button");
    await p.click("#toggle");
    await p.click("#archive");
    await p.click("article button");
    await p.click("#toggle");
    await p.click("article button");
    await p.fill("#saved", "101");
    await p.click(".primary");
    assert.equal(await p.innerText("#score"), "1 / 1");
    const dl = p.waitForEvent("download");
    await p.click("#backup");
    const data = JSON.parse(
      require("node:fs").readFileSync(await (await dl).path()),
    );
    assert.equal(data.goals[0].saved, "101");
    const store = await p.evaluate(() => ({ ...localStorage }));
    for (const [k, v] of Object.entries(legacy)) assert.equal(store[k], v);
    await p.evaluate(() =>
      localStorage.setItem("timevault.goals.v1", "broken"),
    );
    await p.reload();
    assert(await p.isDisabled("#create"));
    assert.equal(
      await p.evaluate(() => localStorage.getItem("timevault.goals.v1")),
      "broken",
    );
    assert.deepEqual(errors, []);
    console.log("Savings browser checks passed");
  } finally {
    await browser.close();
  }
})();
