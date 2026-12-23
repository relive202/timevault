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
  const num = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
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
  const guard = async () => TV.makeGuard(ethers, {
    providers: await rankServers(), need: 2, tokens: TOKENS, chainId: CHAIN_ID, maxBaseFee: ethers.parseUnits('2', 'gwei'),
    getAccount: () => account,
    getSigner: async () => { if (!eip) throw new TV.Refused('Connect your wallet first.'); return new ethers.BrowserProvider(eip).getSigner(account); },
    onAsk: confirmScreen,
    onSent: (hash, s) => { if (s.action === 'deposit') store.setJson(pendKey(s.recipient), { hash, t: Date.now() }); },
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
  function paintWallet() {
    const p = $('netPill'), who = viewer(), wrong = account && chainId !== CHAIN_ID;
    p.textContent = wrong ? 'Wrong network' : account ? account.slice(0, 6) + '…' + account.slice(-4) : who ? 'View only' : 'Connect';
    p.className = 'chip' + (wrong ? ' bad' : account ? ' ok' : '');
    p.setAttribute('aria-label', account ? 'Wallet ' + short(account) : 'Connect wallet');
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
      try { if (eip === wc) await wc.disconnect(); } catch {}
      eip = null; store.set('last', ''); store.set('watch', ''); setAccount(''); go('home');
      return toast('Wallet disconnected. Your locks stay on the blockchain. Connect again to see them.', 7000);
    }
    try { await initWc(true); } catch (e) { toast('Could not start the wallet connection: ' + nice(e)); }
  }
  document.querySelectorAll('[data-connect]').forEach((b) => b.addEventListener('click', connectClick));
  $('netPill').addEventListener('click', () => (account ? go('settings') : connectClick()));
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
  function confirmScreen(s) {
    if (asking) throw new TV.Refused('Another request is already on screen. Nothing was sent.');
    asking = true;
    return new Promise((resolve) => {
      const opens = s.lock ? opensText(s.lock) + ' ' : '';
      const [title, text, lead, addr] = {
        create: ['Create your lock', opens + 'No money moves in this step.', 'Your wallet will ask you to approve a contract interaction with Arbitrum\'s standard contract creator:', s.to],
        deposit: ['Add money to your lock', s.text + ' ' + opens, 'Your wallet will show a transfer to your lock:', s.recipient],
        release: ['Withdraw to your wallet', s.text, 'Your wallet will ask you to approve a contract interaction with your lock:', s.to],
      }[s.action];
      $('cfTitle').textContent = title; $('cfText').textContent = text; $('cfLead').textContent = lead; $('cfAddr').textContent = addr;
      const done = (v) => { asking = false; sheet('confirm', false); $('cfGo').onclick = $('cfNo').onclick = null; if (v) { waiting(true); if (isTouch()) setTimeout(() => { if (!$('waitBar').hidden) openWalletApp(true); }, 700); } resolve(v); };
      $('cfGo').onclick = () => done(true); $('cfNo').onclick = () => done(false);
      sheet('confirm', true, 'cfGo');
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
  function waiting(on) {
    $('waitBar').hidden = !on; clearTimeout(waitT); $('wbStop').hidden = true;
    $('wbSub').textContent = 'The request can take a few seconds to show up.';
    if (on) waitT = setTimeout(() => {
      $('wbStop').hidden = false;
      $('wbSub').textContent = 'Not showing up? Open your wallet and leave it on its main screen for a few seconds.';
    }, 20000);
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
  async function run(btn, fn) {
    if (busy) return toast('Finish or stop the request that is already open.');
    busy = true;
    const label = btn.textContent; let alive = true; btn.disabled = true; btn.textContent = 'Working…';
    const stopped = new Promise((_, rej) => { stopWait = () => rej(new TV.Refused('Stopped waiting. If you still approve it in your wallet it will go through, so check your savings before trying again.')); });
    const action = (async () => fn(() => alive))();
    action.catch(() => {}).finally(() => { if (!alive) { historyAt = 0; refresh(); } });
    try { await Promise.race([action, stopped]); } catch (e) { toast(nice(e), 10000); }
    finally { alive = false; busy = false; stopWait = null; waiting(false); btn.disabled = false; btn.textContent = label; if (btn.id === 'lkGo') updateSummary(); historyAt = 0; paintKey = ''; refresh(); }
  }

  // ------------------------------------------------------------------ locks: list, verification, balances
  const listKey = (w) => 'locks.' + w.toLowerCase();
  const getList = (w) => { const l = store.json(listKey(w), []); return Array.isArray(l) ? l.filter((e) => e && ethers.isAddress(e.addr)) : []; };
  const hiddenKey = (w) => 'hidden.' + w.toLowerCase();
  const isHidden = (w, a) => store.json(hiddenKey(w), []).includes(a.toLowerCase());
  const backupKey = (w) => 'recovery.' + w.toLowerCase();
  // finished = empty AND (its date has passed OR money went in before, i.e. it was withdrawn)
  const isFinished = (l) => l.balance === 0n && (nowSec() >= l.releaseTime || !!(history && history.some((h) => h.to === l.addr)));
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

  let LOCKS = [], WALLET = {}, refreshSeq = 0, shownFor = '', loadedOnce = false, paintKey = '', problems = [];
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
        return { ...L, balance: await balanceOf(L.token, L.addr), created: e.created || 0, name: e.name || '' };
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
    $('offline').hidden = !!w && !bad.some((b) => b.network);
    store.setJson(cacheKey(who), { w: Object.fromEntries(Object.entries(WALLET).map(([k, v]) => [k, String(v)])), l: LOCKS.map(serL), t: Date.now() });
    render(); remindersChanged(); loadHistory();
    if (account === who && w && !getList(who).length && !searched.has(who)) findLocks(); // new phone, same wallet
  }

  // ------------------------------------------------------------------ screens
  const TABS = ['home', 'locks', 'new', 'settings'];
  let page = 'home', depth = 0;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) go(b.dataset.tab);
    else if (b.dataset.back !== undefined) { if (depth > 0) window.history.back(); else show('home'); }
    else if (b.dataset.info) openInfo(b.dataset.info);
  });
  function show(t) {
    TABS.forEach((x) => { $('tab-' + x).hidden = x !== t; });
    page = t; document.body.dataset.page = t; window.scrollTo(0, 0);
    paintKey = ''; render(); scene();
  }
  // every screen is a history step, so the phone's back gesture and the back arrow both go back one screen
  function go(t) {
    if (t === page) return;
    if (t === 'home') { if (depth > 0) window.history.go(-depth); else show('home'); return; }
    depth += 1; window.history.pushState({ tv: t, d: depth }, ''); show(t);
  }
  window.addEventListener('popstate', (e) => { const st = e.state || {}; depth = st.d || 0; show(TABS.includes(st.tv) ? st.tv : 'home'); });
  let toastT;
  function toast(m, ms = 5000) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }
  $('toast').addEventListener('click', () => { $('toast').hidden = true; });
  let focusBack = null;
  function sheet(id, open, focusId) {
    const was = !$(id).hidden; if (open === was) return;
    if (open && !document.querySelector('.sheet:not([hidden])')) focusBack = document.activeElement;
    $(id).hidden = !open;
    const any = !!document.querySelector('.sheet:not([hidden])');
    $('main').inert = any; document.body.style.overflow = any ? 'hidden' : '';
    if (open) { const f = focusId ? $(focusId) : $(id).querySelector('h2'); if (!focusId) f.tabIndex = -1; f.focus({ preventScroll: true }); }
    else if (!any && focusBack) { if (focusBack.isConnected) focusBack.focus({ preventScroll: true }); focusBack = null; }
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('confirm').hidden) $('cfNo').click(); else if (!$('depSheet').hidden) closeDep(); else if (!$('qrBox').hidden) $('cancelWc').click(); else if (!$('info').hidden) sheet('info', false);
  });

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
    if (l.kind === 'goal') return 'of ' + cash(fmt(l.goal));
    return 'Opens in ' + untilStr(l.releaseTime).toLowerCase();
  }
  function lockLead(l) { // the headline and the small line under it
    const s = lockState(l), pays = 'It pays out to your wallet, ' + tiny(l.beneficiary);
    if (isFinished(l)) return ['This lock is finished.', 'There is nothing left inside.'];
    if (s.ready) return [s.goalHit ? 'You reached your goal.' : "Time's up.", pays];
    if (l.kind === 'goal') return [cash(fmt(l.goal - l.balance)) + ' to go', 'Opens at ' + cash(fmt(l.goal)) + ', or on ' + dateStr(l.releaseTime)];
    return [untilStr(l.releaseTime) + ' to go', 'Opens on ' + dateStr(l.releaseTime)];
  }

  // ---- dollar to dinar: information only. A missing, old or odd price hides itself or shows its date, and changes nothing else.
  let RATE = null, rateAt = 0;
  const goodRate = (r) => (r && typeof r.rate === 'number' && r.rate >= 1 && r.rate <= 100 && Number.isSafeInteger(r.at) && r.at > 1.6e9 && r.at < nowSec() + DAY ? { rate: r.rate, at: r.at } : null);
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
  const worthLine = (n) => (RATE ? 'about ' + Math.round(n * RATE.rate).toLocaleString('en-US') + ' LYD' : '');
  function rateLine() {
    if (!RATE) return '';
    const at = new Date(RATE.at * 1000), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
    const when = days > 3 ? 'old price from ' + dateStr(RATE.at) : 'updated ' + (days <= 0 ? 'today' : days === 1 ? 'yesterday' : dateStr(RATE.at)) + ' ' + at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return '1 USD = ' + num(RATE.rate, 3) + ' LYD, ' + when;
  }

  // ---- home
  let selected = '', shownLock = null;
  const tiny = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  function pick() { // the lock on the home screen: the one you chose, else one that is ready, else the biggest
    const active = LOCKS.filter((l) => !isPast(l));
    return LOCKS.find((l) => l.addr === selected) || active.find((l) => l.addr === store.get('sel')) || active.find((l) => lockState(l).ready) || active[0];
  }
  function render() {
    paintWallet(); paintSettings();
    const who = viewer();
    if (page === 'locks' && !LOCKS.length) return go('home');
    if (page !== 'home' && page !== 'locks') return;
    if (!who) { if (paintKey !== 'welcome') { paintKey = 'welcome'; shownLock = null; scene(); } return; }
    $('gasHint').hidden = !(account && WALLET.ETH !== undefined && WALLET.ETH < ethers.parseEther('0.00005'));
    const l = pick();
    const key = [page, who, account, loadedOnce, l && l.addr, JSON.stringify(LOCKS.map((x) => [serL(x), lockLine(x), lockState(x).pct.toFixed(4), isPast(x)])), JSON.stringify(problems), history && history.length, historyFailed, finding, rateLine(), String(Object.values(WALLET))].join('|');
    if (key !== paintKey) { // nothing changed: don't redraw under someone's finger
      paintKey = key; shownLock = l || null;
      if (page === 'home') renderFocus(l); else renderLocks();
      if (!$('info').hidden) paintInfo();
    }
    scene();
  }
  const bigMoney = (v) => { const m = money(v), i = m.lastIndexOf('.'); return '<p class="money">' + m.slice(0, i) + (m.endsWith('.00') ? '' : '<small>' + m.slice(i) + '</small>') + '</p>'; };
  function fitMoney() { // the balance is as big as the screen allows, however long it is
    const m = $('focus').querySelector('.money'); if (!m) return;
    m.style.fontSize = ''; const room = $('focus').clientWidth, w = m.offsetWidth;
    if (room && w > room) m.style.fontSize = Math.floor(parseFloat(getComputedStyle(m).fontSize) * room / w) + 'px';
  }
  function renderFocus(l) {
    const box = $('focus'), acts = $('act'), who = viewer(), title = l ? lockName(l) : 'TimeVault', more = LOCKS.length > (l ? 1 : 0);
    $('lockTitle').innerHTML = more ? '<button data-tab="locks" aria-label="' + esc(title) + ', see all locks"><span>' + esc(title) + '</span><svg width="16" height="10" viewBox="0 0 16 10" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="M1.5 1.5 8 8l6.5-6.5"/></svg></button>' : esc(title);
    document.querySelectorAll('[data-lock]').forEach((b) => { b.hidden = !l; });
    $('lockNotes').innerHTML = problems.filter((x) => !x.network || !LOCKS.some((y) => y.addr === x.addr)).map((p) => '<p>' + esc(short(p.addr) + ': ' + (p.network ? 'could not be checked yet. The app will try again in a minute.' : 'left out. ' + p.why)) + '</p>').join('');
    if (!l) {
      const wait = finding === who ? 'Looking for your locks…' : getList(who).length && !loadedOnce ? 'Loading your locks…' : '';
      $('mark').innerHTML = '';
      box.innerHTML = bigMoney(0);
      const [a, b] = wait ? [wait, 'This can take a minute.'] : problems.length ? ['Your locks could not be loaded.', 'The app keeps trying.'] : LOCKS.length ? ['No active locks.', 'Start your next one.'] : ['No locks yet.', 'Pick a goal or a date, and start your first one.'];
      acts.innerHTML = '<p class="togo">' + a + '</p><p class="cond">' + b + '</p>' + (wait ? '' : '<button class="go" data-tab="new">New lock</button>');
      return;
    }
    const s = lockState(l), g = l.kind === 'goal', mine = account && account === l.beneficiary, past = isFinished(l), [lead, cond] = lockLead(l);
    box.innerHTML = bigMoney(fmt(l.balance)) + (RATE && l.balance ? '<p class="worth">' + worthLine(fmt(l.balance)) + '</p>' : '') + (RATE ? '<p class="rate">' + rateLine() + '</p>' : '');
    fitMoney();
    $('mark').innerHTML = s.ready || past ? '' : g ? 'Goal <b>' + cash(fmt(l.goal)) + '</b>' : 'Opens <b>' + dateStr(l.releaseTime) + '</b>';
    acts.innerHTML = '<p class="togo">' + lead + '</p><p class="cond">' + cond + '</p>' + (past ? '' : !mine ? '<button class="go" data-act="connect">Connect to ' + (s.ready ? 'withdraw' : 'add money') + '</button>'
      : s.ready ? '<button class="go" data-act="out">Withdraw ' + cash(fmt(l.balance)) + '</button>'
        : s.canAdd ? '<button class="go" data-act="add">Add money</button>' : '');
    acts.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b, l)));
  }
  function act(b, l) {
    const a = b.dataset.act;
    if (a === 'connect') return connectClick();
    if (a === 'add') return openDeposit(l);
    if (a === 'hide') { const w = viewer(), h = store.json(hiddenKey(w), []), x = l.addr.toLowerCase(); store.setJson(hiddenKey(w), h.includes(x) ? h.filter((y) => y !== x) : [...h, x]); selected = ''; sheet('info', false); paintKey = ''; return render(); }
    if (a === 'out') run(b, async () => { await ensureArbitrum(); await (await guard()).release({ lock: l.addr }); toast('Done. The money is back in your wallet.', 8000); });
  }

  // ---- deposits, lock details, first steps: a sheet over the home screen
  let infoKind = '';
  function openInfo(kind) { if (kind !== 'need' && !shownLock) return; infoKind = kind; $('infoBody').innerHTML = ''; paintInfo(); sheet('info', true); }
  $('infoClose').addEventListener('click', () => sheet('info', false));
  function paintInfo() {
    const l = shownLock, body = $('infoBody'), open = !!body.querySelector('details[open]'), row = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
    if (infoKind === 'need') {
      $('infoTitle').textContent = 'What you need first';
      body.innerHTML = '<ul class="plain"><li><b>A wallet app</b> that supports WalletConnect, such as Tangem, MetaMask or Trust Wallet.</li>' +
        '<li><b>USDC or USDT on Arbitrum One.</b> You can withdraw it from an exchange. Pick the network Arbitrum One, and send a small test first.</li>' +
        '<li><b>About $1 of ETH on Arbitrum One</b> for network fees. Each one costs a few cents.</li></ul>';
      return;
    }
    if (!l) return sheet('info', false);
    if (infoKind === 'hist') {
      const deps = (history || []).filter((h) => h.to === l.addr);
      $('infoTitle').textContent = 'Deposits';
      body.innerHTML = deps.length ? '<ol class="hist">' + deps.map((h) => '<li><a target="_blank" rel="noopener noreferrer" href="https://arbiscan.io/tx/' + encodeURIComponent(h.tx) + '">' + (h.time ? dateStr(h.time) : 'Deposit') + '</a>' + (h.fromMe ? '' : '<span class="small">from outside</span>') + '<b>+' + num(fmt(h.amount)) + '</b></li>').join('') + '</ol>'
        : '<p>' + (historyFailed ? 'Could not load the deposits right now. The app will try again.' : historyFor ? 'No deposits yet.' : 'Loading…') + '</p>';
      return;
    }
    const mine = account && account === l.beneficiary, g = l.kind === 'goal';
    $('infoTitle').textContent = lockName(l);
    body.innerHTML = '<dl class="facts">' + row('Coin', esc(coinName(l.sym))) + (g ? row('Goal', num(fmt(l.goal), 6) + ' ' + l.sym) : '') + row(g ? 'Backup date' : 'Opens on', dateStr(l.releaseTime)) +
        row('Pays only to', '<span class="mono">' + short(l.beneficiary) + '</span>' + (mine ? ' (you)' : '')) +
        row('Lock address', '<a class="mono" href="https://arbiscan.io/address/' + l.addr + '" target="_blank" rel="noopener noreferrer">' + l.addr + '</a>') + '</dl>' +
      '<p class="small">Don\'t send money to this address yourself. Use Add money, which checks the lock first.</p>' +
      '<details' + (open ? ' open' : '') + '><summary>Withdraw without this app</summary><div class="stack"><p>If TimeVault ever stops working, your money is still safe. Once the lock is open, use any wallet that lets you add data to a transaction. On <b>Arbitrum One</b>, send <b>0 ETH</b> to the lock address with this data:</p><p class="addr">0x86d1a69f</p>' +
        '<p>The full balance goes to your wallet. If the lock isn\'t open yet, the transaction fails and the money stays locked.</p></div></details>' +
      (l.balance === 0n && !isFinished(l) ? '<div class="row"><button class="btn" data-act="hide">' + (isHidden(viewer(), l.addr) ? 'Move back to my locks' : 'Move to past locks') + '</button></div>' : '');
    body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b, l)));
  }

  // ---- your locks: each one is its own strip of desert, at its own time of day
  const FOOT = 96;
  let strips = [];
  const sunPct = (l) => { const s = lockState(l); return isFinished(l) ? 8 : s.ready ? 100 : Math.min(99.9, s.pct * 100); };
  function renderLocks() {
    const active = LOCKS.filter((l) => !isPast(l)), past = LOCKS.filter(isPast);
    const tall = Math.max(205, (window.innerHeight - FOOT - 34 - (past.length ? 62 : 0)) / Math.max(1, active.length));
    strips = (active.length ? active : [null]).map((l, i, all) => ({ pct: l ? sunPct(l) : 8, open: !!l && lockState(l).ready, h: Math.round(tall + (i ? 0 : 34) + (i === all.length - 1 ? FOOT : 0)) }));
    $('total').textContent = active.length > 1 ? money(LOCKS.reduce((t, l) => t + fmt(l.balance), 0)) + ' in total' : '';
    $('tab-locks').querySelector('.top').style.color = inkFor(strips[0].pct);
    $('locks').innerHTML = strips.map((st, i) => { const l = active[i], ink = inkFor(st.pct);
      return '<li style="height:' + st.h + 'px;color:' + ink + '">' + (l ? '<button class="strip" data-open="' + l.addr + '"><span class="n">' + esc(lockName(l)) + '</span><span class="m">' + cash(fmt(l.balance)) + '</span><span class="s">' + lockLine(l) + '</span></button>' : '<p class="strip"><span class="n">No active locks</span></p>') + '</li>'; }).join('');
    $('pastBox').hidden = !past.length; $('pastSum').textContent = 'Past locks (' + past.length + ')';
    $('past').innerHTML = past.map((l) => '<li><button data-open="' + l.addr + '"><span>' + esc(lockName(l)) + '</span><span>' + lockLine(l) + '</span></button></li>').join('');
    $('tab-locks').querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { selected = b.dataset.open; store.set('sel', selected); go('home'); }));
  }

  // ---- the picture behind the words. TVScene (scene.js) only draws; it gets sizes and a percentage, nothing else.
  let sizeNow = [0, 0];
  function typing() { const f = document.activeElement; return !!f && /^(INPUT|TEXTAREA)$/.test(f.tagName) && window.innerWidth === sizeNow[0] && window.innerHeight < sizeNow[1]; } // the phone's keyboard is open
  // A picture that fails to draw must never get in the way of the money: the words and buttons work without it.
  function scene() { try { paintScene(); } catch (e) { console.warn('The picture could not be drawn.', e); } }
  const inkFor = (pct) => { try { return TVScene.skyInk(TVScene.rest(pct)); } catch { return '#fff'; } };
  function paintScene() {
    if (typing()) return;
    sizeNow = [window.innerWidth, window.innerHeight];
    const W = document.documentElement.clientWidth;
    if (page === 'new' || page === 'settings') return TVScene.head(W);
    if (page === 'locks') return TVScene.list(W, strips, FOOT);
    const who = viewer(), box = $(who ? 'homeMain' : 'welcome'), y = (el, side) => el.getBoundingClientRect()[side] + window.scrollY, l = who && shownLock;
    const dep = !$('depSheet').hidden, rate = $('focus').querySelector('.rate'), H = box.offsetHeight;
    if (!H) return;
    if (rate) rate.style.visibility = dep ? 'hidden' : '';
    const words = (dep && ($('focus').querySelector('.worth') || $('focus').querySelector('.money'))) || box.querySelector('[data-sky]');
    const skyB = y(words, 'bottom'), sand = y(box.querySelector('.sand'), 'top') - 10;
    const top = dep ? Math.min(sand, window.scrollY + window.innerHeight - [...$('depSheet').children].reduce((t, c) => t + c.getBoundingClientRect().height, 0) + 40) : sand, fgT = Math.max(top, skyB + 60);
    const g = Math.min(1, Math.max(0, (370 - (fgT - skyB)) / 130)), late = dep ? 1 : Math.max(W >= 800 ? 0.9 : 0, g * g * (3 - 2 * g));
    const amt = dep && l.kind === 'goal' && !$('depWallet').hidden ? parse6($('depAmount').value) : 0n;
    TVScene.place({ W, H, skyB, fgT, late, pad: parseFloat(getComputedStyle(box).paddingLeft), id: l ? l.addr : who ? 'empty' : 'welcome', pct: l ? sunPct(l) : who ? 8 : 41, noPath: !l || isFinished(l), move: !!l,
      ghost: amt ? Math.min(100, Number((l.balance + amt) * 10000n / l.goal) / 100) : null },
    (x, sunY, hide) => { const m = $('mark'); m.style.left = x - 30 + 'px'; m.style.top = sunY + 'px'; m.hidden = hide || !m.innerHTML; });
  }
  let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (typing()) return; paintKey = ''; render(); scene(); }, 150); });
  if (document.fonts) Promise.all([document.fonts.load('600 20px Kufi'), document.fonts.load('500 16px Hanken')]).catch(() => {}).then(() => { paintKey = ''; render(); });

  // ------------------------------------------------------------------ add money
  let depLock = null;
  function openDeposit(l) {
    depLock = l; $('depTitle').textContent = 'Add money to ' + (l.name || 'your lock'); $('depAmount').value = '';
    sheet('depSheet', true); depTab(false); depHint();
    if (!isTouch()) $('depAmount').focus();
  }
  function depHint() {
    const have = WALLET[depLock.sym], amt = parse6($('depAmount').value);
    let t = have !== undefined ? 'You have ' + num(fmt(have), 6) + ' ' + depLock.sym + ' in your wallet.' : '';
    if (amt === null) t = 'Type an amount like 25 or 25.50.';
    else if (amt > 0n && have !== undefined && amt > have) t = 'That is more than the ' + num(fmt(have), 6) + ' ' + depLock.sym + ' in your wallet.';
    else if (amt > 0n && depLock.kind === 'goal') { const left = depLock.goal - depLock.balance - amt; t = left > 0n ? 'After this, ' + cash(fmt(left)) + ' to go.' : 'This reaches your goal, so the lock will open.'; }
    $('depBal').textContent = t;
    $('depGo').disabled = !(amt && amt > 0n && (have === undefined || amt <= have));
    scene(); // shows where the sun would be after this deposit
  }
  $('depAmount').addEventListener('input', depHint);
  function closeDep() {
    if ($('depSheet').hidden) return;
    const arrived = $('exWatch').classList.contains('got');
    ++exSeq; exLock = null; sheet('depSheet', false); exStop(); scene(); if (arrived) refresh();
  }
  // ---- add money from an exchange: show the lock address and watch for coins arriving.
  // Saved lock data is only used to draw the screens. The address shown here is what an exchange sends money to,
  // with no wallet check in between, so it is shown only after a fresh check on 3 servers that it is a genuine
  // lock paying the connected wallet, with that lock's own coin, date and goal.
  let exBase = null, exTimer = null, exLock = null, exSeq = 0;
  function exShow(L, msg) {
    exLock = L; $('exAgree').checked = false; $('exAgree').disabled = !L;
    $('exCopy').disabled = $('exQrBtn').disabled = true; $('exQr').hidden = true; $('exQr').innerHTML = '';
    $('exAddr').textContent = msg || (L ? 'Tick the box above to show the address.' : 'Checking this lock on the blockchain…');
    $('exCoin').textContent = coinName(L ? L.sym : depLock.sym); $('exContract').textContent = L ? L.token : '…'; $('exOpens').textContent = L ? opensText(L) : '';
  }
  $('exAgree').addEventListener('change', () => {
    const ok = $('exAgree').checked && exLock && exLock.beneficiary === account;
    $('exAddr').textContent = ok ? exLock.addr : 'Tick the box above to show the address.';
    $('exCopy').disabled = $('exQrBtn').disabled = !ok; $('exQr').hidden = true;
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
    ++exSeq; exLock = null; exStop(); if (ex) exVerify(); scene();
  }
  $('depTabWallet').addEventListener('click', () => depTab(false));
  $('depTabEx').addEventListener('click', () => depTab(true));
  $('exCopy').addEventListener('click', () => { if (exLock) copy(exLock.addr, 'Lock address copied. Send ' + exLock.sym + ' on Arbitrum One only.'); });
  $('exQrBtn').addEventListener('click', () => { if (!exLock) return; try { const q = qrcode(0, 'M'); q.addData(exLock.addr); q.make(); $('exQr').innerHTML = q.createImgTag(4, 8); $('exQr').hidden = false; } catch { toast('The QR code is not available. Use Copy address.'); } });
  $('exClose').addEventListener('click', closeDep); $('depClose').addEventListener('click', closeDep);
  $('depMax').addEventListener('click', () => { if (WALLET[depLock.sym] !== undefined) { $('depAmount').value = ethers.formatUnits(WALLET[depLock.sym], DEC).replace(/\.0$/, ''); depHint(); } });
  $('depGo').addEventListener('click', () => {
    const l = depLock, amt = parse6($('depAmount').value);
    if (!amt || amt <= 0n) return toast('Type an amount like 25 or 25.50.');
    if (busy) return toast('Finish or stop the request that is already open.');
    closeDep(); // so the confirm screen is on its own
    run($('depGo'), async () => {
      await ensureArbitrum();
      const after = await depositOnce(l.addr, amt);
      toast(after.kind === 'goal' && after.balance >= after.goal ? 'You reached your goal! You can withdraw it now.' : num(fmt(amt), 6) + ' ' + l.sym + ' added.');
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
  ['lkAmount', 'lkDate', 'lkGoal'].forEach((id) => $(id).addEventListener('input', updateSummary));
  $('lkMax').addEventListener('click', () => { const b = WALLET[lockCoin()]; if (b !== undefined) { $('lkAmount').value = ethers.formatUnits(b, DEC).replace(/\.0$/, ''); updateSummary(); } });
  function unlockTs() {
    const v = $('lkDate').value; if (!v) return 0;
    const [y, mo, d] = v.split('-').map(Number), n = new Date();
    return Math.floor(new Date(y, mo - 1, d, n.getHours(), n.getMinutes() + 5, 0).getTime() / 1000);
  }
  function updateSummary() {
    const g = lockType() === 'goal', sym = lockCoin(), amt = parse6($('lkAmount').value), goal = parse6($('lkGoal').value), ts = unlockTs(), bal = WALLET[sym];
    $('goalField').hidden = $('dateHint').hidden = $('anyoneRule').hidden = !g;
    $('dateLabel').textContent = g ? 'Backup date' : 'When should it open?'; $('amountLabel').textContent = g ? 'Add money now (optional)' : 'How much to lock';
    document.querySelectorAll('[data-goal]').forEach((b) => b.setAttribute('aria-pressed', String(!!goal && goal === parse6(b.dataset.goal))));
    document.querySelectorAll('[data-months]').forEach((b) => b.setAttribute('aria-pressed', String($('lkDate').value === inMonths(Number(b.dataset.months)))));
    $('lkBal').textContent = bal !== undefined ? 'You have ' + num(fmt(bal), 6) + ' ' + sym + ' in your wallet.' : '';
    const days = ts ? (ts - nowSec()) / DAY : 0, warn = [], todo = [], tips = [];
    if (amt === null) warn.push('Type the amount like 25 or 25.50.');
    if (g && goal === null) warn.push('Type the goal like 1000.');
    if (g && goal === 0n) todo.push('a goal');
    if (!ts) todo.push('a date');
    if (!g && amt === 0n) todo.push('an amount');
    if (ts && days < 1) warn.push('Pick a date at least one day from now.');
    if (days > 3649) warn.push('The date can be at most 10 years away.');
    if (bal !== undefined && amt && amt > bal) warn.push('That is more ' + sym + ' than you have in your wallet.');
    else if (bal !== undefined && amt && amt * 10n > bal * 8n) tips.push('That is most of your ' + sym + '. Keep enough outside for the next month or two.');
    if (g && goal && amt && amt >= goal) warn.push('This already reaches the goal, so the lock would open straight away. Pick a bigger goal.');
    if (!SELF.ok) warn.push('Safety check failed. Do not use this copy of the app.');
    $('lkPromise').innerHTML = g
      ? 'This lock opens when it holds <b>' + (goal ? num(fmt(goal), 6) + ' ' + sym : 'your goal') + '</b>, or on <b>' + (ts ? dateStr(ts) : 'the backup date') + '</b>, whichever comes first. Then it pays only your wallet.'
      : 'This lock opens on <b>' + (ts ? dateStr(ts) : 'the date you pick') + '</b>. Then it pays only your wallet.';
    const li = (t, c) => '<li class="' + c + '">' + esc(t) + '</li>';
    $('lkProblems').innerHTML = warn.map((t) => li(t, 'warn')).join('') + tips.map((t) => li(t, 'hot')).join('') +
      (todo.length ? li('Still needed: ' + todo.join(', ') + '.', 'muted') : '') + (account ? '' : li('Connect your wallet to create the lock.', 'muted'));
    if (!busy) $('lkGo').disabled = !!(warn.length || todo.length || !account || !$('lkAgree').checked);
  }
  const step = (n, s) => { $('st' + n).className = s; };
  $('lkGo').addEventListener('click', () => {
    const g = lockType() === 'goal', sym = lockCoin(), amt = parse6($('lkAmount').value) || 0n, goal = g ? parse6($('lkGoal').value) : undefined, ts = unlockTs(), name = $('lkName').value.trim().slice(0, 40);
    if (busy) return toast('Finish or stop the request that is already open.');
    $('lkSteps').hidden = false; [1, 2, 3].forEach((n) => step(n, '')); $('st3').hidden = amt === 0n;
    $('st3').textContent = 'Add ' + num(fmt(amt), 6) + ' ' + sym + ' (approve in your wallet)';
    run($('lkGo'), async (alive) => {
      try {
        await ensureArbitrum(); step(1, 'doing');
        const L = await (await guard()).create({ kind: g ? 'goal' : 'date', sym, releaseTime: ts, goal, firstDeposit: g && amt > 0n ? amt : undefined, onStep: (s) => { if (s === 'verify') { step(1, 'done'); step(2, 'doing'); if (alive()) waiting(false); } } });
        addLock(L.beneficiary, { addr: L.addr, created: Math.floor(nowSec()), name });
        verified.set(L.addr, L); note(''); step(2, 'done'); selected = L.addr; store.set('sel', L.addr);
        if (!alive()) return; // you stopped waiting: the lock is saved, but no money is asked for
        if (account !== L.beneficiary) throw new TV.Refused('Your wallet changed, so no money was added.');
        $('lkAgree').checked = false; $('lkName').value = $('lkAmount').value = $('lkGoal').value = '';
        if (amt > 0n) { step(3, 'doing'); try { await depositOnce(L.addr, amt); } catch (e) { if (alive()) go('home'); throw new TV.Refused('Your lock is ready, but the money was not added. ' + nice(e)); } }
        if (alive()) { go('home'); toast('Your lock is ready.'); }
      } finally { if (alive()) $('lkSteps').hidden = true; }
    });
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
    const who = viewer(), row = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
    $('walletFacts').innerHTML = !who ? '' : row(account ? 'Connected' : 'View only', '<span class="mono">' + short(who) + '</span>') +
      (WALLET.USDC === undefined ? '' : row('USDC', num(fmt(WALLET.USDC))) + row('USDT', num(fmt(WALLET.USDT))) + row('ETH for fees', Number(ethers.formatEther(WALLET.ETH)).toFixed(5)));
    $('rateInfo').textContent = rateLine() || 'The price has not been loaded yet.';
    if (page === 'new') updateSummary();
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
  setTimeout(() => initWc(false).catch(() => {}), 400); // paint first, then reconnect the wallet
  setInterval(() => { if (!document.hidden) { refresh(); loadRate(); } }, 60000);
})();
