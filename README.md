# TimeVault

[العربية](README.ar.md)

A local savings tracker in English and Arabic. Create a goal, enter your current balance and optionally choose a date. Edit the balance as it changes. Archive and restore goals without deleting them. The overview counts completed active goals, keeping currencies separate.

## Upgrading

This version is **tracking only**. It removes wallet connections, transaction screens, live balance checks and reminders. Existing contracts are unchanged. Review access to existing locks before deploying this version. The Crypto tab shows historical USDC and USDT snapshots when available on the same device. It never treats those balances as current or adds them to manual goals. Manual goals also support BTC and ETH.

Keep the same browser profile and origin or Android app storage. Old `tv3.*` values are read only. With no new goals, you can reuse a valid previous USD target and date. Provide the current saved amount yourself. New goals use `timevault.goals.v1`. Clearing site data or uninstalling can lose local records.

Export savings downloads a private JSON file in supported browsers. It contains current goals, archived goals, old target settings and saved lock lists and caches, including addresses. It excludes unrelated records. There is no automatic restore or cloud sync.

## Development

Edit the files in `source/web`. Run `python -m pip install pillow` and `python source/web/build.py`. Copy index.html, manifest.webmanifest and FINGERPRINTS.txt from source/web/dist to the root after changes. The Android wrapper uses dist-android. Publishing to main triggers the Android release workflow.

Run `node --test audit/scripts/goals.test.cjs`. For browser checks install Playwright in audit, install its Chromium browser and run `node audit/scripts/savings.cjs`. CHROME_PATH optionally selects a local Chrome executable.

The legacy Solidity sources, safety core and tests.html are retained for historical verification. They are separate from the savings UI and are not loaded by index.html.
