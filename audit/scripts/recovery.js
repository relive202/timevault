// Run after installing Playwright in audit. Only the pinned ethers library may load.
// All wallet history and chain responses below are local fixtures.
const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const who = '0x' + '1'.repeat(40);
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url === 'https://app.test/') return route.fulfill({
        contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8')
      });
      if (url.endsWith('/ethers.umd.min.js')) {
        if (process.env.ETHERS_FILE) return route.fulfill({
          path: process.env.ETHERS_FILE, contentType: 'application/javascript', headers: { 'Access-Control-Allow-Origin': '*' }
        });
        return route.continue();
      }
      return route.abort();
    });
    await page.addInitScript(w => localStorage.setItem('tv3.watch', w), who);
    await page.goto('https://app.test/');
    const addr = await page.evaluate(who => {
      const params = { token: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', beneficiary: who, goal: 1000000000n, releaseTime: 2100000000 };
      const salt = '0x' + '9'.repeat(64), init = TV.initcode(ethers, 'goal', params);
      const addr = ethers.getCreate2Address(TV.DEPLOYER, salt, ethers.keccak256(init));
      const tx = { from: who, to: TV.DEPLOYER, input: salt + init.slice(2), nonce: '0x0' };
      const proto = ethers.JsonRpcProvider.prototype;
      proto.getBlockNumber = async () => 50000000;
      proto.getBalance = async () => 0n;
      proto.getCode = async a => a === addr ? TV.expectedRuntime(ethers, 'goal', params) : '0x';
      proto.send = async (method, args) => {
        switch (method) {
          case 'eth_getLogs': return []; // No transfers from this wallet.
          case 'eth_blockNumber': return '0x10000';
          case 'eth_getTransactionCount': return Number(args[1]) >= 555 ? '0x1' : '0x0';
          case 'eth_getBlockByNumber': return { transactions: Number(args[0]) === 555 ? [tx] : [] };
          case 'eth_getTransactionByHash': return tx;
          case 'eth_getCode': return proto.getCode(args[0]);
          default: throw Error(method);
        }
      };
      proto.call = async tx => {
        const iface = new ethers.Interface(TV.LOCK_ABI), fn = iface.getFunction(tx.data.slice(0, 10));
        return fn ? iface.encodeFunctionResult(fn, [params[fn.name]]) : ethers.toBeHex(100000000n, 32);
      };
      return addr;
    }, who);
    await page.click('#findBtn');
    await page.waitForFunction(() => document.getElementById('recoveryNote').innerText.includes('Recovered 1'));
    await page.click('[data-tab=menu]');
    await page.click('[data-tab=setup]');
    const download = page.waitForEvent('download');
    await page.click('#exportBtn');
    const data = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
    assert.equal(data.locks[0].address, addr);
    await page.evaluate(w => localStorage.removeItem('tv3.locks.' + w), who);
    await page.getByText('Restore a backup', { exact: true }).click();
    await page.fill('#backupText', JSON.stringify({ ...data, wallet: addr }));
    await page.click('#restoreBtn');
    assert.equal(await page.evaluate(w => localStorage.getItem('tv3.locks.' + w), who), null);
    await page.fill('#backupText', JSON.stringify(data));
    await page.click('#restoreBtn');
    await page.waitForFunction(() => document.getElementById('toast').innerText.includes('Verified 1'));
    assert.equal(await page.evaluate(w => JSON.parse(localStorage.getItem('tv3.locks.' + w))[0].addr, who), addr);
    await page.fill('#addLock', '0x' + '3'.repeat(64));
    await page.click('#addLockBtn');
    await page.waitForFunction(() => document.getElementById('addLock').value === '');
    assert.equal(await page.evaluate(w => JSON.parse(localStorage.getItem('tv3.locks.' + w)).length, who), 1);
    // Simulate a wallet session. The fixture does not implement transaction signing.
    await page.evaluate(who => {
      window['@walletconnect/ethereum-provider'] = { EthereumProvider: { init: async () => ({
        accounts: [who], chainId: 42161, session: {}, on() {},
        request: async () => '0xa4b1'
      }) } };
      const proto = ethers.JsonRpcProvider.prototype;
      const send = proto.send, call = proto.call;
      proto.send = async (method, args) => method === 'eth_chainId' ? '0xa4b1' : send(method, args);
      proto.getBlock = async () => ({ timestamp: 1850000000 });
      proto.call = async tx => tx.data === '0x313ce567' ? ethers.toBeHex(6, 32) : call(tx);
      proto.getTransactionReceipt = async () => null;
    }, who);
    await page.click('#backBtn');
    await page.waitForSelector('#tab-menu');
    await page.click('#backBtn');
    await page.click('#connectBtn');
    await page.waitForSelector('#connectBtn', { state: 'hidden' });
    await page.click('#quickAdd');
    await page.click('#depTabEx');
    await page.waitForFunction(() => !document.getElementById('exAgree').disabled);
    assert.equal(await page.isDisabled('#exCopy'), true);
    assert.ok(!(await page.innerText('#exAddr')).includes(addr));
    await page.check('#exAgree');
    assert.equal(await page.innerText('#exAddr'), addr);
    assert.equal(await page.isDisabled('#exQrBtn'), false);
    await page.click('#depTabWallet');
    await page.evaluate(addr => localStorage.setItem('tv3.pend.' + addr.toLowerCase(),
      JSON.stringify({ hash: '0x' + '7'.repeat(64), t: 1 })), addr);
    await page.fill('#depAmount', '10');
    await page.click('#depGo');
    await page.waitForFunction(() => document.getElementById('toast').innerText.includes('Previous deposit unresolved'));
    assert.equal(await page.isVisible('#confirm'), false);
    assert.deepEqual(errors, []);
    console.log('PASS exchange-funded discovery, backup export, wrong-wallet rejection, restore, creation hash, exchange checks and pending deposit protection');
  } finally { await browser.close(); }
})();
