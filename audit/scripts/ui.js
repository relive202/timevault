// Drives the real app page in a headless phone-sized browser against a private simulated blockchain.
// The page, its Content-Security-Policy, the safety core and the guard are the real ones. Only the network is replaced:
// the 4 Arbitrum servers answer from Ganache and the wallet is a stand-in that signs with a Ganache account.
//   npm install && npm install --no-save playwright ganache@7.9.2 && node scripts/ui.js
// Optional: ETHERS_FILE / FONT_DIR (local copies when the CDN is unreachable), SHOTS (folder for screenshots, with the full WebGL scene).
const { chromium } = require('playwright');
const Ganache = require('ganache'), solc = require('solc');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.join(__dirname, '../..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8').trim();
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', USDT = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9';
const HOSTS = ['arb1.arbitrum.io', 'arbitrum-one-rpc.publicnode.com', 'arbitrum.drpc.org', 'arbitrum.meowrpc.com'];
const DAY = 86400, word = (x) => BigInt(x).toString(16).padStart(64, '0');

(async () => {
  const gp = Ganache.provider({ logging: { quiet: true }, wallet: { totalAccounts: 3 }, chain: { chainId: 42161, vmErrorsOnRPCResponse: true } });
  const send = (method, params = []) => gp.request({ method, params });
  const [me, exchange] = await send('eth_accounts');
  const tx = async (from, to, data) => { const h = await send('eth_sendTransaction', [{ from, ...(to ? { to } : {}), data, gas: '0x2dc6c0' }]); return send('eth_getTransactionReceipt', [h]); };
  // A plain test coin with 6 decimals and real Transfer events, placed at the USDC and USDT addresses.
  const source = 'contract Coin { uint8 public constant decimals = 6; mapping(address => uint256) public balanceOf; event Transfer(address indexed from, address indexed to, uint256 value);' +
    ' function mint(address to, uint256 a) external { balanceOf[to] += a; } function transfer(address to, uint256 a) external returns (bool) { balanceOf[msg.sender] -= a; balanceOf[to] += a; emit Transfer(msg.sender, to, a); return true; } }';
  const built = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { c: { content: 'pragma solidity 0.8.24;' + source } }, settings: { evmVersion: 'paris', outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } } } })));
  for (const t of [USDC, USDT]) await send('evm_setAccountCode', [t, '0x' + built.contracts.c.Coin.evm.deployedBytecode.object]);
  const deployer = ['DEPLOYER', 'DEPLOYER_RUNTIME'].map((k) => read('source/web/core.js').match(new RegExp('const ' + k + " = '(0x[0-9a-fA-F]+)'"))[1]);
  await send('evm_setAccountCode', deployer); await send('evm_mine');
  const mint = (t, who, n) => tx(me, t, '0x40c10f19' + word(who) + word(n * 1e6)), pay = (from, t, to, n) => tx(from, t, '0xa9059cbb' + word(to) + word(Math.round(n * 1e6)));
  for (const t of [USDC, USDT]) for (const w of [me, exchange]) await mint(t, w, 20000);
  const balance = async (t, who) => Number(BigInt(await send('eth_call', [{ to: t, data: '0x70a08231' + word(who) }, 'latest']))) / 1e6;

  const down = new Set(), late = new Map(); // late: what a server that is behind still answers for a balance
  let walletMode = 'ok', asked = 0, price = { base: 'USD', quote: 'LYD', rate: 11.05, at: Math.floor(Date.now() / 1000) - 60, post: 1 };
  const browser = await chromium.launch();
  const errors = [];
  async function open(storage = {}, connected = true, reducedMotion = 'reduce') {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1, hasTouch: true, isMobile: true, reducedMotion });
    const page = await ctx.newPage(); page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
    await page.exposeFunction('walletRequest', async (method, params) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [me];
      if (method === 'eth_sendTransaction') {
        asked++;
        if (walletMode === 'silent') return new Promise(() => {});
        if (walletMode === 'reject') throw new Error('User rejected the request');
        if (walletMode === 'dropped') return '0x' + '7'.repeat(64);
        const { from, to, data, gas } = params[0]; return send(method, [{ from, to, data, gas }]);
      }
      return send(method, params);
    });
    await page.route('**/*', async (route) => {
      const u = new URL(route.request().url()), cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
      if (u.host === 'app.test') return route.fulfill({ contentType: 'text/html', body: read('index.html') });
      if (HOSTS.includes(u.host)) {
        if (down.has(u.host)) return route.abort();
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const q = route.request().postDataJSON(); let body;
        const old = q.method === 'eth_call' && late.get(q.params[0].data.toLowerCase());
        try { body = { result: old || await send(q.method, q.params) }; } catch (e) { body = { error: { code: 3, message: e.message, data: e.data?.result || e.data } }; }
        return route.fulfill({ contentType: 'application/json', headers: cors, body: JSON.stringify({ jsonrpc: '2.0', id: q.id, ...body }) });
      }
      if (u.pathname.endsWith('/ethers.umd.min.js')) return process.env.ETHERS_FILE ? route.fulfill({ path: process.env.ETHERS_FILE, contentType: 'application/javascript', headers: cors }) : route.continue();
      if (u.href === 'https://raw.githubusercontent.com/relive202/timevault/rate/rate.json') return price ? route.fulfill({ contentType: 'text/plain', headers: cors, body: JSON.stringify(price) }) : route.abort();
      if (u.pathname.endsWith('.woff2') && process.env.FONT_DIR) return route.fulfill({ path: path.join(process.env.FONT_DIR, path.basename(u.pathname)), contentType: 'font/woff2', headers: cors });
      return route.abort();
    });
    // Without a graphics card the full scene takes seconds to draw, so plain test runs use the simple 2D one.
    if (!process.env.SHOTS) await page.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...a) { return type === 'webgl' ? null : get.call(this, type, ...a); }; });
    await page.addInitScript(({ me, storage, connected }) => {
      if (!sessionStorage.seeded) { sessionStorage.seeded = '1'; for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); }
      const w = { accounts: connected ? [me] : [], session: connected ? {} : undefined, chainId: 42161, on() {}, request: ({ method, params }) => window.walletRequest(method, params || []), async connect() { w.accounts = [me]; w.session = {}; }, async disconnect() { w.accounts = []; w.session = undefined; } };
      window['@walletconnect/ethereum-provider'] = { EthereumProvider: { init: async () => w } };
      window.qrcode = () => ({ addData() {}, make() {}, createImgTag: () => '' });
    }, { me, storage, connected });
    await page.goto('https://app.test/');
    return page;
  }
  const text = (p, sel) => p.locator(sel).innerText();
  // Polls from here instead of page.waitForFunction, which needs eval in older Playwright versions. The page's CSP rightly forbids that.
  const poll = async (p, what, fn, arg) => { for (const end = Date.now() + 12000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await p.evaluate(fn, arg).catch(() => false)) return; throw new Error('Timed out waiting for ' + what); };
  const until = (p, sel, s) => poll(p, sel + ' to say "' + s + '"', ([a, b]) => !!document.querySelector(a)?.innerText.includes(b), [sel, s]);
  const shot = async (p, name, full) => { if (process.env.SHOTS) { await p.evaluate(() => { document.getElementById('toast').hidden = true; return window.TVScene.painted; }); await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: !!full }); } };
  const step = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { console.log('FAILED ' + name); throw e; } };

  try {
    let page = await open({}, false), lock, lock2;
    await step('welcome screen, then connect', async () => {
      await page.waitForSelector('#welcome:visible'); await shot(page, '1-welcome', true);
      await page.click('#welcome [data-connect]'); await page.waitForSelector('#homeMain:visible');
      await until(page, '#recoveryNote', 'No locks found');
    });
    await step('create a goal lock with a first deposit', async () => {
      await page.click('#act [data-tab=new]'); assert.equal(await page.isDisabled('#lkNext'), true);
      await page.fill('#lkGoal', '25,50'); await until(page, '#lkProblems', 'Type the goal like 1000');
      await page.click('[data-goal="5000"]'); await page.fill('#lkName', 'New <b>car</b>'); await shot(page, '2-new', true);
      await page.click('#lkNext'); await until(page, '#lkPromise', '5,000 USDC'); await page.check('#lkAgree'); await page.click('#tab-check [data-back]'); await page.click('#lkNext'); await page.waitForSelector('#tab-check:visible'); assert.equal(await page.isDisabled('#lkGo'), true); await page.check('#lkAgree'); await shot(page, '2-check', true);
      await page.click('#lkGo'); await until(page, '#cfText', '5,000 USDC'); await shot(page, '3-confirm');
      await page.click('#cfGo'); await until(page, '#depTitle', 'Add your first money'); assert.equal(await page.isDisabled('#depGo'), true);
      for (const k of '32001') await page.click('[data-key="' + k + '"]'); assert.equal(await page.inputValue('#depAmount'), '32,001'); await until(page, '#depBal', 'more than'); assert.equal(await page.isDisabled('#depGo'), true);
      await page.click('[data-key=del]'); await until(page, '#depBal', '35,360 LYD · then $1,800 to go'); await page.click('#depGo'); await until(page, '#cfTitle', 'Add $3,200 to New <b>car</b>');
      const made = await page.evaluate((w) => JSON.parse(localStorage.getItem('tv3.locks.' + w))[0].addr, me); assert.equal((await text(page, '#cfAddr')).replace(/\s/g, ''), made); await page.click('#cfGo');
      await until(page, '#focus .money', '$3,200'); await until(page, '#lockTitle', 'New <b>car</b>');
      lock = await page.evaluate((w) => JSON.parse(localStorage.getItem('tv3.locks.' + w))[0].addr, me);
      assert.equal(await balance(USDC, lock), 3200); await page.click('[data-info=hist]'); await until(page, '#infoBody', '+$3,200'); await page.click('#infoClose');
      await page.click('[data-info=lock]'); await until(page, '#infoBody', lock); await shot(page, '10-details'); await page.click('#infoClose');
      await until(page, '#act', '$1,800 to go'); await until(page, '#mark', '64% of $5,000'); await until(page, '#focus', '35,360 LYD at 11.05, today'); assert.equal(await page.evaluate(() => localStorage.getItem('tv3.making')), null);
      await page.evaluate(() => { document.getElementById('recoveryNote').hidden = true; }); await shot(page, '4-home', true);
    });
    await step('rejecting in the wallet moves nothing', async () => {
      walletMode = 'reject'; await page.click('[data-act=add]'); await page.fill('#depAmount', '10'); await shot(page, '5-deposit'); await page.click('#depGo'); await page.click('#cfGo');
      await until(page, '#depBal', 'Nothing was sent'); assert.equal(await page.inputValue('#depAmount'), '10'); walletMode = 'ok'; assert.equal(await balance(USDC, lock), 3200);
      await page.click('#depGo'); await page.click('#cfNo'); await page.waitForSelector('#depSheet:visible'); await page.click('#depClose'); await until(page, '#mark', '64%');
    });
    await step('the back gesture closes what is on top, and means Cancel on the confirm screen', async () => {
      const before = asked; await page.click('[data-act=add]:enabled'); await page.fill('#depAmount', '10'); await page.click('#depGo'); await page.waitForSelector('#confirm:visible');
      await page.evaluate(() => history.back()); await page.waitForSelector('#confirm', { state: 'hidden' }); await page.waitForSelector('#depSheet:visible');
      await page.evaluate(() => history.back()); await page.waitForSelector('#depSheet', { state: 'hidden' }); await new Promise((r) => setTimeout(r, 600));
      await page.click('#newBtn'); await page.waitForSelector('#tab-new:visible'); await page.evaluate(() => history.back()); await page.waitForSelector('#homeMain:visible'); assert.equal(asked, before);
    });
    await step('exchange deposit: address stays hidden until checked, arrival is noticed', async () => {
      await page.click('[data-act=add]'); await page.click('#depTabEx'); await poll(page, 'the exchange check', () => !document.getElementById('exAgree').disabled);
      const addr = () => page.locator('#exAddr').textContent();
      assert.ok(!(await addr()).includes(lock)); assert.equal(await page.isDisabled('#exCopy'), true);
      await page.click('#exNext'); assert.equal(await page.isDisabled('#exNext'), true); assert.ok(!(await addr()).includes(lock)); await shot(page, '6-contract');
      await page.check('#exAgree'); await page.click('#exNext'); assert.equal(await text(page, '#exAddr'), lock); await shot(page, '6-exchange');
      await pay(exchange, USDC, lock, 100); await until(page, '#exWatch', 'Arrived: 100 USDC'); await page.click('#exNext'); await until(page, '#focus .money', '$3,300');
    });
    await step('a deposit that was dropped blocks for a while, then clears itself', async () => {
      const key = 'tv3.pend.' + lock.toLowerCase(), pend = (min) => page.evaluate(([k, m]) => localStorage.setItem(k, JSON.stringify({ hash: '0x' + '7'.repeat(64), t: Date.now() - m * 60000 })), [key, min]);
      await pend(5); const before = asked; await page.click('[data-act=add]'); await page.fill('#depAmount', '50'); await page.click('#depGo'); await until(page, '#depBal', 'still being confirmed'); assert.equal(asked, before); await page.click('#depClose');
      await pend(45); await page.waitForSelector('[data-act=add]:enabled'); await page.click('[data-act=add]'); await page.fill('#depAmount', '50'); await page.click('#depGo'); await page.click('#cfGo'); await until(page, '#focus .money', '$3,350');
    });
    await step('a second lock: USDT until a date', async () => {
      await page.click('#newBtn'); await page.click('label:has(#typeDate)'); await page.click('label:has(#coinUSDT)'); await page.click('[data-months="6"]');
      await page.fill('#lkName', 'Rent buffer'); await page.click('#lkNext'); await page.check('#lkAgree'); await page.click('#lkGo');
      await until(page, '#cfTitle', 'Create'); await page.click('#cfGo'); await page.waitForSelector('#depSheet:visible'); await page.fill('#depAmount', '750'); await page.click('#depGo'); await until(page, '#cfTitle', 'Add $750'); await page.click('#cfGo');
      await until(page, '#lockTitle', 'Rent buffer'); await until(page, '#act', 'to go'); await shot(page, '11-date-lock');
      await page.click('#lockTitle button'); await until(page, '#total', '$4,100 in all'); lock2 = await page.evaluate((w) => JSON.parse(localStorage.getItem('tv3.locks.' + w))[1].addr, me);
      assert.equal(await balance(USDT, lock2), 750); await shot(page, '7-two-locks', true);
      assert.equal(await page.locator('[data-act=out]').count(), 0, 'a locked lock must not offer Withdraw');
      await page.click('[data-open="' + lock + '"]'); await until(page, '#focus .money', '$3,350'); await page.click('#gearBtn'); await page.click('#liveCheck'); await until(page, '#liveOut', 'Rent buffer: genuine'); await shot(page, '8-settings', true);
      await page.context().close();
    });

    // What an existing user has on their phone: only the list written by the old version.
    const old = { ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock, created: 1, block: 0, name: 'My savings' }]), 'tv3.my.goal': '5000', 'tv3.lang': 'ar' };
    await step('a lock made just before the app was closed is found again, with its name', async () => {
      const L = Number(BigInt(await send('eth_call', [{ to: lock2, data: '0xb91d4001' }, 'latest']))); page = await open({ ['tv3.making']: JSON.stringify({ w: me.toLowerCase(), name: 'Found again', kind: 'date', sym: 'USDT', goal: '0', ts: L, t: Date.now() - 60000, }), ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock, name: 'Car' }]) });
      await poll(page, 'the lock to come back', ([w, a]) => (JSON.parse(localStorage.getItem('tv3.locks.' + w)) || []).some((x) => x.addr === a && x.name === 'Found again'), [me.toLowerCase(), lock2]); await page.context().close();
    });
    await step('two locks with the same words: every button belongs to the lock on screen', async () => {
      const twins = []; page = await open({ ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock, name: 'Car' }]) });
      for (const name of ['Twin one', 'Twin two']) {
        await page.waitForSelector('[data-act=add]:enabled'); if (await page.isVisible('#newBtn')) await page.click('#newBtn'); else { await page.click('#allBtn'); await page.click('#newBtn2'); }
        await page.click('label:has(#typeDate)'); await page.click('[data-months="6"]'); await page.fill('#lkName', name); await page.click('#lkNext'); await until(page, '#lkPromise', name + ' opens on'); await page.check('#lkAgree'); await page.click('#lkGo'); await until(page, '#cfTitle', 'Create'); await page.click('#cfGo');
        await page.waitForSelector('#depSheet:visible'); await page.click('#depClose'); await until(page, '#lockTitle', name); twins.push(await page.evaluate((w) => JSON.parse(localStorage.getItem('tv3.locks.' + w)).pop().addr, me));
      }
      for (const i of [0, 1, 0]) {
        await page.click('#lockTitle button'); await page.click('[data-open="' + twins[i] + '"]'); await page.click('[data-act=add]:enabled'); await page.click('#depTabEx'); await poll(page, 'the exchange check', () => !document.getElementById('exAgree').disabled);
        await page.click('#exNext'); await page.check('#exAgree'); await page.click('#exNext'); assert.equal(await text(page, '#exAddr'), twins[i]); await page.click('#depClose');
      }
      // The server answers with the old balance for a while after a deposit and after a withdrawal: the screen must not go back.
      const q = '0x70a08231' + word(twins[0]); const was = await send('eth_call', [{ to: USDC, data: q }, 'latest']);
      await page.click('[data-act=add]:enabled'); await page.fill('#depAmount', '40'); await page.click('#depGo'); await until(page, '#cfTitle', 'Add $40 to Twin one'); await page.click('#cfGo'); await until(page, '#focus .money', '$40');
      late.set(q, was); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await new Promise((r) => setTimeout(r, 2500)); assert.equal(await text(page, '#focus .money'), '$40'); late.clear();
      await page.context().close();
    });
    await step('an existing lock from the old version still shows', async () => {
      page = await open(old); await until(page, '#focus .money', '$3,350'); assert.equal(await text(page, '#lockTitle'), 'My savings');
    });
    await step('reach the goal and withdraw while the main server is down', async () => {
      await pay(exchange, USDC, lock, 1650); down.add(HOSTS[0]); await page.reload();
      await until(page, '[data-act=out]', 'Withdraw $5,000'); await shot(page, '9-ready');
      const before = await balance(USDC, me);
      walletMode = 'silent'; await page.click('[data-act=out]'); await page.click('#cfGo'); await page.waitForSelector('#wbStop:visible', { timeout: 30000 }); await page.click('#wbStop');
      walletMode = 'ok'; await until(page, '#runNote', 'it still goes through'); await page.waitForSelector('[data-act=out]:enabled'); await page.click('[data-act=out]'); await until(page, '#cfTitle', 'Withdraw'); await page.click('#cfGo');
      await until(page, '#act', 'Back in your wallet'); await until(page, '#focus .money', '$5,000'); assert.equal(await balance(USDC, lock), 0); assert.equal(await balance(USDC, me) - before, 5000); down.clear();
    });
    await step('all servers down: last numbers stay, nothing is called fake', async () => {
      await page.context().close(); page = await open({ ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock2, name: 'Rent' }]) });
      await until(page, '#focus .money', '$750'); HOSTS.forEach((h) => down.add(h)); await page.reload(); await until(page, '#focus .money', '$750');
      await page.waitForSelector('#offline:visible', { timeout: 60000 }); assert.ok(!(await text(page, '#homeMain')).includes('left out'));
      down.clear(); await page.context().close();
    });
    await step('new phone: every lock is found again from the blockchain', async () => {
      page = await open(); await until(page, '#recoveryNote', 'Found 4 locks'); await until(page, '#focus .money', '$750'); await page.click('#lockTitle button'); await until(page, '#pastSum', 'Past locks (1)');
      await page.click('#pastSum'); await page.click('#past button'); await until(page, '#act', 'You saved this'); assert.equal(await page.locator('#act [data-act]').count(), 0);
      await page.click('#gearBtn'); const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportBtn')]); const saved = fs.readFileSync(await dl.path(), 'utf8');
      assert.equal(JSON.parse(saved).locks.length, 4);
      await page.evaluate((w) => { for (const k of ['locks.', 'recovery.']) localStorage.removeItem('tv3.' + k + w); }, me);
      await page.click('details:has(#addLock) > summary'); await page.fill('#addLock', JSON.stringify({ ...JSON.parse(saved), wallet: exchange })); await page.click('#addLockBtn'); await until(page, '#toast', 'different wallet');
      await page.fill('#addLock', saved); await page.click('#addLockBtn'); await until(page, '#toast', '4 locks added');
    });
    await step('the date lock opens on its date and pays out', async () => {
      await page.context().close(); await send('evm_increaseTime', [190 * DAY]); await send('evm_mine');
      page = await open({ ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock2, name: 'Rent' }]) }); await page.addInitScript((ms) => { const D = Date.now; Date.now = () => D() + ms; }, 190 * DAY * 1000); await page.reload();
      const before = await balance(USDT, me); await until(page, '[data-act=out]', 'Withdraw $750'); await page.click('[data-act=out]'); await page.click('#cfGo'); await until(page, '#act', 'Back in your wallet');
      assert.equal(await balance(USDT, me) - before, 750);
    });
    await step('the dinar price is only information: bad, missing or old prices change nothing else', async () => {
      const seed = { ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock, name: 'Old' }]) }; await mint(USDC, lock, 10);
      for (const [bad, line] of [[null, ''], [{ rate: '<img src=x>', at: 1.7e9 }, ''], [{ rate: 11050, at: 1.7e9 }, ''], [{ rate: 11.05, at: Math.floor(Date.now() / 1000) - 40 * DAY }, 'old price from']]) {
        price = bad; await page.context().close(); page = await open(seed); await page.waitForSelector('[data-act=add]:enabled'); await until(page, '#focus .money', '$10');
        if (line) await until(page, '#focus .worth', line); else assert.equal(await page.locator('.worth').count(), 0);
      }
    });
    await step('a picture that cannot be drawn never hides Withdraw', async () => {
      await mint(USDC, lock, 4990); price = null;
      const breaks = [() => { HTMLCanvasElement.prototype.getContext = () => null; }, () => { HTMLCanvasElement.prototype.getContext = () => { throw new Error('no canvas'); }; },
        () => { Object.defineProperty(window, 'TVScene', { value: undefined, writable: false }); }, () => { const boom = () => { throw new Error('scene failed'); }; Object.defineProperty(window, 'TVScene', { value: { place: boom, list: boom, head: boom, skyInk: boom, rest: boom }, writable: false }); }];
      const before = errors.length;
      for (const b of breaks) {
        await page.context().close(); page = await open({ ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock, name: 'Old' }, { addr: lock2, name: 'Rent' }]) });
        await page.addInitScript(b); await page.reload();
        await until(page, '[data-act=out]', 'Withdraw $5,000'); await page.click('#lockTitle button'); await page.click('[data-open="' + lock + '"]'); await page.click('[data-act=out]:enabled'); await until(page, '#cfTitle', 'Withdraw'); await page.click('#cfNo');
      }
      errors.splice(before); // the broken picture script itself may complain, which is the point
    });
    await step('with animations on, or refused by the phone, a withdrawal still goes through', async () => {
      const refuse = [null, () => { const real = Element.prototype.animate; Element.prototype.animate = function (f, o) { if (f.some((k) => !Object.keys(k).length)) throw new Error('Partial keyframes are not supported'); return real.call(this, f, o); }; },
        () => { Element.prototype.animate = () => { throw new Error('no animations'); }; Document.prototype.startViewTransition = () => { throw new Error('no transitions'); }; }];
      for (const r of refuse) {
        await page.context().close(); page = await open({ ['tv3.locks.' + me.toLowerCase()]: JSON.stringify([{ addr: lock, name: 'Old' }]) }, true, 'no-preference');
        if (r) { await page.addInitScript(r); await page.reload(); }
        const inside = await balance(USDC, lock); if (inside < 5000) await mint(USDC, lock, 5000 - inside);
        await until(page, '[data-act=out]', 'Withdraw $5,000'); const before = await balance(USDC, me);
        await page.click('[data-act=out]:enabled'); await page.click('#cfNo'); await page.click('[data-act=out]:enabled'); await page.click('#cfGo');
        await until(page, '#act', 'Back in your wallet'); assert.equal(await balance(USDC, me) - before, 5000); assert.equal(await balance(USDC, lock), 0);
        await page.click('#gearBtn'); await page.waitForSelector('#tab-settings:visible'); await page.click('#tab-settings [data-back]'); await page.waitForSelector('#homeMain:visible');
      }
    });
    assert.deepEqual(errors.filter((e) => !/ERR_FAILED/.test(e)), [], 'page errors');
    console.log('All app screen checks passed');
  } catch (e) { console.error(e); process.exitCode = 1; const p = browser.contexts().flatMap((c) => c.pages()).pop(); if (p) { console.error('toast:', await p.locator('#toast').textContent()); console.error((await p.locator('body').innerText()).slice(0, 1500)); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'fail.png') }); } console.error(errors); }
  finally { await browser.close(); await gp.disconnect().catch(() => {}); process.exit(); }
})();
