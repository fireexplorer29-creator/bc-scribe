# Settings panel

The review page has a **⚙️ Settings** tab where you can change the Worker's settings (counties, auto-posts, Facebook Pages, weather, notices, wake timing...) without opening Cloudflare. Changes apply within about 30 seconds.

## Turn it on (once)
The tab works as soon as the Worker is deployed. To save **secrets** there (Page tokens, Discord webhooks, Pushover keys, trigger tokens), the Worker first needs an encryption key:

1. Make a random key of at least 32 characters.
   PowerShell:
   ```powershell
   [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
   ```
   bash:
   ```bash
   openssl rand -base64 48
   ```
2. In Cloudflare: your Worker → **Settings → Variables and Secrets → Add** → type **Secret**, name `SETTINGS_KEY`, paste the key, **Deploy**.
3. Open `/review/setup`. Under **Settings panel** it should say the encryption key is set.

**Keep a copy of the key in a password manager** when you make it: Cloudflare never shows a secret again. Don't put it in the repository, a shared drive or a chat.

## Changing the key
1. In Cloudflare, add a secret `SETTINGS_KEY_OLD` with the **current** key (from your password manager).
2. Replace `SETTINGS_KEY` with a new key (and save the new one in your password manager).
3. The Worker reads the saved secrets with the old key and re-encrypts them with the new one, a few each minute. `/review/setup` shows the progress, then "Delete the SETTINGS_KEY_OLD secret now".
4. Delete `SETTINGS_KEY_OLD`.

## If the key is lost
Only the **secrets** saved in the panel are affected (tokens, webhooks); every other setting is stored as plain text and keeps working. The Worker keeps running: for a secret it can't read, it uses Cloudflare's value if there is one.
1. Set a new `SETTINGS_KEY` (and keep a copy this time).
2. The Settings tab and `/review/setup` list the secrets that can't be read. Enter each again (a new Page token from Facebook, a new Discord webhook...) and save.

## How it works
- **Panel values win.** A value saved in the panel is used instead of the Cloudflare variable of the same name. "Use Cloudflare's value" (or "Use the default") clears the panel value. Each setting shows where its value comes from: *Set here*, *From Cloudflare* or *Default*.
- **Moving a setting into the panel:** save it in the panel, then (optionally) delete the Cloudflare variable. Until you delete it, the Cloudflare value is the fallback.
- **Counties are picked, not typed.** The panel has a built-in list of every US county (Census Bureau, 2020) with its NWS weather code. Choose **Your counties** under Coverage once; the other county lists (auto-post counties, each Page's counties, weather counties) offer them first. With **Weather counties** empty, weather checks use your coverage counties.
- **Facebook Pages:** add, test and remove Pages, choose their counties, and check where each county's posts go (and whether they may auto-post) before you save. See [PUBLISHING.md](PUBLISHING.md), "More than one Facebook Page".
- **Bot rules and Categories** are the bot's own settings (the SETTINGS and CATEGORIES lines of `local/LOCALRULES.md`: serious calls, structure fires, injury detail, road blocks, storm mode, what each kind of incident does...). The Worker hands the ones set here, with the auto-post settings, county lists and Pages, to the bot on every run (`owner_settings` in get_work), and they win over the rules file from its next run. One left "as in LOCALRULES.md" follows the file. **Fill from LOCALRULES.md text** reads the pasted SETTINGS and CATEGORIES sections into unsaved changes, so moving them over takes one paste. Sensitive kinds can only be skip or post; LOCKED kinds are not settings.
- **Checks** at the top of the tab point out contradictions (a county that may auto-post or that a Page lists but isn't in Your counties, Your counties without weather checks, a county listed both to auto-post and never to) with a one-click fix you review before saving.
- **Weather → Post NWS alerts** (`WX_POST`): **off** (default), **draft** or **auto**. The Worker itself turns official National Weather Service alerts for Your counties into posts, in the NWS's own words with the product formatting taken out (asterisks, "...", wrapped lines, all-caps county lists, "915 PM EST" times). Which alerts: **NWS alerts to post** (`WX_POST_EVENTS`, default Tornado and Severe Thunderstorm Watches and Warnings, Flash Flood and Flood Warnings). **Choose alerts** opens a list of NWS alert types by group (severe, flood, winter, wind, heat, fire, fog and dust, tropical, emergencies), each set to **off**, **draft** or **auto-post**; a type not in the list can be added by its exact NWS name. A type with no mode of its own follows `WX_POST`, and `WX_POST` off turns every alert post off. Stored as `Name=mode; …` (e.g. `Tornado Warning=auto; Winter Weather Advisory=draft`), or `none`. Marine alerts are not offered: they cover marine zones, not counties. Special Weather Statements are never posted, whatever the list says.
  - **Only real alerts**: fetched by the Worker from api.weather.gov, status Actual (never Test or Exercise), sent by the NWS, not yet ended, and confirmed by fetching the alert again by its own id.
  - **auto** publishes at once, with no delay, to every Page whose counties the alert covers, when Auto-posting is on, a covered county is in the auto-post counties and **NWS alert posts per hour** (default 10) is not reached. Otherwise the alert is a draft.
  - **One post per watch**: the local NWS offices each issue their part of a Storm Prediction Center watch; parts with the same watch number become one post, and a part that reaches another Page's counties adds an UPDATE line and posts it on that Page too.
  - **One post per alert**: an NWS update that extends it, adds or drops counties, or cancels it becomes an UPDATE line on the same post (live posts are edited on Facebook), and a last line says when it expired.
  - The bot never sees, writes or edits these posts. While alert posts are on, the weather check runs every 2 minutes.
- **Change history** lists every change with who made it and the old and new value (secrets are logged only as "secret set").

## Security
- **Who can change settings:** only people signed in through Cloudflare Access. The `REVIEW_TOKEN` fallback login can view settings but not change them (unless Access isn't set up at all, as on a test instance).
- **Secrets are encrypted** (AES-256-GCM, key derived from `SETTINGS_KEY`; each value is bound to its setting's name) and are **write-only**: the panel shows only whether one is set, never its value, and neither do the history, `/status` or the setup page.
- **Addresses that receive a secret** (the Claude trigger address, the ThinLine address) can only be changed together with their secret, so a changed address can never be handed a secret saved for another one.
- **Only known settings can be saved**, each checked for its type and range (numbers, https:// addresses, counties from the list, Discord webhooks only on discord.com).
- **Some settings stay in Cloudflare only**, because they protect the panel itself or the Worker's entrances: `ACCESS_TEAM`, `ACCESS_AUD`, `REVIEW_EMAILS`, `REVIEW_TOKEN`, `REVIEW_TOKEN_FALLBACK`, `MCP_SECRET`, `TLR_SECRET`, `STATUS_SECRET`, `IMAGE_KEY`, `SETTINGS_KEY`, `SETTINGS_KEY_OLD`, `SETTINGS_LOCK`, `SETTINGS_PANEL`, and the database bindings.
- **Locks and the off switch** (Cloudflare variables):
  - `SETTINGS_LOCK` = comma-separated names (`AUTO_POST, AUTO_POST_COUNTIES`): those settings always use their Cloudflare value and can't be changed in the panel.
  - `SETTINGS_PANEL` = `off`: every panel value is ignored (an emergency switch; delete it to turn the panel back on).

## For other AI platforms and tools
Nothing changes for the agent: the Worker hands it the same settings, whichever place they come from.
