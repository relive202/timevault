# Google Play: what to fill in

Everything Play Console asks for, ready to paste. Nothing here changes the app or the lock contracts.

## Store listing

**App name** (30 max): `TimeVault: Savings Lock`

**Short description** (80 max):
`Lock your USDC or USDT until you reach your goal. Nobody can take it out early.`

**Full description:**

```
TimeVault helps you save by making it impossible to spend early.

Pick a goal, like $1,000, and a backup date. Add USDC or USDT on Arbitrum One whenever you can. The money stays locked until you reach your goal or the backup date comes, whichever is first. Then it can only go back to your own wallet.

• Nobody can take it out early. Not you, not us, not anyone.
• You keep control. TimeVault never holds your money or your keys. Every lock is a small contract on the blockchain that can only pay the wallet that made it.
• Works with your wallet. Connect MetaMask, Trust Wallet, Tangem, Rainbow, Coinbase Wallet or any wallet with WalletConnect.
• See your progress. The sun rises as you get closer to your goal.
• Open code. The lock contracts are based on OpenZeppelin's TokenTimelock and the full source is public on GitHub.

Important:
• TimeVault is a non-custodial tool. It is not a bank, an exchange or an investment. There is no interest or yield.
• Money in a lock cannot be taken out before it opens, even in an emergency. Only lock money you will not need.
• Only send USDC or USDT on Arbitrum One. Other coins or networks sent to a lock can be lost forever.
• Blockchain network fees are paid in ETH on Arbitrum One.
```

**Category:** Finance. **Tags:** Budgeting, Savings.
**Privacy policy URL:** `https://relive202.github.io/timevault/privacy.html`
**Contact email:** your own email (Play requires one; it is shown publicly).

**Graphics:** app icon 512×512 (`icon-512.png` in the repo), feature graphic 1024×500, and 2 to 8 phone screenshots. Claude can make the feature graphic and screenshots.

## App content forms

**Financial features declaration:** choose *Cryptocurrency wallet* (software wallet). When it asks about licences, use the option **"I confirm that my app is a non-custodial software wallet."** Do not tick *exchange*: the app does not buy, sell or swap anything.

**Data safety** (the careful answer; it is better to declare too much than too little):
- Does your app collect or share user data? **Yes.**
- Data type: *Financial info → Other financial info* (your public wallet and lock addresses, sent to blockchain servers to read balances and send the transactions you approve).
  - Collected: yes. Shared: **no**. Processed ephemerally: **yes**. Required: yes. Purpose: **App functionality**.
- Is all data encrypted in transit? **Yes** (HTTPS only).
- Can users request deletion? The developer stores nothing. Say users can clear it by uninstalling the app or clearing its data.

**Ads:** No ads. **Target audience:** 18 and over. **Content rating:** answer the questionnaire honestly; no violence, gambling or user chat. It should come out as Everyone / PEGI 3.
**Government app:** No. **News app:** No. **Health:** No.

## Release steps

1. Create a **personal** developer account at play.google.com/console ($25, ID check).
2. Create the app: name above, *App*, *Free*. Package name is fixed: `io.github.relive202.timevault`.
3. Fill in the store listing and the forms above.
4. In GitHub, Actions → **Build Play Store bundle** → Run workflow. Download `TimeVault-play-bundle` from the run and unzip it to get `TimeVault.aab`.
5. Play Console → Testing → **Closed testing** → create a release → upload `TimeVault.aab`. Accept **Play App Signing** (Google keeps the final key; your GitHub key becomes the upload key).
6. Add **at least 12 testers** (their Google account emails) and keep them opted in for **14 days in a row**. New personal accounts must do this before Production is unlocked.
7. After 14 days, apply for Production access, answer the questions, then release.

## Things to know

- **Testers who have the GitHub APK** must uninstall it first: the Play version is signed by Google, so Android sees it as a different app. Their locks are safe on the blockchain; connecting the same wallet finds them again.
- **Every new version** needs a higher version number. The Play build adds 1000 to the run number, so it is always higher than the GitHub APK.
- **Country choice:** you can pick which countries see the app under Production → Countries.
