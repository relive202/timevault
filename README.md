# TimeVault

A phone app that locks your USDC or USDT0 (often displayed as USDT) on Arbitrum One until you reach a savings goal, or until a backup date, whichever comes first. Nobody can take the money out early, including you. When it unlocks, it can only pay your own wallet.

The app does that one job and nothing else. The home screen is a place in the desert: the higher the sun, the closer you are to your goal. It starts at night, and the day your lock opens the whole sky turns gold. There is one button: **Add money**, or **Withdraw** once it opens.

Under the balance you see what it is worth in Libyan dinar. That price comes from the public Telegram channel [t.me/dollar_ly](https://t.me/dollar_ly). A small GitHub job (`.github/workflows/rate.yml`) reads the latest post every 15 minutes or so and saves it as `rate.json` on the `rate` branch, which is the only file the app reads from there. The price is information only. It never changes a lock, a deposit or a withdrawal, and if it is missing or old the app hides it or says how old it is.

There is no server, no account and no company holding your coins. The app is a single web page that talks directly to the Arbitrum blockchain and to your wallet. It works with any wallet app that supports WalletConnect, such as MetaMask, Trust Wallet, Tangem, Rainbow or Coinbase Wallet.

## If a lock is missing

Your locks live on the blockchain, not in the app. On a new phone, connect the same wallet and the app looks for them by itself. **Settings → Find my locks** searches again. It checks coins this wallet sent out, and the last 12 blocks in which the wallet made a transaction, so it also finds locks that were only ever funded from an exchange. Older history or smart wallets can leave gaps. For those, use **Add one by hand** with the lock address, the transaction that created it, or a backup saved with **Save a backup list**. Every lock is verified on the blockchain before it is added. A backup holds addresses and names, never keys.

## If the app ever stops working

Once a lock is open, any wallet that lets you add data to a transaction can withdraw it: on Arbitrum One, send 0 ETH to the lock address with the data `0x86d1a69f` (that is `release()`). The full balance goes to the lock's owner. If the lock isn't open yet, the transaction fails and the money stays locked.

## Before depositing

Check the full token contract on Arbitrum One. USDC.e is unsupported. The exchange address and QR code stay hidden until you confirm the token and network. TimeVault cannot see or enforce an exchange's withdrawal settings. A transfer sent outside the app bypasses these safeguards.

Until a deposit is confirmed, the app refuses another deposit into the same lock on that device, so a slow network can't make you lock the same money twice. If a transaction was dropped, that clears after 30 minutes. Withdrawals are never held back by this.

## What's in this folder

| File | What it is |
|---|---|
| `index.html` | The app. |
| `tests.html` | 53 safety tests you can run on your phone. They use a private simulated blockchain and fake coins. |
| `FINGERPRINTS.txt` | The fingerprints the app and tests must show. |
| `manifest.webmanifest`, `icon-*.png` | Lets you add the app to your home screen. |
| `source/` | Contract source code, the app source, and `build.py`, which rebuilds `index.html` and `tests.html` byte for byte. |
| `android/`, `.github/workflows/android.yml` | The Android app wrapper and the GitHub build that turns it into an APK. |

## The two lock contracts

**Fixed date** uses OpenZeppelin `TokenTimelock` (Contracts 4.9.6), unmodified.

**Savings goal** uses `GoalTimelock`, which is the same OpenZeppelin code with two changes, marked `CHANGE` in `source/GoalTimelock.sol`:

- It stores a goal amount.
- `release()` works when `balance >= goal` **or** the backup date has passed.

Both contracts have:

- No owner and no admin.
- No upgrade path.
- No way to change the beneficiary, date or goal after creation.

`release()` always sends the whole balance to the beneficiary, and only the beneficiary. Anyone may press it, but the money still only goes to the beneficiary.

Compiler settings: solc 0.8.24, optimizer on (200 runs), EVM version paris.

| Contract | keccak256 of creation code |
|---|---|
| GoalTimelock | `0x9ea0a457432e78e589fdb1dffa3bd2c2e67b2fec599fb539b9de8b81b27e9bca` |
| TokenTimelock | `0x29b075c113591090dc177f4c04c75fa4d97f33dcb4b479e05fc78c7138b43d07` |

## Safety measures in the app

1. **One guarded door.** Every transaction goes through `TV.makeGuard` in the safety core. It can do only three things:
   - **Create** a lock that pays the connected wallet.
   - **Deposit** into one of your own verified locks.
   - **Release** a lock.

   The guard builds the transaction bytes itself. Nothing else in the app can ask your wallet to sign.
2. **Exact-code verification.** Before any deposit or release, the app does the following:
   - Reads the lock's settings and rebuilds the exact bytecode a genuine lock with those settings must have.
   - Compares it byte for byte against the chain on several independent servers. Look-alike contracts are refused, even if they claim to pay you.
3. **Multiple servers must agree.** Every server that answers must agree, and at least 2 must answer: 3 for **Check my locks now** in Settings. Disagreement on the checked values stops the operation. The dry run, fees and receipts use one server, picked fresh before each action from those that answer, so a dead server can't stop a withdrawal.
4. **Dry run first.** Each transaction is simulated before your wallet is asked. If it would fail, you are never asked to sign it.
5. **Confirm screen.** Before Tangem opens, the app shows exactly which address will receive the transaction, so you can check it against what Tangem shows.
6. **Refusals.** The guard stops a transaction when:
   - the network or account is wrong
   - the coin is unsupported or the network or token decimals disagree during creation or deposit
   - the amount is more than you have
   - a deposit targets a lock whose date has passed or whose goal is already met
   - the goal is zero
   - the date is less than a day or more than 10 years away
   - the standard deployer has been tampered with
   - the fee is too high
7. **Self check at start-up.** Contract bytecode is checked against the fingerprints above. If anything differs, money actions are blocked.
8. **Locked-down page.** All of the following are set in the page:
   - A strict Content Security Policy: scripts run only if they match exact hashes.
   - Network access only to the 4 Arbitrum servers and WalletConnect.
   - Libraries pinned to exact versions with Subresource Integrity, so a changed library file will not load.
9. **No secrets.** The app never sees your private keys. Your WalletConnect Project ID and lock list are stored only on your phone.

## How to check it yourself

- **Automatic safety audit** ([Actions → Safety audit](https://github.com/relive202/timevault/actions/workflows/audit.yml)): runs on every change and every Monday. It:
  - rebuilds both locks from this source with solc 0.8.24 and checks they match the app's code byte for byte;
  - checks the embedded OpenZeppelin files are the official 4.9.6 ones;
  - runs Slither on the contracts;
  - runs Foundry attack tests (20,000 random tries per test, plus 60,000 random deposits, waits and release attempts by anyone) that try to get money out early or to anyone but the owner;
  - runs the 53 app safety tests in a browser;
  - taps through the real app screens on a simulated blockchain.
- **Settings → Safety:** all self checks show ✓. The fingerprints shown match `FINGERPRINTS.txt`. "Check my locks now" verifies every lock on 4 servers.
- **Run `tests.html`:** it should say **53 of 53 tests passed**. The tests cover:
  - Both contracts, early-release attempts and strangers pressing release.
  - Backup dates and USDT-style tokens.
  - 560 random actions checked against a model.
  - 24 attacks on the guard: fake locks, a lying server, a tampered deployer, the wrong network, a changed account, a network or account switch while the confirm screen is open, and Cancel.
- **Arbiscan:** the "Goal lock file" and "Fixed-date lock file" downloads under Settings → Safety → Technical details are the exact Standard-JSON inputs. Use them to publish the source on Arbiscan.
- **Rebuild:** run `python3 source/web/build.py`. It must produce `index.html` and `tests.html` identical to the ones here.

Run `node audit/scripts/ui.js` (see the top of the file) to tap through the real app on a simulated blockchain: create, deposit from a wallet and an exchange, withdraw, a rejected request, a dropped deposit, dead servers, a lock list from an older version, and finding every lock again on a new phone.

## Risks this does not remove

These are honest limits, not bugs:

- **Locked means locked.** If you need the money in an emergency, you cannot get it before the goal or the backup date. Keep an emergency fund outside the lock.
- **Coin issuers.** Circle (USDC) and Tether (USDT) can freeze any address, including a lock. This is rare, but it is outside this code's control.
- **Your wallet.** Losing your Tangem card and backups, or signing something malicious elsewhere, is outside this app.
- **Your copy of the app.** Always open the app from your own home-screen icon or your own GitHub Pages address, never from a link someone sends you. Check the fingerprints under Settings → Safety → Technical details after any update.
- **No professional audit.** The goal contract is a small change to audited OpenZeppelin code and is heavily tested, but it has not been audited by a firm. Start with small amounts.

## Android app

The Android app is the same page with the same safety core, packaged as a real app with [Capacitor](https://capacitorjs.com) 7.0.0. The differences:

- The three libraries are bundled inside the app instead of loaded from the internet. The build downloads each one and stops if its fingerprint differs from the pinned value.
- Scripts may only come from inside the app (`'self'`) and the exact inline-script hashes.
- Android can remind you before a lock reaches its unlock or backup date. Enable reminders in Settings.

GitHub builds it: `.github/workflows/android.yml` runs on every change to `source/` or `android/` and publishes a signed `TimeVault.apk` under **Releases**. The release notes list the APK's sha256, its signing certificate and the code fingerprints.

The signing key is kept in two repository secrets, `KEYSTORE_B64` and `KEYSTORE_PASS`, and never in the repository. Every update must be signed with the same key, or Android refuses to install it over the old version.

## License

MIT. See `LICENSE`. Use at your own risk.
