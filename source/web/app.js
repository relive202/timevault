// TimeVault app. All transactions go through TV.makeGuard (core.js). This file only builds the screens.
(() => {
  'use strict';
  const CHAIN_ID = 42161;
  const RPCS = ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org', 'https://arbitrum.meowrpc.com'];
  // Coin addresses: Circle's native USDC and Tether's USDT on Arbitrum One.
  const TOKENS = { USDC: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 }, USDT: { address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 } };
  const ERC20 = ['function balanceOf(address) view returns (uint256)'];
  const DAY = 86400;
  // Built-in WalletConnect Project ID (a public identifier, not a secret). Set at build time from walletconnect_project_id.txt.
  const BUILT_IN_WC_ID = '__WC_PROJECT_ID__'.startsWith('__') ? '' : '__WC_PROJECT_ID__';
  // The dollar price in Libyan dinar, read from t.me/dollar_ly by .github/workflows/rate.yml. Shown on screen, never used for money.
  const RATE_URL = 'https://raw.githubusercontent.com/relive202/timevault/rate/rate.json';
  const TESTS_URL = 'https://relive202.github.io/timevault/tests.html';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (a) => (a ? a.slice(0, 8) + '…' + a.slice(-7) : ''); // long enough that look-alike scam addresses don't match
  // Every supported coin uses the same number of decimals, and the screens rely on that. If a coin with other
  // decimals is ever added, money actions stop here instead of showing or sending wrong amounts.
  const DEC = TOKENS.USDC.decimals;
  const SAME_DEC = Object.values(TOKENS).every((t) => t.decimals === DEC);
  const fmt = (x) => Number(ethers.formatUnits(x, DEC));
  // Storage keys are shared with every earlier version of the app. Renaming one would hide people's existing locks.
  const store = {
    get(k, d = '') { try { const v = localStorage.getItem('tv3.' + k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { v === '' || v == null ? localStorage.removeItem('tv3.' + k) : localStorage.setItem('tv3.' + k, v); } catch {} },
    json(k, d) { try { return JSON.parse(this.get(k, '')) ?? d; } catch { return d; } },
    setJson(k, v) { this.set(k, JSON.stringify(v)); },
  };

  const nowSec = () => Date.now() / 1000;
  const money = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cash = (n) => money(n).replace(/\.00$/, '');
  const num = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d }).replace(/\.\d$/, '$&0');
  const dateStr = (s) => new Date(Number(s) * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const coinName = (sym) => (sym === 'USDT' ? 'USDT (USDT0)' : sym);
  const plural = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
  const untilStr = (ts) => {
    const days = (Number(ts) - nowSec()) / DAY;
    if (days < 1) return 'Less than a day';
    if (days < 100) return plural(Math.ceil(days), 'day');
    if (days < 730) return plural(Math.round(days / 30.44), 'month');
    return plural(Math.round(days / 36.525) / 10, 'year');
  };

  // Running inside the Android app? (Capacitor injects window.Capacitor before this script runs.)
  const NATIVE = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  const APP = NATIVE && window.Capacitor.Plugins ? window.Capacitor.Plugins.App : null;
  const LN = NATIVE && window.Capacitor.Plugins ? window.Capacitor.Plugins.LocalNotifications : null;

  // ------------------------------------------------------------------ startup self check (blocks money actions if it fails)
  const SELF = TV.selfCheck(ethers);
  if (!SAME_DEC) { SELF.ok = false; SELF.items.push({ label: 'all coins use the same decimals', ok: false }); }
  if (!SELF.ok) document.body.classList.add('broken');

  // ------------------------------------------------------------------ blockchain access: 4 independent servers
  const providers = RPCS.map((u) => {
    const req = new ethers.FetchRequest(u); req.timeout = 9000;
    return new ethers.JsonRpcProvider(req, CHAIN_ID, { staticNetwork: ethers.Network.from(CHAIN_ID), cacheTimeout: -1, batchMaxCount: 1 });
  });
  const verifyCfg = { providers, need: 2, tokens: TOKENS };
  let ranked = providers; // the same 4 servers, the ones that answered last time first
  // Read for the screens: one working server is enough, so a dead server never blanks the numbers.
  async function readAny(fn) {
    let last;
    for (const p of ranked) {
      try { const v = await fn(p); if (p !== ranked[0]) ranked = [p, ...ranked.filter((x) => x !== p)]; return v; } catch (e) { last = e; }
    }
    throw last;
  }
  const balanceOf = (token, who) => readAny((p) => new ethers.Contract(token, ERC20, p).balanceOf(who));
  // The guard uses the first server in its list for the clock, the dry run and receipts. Put one that is alive and up to
  // date first, so a single dead server can't stop a withdrawal. All 4 still take part in every safety check.
  async function rankServers() {
    const heads = await Promise.all(providers.map((p) => p.getBlock('latest').then((b) => (b ? b.number : 0)).catch(() => 0)));
    const top = Math.max(...heads);
    if (!top) throw new TV.Refused('Could not reach Arbitrum. Nothing was sent. Check your internet and try again.');
    const fresh = (i) => heads[i] > 0 && heads[i] >= top - 240; // about a minute of blocks
    ranked = [...providers.filter((_, i) => fresh(i)), ...providers.filter((_, i) => !fresh(i))];
    return ranked;
  }

  // ------------------------------------------------------------------ wallet
  let wc = null, eip = null, account = '', chainId = 0;
  // Whose locks to show. The last wallet stays on screen (view only) when its connection drops, so savings never just vanish.
  const viewer = () => account || store.get('last') || store.get('watch');
  let runNo = 0; // which request is on screen, so a late answer to an older one doesn't speak for it
  const guard = async (mine = runNo) => TV.makeGuard(ethers, {
    providers: await rankServers(), need: 2, tokens: TOKENS, chainId: CHAIN_ID, maxBaseFee: ethers.parseUnits('2', 'gwei'),
    getAccount: () => account,
    getSigner: async () => { if (!eip) throw new TV.Refused('Connect your wallet first.'); return new ethers.BrowserProvider(eip).getSigner(account); },
    onAsk: confirmScreen,
    onSent: (hash, s) => {
      if (s.action === 'deposit') store.setJson(pendKey(s.recipient), { hash, t: Date.now() });
      if (s.action === 'create' && (store.json('making', null) || {}).n === mine) store.setJson('making', { ...store.json('making', {}), sent: hash });
      if (mine === runNo && !$('waitBar').hidden) waitText('Sent. Waiting for Arbitrum…', "This takes a few seconds. Closing the app won't stop it.");
    },
  });

  // A deposit whose receipt has not been seen yet. Until it settles, another deposit to the same lock is refused,
  // so a slow network can't make you lock the same money twice. Withdrawals are never held back by this.
  const pendKey = (lock) => 'pend.' + lock.toLowerCase();
  const deposits = new Set();
  async function checkPending(lock) {
    const key = pendKey(lock), prev = store.json(key, null);
    if (!prev || !prev.hash) return;
    const ask = async (fn) => (await Promise.allSettled(providers.map(fn))).filter((r) => r.status === 'fulfilled').map((r) => r.value);
    const receipts = (await ask((p) => p.getTransactionReceipt(prev.hash)));
    const seen = receipts.filter(Boolean);
    if (seen.length >= 2 && seen.every((rc) => rc.status === seen[0].status && rc.blockHash === seen[0].blockHash)) {
      store.set(key, '');
      if (seen[0].status === 1) throw new TV.Refused('Your last deposit went through. Check the new balance before adding more.');
      return;
    }
    // Arbitrum includes a transaction within seconds. After 30 minutes, if most servers have never heard of it, it was dropped.
    if (!seen.length && receipts.length >= 3 && Date.now() - (prev.t || 0) > 30 * 60000) {
      const txs = await ask((p) => p.getTransaction(prev.hash));
      if (txs.length >= 3 && txs.every((t) => !t)) { store.set(key, ''); return; }
    }
    throw new TV.Refused('Your last deposit is still being confirmed. Check your wallet history, then try again in a while. Transaction ' + prev.hash);
  }
  async function depositOnce(lock, amount) {
    const key = pendKey(lock);
    if (deposits.has(key)) throw new TV.Refused('An earlier deposit request is still open in your wallet. Reject it there, or wait 5 minutes, then try again.');
    deposits.add(key);
    const submit = async () => {
      await checkPending(lock);
      const probe = 'probe.' + key;
      store.set(probe, 'ok');
      if (store.get(probe) !== 'ok') throw new TV.Refused('This device is not letting the app save data, so the deposit was stopped. Nothing was sent.');
      store.set(probe, '');
      const result = await (await guard()).deposit({ lock, amount });
      store.set(key, '');
      return result;
    };
    try {
      if (!navigator.locks?.request) return await submit();
      return await navigator.locks.request('tv3.' + key, { ifAvailable: true }, (held) => {
        if (!held) throw new TV.Refused('A deposit is already open in another tab.');
        return submit();
      });
    } finally { deposits.delete(key); }
  }

  function setAccount(a, c) {
    const before = viewer();
    closeDep();
    account = a ? ethers.getAddress(a) : ''; chainId = Number(c || 0);
    if (account) store.set('last', account);
    if (viewer() !== before) note('');
    paintWallet(); refresh();
  }
  function paintWallet() { // the wallet only asks for attention on the home screen when something is off
    const p = $('netPill'), who = viewer(), wrong = account && chainId !== CHAIN_ID;
    p.textContent = wrong ? 'Switch to Arbitrum' : account || linking ? '' : who ? 'View only' : 'Connect'; p.hidden = !p.textContent;
    p.setAttribute('aria-label', wrong ? 'Wrong network. Switch to Arbitrum' : 'View only. Connect wallet');
    document.querySelectorAll('[data-connect]').forEach((b) => { b.textContent = account ? 'Disconnect' : 'Connect wallet'; });
    $('welcome').hidden = !!who; $('homeMain').hidden = !who; $('copyMine').hidden = !account;
  }
  async function ensureArbitrum() {
    if (!SELF.ok) throw new TV.Refused('Safety check failed. Do not use this copy.');
    if (!eip) throw new TV.Refused('Connect your wallet first.');
    await wakeConnection();
    const c = Number(await eip.request({ method: 'eth_chainId' }));
    if (c === CHAIN_ID) return;
    try { await eip.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xa4b1' }] }); chainId = CHAIN_ID; paintWallet(); }
    catch { throw new TV.Refused('Switch your wallet to Arbitrum One, then try again.'); }
  }
  async function initWc(connectNow) {
    const projectId = store.get('wcid') || BUILT_IN_WC_ID;
    if (!projectId) { if (connectNow) toast('This copy of TimeVault was built without a WalletConnect Project ID, so it can\'t connect.', 8000); return; }
    if (!wc) {
      const { EthereumProvider } = window['@walletconnect/ethereum-provider'];
      wc = await EthereumProvider.init({
        projectId, optionalChains: [CHAIN_ID], showQrModal: false, rpcMap: { [CHAIN_ID]: RPCS[0] },
        optionalMethods: ['eth_sendTransaction', 'personal_sign', 'wallet_switchEthereumChain'],
        metadata: { name: 'TimeVault', description: 'Personal savings locks', url: location.origin.startsWith('http') ? location.origin : 'https://timevault.local', icons: [] },
      });
      wc.on('display_uri', (uri) => {
        $('copyUri').dataset.uri = uri; $('openWallet').hidden = !isTouch(); $('qr').hidden = isTouch();
        $('openWallet').onclick = () => { location.href = uri; };
        try { const q = qrcode(0, 'M'); q.addData(uri); q.make(); $('qr').innerHTML = q.createImgTag(5, 8); } catch { $('qr').textContent = 'Use Copy link instead.'; }
        sheet('qrBox', true);
      });
      wc.on('accountsChanged', (a) => setAccount(a[0], wc.chainId));
      wc.on('chainChanged', (c) => setAccount(account, c));
      wc.on('disconnect', () => { eip = null; setAccount(''); });
    }
    if (wc.session && wc.accounts?.length) { eip = wc; setAccount(wc.accounts[0], wc.chainId); return; }
    if (connectNow) {
      try { await wc.connect(); eip = wc; sheet('qrBox', false); setAccount(wc.accounts[0], wc.chainId); toast('Wallet connected.'); go('home'); }
      catch (e) { sheet('qrBox', false); toast(nice(e)); }
    }
  }
  async function connectClick() {
    if (account) {
      if (!window.confirm("Disconnect? Your locks stay safe, but they won't show here until you connect again.")) return;
      try { if (eip === wc) await wc.disconnect(); } catch {}
      eip = null; store.set('last', ''); store.set('watch', ''); setAccount(''); go('home');
      return toast('Wallet disconnected.');
    }
    try { await initWc(true); } catch (e) { toast('Could not start the wallet connection: ' + nice(e)); }
  }
  document.querySelectorAll('[data-connect]').forEach((b) => b.addEventListener('click', connectClick));
  $('netPill').addEventListener('click', () => (account ? ensureArbitrum().catch((e) => toast(nice(e))) : connectClick()));
  $('copyUri').addEventListener('click', () => copy($('copyUri').dataset.uri, 'Copied. Paste it into your wallet\'s WalletConnect or scan screen.'));
  $('copyMine').addEventListener('click', () => copy(account, 'Copied ' + short(account) + '. Use it on Arbitrum One only.'));
  $('cancelWc').addEventListener('click', () => sheet('qrBox', false));
  async function copy(text, done) { try { await navigator.clipboard.writeText(text); toast(done, 7000); } catch { toast('Could not copy. ' + text, 12000); } }

  function nice(e) {
    const m = String(e?.shortMessage || e?.reason || e?.message || e);
    if (e?.refused) return m;
    const all = [m, e?.message, e?.error?.message, e?.info?.error?.message].join(' '); // wallets bury the real reason at different depths
    if (e?.code === 'ACTION_REJECTED' || /reject|denied|cancel/i.test(all)) return 'Cancelled in your wallet. Nothing was sent.';
    if (/insufficient funds/i.test(all)) return 'Not enough ETH on Arbitrum for the network fee.';
    return m.slice(0, 220);
  }

  // ------------------------------------------------------------------ confirm screen (shown BEFORE the wallet is asked)
  let asking = false;
  const row = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
  const inGroups = (a) => a.slice(0, 10) + ' ' + a.slice(10).match(/.{1,8}/g).join(' '); // easier to compare with the wallet, line by line
  function confirmScreen(s) {
    if (asking) throw new TV.Refused('Another request is already on screen. Nothing was sent.');
    asking = true;
    return new Promise((resolve) => {
      const here = LOCKS.find((l) => l.addr === (s.recipient || s.to)), name = here ? lockName(here) : 'your lock';
      const sum = /^Send (\d+(?:\.\d+)?) (\w+) into/.exec(s.text) || [], amount = sum[1] ? cash(sum[1]) : ''; // what the safety core is about to send, not what was typed
      const [title, facts, text, lead, addr, wait] = {
        create: () => ['Create your lock', [], opensText(s.lock) + ' No money moves in this step.', 'Your wallet will ask you to approve a contract interaction with Arbitrum\'s standard contract creator:', s.to, 'Approve your new lock in your wallet'],
        deposit: () => ['Add ' + amount + ' to ' + name, [['Amount', num(sum[1], 6) + ' ' + sum[2]]], s.lock ? opensText(s.lock) : '', 'Your wallet will show a transfer to your lock:', s.recipient, 'Approve ' + amount + ' in your wallet'],
        release: () => ['Withdraw to your wallet', [['From', esc(name)], ...(here ? [['Amount', num(fmt(here.balance), 6) + ' ' + here.sym]] : []), ['To', '<span class="mono">' + short(account) + '</span>']], '', 'Your wallet will ask you to approve a contract interaction with your lock:', s.to, 'Approve the withdrawal in your wallet'],
      }[s.action]();
      $('cfTitle').textContent = title; $('cfFacts').innerHTML = facts.map(([k, v]) => row(k, v)).join(''); $('cfFacts').hidden = !facts.length;
      $('cfText').textContent = text; $('cfText').hidden = !text; $('cfLead').textContent = lead; $('cfAddr').textContent = inGroups(addr);
      const done = (v) => { asking = false; $('cfGo').onclick = $('cfNo').onclick = null; if (v) { waiting(true, wait); if (isTouch()) setTimeout(() => { if (!$('waitBar').hidden) openWalletApp(true); }, 700); } else sheet('confirm', false); resolve(v); };
      $('cfGo').onclick = () => done(true); $('cfNo').onclick = () => done(false);
      sheet('confirm', true);
    });
  }
  // When a lock opens, from its verified settings: shown before money goes in, so a lock with the wrong date or goal is noticed.
  function opensText(L) {
    return L.kind === 'goal'
      ? 'It opens when it holds ' + num(fmt(L.goal), 6) + ' ' + L.sym + ', or on ' + dateStr(L.releaseTime) + ' if that comes first.'
      : 'It opens on ' + dateStr(L.releaseTime) + '.';
  }
  // ---- waiting for the wallet: bring it to the front, offer a way out if the request never shows up
  let waitT = null, stopWait = null;
  const isTouch = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  function waitText(title, sub, open = false) { $('wbTitle').textContent = title; $('wbSub').textContent = sub; $('wbOpen').hidden = !open; }
  function waiting(on, title) {
    clearTimeout(waitT); $('wbStop').hidden = true;
    if (!on) return sheet('waitBar', false);
    waitText(title, 'The request can take a few seconds to show up.', true);
    peeked = null; try { TVScene.preview(null); } catch {} // the sun goes back, and climbs when the money is really there
    sheet('waitBar', true);
    waitT = setTimeout(() => {
      $('wbStop').hidden = false;
      if (!$('wbOpen').hidden) $('wbSub').textContent = 'Not showing up? Open your wallet and leave it on its main screen for a few seconds.';
    }, 9000);
  }
  function openWalletApp(quiet) {
    const md = wc && wc.session && wc.session.peer && wc.session.peer.metadata;
    const link = md && md.redirect && (md.redirect.native || md.redirect.universal);
    if (link) { try { location.href = link; } catch {} } else if (!quiet) toast('Open your wallet app to see the request.');
  }
  async function wakeConnection() { // phones put the WalletConnect link to sleep in the background
    try { const r = wc && wc.signer && wc.signer.client && wc.signer.client.core && wc.signer.client.core.relayer; if (r && r.connected === false && typeof r.restartTransport === 'function') await r.restartTransport(); } catch {}
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { wakeConnection(); refresh(); loadRate(); } });
  $('wbOpen').addEventListener('click', () => openWalletApp());
  $('wbStop').addEventListener('click', () => { if (stopWait) stopWait(); });

  // One action at a time while its button is waiting. "Stop waiting" frees every button again straight away, withdrawals included.
  // fn gets alive(): false once you stopped waiting, so a late approval never opens a second request.
  let busy = false;
  // failed(e) may put the person back where they were; if it returns true, no message pops up.
  async function run(btn, fn, failed) {
    if (busy) return toast('Finish or stop the request that is already open.');
    busy = true; runNo++; $('toast').hidden = $('runNote').hidden = true;
    const label = btn.textContent; let alive = true; btn.disabled = true; btn.textContent = 'Checking your lock…';
    const stopped = new Promise((_, rej) => { stopWait = () => rej(Object.assign(new TV.Refused('Stopped waiting. If you approve it in your wallet later, it still goes through. Check your balance before trying again.'), { stopped: true })); });
    const action = (async () => fn(() => alive))();
    action.catch(() => {}).finally(() => { if (!alive) { historyAt = 0; refresh(); } });
    let error = null;
    try { await Promise.race([action, stopped]); } catch (e) { error = e; }
    alive = false; busy = false; stopWait = null; waiting(false); btn.disabled = false; btn.textContent = label;
    updateSummary(); historyAt = 0; paintKey = ''; render();
    if (!$('depSheet').hidden) depHint();
    if (error && !(failed && failed(error))) { if (error.stopped && page === 'home') { $('runNote').textContent = nice(error); $('runNote').hidden = false; scene(); } else toast(nice(error), 7000); }
    preview(); refresh();
  }

  // ------------------------------------------------------------------ locks: list, verification, balances
  const listKey = (w) => 'locks.' + w.toLowerCase();
  const getList = (w) => { const l = store.json(listKey(w), []); return Array.isArray(l) ? l.filter((e) => e && ethers.isAddress(e.addr)) : []; };
  const hiddenKey = (w) => 'hidden.' + w.toLowerCase();
  const isHidden = (w, a) => store.json(hiddenKey(w), []).includes(a.toLowerCase());
  const backupKey = (w) => 'recovery.' + w.toLowerCase();
  // finished = empty AND (its date has passed OR money went in before, i.e. it was withdrawn)
  const isFinished = (l) => l.balance === 0n && (nowSec() >= l.releaseTime || !!store.json(paidKey(l.addr), null) || !!(history && history.some((h) => h.to === l.addr)));
  const isPast = (l) => isFinished(l) || (l.balance === 0n && isHidden(viewer(), l.addr)); // a lock with money in it is never tucked away
  function saveIndex(w, entries) { // a second copy of the addresses, in case the main list is ever damaged
    const all = [...new Set([...store.json(backupKey(w), []), ...entries.map((e) => e.addr)])];
    store.setJson(backupKey(w), all);
    const saved = new Set(store.json(backupKey(w), []));
    return all.every((a) => saved.has(a));
  }
  function addLock(w, entry) {
    const list = getList(w), old = list.find((x) => x.addr.toLowerCase() === entry.addr.toLowerCase());
    if (old) Object.assign(old, entry); else list.push(entry);
    const saved = saveIndex(w, list);
    store.setJson(listKey(w), list);
    if (!saved || !getList(w).some((x) => x.addr === entry.addr)) throw new Error('Could not save this lock. Write down its address before adding money: ' + entry.addr);
  }

  const settled = new Map(); // addr -> { old(b), to, t }: what a confirmed deposit or withdrawal left in the lock, while servers catch up
  const caughtUp = (addr, b) => { const k = settled.get(addr); return k && Date.now() - k.t < 90000 && k.old(b) ? k.to : b; };
  const verified = new Map(); // addr -> verified lock info (this session)
  // Lock code and settings can never change after creation, so a lock verified once stays verified.
  // This cache only speeds up the screens: every deposit or withdrawal is verified again from scratch by the guard.
  const serL = (L) => ({ ...L, goal: String(L.goal ?? 0n), balance: L.balance === undefined ? undefined : String(L.balance) });
  const deL = (o) => ({ ...o, goal: BigInt(o.goal ?? 0), balance: o.balance === undefined ? undefined : BigInt(o.balance) });
  const sane = (L) => L && ethers.isAddress(L.addr) && TOKENS[L.sym] && TOKENS[L.sym].address === L.token && ['goal', 'date'].includes(L.kind) && Number.isFinite(L.releaseTime);
  async function verifyCached(addr, who) {
    const mine = ethers.getAddress(who), have = verified.get(addr);
    if (have && have.beneficiary === mine) return have;
    let saved = null; try { saved = deL(store.json('v.' + addr.toLowerCase(), null)); } catch {}
    if (sane(saved) && saved.addr === addr && saved.beneficiary === mine) { verified.set(addr, saved); return saved; }
    const L = await TV.verifyLock(ethers, verifyCfg, addr, { beneficiary: who });
    verified.set(addr, L); store.setJson('v.' + addr.toLowerCase(), serL(L)); return L;
  }

  let LOCKS = [], WALLET = {}, offlineNow = false, refreshSeq = 0, shownFor = '', loadedOnce = false, paintKey = '', problems = [];
  const searched = new Set(); // wallets already searched automatically this session
  const cacheKey = (w) => 'cache.' + w.toLowerCase();
  const order = (a, b) => (a.balance === b.balance ? a.releaseTime - b.releaseTime : a.balance > b.balance ? -1 : 1);
  async function refresh() {
    const who = viewer(), seq = ++refreshSeq;
    if (!who) { history = null; historyFor = shownFor = ''; LOCKS = []; WALLET = {}; problems = []; return render(); }
    if (shownFor !== who) { // first look at this wallet: show the last known numbers right away
      shownFor = who; loadedOnce = false; paintKey = ''; history = null; historyFor = ''; problems = []; WALLET = {}; LOCKS = [];
      if (getList(who).length) saveIndex(who, getList(who));
      try { const c = store.json(cacheKey(who), null); if (c) { WALLET = Object.fromEntries(Object.entries(c.w || {}).map(([k, v]) => [k, BigInt(v)])); LOCKS = (c.l || []).map(deL).filter((l) => sane(l) && l.balance !== undefined && l.beneficiary === ethers.getAddress(who)).sort(order); } } catch { LOCKS = []; }
      history = buildHistory(who); render();
    }
    const walletP = Promise.all([readAny((p) => p.getBalance(who)), ...Object.values(TOKENS).map((t) => balanceOf(t.address, who))])
      .then(([eth, ...b]) => ({ ETH: eth, ...Object.fromEntries(Object.keys(TOKENS).map((k, i) => [k, b[i]])) })).catch(() => null);
    const bad = [];
    const locksP = Promise.all(getList(who).map(async (e) => {
      const addr = ethers.getAddress(e.addr);
      try {
        const L = await verifyCached(addr, who);
        return { ...L, balance: caughtUp(addr, await balanceOf(L.token, L.addr)), created: e.created || 0, name: e.name || '' };
      } catch (err) {
        // Only a definite answer from the blockchain may call a lock fake. A bad connection must never look like that.
        const network = !err.refused || /Could not reach|disagree/.test(err.message);
        bad.push({ addr, network, why: err.message });
        return network ? LOCKS.find((x) => x.addr === addr) : null;
      }
    }));
    const [w, found] = await Promise.all([walletP, locksP]);
    if (seq !== refreshSeq || viewer() !== who) return; // a newer refresh is running
    if (w) WALLET = w;
    LOCKS = found.filter(Boolean).sort(order); problems = bad; loadedOnce = true;
    offlineNow = !w || bad.some((b) => b.network);
    if (offlineNow) { const t = store.json(cacheKey(who), {}).t; $('offline').textContent = "Can't reach Arbitrum right now. " + (t ? 'These numbers are from ' + dayStr(t / 1000) + ' ' + timeStr(t / 1000) + '.' : 'These are the last numbers the app saw.') + ' Your money is not affected.'; }
    $('offline').hidden = !offlineNow;
    if (w) store.setJson(cacheKey(who), { w: Object.fromEntries(Object.entries(WALLET).map(([k, v]) => [k, String(v)])), l: LOCKS.map(serL), t: Date.now() });
    render(); remindersChanged(); loadHistory();
    if (account === who && w && !getList(who).length && !searched.has(who)) findLocks(); // new phone, same wallet
    const mk = store.json('making', null); // a lock was being made when the app was closed: look for it, and give it its name back
    if (mk && low(mk.w) === low(account) && w && !busy && !finding && !searched.has('making')) {
      searched.add('making');
      if (Date.now() - mk.t < 2 * 864e5) findLocks(); else store.set('making', '');
    }
  }

  // ------------------------------------------------------------------ screens
  const TABS = ['home', 'locks', 'new', 'check', 'settings'];
  let page = 'home', depth = 0, arrived = Promise.resolve();
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) go(b.dataset.tab);
    else if (b.dataset.back !== undefined) { if (depth > 0) window.history.back(); else show('home'); }
    else if (b.dataset.info) openInfo(b.dataset.info);
    else if (b.dataset.pick) choose(b.dataset.pick);
  });
  // Forms rise out of the sand and sink back into it. The lock list is the same desert seen from further away.
  function show(t) {
    if (t === page && document.body.dataset.ready) return;
    const from = page, deep = (x) => ['new', 'check', 'settings'].includes(x); page = t;
    const draw = () => {
      TABS.forEach((x) => { $('tab-' + x).hidden = x !== t; });
      document.body.dataset.page = t; window.scrollTo(0, 0); $('pic').style.transform = '';
      if (t === 'new') startNew(from); if (t === 'check') updateSummary();
      paintKey = ''; render(); scene();
      nameParts(deep(from) ? '' : t);
    };
    const first = !document.body.dataset.ready; document.body.dataset.ready = '1';
    if (first || calm() || !document.startViewTransition || document.hidden) return draw();
    const pair = !deep(t) && !deep(from); if (pair) nameParts(from);
    document.documentElement.dataset.vt = deep(t) && !(from === 'check') ? 'down' : deep(from) ? 'up' : 'far';
    let v; try { v = document.startViewTransition(draw); } catch { return draw(); }
    arrived = v.updateCallbackDone.catch(() => {}); v.ready.catch(() => {});
    v.finished.catch(() => {}).finally(() => { nameParts(''); });
  }
  function nameParts(t) { // the name and the amount of the lock travel between the home screen and the list
    document.querySelectorAll('[style*="view-transition-name"]').forEach((e) => { e.style.viewTransitionName = ''; });
    if (!shownLock || (t !== 'home' && t !== 'locks')) return;
    const strip = t === 'locks' && document.querySelector('#locks [data-open="' + shownLock.addr + '"]');
    const a = t === 'home' ? $('lockTitle').querySelector('span') : strip && strip.querySelector('.n'), b = t === 'home' ? $('focus').querySelector('.money') : strip && strip.querySelector('.m');
    if (a && b) { a.style.viewTransitionName = 'lname'; b.style.viewTransitionName = 'lmoney'; }
  }
  const calm = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  // every screen is a history step, so the phone's back gesture and the back arrow both go back one screen
  function go(t) {
    if (t === page) return;
    if (t === 'home') { if (depth > 0) window.history.go(-depth); else show('home'); return; }
    depth += 1; window.history.pushState({ tv: t, d: depth }, ''); show(t);
  }
  const atHome = async () => { for (let i = 0; i < 100 && page !== 'home'; i++) await new Promise((r) => setTimeout(r, 20)); await arrived; };
  // Back closes an open sheet first. On the confirm screen it means Cancel, never Continue. While the wallet is asked, it does nothing.
  const SHEETS = ['confirm', 'waitBar', 'depSheet', 'qrBox', 'info'], topSheet = () => SHEETS.find((x) => !$(x).hidden);
  function closeTop() {
    const id = topSheet(); if (!id) return false;
    ({ confirm: () => $('cfNo').click(), waitBar: () => { $('wbStop').hidden = false; }, depSheet: closeDep, qrBox: () => $('cancelWc').click(), info: () => sheet('info', false) })[id]();
    return true;
  }
  let held = false, skipPop = false, freeT; // on the web, one extra history step stands guard while a sheet is open on the home screen
  function holdBack() { clearTimeout(freeT); if (NATIVE || held || depth > 0) return; held = true; window.history.pushState({ tv: 'home', d: 0, sheet: 1 }, ''); }
  function freeBack() { clearTimeout(freeT); freeT = setTimeout(() => { if (held && !topSheet() && depth === 0) { held = false; skipPop = true; window.history.back(); } }, 450); }
  window.addEventListener('popstate', (e) => {
    if (skipPop) { skipPop = false; return; }
    if (closeTop()) { if (depth > 0) window.history.pushState({ tv: page, d: depth }, ''); else { held = false; if (topSheet()) holdBack(); } return; }
    const st = e.state || {}; depth = st.d || 0; show(TABS.includes(st.tv) ? st.tv : 'home'); if (depth === 0) freeBack();
  });
  if (APP) APP.addListener('backButton', () => { if (closeTop()) return; if (depth > 0) window.history.back(); else APP.minimizeApp(); });
  let toastT;
  function toast(m, ms = 5000) { const t = $('toast'); t.hidden = true; t.textContent = m; void t.offsetWidth; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }
  $('runNote').addEventListener('click', () => { $('runNote').hidden = true; scene(); });
  $('pastBox').addEventListener('toggle', () => { if ($('pastBox').open) $('pastBox').scrollIntoView({ block: 'end', behavior: calm() ? 'auto' : 'smooth' }); });
  $('toast').addEventListener('click', () => { $('toast').hidden = true; });

  // ---- sheets: the dune rises and its sand carries the controls. One is open at a time; opening another swaps the words in place.
  let focusBack = null, lift = 0;
  function sheet(id, open, focusId) {
    const el = $(id), was = !el.hidden, before = topSheet(); if (open === was) return;
    if (open) {
      if (!before) focusBack = document.activeElement;
      SHEETS.forEach((x) => { if (x !== id) $(x).hidden = true; $(x).classList.remove('leaving'); });
      el.hidden = false; $('toast').hidden = true; holdBack();
      const b = el.querySelector('.body'); b.style.transform = ''; b.scrollTop = 0;
      el.style.setProperty('--drag', '0px');
      if (!calm() && b.animate) try { // some phones refuse parts of this. An animation must never stop a request.
        const how = { duration: before ? 180 : 340, easing: 'cubic-bezier(.16,1,.3,1)' };
        b.animate(before ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(220px)' }, { opacity: 1, offset: 0.5 }, { opacity: 1, transform: 'none' }], how);
        if (!before) el.animate([{ opacity: 0, transform: 'translateY(220px)' }, {}], { ...how, pseudoElement: '::before' });
      } catch {}
    } else {
      el.hidden = true; const b = el.querySelector('.body');
      if (!calm() && b.animate) try {
        const low = { opacity: 0, transform: 'translateY(' + ((parseFloat(el.style.getPropertyValue('--drag')) || 0) + 160) + 'px)' }, how = { duration: 220, easing: 'cubic-bezier(.4,0,1,.8)' };
        el.classList.add('leaving'); el.animate([{}, low], { ...how, pseudoElement: '::before' }); const a = b.animate([{}, low], how);
        a.onfinish = a.oncancel = () => { el.classList.remove('leaving'); if (el.hidden) { b.style.transform = ''; el.style.setProperty('--drag', '0px'); } };
      } catch { el.classList.remove('leaving'); }
      freeBack();
    }
    const any = !!topSheet();
    document.body.classList.toggle('sheeted', any); $('main').inert = any; document.body.style.overflow = any ? 'hidden' : '';
    try { TVScene.quiet(any); } catch {}
    raise();
    if (open) { const f = focusId ? $(focusId) : el.querySelector('h2'); if (!focusId) f.tabIndex = -1; f.focus({ preventScroll: true }); }
    else if (!any && focusBack) { if (focusBack.isConnected) focusBack.focus({ preventScroll: true }); focusBack = null; }
  }
  // Lifts the whole picture so the dune's crest meets the top of the sheet.
  function raise() {
    const id = topSheet(), el = id && $(id); lift = 0;
    if (el) {
      const tall = el.querySelector('.body').offsetHeight; el.style.setProperty('--tall', tall + 'px');
      const want = crestY - window.scrollY - (window.innerHeight - tall), most = Math.max(0, ringY - window.scrollY - 40);
      lift = (page === 'home' ? Math.max(0, Math.min(want, most, 320)) : 0); el.classList.toggle('over', page !== 'home' || want > most + 30);
    }
    document.body.classList.toggle('noring', !!el && window.innerHeight - el.querySelector('.body').offsetHeight + 22 < ringY - window.scrollY - lift + 34); // the sheet reaches the ring
    $('pic').style.transform = lift ? 'translateY(' + -lift + 'px)' : '';
  }
  let crestY = 0, ringY = 0;
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => { if (topSheet()) raise(); }); SHEETS.forEach((x) => ro.observe($(x).querySelector('.inner'))); }
  const vv = window.visualViewport; // the phone's keyboard: keep the sheet above it
  if (vv) vv.addEventListener('resize', () => { document.documentElement.style.setProperty('--kb', Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) + 'px'); });
  // Drag a sheet down to close it. On the confirm screen that means Cancel.
  for (const id of ['depSheet', 'info', 'confirm']) {
    const b = $(id).querySelector('.body'); let y0 = 0, t0 = 0, on = 0, dy = 0;
    b.addEventListener('touchstart', (e) => { on = e.touches.length === 1 && b.scrollTop <= 0 && !e.target.closest('input,textarea,.keys') ? 1 : 0; y0 = e.touches[0].clientY; t0 = performance.now(); dy = 0; }, { passive: true });
    b.addEventListener('touchmove', (e) => { if (!on) return; dy = e.touches[0].clientY - y0; if (on === 1) { if (Math.abs(dy) < 8) return; if (dy < 0) { on = 0; return; } on = 2; $('pic').style.transition = 'none'; }
      if (e.cancelable) e.preventDefault(); const d = Math.max(0, dy); b.style.transform = 'translateY(' + d + 'px)'; $(id).style.setProperty('--drag', d + 'px'); $('pic').style.transform = 'translateY(' + -Math.max(0, lift - d) + 'px)'; }, { passive: false });
    const end = () => { if (on !== 2) return; on = 0; $('pic').style.transition = '';
      if (dy > b.offsetHeight * 0.25 || dy / (performance.now() - t0) > 0.5) return closeTop();
      $(id).classList.add('settling'); b.style.transform = ''; $(id).style.setProperty('--drag', '0px'); setTimeout(() => $(id).classList.remove('settling'), 270); raise(); };
    b.addEventListener('touchend', end); b.addEventListener('touchcancel', end);
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTop(); });

  function lockState(l) {
    const timeUp = nowSec() >= l.releaseTime, goalHit = l.kind === 'goal' && l.balance >= l.goal, empty = l.balance === 0n;
    let pct;
    if (timeUp || goalHit) pct = 1;
    else if (l.kind === 'goal') pct = Number(l.balance * 10000n / l.goal) / 10000;
    else {
      const first = Math.min(l.created || Infinity, ...(history || []).filter((h) => h.to === l.addr && h.time).map((h) => h.time));
      pct = Number.isFinite(first) && first < l.releaseTime ? Math.min(1, Math.max(0, (nowSec() - first) / (l.releaseTime - first))) : 0;
    }
    return { ready: !empty && (timeUp || goalHit), canAdd: !timeUp && !goalHit, timeUp, goalHit, empty, pct };
  }
  const lockName = (l) => l.name || (l.kind === 'goal' ? 'Savings goal' : 'Date lock');
  function lockLine(l) { // one short status, used in the list
    const s = lockState(l);
    if (isFinished(l)) return 'Finished';
    if (s.ready) return 'Ready to withdraw';
    if (l.kind === 'goal') return Math.floor(s.pct * 100) + '% of ' + cash(fmt(l.goal));
    return 'Opens in ' + untilStr(l.releaseTime).toLowerCase();
  }
  const paidKey = (a) => 'paid.' + a.toLowerCase();
  function lockLead(l) { // the headline and the small line under it
    const s = lockState(l);
    if (isFinished(l) && justPaid !== l.addr && !savedIn(l)) return ['This lock is finished.', 'There is nothing left inside.'];
    if (isFinished(l)) { const p = store.json(paidKey(l.addr), null); return [justPaid === l.addr ? 'Back in your wallet.' : 'You saved this.', p && p.t ? 'Paid to your wallet on ' + dateStr(p.t) + '.' : 'It was paid out to your wallet.']; }
    if (s.ready) return [s.goalHit ? 'You reached your goal.' : "Time's up.", 'Tap Withdraw to send it to your wallet, <span class="nb">' + tiny(l.beneficiary) + '.</span>'];
    if (l.kind === 'goal') return [cash(fmt(l.goal - l.balance)) + ' to go', 'Opens at ' + cash(fmt(l.goal)) + ', or on ' + dateStr(l.releaseTime)];
    return [untilStr(l.releaseTime) + ' to go', 'Opens on ' + dateStr(l.releaseTime)];
  }
  const depositsOf = (l) => (history || []).filter((h) => h.to === l.addr);
  function savedIn(l) { const p = store.json(paidKey(l.addr), null); return p && p.amount ? fmt(BigInt(p.amount)) : depositsOf(l).reduce((t, h) => t + fmt(h.amount), 0); } // what a finished lock held

  // An honest guess of when the goal is reached, or nothing. It stays silent unless the deposits add up exactly to the balance,
  // the lock is two months old, and money came in on at least three days of the last 90 without one payment making up most of it.
  function pace(l) {
    const d = depositsOf(l), now = nowSec(), MONTH = 30.44 * DAY;
    if (l.kind !== 'goal' || !historyFor || historyFailed || !d.length || d.some((x) => !x.time) || d.reduce((t, x) => t + x.amount, 0n) !== l.balance) return '';
    const by = [...d].sort((a, b) => a.time - b.time), age = now - by[0].time; if (age < 60 * DAY) return '';
    const w = by.slice(1).filter((x) => x.time > now - 90 * DAY).map((x) => ({ n: fmt(x.amount), day: Math.floor(x.time / DAY), time: x.time })), sum = w.reduce((t, x) => t + x.n, 0), real = w.filter((x) => x.n >= sum * 0.05);
    if (new Set(real.map((x) => x.day)).size < 3 || now - real[real.length - 1].time > 45 * DAY || Math.max(...w.map((x) => x.n)) > sum * 0.6) return '';
    const months = fmt(l.goal - l.balance) / (sum / (Math.min(age, 90 * DAY) / MONTH)), when = now + months * MONTH;
    if (when >= l.releaseTime) return 'At your pace, it opens on the date first';
    return months > 36 ? '' : 'At your pace, around ' + new Date(when * 1000).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  // ---- dollar to dinar: information only. A missing, old or odd price hides itself or shows its date, and changes nothing else.
  let RATE = null, rateAt = 0;
  const okRate = (r) => (r && typeof r.rate === 'number' && r.rate >= 1 && r.rate <= 100 && Number.isSafeInteger(r.at) && r.at > 1.6e9 && r.at < nowSec() + DAY ? { rate: r.rate, at: r.at } : null);
  const goodRate = (r) => { const now = okRate(r), was = now && okRate(r.prev); return now && { ...now, prev: was && was.at < now.at && now.at - was.at < 4 * DAY ? was : null }; };
  async function loadRate() {
    if (Date.now() - rateAt < 10 * 60000) return;
    rateAt = Date.now();
    try {
      const res = await fetch(RATE_URL, { cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(12000) });
      const r = goodRate(res.ok ? await res.json() : null);
      if (!r) throw new Error('No price');
      if (!RATE || r.at >= RATE.at) { RATE = r; store.setJson('rate', r); render(); }
    } catch { rateAt -= 8 * 60000; } // try again in 2 minutes
  }
  const daysAgo = (t) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t * 1000).setHours(0, 0, 0, 0)) / 864e5);
  const dayStr = (t) => { const d = daysAgo(t); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 7 ? new Date(t * 1000).toLocaleDateString('en-US', { weekday: 'long' }) : dateStr(t); };
  const timeStr = (t) => new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const rateWhen = () => (daysAgo(RATE.at) > 3 ? 'old price from ' + dateStr(RATE.at) : dayStr(RATE.at) + ' ' + timeStr(RATE.at));
  const lyd = (n) => Math.round(n * RATE.rate).toLocaleString('en-US') + ' LYD';
  // ---- home
  let selected = '', shownLock = null, justPaid = '';
  const tiny = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const activeLocks = () => LOCKS.filter((l) => !isPast(l));
  function pick() { // the lock on the home screen: the one you chose, else one that is ready, else the biggest
    const active = activeLocks();
    return LOCKS.find((l) => l.addr === selected) || active.find((l) => l.addr === store.get('sel')) || active.find((l) => lockState(l).ready) || active[0];
  }
  function choose(addr) { selected = addr; store.set('sel', addr); if (page === 'home') { paintKey = ''; render(); } else go('home'); }
  function render() {
    paintWallet(); paintSettings();
    const who = viewer();
    if (page === 'locks' && !LOCKS.length) return go('home');
    if (page !== 'home' && page !== 'locks') return;
    if (!who) { if (paintKey !== 'welcome') { paintKey = 'welcome'; shownLock = null; scene(); } return; }
    $('gasHint').hidden = !(account && WALLET.ETH !== undefined && WALLET.ETH < ethers.parseEther('0.00005'));
    const l = pick();
    const key = [page, who, account, linking, loadedOnce, l && l.addr, justPaid, JSON.stringify(LOCKS.map((x) => [serL(x), x.name, lockLine(x), lockState(x).pct.toFixed(4), isPast(x)])), JSON.stringify(problems), history && history.length, historyFailed, finding, RATE && RATE.at + rateWhen(), String(Object.values(WALLET))].join('|');
    if (key !== paintKey) { // nothing changed: don't redraw under someone's finger
      paintKey = key; shownLock = l || null;
      if (page === 'home') renderFocus(l); else renderLocks();
      if (!$('info').hidden) paintInfo();
    }
    scene();
  }
  const moneyHtml = (v) => { const m = money(v), i = m.lastIndexOf('.'); return m.slice(0, i) + (m.endsWith('.00') ? '' : '<small>' + m.slice(i) + '</small>'); };
  function fitMoney(html) { // the balance is as big as the screen allows, however long it is
    const m = $('focus').querySelector('.money'); if (!m) return;
    const now = m.innerHTML; if (html) m.innerHTML = html;
    m.style.fontSize = ''; const room = $('focus').clientWidth, w = m.offsetWidth;
    if (room && w > room) m.style.fontSize = Math.floor(parseFloat(getComputedStyle(m).fontSize) * room / w) + 'px';
    if (html) m.innerHTML = now;
  }
  // ---- when money arrives, the number counts up while the sun climbs. The clock starts with the first frame that is really on
  // screen, so coming back from the wallet app shows all of it. A refresh in the middle doesn't interrupt it.
  let last = { addr: '', v: 0 }, count = null;
  function arrive(l, v) {
    const from = last.addr === l.addr ? last.v : v; last = { addr: l.addr, v };
    if (count && (count.addr !== l.addr || v < count.to)) count = null;
    if (v > from + 0.004 && loadedOnce) {
      const running = !!count; count = { addr: l.addr, from: count ? count.now : from, to: v, now: count ? count.now : from, t0: 0, step: -1 };
      document.querySelectorAll('.plus').forEach((x) => x.remove());
      const plus = document.createElement('span'); plus.className = 'plus'; plus.textContent = '+' + cash(v - from); plus.setAttribute('role', 'status'); count.plus = plus;
      if (!running) requestAnimationFrame(countUp);
    }
    if (count) showCount();
    return !!count;
  }
  function showCount() {
    const m = $('focus').querySelector('.money'), w = $('focus').querySelector('.worth b'); if (!m) return;
    m.innerHTML = moneyHtml(count.now); if (w && RATE) w.textContent = lyd(count.now);
  }
  function countUp(t) {
    const c = count; if (!c) return;
    const D = calm() ? 0 : 800, m = $('focus').querySelector('.money'); if (!m) { count = null; return; }
    if (!c.t0) {
      c.t0 = t + (D ? 250 : 0); $('homeMain').appendChild(c.plus); try { TVScene.pulse(); } catch {} if (navigator.vibrate) try { navigator.vibrate(18); } catch {}
      const r = ($('focus').querySelector('.worth') || m).getBoundingClientRect(), p = $('homeMain').getBoundingClientRect();
      c.plus.style.left = r.left - p.left + 'px'; c.plus.style.top = r.bottom - p.top + 6 + 'px'; c.plus.style.color = 'var(--sky)'; setTimeout(() => c.plus.remove(), 3700);
    }
    const k = D ? Math.min(1, Math.max(0, (t - c.t0) / D)) : 1, e = 1 - Math.pow(1 - k, 3), n = Math.floor(e * 26);
    if (n !== c.step || k === 1) { c.step = n; c.now = k === 1 ? c.to : Math.floor(c.from + (c.to - c.from) * e); showCount(); }
    if (k < 1) requestAnimationFrame(countUp); else count = null;
  }
  let linking = !!store.get('last') && !store.get('watch'); // the first seconds, while the wallet connection comes back
  let actKey = '', actHtml = '', peeked = null; // peeked: the percent on show while an amount is typed
  function renderFocus(l) {
    const box = $('focus'), acts = $('act'), who = viewer(), title = l ? lockName(l) : 'TimeVault', active = activeLocks(), more = LOCKS.length > (l ? 1 : 0);
    $('lockTitle').innerHTML = more ? '<button data-tab="locks" aria-label="' + esc(title) + ', see all locks"><span>' + esc(title) + '</span><svg width="16" height="10" viewBox="0 0 16 10" stroke-width="2.6" aria-hidden="true"><path d="M1.5 1.5 8 8l6.5-6.5"/></svg></button>' : '<span>' + esc(title) + '</span>';
    $('dots').hidden = active.length < 2 || active.length > 8; $('dots').innerHTML = active.map((x) => '<i' + (l && x.addr === l.addr ? ' class="on"' : '') + '></i>').join('');
    document.querySelectorAll('[data-lock]').forEach((b) => { b.hidden = !l; });
    $('allBtn').hidden = !more; $('newBtn').hidden = more || !l || (isFinished(l) && justPaid !== l.addr); $('allBtn').parentNode.hidden = !l && !more;
    const ready = active.filter((x) => (!l || x.addr !== l.addr) && lockState(x).ready);
    $('lockNotes').innerHTML = ready.map((x) => '<button data-pick="' + x.addr + '">' + esc(lockName(x)) + ' is ready to withdraw</button>').join('') +
      problems.filter((x) => !x.network || !LOCKS.some((y) => y.addr === x.addr)).map((p) => '<p>' + esc(short(p.addr) + ': ' + (p.network ? 'could not be checked yet. The app will try again in a minute.' : 'left out. ' + p.why)) + '</p>').join('');
    if (!l) {
      const wait = finding === who ? 'Looking for your locks…' : getList(who).length && !loadedOnce ? 'Loading your locks…' : '';
      $('mark').innerHTML = ''; actKey = actHtml = ''; last = { addr: '', v: 0 };
      box.innerHTML = '<p class="money">$0</p>';
      const [a, b] = wait ? [wait, 'This can take a minute.'] : problems.length ? ['Your locks could not be loaded.', 'The app keeps trying.'] : LOCKS.length ? ['No active locks.', 'Start your next one.'] : ['No locks yet.', 'Pick a goal or a date, and start your first one.'];
      acts.innerHTML = '<p class="togo">' + a + '</p><p class="cond">' + b + '</p>' + (wait ? '' : '<button class="go" data-tab="new">New lock</button>');
      return;
    }
    const s = lockState(l), g = l.kind === 'goal', mine = account && account === l.beneficiary, past = isFinished(l), [lead, cond] = lockLead(l), v = past ? savedIn(l) : fmt(l.balance);
    box.innerHTML = '<p class="money">' + moneyHtml(v) + '</p>' + (RATE && v && !past ? '<button class="worth" data-info="rate"><b>' + lyd(v) + '</b> at ' + num(RATE.rate, 3) + ', ' + (daysAgo(RATE.at) > 3 ? rateWhen() : dayStr(RATE.at)) + '</button>' : '');
    fitMoney();
    const moving = arrive(l, v), was = actKey; actKey = l.addr + (past ? 'past' : s.ready ? 'ready' : 'open');
    $('mark').innerHTML = s.ready || past ? '' : g ? '<b id="pctNow">' + Math.floor(peeked ?? s.pct * 100) + '%</b> of <b>' + cash(fmt(l.goal)) + '</b>' : 'Opens <b>' + dateStr(l.releaseTime) + '</b>';
    const deps = depositsOf(l), extra = s.ready || past ? '' : pace(l) || (deps[0] && deps[0].time ? 'Last added ' + cash(fmt(deps[0].amount)) + ' ' + (daysAgo(deps[0].time) < 7 ? dayStr(deps[0].time) : 'on ' + dateStr(deps[0].time)) : '');
    const words = '<p class="togo">' + lead + '</p><p class="cond">' + cond + '</p>' + (extra ? '<p class="extra">' + extra + '</p>' : '');
    const btn = past ? (justPaid === l.addr ? '<button class="go" data-act="done">Done</button>' : '<button class="go" data-tab="new">New lock</button>')
      : linking && !account ? '<button class="go" disabled>' + (s.ready ? 'Withdraw ' + cash(fmt(l.balance)) : 'Add money') + '</button>'
      : !mine ? '<button class="go" data-act="connect">Connect to ' + (s.ready ? 'withdraw' : 'add money') + '</button>'
        : s.ready ? '<button class="go" data-act="out">Withdraw ' + cash(fmt(l.balance)) + '</button>'
          : s.canAdd ? '<button class="go" data-act="add">Add money</button>' : '';
    // Reaching the goal has its own moment: the sun fills the ring and turns gold first, then the words and the button arrive.
    const moment = was === l.addr + 'open' && s.ready && moving && !calm();
    if (was === actKey && actHtml === words + btn && acts.firstChild) return; // the same words: leave them, and the button under a finger, alone
    actHtml = words + btn;
    acts.innerHTML = '<div class="' + (moment ? 'late' : was && (moving || was !== actKey) ? 'swap' : '') + '">' + actHtml + '</div>';
    acts.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b, l)));
    if (moment && navigator.vibrate) try { navigator.vibrate([0, 1250, 30, 90, 45]); } catch {}
  }
  function act(b, l) {
    l = LOCKS.find((x) => x.addr === l.addr) || l; // the newest numbers
    const a = b.dataset.act;
    if (a === 'connect') return connectClick();
    if (a === 'add') return openDeposit(l);
    if (a === 'done') { justPaid = ''; selected = ''; store.set('sel', ''); paintKey = ''; return render(); }
    if (a === 'name') { const n = $('newName').value.trim().slice(0, 40); addLock(viewer(), { addr: l.addr, name: n }); LOCKS.forEach((x) => { if (x.addr === l.addr) x.name = n; }); sheet('info', false); paintKey = ''; return render(); }
    if (a === 'hide') { const w = viewer(), h = store.json(hiddenKey(w), []), x = l.addr.toLowerCase(); store.setJson(hiddenKey(w), h.includes(x) ? h.filter((y) => y !== x) : [...h, x]); selected = ''; sheet('info', false); paintKey = ''; return render(); }
    if (a === 'out') {
      const amount = l.balance;
      run(b, async () => {
        await ensureArbitrum(); await (await guard()).release({ lock: l.addr });
        store.setJson(paidKey(l.addr), { amount: String(amount), t: Math.floor(nowSec()) });
        settled.set(l.addr, { old: (b) => b === amount, to: 0n, t: Date.now() });
        justPaid = selected = l.addr; LOCKS = LOCKS.map((x) => (x.addr === l.addr ? { ...x, balance: 0n } : x)); // the sun sets now, the servers confirm it a moment later
      });
    }
  }

  // ---- swipe left or right to go from lock to lock
  {
    const h = $('homeMain'), parts = [h.querySelector('.sky'), h.querySelector('.sand')]; let on = 0, x0 = 0, y0 = 0, t0 = 0, dx = 0;
    const put = (x, tr) => parts.forEach((p) => { p.style.transition = tr || 'none'; p.style.transform = x ? 'translateX(' + x + 'px)' : ''; p.style.opacity = x ? String(Math.max(0, 1 - Math.abs(x) / 300)) : ''; });
    h.addEventListener('touchstart', (e) => { const t = e.touches[0]; on = e.touches.length === 1 && activeLocks().length > 1 && t.clientX > 32 && t.clientX < window.innerWidth - 32 ? 1 : 0; x0 = t.clientX; y0 = t.clientY; t0 = performance.now(); dx = 0; }, { passive: true });
    h.addEventListener('touchmove', (e) => { if (!on) return; const t = e.touches[0], dy = t.clientY - y0; dx = t.clientX - x0;
      if (on === 1) { if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return; if (Math.abs(dx) < Math.abs(dy) * 1.2) { on = 0; return; } on = 2; }
      if (e.cancelable) e.preventDefault(); put(dx); }, { passive: false });
    const end = () => {
      if (on !== 2) return; on = 0;
      const all = activeLocks(), i = all.findIndex((l) => shownLock && l.addr === shownLock.addr), next = all[i + (dx < 0 ? 1 : -1)], ease = 'transform .28s cubic-bezier(.2,.8,.2,1), opacity .28s';
      if (!next || (Math.abs(dx) < window.innerWidth * 0.35 && Math.abs(dx) / (performance.now() - t0) < 0.4)) return put(0, ease);
      choose(next.addr); put(dx < 0 ? 180 : -180); void h.offsetWidth; put(0, ease);
    };
    h.addEventListener('touchend', end); h.addEventListener('touchcancel', () => { if (on === 2) { on = 0; put(0, 'transform .22s'); } });
  }

  // ---- deposits, lock details, dinar price, first steps: a sheet over the home screen
  let infoKind = '';
  function openInfo(kind) { if (kind !== 'need' && kind !== 'rate' && !shownLock) return; infoKind = kind; $('infoBody').innerHTML = ''; paintInfo(); sheet('info', true); }
  $('infoClose').addEventListener('click', () => sheet('info', false));
  function paintInfo() {
    const l = shownLock, body = $('infoBody'), open = !!body.querySelector('details[open]');
    if (infoKind === 'need') {
      $('infoTitle').textContent = 'What you need first';
      body.innerHTML = '<ul class="plain"><li><b>A wallet app</b> that supports WalletConnect, such as Tangem, MetaMask or Trust Wallet.</li>' +
        '<li><b>USDC or USDT on Arbitrum One.</b> You can withdraw it from an exchange. Pick the network Arbitrum One, and send a small test first.</li>' +
        '<li><b>About $1 of ETH on Arbitrum One</b> for network fees. Each one costs a few cents.</li></ul>';
      return;
    }
    if (infoKind === 'rate') {
      $('infoTitle').textContent = 'Dinar price';
      body.innerHTML = RATE ? '<dl class="facts">' + row('1 USD', num(RATE.rate, 3) + ' LYD') + row('Posted', rateWhen()) + (RATE.prev ? row('Before, ' + dayStr(RATE.prev.at), num(RATE.prev.rate, 3) + ' LYD') : '') + '</dl>' +
        '<p class="small">Read by itself from the Telegram channel <a href="https://t.me/dollar_ly" target="_blank" rel="noopener noreferrer">t.me/dollar_ly</a>. It is only for your information. It never changes a lock, a deposit or a withdrawal.</p>' : '<p>The price has not been loaded yet.</p>';
      return;
    }
    if (!l) return sheet('info', false);
    if (infoKind === 'hist') {
      const deps = depositsOf(l);
      $('infoTitle').textContent = 'Deposits';
      body.innerHTML = deps.length ? '<ol class="hist">' + deps.map((h) => '<li><a target="_blank" rel="noopener noreferrer" href="https://arbiscan.io/tx/' + encodeURIComponent(h.tx) + '">' + (h.time ? dateStr(h.time) : 'Deposit') + '</a>' + (h.fromMe ? '' : '<span class="small">from outside</span>') + '<b>+' + cash(fmt(h.amount)) + '</b></li>').join('') + '</ol>' +
        (deps.length > 1 ? '<dl class="facts">' + row('In total', cash(deps.reduce((t, h) => t + fmt(h.amount), 0))) + '</dl>' : '') + '<p class="small">Tap a date to see it on the blockchain.</p>'
        : '<p>' + (historyFailed ? 'Could not load the deposits right now. The app will try again.' : historyFor ? 'No deposits yet.' : 'Loading…') + '</p>';
      return;
    }
    const mine = account && account === l.beneficiary, g = l.kind === 'goal';
    if (document.activeElement && document.activeElement.id === 'newName') return; // don't pull the field away while typing
    $('infoTitle').textContent = lockName(l);
    const over = isFinished(l), p = store.json(paidKey(l.addr), null);
    body.innerHTML = '<dl class="facts">' + (over ? (savedIn(l) ? row('Saved', num(savedIn(l), 6) + ' ' + esc(coinName(l.sym))) : '') + (p && p.t ? row('Paid on', dateStr(p.t)) : '') : row('In this lock', num(fmt(l.balance), 6) + ' ' + esc(coinName(l.sym)))) + (g ? row('Goal', num(fmt(l.goal), 6) + ' ' + l.sym) : '') + row(g ? 'Backup date' : 'Opens on', dateStr(l.releaseTime)) +
        row('Pays only to', '<span class="mono">' + short(l.beneficiary) + '</span>' + (mine ? ' (you)' : '')) +
        row('Lock address', '<a class="mono" href="https://arbiscan.io/address/' + l.addr + '" target="_blank" rel="noopener noreferrer">' + l.addr + '</a>') + '</dl>' +
      (over ? '<p class="small">This lock is finished. Don\'t send money to it.</p>' : '<p class="small">Don\'t send money to this address yourself. Use Add money, which checks the lock first.</p>' +
      '<details' + (open ? ' open' : '') + '><summary>Withdraw without this app</summary><div class="stack"><p>If TimeVault ever stops working, your money is still safe. Once the lock is open, use any wallet that lets you add data to a transaction. On <b>Arbitrum One</b>, send <b>0 ETH</b> to the lock address with this data:</p><p class="addr">0x86d1a69f</p>' +
        '<p>The full balance goes to your wallet. If the lock isn\'t open yet, the transaction fails and the money stays locked.</p></div></details>') +
      '<details><summary>Rename</summary><div class="stack"><input class="fld" id="newName" maxlength="40" aria-label="New name" autocomplete="off"><div class="row"><button class="btn" data-act="name">Save name</button></div></div></details>' +
      (l.balance === 0n && !isFinished(l) ? '<div class="row"><button class="btn" data-act="hide">' + (isHidden(viewer(), l.addr) ? 'Move back to my locks' : 'Move to past locks') + '</button></div>' : '');
    $('newName').value = l.name || '';
    body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b, l)));
  }

  // ---- your locks: each one is its own strip of desert, at its own time of day
  const FOOT = 96;
  let strips = [];
  const sunPct = (l) => { const s = lockState(l); return isFinished(l) ? 8 : s.ready ? 100 : Math.min(99.9, s.pct * 100); };
  function renderLocks() {
    const active = activeLocks(), past = LOCKS.filter(isPast);
    const tall = Math.max(205, (window.innerHeight - FOOT - 34 - (past.length ? 62 : 0)) / Math.max(1, active.length));
    strips = (active.length ? active : [null]).map((l, i, all) => ({ pct: l ? sunPct(l) : 8, open: !!l && lockState(l).ready, h: Math.round(tall + (i ? 0 : 34) + (i === all.length - 1 ? FOOT : 0)) }));
    $('total').textContent = active.length > 1 ? cash(Math.floor(LOCKS.reduce((t, l) => t + fmt(l.balance), 0))) + ' in all' : '';
    $('tab-locks').querySelector('.top').style.color = inkFor(strips[0].pct);
    $('locks').innerHTML = strips.map((st, i) => { const l = active[i];
      return '<li style="height:' + st.h + 'px;color:' + inkFor(st.pct) + '">' + (l ? '<button class="strip" data-open="' + l.addr + '"><span class="n">' + esc(lockName(l)) + '</span><span class="m">' + cash(fmt(l.balance)) + '</span><span class="s">' + lockLine(l) + '</span></button>' : '<p class="strip"><span class="n">No active locks</span></p>') + '</li>'; }).join('');
    $('pastBox').hidden = !past.length; $('pastSum').textContent = 'Past locks (' + past.length + ')';
    $('past').innerHTML = past.map((l) => '<li><button data-open="' + l.addr + '"><span>' + esc(lockName(l)) + '</span><span>' + (isFinished(l) && savedIn(l) ? cash(savedIn(l)) + ' saved' : lockLine(l)) + '</span></button></li>').join('');
    $('tab-locks').querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => choose(b.dataset.open)));
  }

  // ---- the picture behind the words. TVScene (scene.js) only draws; it gets sizes and a percentage, nothing else.
  let sizeNow = [0, 0], opened = false;
  function typing() { const f = document.activeElement; return !!f && /^(INPUT|TEXTAREA)$/.test(f.tagName) && window.innerWidth === sizeNow[0] && window.innerHeight < sizeNow[1]; } // the phone's keyboard is open
  // A picture that fails to draw must never get in the way of the money: the words and buttons work without it.
  function scene() { try { paintScene(); } catch (e) { console.warn('The picture could not be drawn.', e); } }
  const inkFor = (pct) => { try { return TVScene.skyInk(TVScene.rest(pct)); } catch { return '#fff'; } };
  function paintScene() {
    if (typing()) return;
    sizeNow = [window.innerWidth, window.innerHeight];
    const W = document.documentElement.clientWidth;
    $('mark').hidden = page !== 'home' || !viewer() || !$('mark').innerHTML;
    if (page === 'new' || page === 'check' || page === 'settings') return TVScene.head(W);
    if (page === 'locks') return TVScene.list(W, strips, FOOT);
    const who = viewer(), box = $(who ? 'homeMain' : 'welcome'), y = (el, side) => el.getBoundingClientRect()[side] + window.scrollY, l = who && shownLock, H = box.offsetHeight;
    if (!H) return;
    const skyB = y(box.querySelector('[data-sky]'), 'bottom'), fgT = Math.max(y(box.querySelector('.sand'), 'top') - 10, skyB + 60);
    crestY = fgT;
    TVScene.place({ W, H, skyB, fgT, pad: parseFloat(getComputedStyle(box).paddingLeft), id: l ? l.addr : who ? 'empty' : 'welcome', pct: l ? sunPct(l) : who ? 8 : 41, set: !!l && isFinished(l), noPath: !l || isFinished(l), intro: !opened && (!l || loadedOnce || !!l) },
      { label: (x, y2, tight) => { ringY = y2; const m = $('mark'); m.hidden = tight || !m.innerHTML; m.style.left = x + 'px'; m.style.top = y2 + 'px'; }, preview: (p) => { peeked = topSheet() ? p : null; const n = $('pctNow'); if (n) n.textContent = Math.floor(p) + '%'; }, gold() {} });
    opened = true;
  }
  let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (typing()) return; paintKey = ''; render(); scene(); peeked = null; if (!$('depSheet').hidden) depHint(); if (topSheet()) raise(); }, 150); });
  if (document.fonts) Promise.all([document.fonts.load('600 20px Kufi'), document.fonts.load('500 16px Hanken')]).catch(() => {}).then(() => { paintKey = ''; render(); });

  // ------------------------------------------------------------------ add money
  let depLock = null;
  const withCommas = (v) => v.replace(/^\d+/, (n) => n.replace(/\B(?=(\d{3})+$)/g, ','));
  function openDeposit(l, typed = '', message = '') {
    depLock = l; $('depTitle').textContent = !l.balance && !depositsOf(l).length ? 'Add your first money' : 'Add money to ' + lockName(l); $('depAmount').value = typed;
    $('depAmount').inputMode = isTouch() ? 'none' : 'decimal'; // on a phone the keypad below is the keyboard
    depChips(); depTab(false); depHint(message); sheet('depSheet', true, isTouch() ? undefined : 'depAmount');
  }
  // Shortcuts that only fill in the amount: what you added last time, an amount you use often, and exactly what is missing.
  function depChips() {
    const l = depLock, have = WALLET[l.sym], mine = depositsOf(l).filter((h) => h.fromMe && h.amount >= 10000000n).map((h) => h.amount), left = l.kind === 'goal' ? l.goal - l.balance : 0n, can = (a) => a > 0n && have !== undefined && a <= have && (l.kind !== 'goal' || a <= left);
    const often = mine.find((a, i) => a !== mine[0] && mine.indexOf(a) !== mine.lastIndexOf(a) && mine.indexOf(a) === i);
    const list = [[mine[0], (t) => t + ' last time'], [left > 0n && can(left) ? undefined : often, (t) => t], [left, (t) => t + ' to finish']].filter(([a], i, all) => a && can(a) && all.findIndex(([b]) => b === a) === i);
    $('depChips').innerHTML = list.map(([a, label]) => '<button type="button" data-fill="' + withCommas(ethers.formatUnits(a, DEC).replace(/\.0$/, '').replace(/\.\d$/, '$&0')) + '">' + label(cash(fmt(a))) + '</button>').join(''); $('depChips').hidden = !list.length;
  }
  function depHint(message) {
    const l = depLock, sym = l.sym, have = WALLET[sym], amt = parse6($('depAmount').value), goal = l.kind === 'goal', box = $('depBal');
    let a = '', b = '', bad = false;
    if (typeof message === 'string' && message) { a = message; bad = true; }
    else if (amt === null) { a = 'Use a dot for cents, like 25.50.'; bad = true; }
    else if (!amt) a = have !== undefined ? 'You have ' + num(fmt(have)) + ' ' + sym + ' in your wallet.' : '';
    else if (have !== undefined && amt > have) { a = 'That is more than the ' + num(fmt(have), 6) + ' ' + sym + ' in your wallet.'; bad = true; }
    else {
      const left = goal ? l.goal - l.balance - amt : 0n;
      a = !goal ? 'Then ' + cash(fmt(l.balance + amt)) + ' saved' : left > 0n ? 'Then ' + cash(fmt(left)) + ' to go' : 'Goal reached, it opens';
      if (RATE) a = lyd(fmt(amt)) + ' · ' + a[0].toLowerCase() + a.slice(1);
      if (goal && left < 0n) b = cash(fmt(-left)) + ' more than your goal needs.';
      else if (have !== undefined && amt * 10n > have * 8n) b = 'That is most of your ' + sym + '. Keep some for daily life.';
      else if (have !== undefined) b = num(fmt(have - amt)) + ' ' + sym + ' stays in your wallet.';
    }
    box.innerHTML = esc(a) + (b ? '<span' + (/^That is most|more than/.test(b) ? ' class="hot"' : '') + '>' + esc(b) + '</span>' : ''); box.classList.toggle('warn', bad);
    const ok = !!(amt && amt > 0n && (have === undefined || amt <= have));
    if (!busy) { $('depGo').disabled = !ok; $('depGo').textContent = ok ? 'Add ' + cash(fmt(amt)) : 'Add money'; }
    fitAmount(); preview();
  }
  function fitAmount() { // a long amount gets smaller, so its first digits never slide out of sight
    const i = $('depAmount'), box = i.parentNode; box.style.fontSize = '';
    const room = box.clientWidth - 6, full = parseFloat(getComputedStyle(box).fontSize), wide = (i.value.length + 1) * full * 0.56;
    if (room > 0 && wide > room) box.style.fontSize = Math.max(26, Math.floor(full * room / wide)) + 'px';
  }
  function preview() { // while you type, the sun goes to where it would be after this deposit
    const l = depLock; if (!l || l.kind !== 'goal') return;
    const amt = !$('depSheet').hidden && !$('depWallet').hidden ? parse6($('depAmount').value) : 0n, have = WALLET[l.sym];
    if (!amt && !topSheet()) peeked = null;
    try { TVScene.preview(amt && (have === undefined || amt <= have) ? Math.min(100, Number((l.balance + amt) * 10000n / l.goal) / 100) : null); } catch {}
  }
  $('depAmount').addEventListener('input', () => depHint());
  $('depChips').addEventListener('click', (e) => { const b = e.target.closest('[data-fill]'); if (b) { $('depAmount').value = b.dataset.fill; depHint(); } });
  document.querySelector('.keys').addEventListener('click', (e) => {
    const b = e.target.closest('[data-key]'); if (!b) return;
    let v = $('depAmount').value.replace(/,/g, ''); const k = b.dataset.key;
    if (k === 'del') v = v.slice(0, -1);
    else if (k === '.') { if (!v.includes('.')) v = (v || '0') + '.'; }
    else if (!/\.\d\d/.test(v) && v.length < 12) v = (v === '0' ? '' : v) + k;
    $('depAmount').value = withCommas(v); depHint();
  });
  function closeDep() {
    if ($('depSheet').hidden) return;
    const arrived = $('exWatch').classList.contains('got');
    ++exSeq; exLock = null; sheet('depSheet', false); exStop(); preview(); if (arrived) refresh();
  }
  // ---- add money from an exchange: show the lock address and watch for coins arriving.
  // Saved lock data is only used to draw the screens. The address shown here is what an exchange sends money to,
  // with no wallet check in between, so it is shown only after a fresh check on 3 servers that it is a genuine
  // lock paying the connected wallet, with that lock's own coin, date and goal.
  let exBase = null, exTimer = null, exLock = null, exSeq = 0;
  function exShow(L, msg) {
    exLock = L; $('exAgree').checked = false; $('exAgree').disabled = !L;
    $('exCopy').disabled = $('exQrBtn').disabled = true; $('exQr').hidden = true; $('exQr').innerHTML = '';
    $('exAddr').textContent = 'Tick the box in step 2 to show the address.'; $('exState').textContent = msg || (L ? '' : 'Checking this lock on the blockchain…');
    if (!L && exStep > 1) exGo(1); exButton();
    $('exCoin').textContent = coinName(L ? L.sym : depLock.sym); $('exContract').textContent = L ? L.token : '…'; $('exOpens').textContent = L ? opensText(L) : '';
  }
  $('exAgree').addEventListener('change', () => {
    const ok = $('exAgree').checked && exLock && exLock.beneficiary === account;
    $('exAddr').textContent = ok ? exLock.addr : 'Tick the box in step 2 to show the address.';
    $('exCopy').disabled = $('exQrBtn').disabled = !ok; $('exQr').hidden = true; exButton();
  });
  async function exVerify() {
    const seq = ++exSeq, want = depLock.addr; exBase = null; exShow(null);
    try {
      if (!SELF.ok || !account) throw new TV.Refused('Connect your wallet first.');
      const L = await TV.verifyLock(ethers, { providers, need: 3, tokens: TOKENS }, want, { beneficiary: account });
      if (L.sym !== depLock.sym) throw new TV.Refused('This lock holds a different coin.');
      await TV.verifyToken(ethers, { providers, need: 3, chainId: CHAIN_ID, tokens: TOKENS }, L.sym);
      const [balance, block] = await Promise.all([balanceOf(L.token, L.addr), readAny((p) => p.getBlock('latest'))]);
      if (block.timestamp >= L.releaseTime || (L.kind === 'goal' && balance >= L.goal)) throw new TV.Refused('This lock is already open. Start a new one.');
      if (seq !== exSeq || account !== L.beneficiary) return;
      exBase = balance; exShow(L); exPoll(); exTimer = setInterval(exPoll, 8000);
    } catch (e) { if (seq === exSeq) exShow(null, 'The address is hidden because this lock could not be double-checked. ' + nice(e)); }
  }
  let exStep = 1; // coin and network, then the contract, then the address. The next step opens only when this one is safe.
  function exGo(n) { exStep = n; document.querySelectorAll('[data-ex]').forEach((x) => { x.hidden = x.dataset.ex !== String(n); }); $('exState').hidden = n === 3; exButton(); }
  function exButton() { $('exNext').textContent = exStep === 3 ? 'Done' : 'Next, step ' + (exStep + 1) + ' of 3'; $('exNext').disabled = exStep < 3 && (!exLock || (exStep === 2 && !$('exAgree').checked)); }
  $('exNext').addEventListener('click', () => (exStep === 3 ? closeDep() : exGo(exStep + 1)));
  function exStop() { clearInterval(exTimer); exTimer = null; $('exWatch').className = 'note'; $('exWatch').textContent = 'Waiting for money to arrive…'; }
  async function exPoll() {
    const L = exLock; if (!L || $('depSheet').hidden) return;
    try {
      const b = await balanceOf(L.token, L.addr);
      if (L !== exLock) return;
      if (b > exBase) { $('exWatch').className = 'note got'; $('exWatch').textContent = 'Arrived: ' + num(fmt(b - exBase), 6) + ' ' + L.sym + '. It is in your lock.'; historyAt = 0; }
      if (nowSec() >= L.releaseTime || (L.kind === 'goal' && b >= L.goal)) { clearInterval(exTimer); exShow(null, 'This lock is open now. Don\'t send more to it.'); }
    } catch {}
  }
  function depTab(ex) {
    $('depTabWallet').setAttribute('aria-selected', String(!ex)); $('depTabEx').setAttribute('aria-selected', String(ex));
    $('depWallet').hidden = ex; $('depEx').hidden = !ex;
    ++exSeq; exLock = null; exStop(); exGo(1); if (ex) exVerify(); preview();
  }
  $('depTabWallet').addEventListener('click', () => depTab(false));
  $('depTabEx').addEventListener('click', () => depTab(true));
  $('exCopy').addEventListener('click', () => { if (exLock) copy(exLock.addr, 'Lock address copied. Send ' + exLock.sym + ' on Arbitrum One only.'); });
  $('exQrBtn').addEventListener('click', () => { if (!exLock) return; try { const q = qrcode(0, 'M'); q.addData(exLock.addr); q.make(); $('exQr').innerHTML = q.createImgTag(4, 8); $('exQr').hidden = false; } catch { toast('The QR code is not available. Use Copy address.'); } });
  $('depClose').addEventListener('click', closeDep);
  $('depGo').addEventListener('click', () => {
    const l = depLock, typed = $('depAmount').value, amt = parse6(typed), who = viewer();
    if (!amt || amt <= 0n) return toast('Type an amount like 25 or 25.50.');
    run($('depGo'), async (alive) => {
      await ensureArbitrum();
      const after = await depositOnce(l.addr, amt);
      settled.set(l.addr, { old: (b) => b < after.balance, to: after.balance, t: Date.now() });
      if (alive()) sheet('depSheet', false);
      LOCKS = LOCKS.map((x) => (x.addr === l.addr && after.balance > x.balance ? { ...x, balance: after.balance } : x)); // show it at once, the next refresh confirms it
    }, (e) => { // changed your mind, or the wallet said no: back to the same amount. Never after "Stop waiting": that request can still go through.
      if (e.stopped || !(e.refused || /Nothing was sent|Not enough ETH/.test(nice(e))) || viewer() !== who || page !== 'home') return false;
      openDeposit(LOCKS.find((x) => x.addr === l.addr) || l, /^Your last deposit went through/.test(e.message) ? '' : typed, e.message === 'Cancelled.' ? '' : nice(e));
      return true;
    });
  });

  // ------------------------------------------------------------------ new lock
  // Reads what was typed as coin units. Returns null for anything ambiguous (like 25,50) instead of guessing.
  function parse6(v) {
    let s = String(v).trim().replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/٫/g, '.').replace(/^\$/, '');
    if (!s) return 0n;
    if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    try { return ethers.parseUnits(s.replace(/\.$/, ''), DEC); } catch { return null; }
  }
  const lockType = () => ($('typeGoal').checked ? 'goal' : 'date');
  const lockCoin = () => ($('coinUSDT').checked ? 'USDT' : 'USDC');
  const inMonths = (m) => { const d = new Date(); d.setMonth(d.getMonth() + m); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
  document.querySelectorAll('[data-months]').forEach((b) => b.addEventListener('click', () => { $('lkDate').value = inMonths(Number(b.dataset.months)); updateSummary(); }));
  document.querySelectorAll('[data-goal]').forEach((b) => b.addEventListener('click', () => { $('lkGoal').value = b.dataset.goal; updateSummary(); }));
  ['typeGoal', 'typeDate', 'coinUSDC', 'coinUSDT', 'lkAgree'].forEach((id) => $(id).addEventListener('change', updateSummary));
  ['lkDate', 'lkGoal'].forEach((id) => $(id).addEventListener('input', updateSummary));
  function unlockTs() {
    const v = $('lkDate').value; if (!v) return 0;
    const [y, mo, d] = v.split('-').map(Number), n = new Date();
    return Math.floor(new Date(y, mo - 1, d, n.getHours(), n.getMinutes() + 5, 0).getTime() / 1000);
  }
  function startNew(from) { // a fresh form each time, except when you come back from the check step
    if (from === 'check') { $('lkAgree').checked = false; return updateSummary(); } // agree again to what you changed
    $('lkName').value = $('lkGoal').value = ''; $('lkAgree').checked = false; $('typeGoal').checked = true; $('lkDate').value = inMonths(24);
    const more = WALLET.USDT !== undefined && WALLET.USDT > (WALLET.USDC || 0n); $(more ? 'coinUSDT' : 'coinUSDC').checked = true;
    updateSummary();
  }
  function updateSummary() {
    const g = lockType() === 'goal', sym = lockCoin(), goal = parse6($('lkGoal').value), ts = unlockTs(), bal = WALLET[sym];
    $('goalField').hidden = $('dateHint').hidden = $('anyoneRule').hidden = !g;
    $('dateLabel').textContent = g ? 'Backup date' : 'When should it open?'; $('dateText').textContent = ts ? dateStr(ts) : 'Pick a date';
    document.querySelectorAll('[data-goal]').forEach((b) => b.setAttribute('aria-pressed', String(!!goal && goal === parse6(b.dataset.goal))));
    document.querySelectorAll('[data-months]').forEach((b) => b.setAttribute('aria-pressed', String($('lkDate').value === inMonths(Number(b.dataset.months)))));
    $('lkBal').textContent = bal !== undefined ? 'You have ' + num(fmt(bal)) + ' ' + sym + ' in your wallet.' : '';
    const days = ts ? (ts - nowSec()) / DAY : 0, warn = [], todo = [];
    if (g && goal === null) warn.push('Type the goal like 1000.');
    if (g && goal === 0n) todo.push('a goal');
    if (!ts) todo.push('a date');
    if (ts && days < 1) warn.push('Pick a date at least one day from now.');
    if (days > 3649) warn.push('The date can be at most 10 years away.');
    if (!SELF.ok) warn.push('Safety check failed. Do not use this copy of the app.');
    const months = days / 30.44, monthly = g && goal && months >= 2 ? fmt(goal) / months : 0;
    $('lkPace').hidden = !monthly; $('lkPace').textContent = monthly ? 'About ' + cash(Math.ceil(monthly)) + ' a month fills it before then.' : '';
    const nm = $('lkName').value.trim().slice(0, 40), it = nm ? '<b>' + esc(nm) + '</b>' : 'It';
    $('lkPromise').innerHTML = (g
      ? it + ' opens when it holds <b>' + (goal ? num(fmt(goal), 6) + ' ' + sym : 'your goal') + '</b>, or on <b>' + (ts ? dateStr(ts) : 'the backup date') + '</b>, whichever comes first.'
      : it + ' opens on <b>' + (ts ? dateStr(ts) : 'the date you pick') + '</b>.') + ' Then it pays only your wallet.';
    const li = (t, c) => '<li class="' + c + '">' + esc(t) + '</li>';
    $('lkProblems').innerHTML = warn.map((t) => li(t, 'warn')).join('') + (todo.length ? li('Still needed: ' + todo.join(', ') + '.', '') : '');
    const bad = !!(warn.length || todo.length);
    $('lkNext').disabled = bad; $('lkWho').hidden = !!account;
    if (!busy) $('lkGo').disabled = bad || !account || !$('lkAgree').checked;
  }
  $('lkGoal').addEventListener('blur', () => { const v = $('lkGoal').value; if (/^\d+(\.\d*)?$/.test(v)) $('lkGoal').value = withCommas(v); });
  $('lkNext').addEventListener('click', () => { document.activeElement?.blur(); go('check'); });
  $('lkName').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); }); $('lkGoal').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('lkGo').addEventListener('click', () => {
    const g = lockType() === 'goal', sym = lockCoin(), goal = g ? parse6($('lkGoal').value) : undefined, ts = unlockTs(), name = $('lkName').value.trim().slice(0, 40), who = account;
    if (busy) return toast('Finish or stop the request that is already open.');
    // Written down before the wallet opens: if Android closes the app meanwhile, the lock is found again and gets its name back.
    store.setJson('making', { w: who, name, kind: g ? 'goal' : 'date', sym, goal: String(goal ?? 0n), ts, t: Date.now(), n: runNo + 1 });
    run($('lkGo'), async (alive) => {
      await ensureArbitrum();
      const L = await (await guard()).create({ kind: g ? 'goal' : 'date', sym, releaseTime: ts, goal, onStep: (s) => { if (s === 'verify' && alive()) waitText('Checking your new lock is genuine…', 'Its code is compared byte for byte on several servers.'); } });
      const entry = { addr: L.addr, created: Math.floor(nowSec()), name };
      addLock(L.beneficiary, entry); store.set('making', '');
      verified.set(L.addr, L); note(''); selected = L.addr; store.set('sel', L.addr);
      if (!alive()) return; // you stopped waiting: the lock is saved, but nothing else is asked
      if (account !== L.beneficiary) throw new TV.Refused('Your wallet changed. The lock is saved with the wallet that made it.');
      const made = { ...L, balance: 0n, created: entry.created, name };
      if (!LOCKS.some((x) => x.addr === L.addr)) LOCKS = [...LOCKS, made];
      waiting(false); go('home'); await atHome();
      setTimeout(() => { if (page === 'home' && !topSheet() && account === L.beneficiary) openDeposit(LOCKS.find((x) => x.addr === L.addr) || made); }, 700);
    }, (e) => { if (!e.stopped && !(store.json('making', null) || {}).sent) store.set('making', ''); return false; });
  });

  // ------------------------------------------------------------------ finding locks again
  function note(text) { for (const id of ['recoveryNote', 'findNote']) { $(id).textContent = text; $(id).hidden = !text; } }
  // Reads used to look for locks are hints only: every lock found is verified, code and owner, before it is saved.
  const readRpc = (method, params) => readAny(async (p) => { const r = await p.send(method, params); if (r == null) throw new Error('Arbitrum history is unavailable.'); return r; });
  function deploymentAddress(tx, who) {
    if (tx.from?.toLowerCase() !== who.toLowerCase() || tx.to?.toLowerCase() !== TV.DEPLOYER.toLowerCase()) return;
    const data = tx.input || tx.data;
    if (!ethers.isHexString(data) || data.length < 68) return;
    const init = '0x' + data.slice(66);
    if (!Object.values(TV.CONTRACTS).some((c) => init.toLowerCase().startsWith(c.creation.toLowerCase()))) return;
    return ethers.getCreate2Address(TV.DEPLOYER, data.slice(0, 66), ethers.keccak256(init));
  }
  // Finds this wallet's recent transactions by the blocks where its transaction count changed, and picks out lock creations.
  // This is how a lock that was only ever funded from an exchange is found. Limited to the latest 12 blocks with activity.
  async function findDeployments(who, candidates, check) {
    const head = Number(await readRpc('eth_blockNumber', [])), counts = new Map();
    const count = async (block) => {
      if (!counts.has(block)) { const n = Number(await readRpc('eth_getTransactionCount', [who, ethers.toQuantity(block)])); if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid transaction count.'); counts.set(block, n); }
      return counts.get(block);
    };
    let high = head, remaining = await count(head);
    for (let i = 0; remaining && i < 12; i++) {
      let low = 0;
      while (low < high) { check(); const mid = Math.floor((low + high) / 2); if (await count(mid) >= remaining) high = mid; else low = mid + 1; }
      const block = await readRpc('eth_getBlockByNumber', [ethers.toQuantity(high), true]);
      let earliest = remaining;
      for (const tx of block.transactions) {
        if (tx.from?.toLowerCase() !== who.toLowerCase()) continue;
        earliest = Math.min(earliest, Number(tx.nonce));
        const addr = deploymentAddress(tx, who); if (addr) candidates.add(addr);
      }
      if (!Number.isSafeInteger(earliest) || earliest < 0 || earliest >= remaining) throw new Error('Incomplete history.');
      remaining = earliest; high--;
    }
    return remaining === 0;
  }
  async function findTransfers(who, candidates, check) {
    const head = Number(await readRpc('eth_blockNumber', [])), topics = [ethers.id('Transfer(address,address,uint256)'), ethers.zeroPadValue(who, 32)];
    for (const { address } of Object.values(TOKENS)) for (let to = head; to >= 0 && to > head - 28 * 9900000; to -= 9900000) {
      check();
      for (const log of await readRpc('eth_getLogs', [{ address, topics, fromBlock: ethers.toQuantity(Math.max(0, to - 9899999)), toBlock: ethers.toQuantity(to) }])) candidates.add(ethers.getAddress('0x' + log.topics[2].slice(-40)));
    }
  }
  async function restoreAddresses(who, addresses, names = new Map()) {
    let added = 0, skipped = 0;
    for (const addr of addresses) {
      try {
        const L = await TV.verifyLock(ethers, verifyCfg, addr, { beneficiary: who });
        const known = getList(who).some((e) => e.addr === L.addr), name = names.get(L.addr);
        verified.set(L.addr, L); addLock(who, name && !known ? { addr: L.addr, name } : { addr: L.addr }); added++;
      } catch { skipped++; }
    }
    return { added, skipped };
  }
  function claimMade(who) {
    const mk = store.json('making', null); if (!mk || low(mk.w) !== low(who)) return;
    const mine = getList(who).map((e) => verified.get(e.addr)).find((l) => l && l.kind === mk.kind && l.sym === mk.sym && l.releaseTime === mk.ts && String(l.goal ?? 0n) === mk.goal);
    if (!mine) return;
    addLock(who, { addr: mine.addr, created: Math.floor(mk.t / 1000), name: mk.name }); store.set('making', '');
    selected = mine.addr; store.set('sel', selected);
  }
  const low = (a) => String(a).toLowerCase();
  let finding = '';
  async function findLocks() {
    const who = viewer(); if (!who) return toast('Connect your wallet first.');
    if (finding) return;
    finding = who; searched.add(who); $('findBtn').disabled = true; render();
    note('Looking for your locks. This can take a minute or two. You can keep using the app.');
    const deadline = Date.now() + 120000, check = () => { if (Date.now() > deadline || viewer() !== who) throw new Error('Search stopped.'); };
    const known = new Set(getList(who).map((e) => e.addr.toLowerCase())), candidates = new Set(store.json(backupKey(who), []));
    let partial = false;
    try {
      const all = await Promise.all([findDeployments(who, candidates, check).catch(() => false), findTransfers(who, candidates, check).then(() => true, () => false)]);
      if (viewer() !== who) return note('');
      partial = !all[0] || !all[1];
      const possible = [];
      for (const a of candidates) {
        if (known.has(a.toLowerCase())) continue;
        try { const code = await readRpc('eth_getCode', [a, 'latest']); if (Object.values(TV.CONTRACTS).some((c) => code.length === 2 + c.runtimeLength * 2)) possible.push(a); } catch { partial = true; }
      }
      const { added, skipped } = await restoreAddresses(who, possible);
      claimMade(who);
      note((added ? 'Found ' + plural(added, 'lock') + '.' : known.size ? 'No other locks found.' : 'No locks found for this wallet.') +
        (partial || skipped ? ' Some history could not be read. If a lock is still missing, try again, or add it by hand in Settings.' : ''));
    } finally { finding = ''; $('findBtn').disabled = false; paintKey = ''; refresh(); }
  }
  $('findBtn').addEventListener('click', findLocks);

  async function addByHand(text) { // a lock address, the transaction that created it, or a saved backup
    const who = viewer(); if (!who) throw new Error('Connect your wallet first.');
    text = text.trim(); if (!text) throw new Error('Paste a lock address, transaction or backup first.');
    let addresses, names = new Map();
    if (text.startsWith('{')) {
      let d; try { d = JSON.parse(text); } catch { throw new Error('That backup is not complete. Copy all of it and try again.'); }
      if (d.app !== 'TimeVault' || !ethers.isAddress(d.wallet) || !Array.isArray(d.locks) || !d.locks.length || d.locks.some((l) => !ethers.isAddress(l?.address))) throw new Error('That is not a TimeVault backup.');
      if (ethers.getAddress(d.wallet) !== ethers.getAddress(who)) throw new Error('That backup is for a different wallet.');
      for (const l of d.locks) names.set(ethers.getAddress(l.address), typeof l.name === 'string' ? l.name.slice(0, 40) : '');
      addresses = [...names.keys()];
    } else {
      const a = ethers.isHexString(text, 32) ? deploymentAddress(await readRpc('eth_getTransactionByHash', [text]), who) : text;
      if (!a || !ethers.isAddress(a)) throw new Error('That is not a lock address or the transaction that created one.');
      addresses = [ethers.getAddress(a)];
    }
    const { added, skipped } = await restoreAddresses(who, addresses, names);
    if (!added) throw new Error('Could not confirm this as a lock for your wallet. Check it, and your internet, then try again.');
    $('addLock').value = ''; toast(plural(added, 'lock') + ' added.' + (skipped ? ' ' + skipped + ' could not be confirmed.' : ''), 7000); refresh();
  }
  const adding = async (get) => { $('addLockBtn').disabled = true; try { await addByHand(await get()); } catch (e) { toast(nice(e), 8000); } finally { $('addLockBtn').disabled = false; $('backupFile').value = ''; } };
  $('addLockBtn').addEventListener('click', () => adding(() => $('addLock').value));
  $('fileBtn').addEventListener('click', () => $('backupFile').click());
  $('backupFile').addEventListener('change', () => { const f = $('backupFile').files[0]; if (f) adding(() => { if (f.size > 2000000) throw new Error('That file is too big to be a backup.'); return f.text(); }); });
  $('exportBtn').addEventListener('click', () => {
    const who = viewer(); if (!who) return toast('Connect your wallet first.');
    const entries = getList(who), all = [...new Set([...store.json(backupKey(who), []), ...entries.map((e) => e.addr)])];
    if (!all.length) return toast('No locks to save yet.');
    const locks = all.map((address) => { const l = LOCKS.find((x) => x.addr === address); return { address, name: entries.find((e) => e.addr === address)?.name || undefined, type: l?.kind, coin: l?.sym, goal: l?.kind === 'goal' ? ethers.formatUnits(l.goal, DEC) : undefined, unlock: l ? new Date(l.releaseTime * 1000).toISOString() : undefined }; });
    download('timevault-backup.json', JSON.stringify({ app: 'TimeVault', wallet: who, network: 'Arbitrum One', exported: new Date().toISOString(), locks }, null, 2), 'application/json');
  });
  function download(name, text, type) {
    if (NATIVE) return copy(text, 'Copied. Paste it somewhere safe outside this app.'); // the Android app cannot save files from a web page
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // ------------------------------------------------------------------ deposits into each lock
  // Kept per lock: after the first full look-back, only new blocks are fetched.
  let history = null, historyFor = '', historyAt = 0, historyFailed = false;
  const HWIN = 9_900_000, HWINDOWS = 13;
  const histKey = (a) => 'h.' + a.toLowerCase();
  function buildHistory(who) {
    const me = ethers.getAddress(who);
    return LOCKS.flatMap((l) => (store.json(histKey(l.addr), null)?.items || []).filter((h) => h.to === l.addr && h.sym === l.sym).map((h) => ({ ...h, amount: BigInt(h.amount), fromMe: h.from === me }))).sort((a, b) => b.time - a.time);
  }
  async function lockHistory(l, head) {
    const c = store.json(histKey(l.addr), null), oldest = Math.max(0, head - HWINDOWS * HWIN + 1), from = c ? Math.max(c.upTo + 1, oldest) : oldest;
    if (from > head) return;
    const topics = [ethers.id('Transfer(address,address,uint256)'), null, ethers.zeroPadValue(l.addr, 32)], items = c ? c.items.slice() : [];
    for (let hi = head; hi >= from; hi -= HWIN) { // one lock per request: servers only allow long ranges for a single address
      for (const lg of await readRpc('eth_getLogs', [{ address: l.token, topics, fromBlock: ethers.toQuantity(Math.max(from, hi - HWIN + 1)), toBlock: ethers.toQuantity(hi) }])) {
        if (items.some((x) => x.tx === lg.transactionHash && x.li === lg.logIndex)) continue;
        const blk = await readAny((p) => p.getBlock(Number(lg.blockNumber))).catch(() => null);
        items.push({ to: ethers.getAddress('0x' + lg.topics[2].slice(26)), from: ethers.getAddress('0x' + lg.topics[1].slice(26)), sym: l.sym, amount: String(BigInt(lg.data)), time: blk ? blk.timestamp : 0, tx: lg.transactionHash, li: lg.logIndex });
      }
    }
    store.setJson(histKey(l.addr), { upTo: head, items });
  }
  async function loadHistory() {
    const who = viewer(), key = who + LOCKS.map((l) => l.addr).sort().join();
    if (!who || (historyFor === key && Date.now() - historyAt < 50000)) return;
    historyAt = Date.now();
    try { const head = Number(await readRpc('eth_blockNumber', [])); await Promise.all(LOCKS.map((l) => lockHistory(l, head))); historyFailed = false; }
    catch { historyFailed = true; }
    if (viewer() !== who) return;
    historyFor = key; history = buildHistory(who); render();
  }

  // ------------------------------------------------------------------ settings
  function paintSettings() {
    const who = viewer();
    $('walletFacts').innerHTML = !who ? '' : row(account ? 'Connected' : 'View only', '<span class="mono">' + short(who) + '</span>') +
      (WALLET.USDC === undefined ? '' : row('USDC', num(fmt(WALLET.USDC))) + row('USDT', num(fmt(WALLET.USDT))) + row('ETH for fees', Number(ethers.formatEther(WALLET.ETH)).toFixed(5)));
    if (page === 'new' || page === 'check') updateSummary();
  }
  function paintSelf() {
    $('selfList').innerHTML = SELF.items.map((i) => '<li class="' + (i.ok ? '' : 'bad') + '">' + (i.ok ? '✓ ' : '✗ ') + esc(i.label) + '</li>').join('');
    $('selfBanner').hidden = SELF.ok;
  }
  async function codeFingerprints() {
    const out = [];
    for (const [id, label] of [['coreScript', 'Safety core'], ['appScript', 'App screens'], ['sceneScript', 'Artwork']]) {
      const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode($(id).textContent));
      out.push(label + ': sha256-' + btoa(String.fromCharCode(...new Uint8Array(h))));
    }
    $('appFp').textContent = out.join('\n');
  }
  $('liveCheck').addEventListener('click', async () => {
    const who = viewer(), box = $('liveOut');
    if (!who || !LOCKS.length) { box.textContent = 'There are no locks to check yet.'; return; }
    box.textContent = 'Checking every lock on 4 servers…'; $('liveCheck').disabled = true;
    const lines = [];
    for (const l of LOCKS) {
      try { await TV.verifyLock(ethers, { providers, need: 3, tokens: TOKENS }, l.addr, { beneficiary: who }); lines.push('✓ ' + lockName(l) + ': genuine, pays only ' + short(who)); }
      catch (e) { lines.push((/Could not reach/.test(e.message) ? '? ' : '✗ ') + lockName(l) + ': ' + e.message); }
    }
    box.textContent = lines.join('\n'); $('liveCheck').disabled = false;
  });
  $('dlVerifyGoal').addEventListener('click', () => verifyFile('goal'));
  $('dlVerifyDate').addEventListener('click', () => verifyFile('date'));
  function verifyFile(kind) {
    const settings = { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode', 'evm.deployedBytecode', 'metadata'] } } };
    const oz = window.TV_SOURCES.oz; const sources = {};
    if (kind === 'goal') { sources['GoalTimelock.sol'] = { content: window.TV_SOURCES.goal }; for (const [k, v] of Object.entries(oz)) if (!k.endsWith('TokenTimelock.sol')) sources[k] = { content: v }; }
    else for (const [k, v] of Object.entries(oz)) sources[k] = { content: v };
    const json = JSON.stringify({ language: 'Solidity', sources, settings });
    const want = kind === 'goal' ? '0x6e241b46e0bb9f680568d5e76ff304d15a465f872012b2787379c8b3b9c53f54' : '0x7055f9455e96e667fec83ab5536c27b6a68f072245b55f70a47fbabdac332838';
    if (ethers.keccak256(ethers.toUtf8Bytes(json)) !== want) return toast('Source fingerprint mismatch. Not saving.');
    download((kind === 'goal' ? 'GoalTimelock' : 'TokenTimelock') + '-verify.json', json, 'application/json');
  }

  // ------------------------------------------------------------------ lock reminders (Android app only)
  // A reminder the day before and the moment each lock opens. Rescheduled whenever something changes.
  const OURS = (id) => id >= 2000 && id < 3000;
  async function clearReminders(which) {
    const drop = (await LN.getPending()).notifications.map((n) => ({ id: Number(n.id) })).filter((n) => which(n.id));
    if (drop.length) await LN.cancel({ notifications: drop });
  }
  function paintReminders() {
    const on = store.get('notify') === '1';
    $('remindBox').hidden = !LN; $('notifyBtn').textContent = on ? 'Turn off reminders' : 'Turn on reminders';
  }
  async function scheduleReminders(ask) {
    if (!LN) return;
    try {
      let perm = await LN.checkPermissions();
      if (perm.display !== 'granted' && ask) perm = await LN.requestPermissions();
      if (perm.display !== 'granted') { if (ask) toast('Notifications are blocked. Turn them on in Android Settings, Apps, TimeVault, Notifications.', 9000); return; }
      if (ask) { store.set('notify', '1'); toast('Reminders are on.'); }
      if (!loadedOnce) return;
      await clearReminders(OURS);
      const list = [], now = Date.now();
      for (const l of LOCKS) {
        if (list.length >= 40 || !l.balance || lockState(l).ready) continue;
        const name = lockName(l), open = l.releaseTime * 1000, what = l.kind === 'goal' ? 'reaches its backup date' : 'opens', body = 'It holds ' + num(fmt(l.balance)) + ' ' + l.sym + '.';
        const add = (at, title, text) => { if (at > now + 60000) list.push({ id: 2000 + list.length, title, body: text, schedule: { at: new Date(at), allowWhileIdle: true } }); };
        add(open - 86400000, 'Tomorrow: ' + name + ' ' + what, body); add(open, name + ' is open', 'You can withdraw ' + num(fmt(l.balance)) + ' ' + l.sym + ' in TimeVault.');
      }
      if (list.length) await LN.schedule({ notifications: list });
    } catch (e) { if (ask) toast('Could not set reminders: ' + nice(e)); }
    paintReminders();
  }
  let remT, remKey = '';
  function remindersChanged() {
    if (!LN || store.get('notify') !== '1') return;
    const key = LOCKS.map((l) => l.addr + l.balance + l.name).join(); if (key === remKey) return;
    remKey = key; clearTimeout(remT); remT = setTimeout(() => scheduleReminders(false), 1500);
  }
  $('notifyBtn').addEventListener('click', async () => {
    if (store.get('notify') !== '1') { await scheduleReminders(true); return paintReminders(); }
    store.set('notify', ''); remKey = ''; try { await clearReminders(OURS); } catch {} paintReminders(); toast('Reminders are off.');
  });
  // Older versions scheduled other notifications (paydays) that no longer mean anything.
  if (LN) clearReminders((id) => !OURS(id)).catch(() => {});

  // ------------------------------------------------------------------ boot
  if (NATIVE) $('testsLink').href = TESTS_URL;
  $('lkDate').value = inMonths(24);
  codeFingerprints(); paintSelf(); paintReminders(); updateSummary();
  RATE = goodRate(store.json('rate', null));
  window.history.replaceState({ tv: 'home', d: 0 }, ''); show('home');
  refresh(); loadRate();
  const linked = () => { if (linking) { linking = false; render(); } };
  setTimeout(() => initWc(false).catch(() => {}).finally(linked), 400); setTimeout(linked, 8000); // paint first, then reconnect the wallet
  setInterval(() => { if (!document.hidden) { refresh(); loadRate(); } }, 60000);
})();
