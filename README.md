<p align="center"><img src="docs/brand/icon-128.png" width="96" alt="Tokentank icon"></p>

<h1 align="center">Tokentank</h1>
<p align="center"><b>AI spend and credits, always on top.</b><br>A small desktop widget for Claude, OpenAI, Grok, OpenRouter and 5 more.</p>

<p align="center">See this month's API spend across services in one window.<br>Watch free and prepaid credits drain, with expiry and refill dates.<br>Get a notification when spend per hour suddenly jumps.</p>

<p align="center">
  <a href="https://github.com/ishboogoo/tokentank/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download-Windows-ff4fd8?style=for-the-badge&logo=windows&logoColor=white"></a>
</p>
<p align="center">
  <a href="https://github.com/ishboogoo/tokentank/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/ishboogoo/tokentank?label=release&color=19f3ff"></a>
  <a href="https://github.com/ishboogoo/tokentank/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/ishboogoo/tokentank/actions/workflows/test.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-lightgrey"></a>
  <a href="https://github.com/ishboogoo/tokentank/discussions"><img alt="Discussions" src="https://img.shields.io/github/discussions/ishboogoo/tokentank?color=lightgrey"></a>
</p>
<p align="center"><a href="CODE_SIGNING_POLICY.md">Code signing policy</a> · <a href="#privacy">Privacy</a></p>

<p align="center"><img src="docs/screenshots/demo.gif" width="388" alt="Tokentank with sample data: opening Claude's spend toward its limit, the 30-day history, the alert settings, then collapsing to one line"></p>

![Tokentank, dark](docs/screenshots/widget-dark.png) ![Tokentank, light](docs/screenshots/widget-light-expanded.png)

## Why

If you build with AI APIs, the bill lives in a different console for each service, and free credits quietly expire. A looping agent can run up a bill overnight before anyone notices.

Tokentank puts every balance in one small window that stays on screen. It fills up as you spend, drains as you use credits, warns you before credits expire, and tells you when spend per hour suddenly jumps. Your keys never leave your computer, and there are no accounts or servers.

![Collapsed to one line](docs/screenshots/collapsed.png) ![First-run setup](docs/screenshots/setup.png)

## Features

- **Spend that fills up** toward a monthly limit you choose, with a month-end forecast.
- **Credits that drain down**, from the vendor's balance where it has one, or from credits you add with their expiry dates.
- **Credits you add**: most vendors don't report credit balances, so a few short questions ask about your free and bought credits (amount, when you got them, when they expire) and what you want to watch, then set up the card for you. Only spend from each credit's start counts against it. Monthly plan credits refill on their own, and on Claude each credit only pays for the products it covers (plan credits don't pay for Claude Code). "Match billing page" re-syncs a credit in one step. The widget leads with "$X left of $200, expires in N days".
- **Expiring credits**: days left, the daily pace to use them up, and how much would go unused.
- **Use it or lose it**: a warning when, at your current pace, part of a credit would expire or be lost at its monthly refill.
- **Subscriptions** like Claude Max, ChatGPT Plus or SuperGrok counted in the total, so the top number is your whole AI bill.
- **Budgets** for one API key, project or model, weekly or monthly, with alerts at 80% and 100%.
- **History**: the last 30 days of spend by service. **Export** makes an Excel workbook for taxes and invoices: a summary (spend per service, this month so far, credits left, subscriptions and the whole bill), spend per day, spend per model, project or key, every row in detail, and your credits. A plain CSV is still there if you prefer.
- **Spending spikes**: spend per hour against your usual pace, with a notification when it jumps (a looping agent, say).
- **Split by** model, project/workspace or API key.
- **Alerts** as system notifications: near a limit, low credit, credits expiring or going unused, budgets, spikes.
- **Small and out of the way**: always on top or not, collapse to one line, hide to the tray. Follows light and dark mode.
- **Guided setup**: tick your services, then connect them one at a time: a few short steps, a button to the key page, paste, Connect. Pasting the wrong kind of key is caught straight away. Not ready for keys? Try it with sample data first.
- **English and Japanese** (日本語): follows your computer's language, or pick one in Settings › General.
- **Accessible**: keyboard focus, screen-reader labels, WCAG AA text contrast, reduced motion respected.

## Supported services

| Service | Key you need | What Tokentank shows |
|---|---|---|
| Claude (Anthropic API) | Admin API key | Spend by model, workspace or key |
| OpenAI API | Admin key | Spend by model, project or key |
| Grok (xAI API) | Management key, or type numbers in | Spend by model or key, prepaid balance. Many xAI accounts can't create a management key yet ([#8](https://github.com/ishboogoo/tokentank/issues/8)), so setup starts with typing in what the console shows. |
| OpenRouter | Management key | Balance (credits bought minus used) |
| DeepSeek | API key | Balance, in your account's currency |
| Kimi (Moonshot AI) | API key | Balance |
| ElevenLabs | API key | Plan credits left and reset date |
| Together AI | Organization API key | Spend by product |
| Fireworks AI | API key + account ID | Spend by model |
| Anything else | none | Numbers you type in |

Not supported yet, because there is no official usage or balance API for a simple key: Gemini (AI Studio), Groq, Perplexity, Cohere, Mistral (self-serve), Muse. Azure OpenAI and AWS Bedrock need cloud sign-in (Azure AD, AWS request signing); AWS also charges per Cost Explorer request. No vendor's API returns credit expiry dates, so expiring credits are added by hand.

Cost data isn't real time. Anthropic, for example, says its cost data typically refreshes within 4 hours and can take up to 24. Treat alerts as early warnings and keep a hard spend limit in each vendor's console.

## How credits are counted

Most vendors don't report how much credit you have left, so Tokentank counts it:

1. **You start from what the billing page shows.** Adding a credit asks what's left today (or, for an older credit, the amount and the day you got it).
2. **Spend after that day comes off it,** using the vendor's daily cost data. Spend on the day itself is assumed to be already in the number you typed.
3. **The credit that expires first is used first.** On Claude, each credit only pays for the products it covers: plan credits from Max, Ultra and Team pay for the API, Batch, Playground and Managed Agents but not Claude Code, which comes off bought credits, as the Console does it.
4. **Monthly credits refill on their own** on the day you set, back to the full amount.
5. **Anything no credit covers** is billed as usual, and the widget shows it as "not covered by the credits you've entered".

Because the cost data can arrive up to a day late, the widget can trail the billing page by about a day's spend. **Match billing page** re-syncs a credit whenever you want it exact. Where a vendor does report a balance (OpenRouter, DeepSeek, Kimi, xAI's prepaid balance), Tokentank reads it directly instead.

## Install

**Windows:** download `Tokentank-Setup-x.y.z.exe` from [Releases](https://github.com/ishboogoo/tokentank/releases) and run it. It adds a Start menu entry, starts with Windows if you leave that on, appears in Settings › Apps for uninstalling, and updates itself from GitHub Releases. Prefer no install? Use `Tokentank-x.y.z-portable.exe`: it tells you when a new version is out, but you download it yourself.

**Updates:** the installed app checks GitHub Releases, downloads new versions in the background and shows **Restart to update**. You can also press **Check for updates** in Settings › About or the tray menu.

Until releases are code-signed, Windows SmartScreen may say "Windows protected your PC" the first time. Click **More info › Run anyway**. Signing is being set up through SignPath Foundation: see the [code signing policy](CODE_SIGNING_POLICY.md).

**macOS (preview, macOS 12 or newer):** download `Tokentank-x.y.z-arm64.dmg` for Apple Silicon (M1 and later) or `Tokentank-x.y.z-x64.dmg` for Intel Macs, open it and drag Tokentank to Applications. Tokentank lives in the menu bar, not the Dock. The Mac build isn't notarized by Apple yet, so the first time:

1. Open Tokentank. macOS says it can't verify the app; click **Done**.
2. Open **System Settings › Privacy & Security**, scroll down and click **Open Anyway** next to Tokentank, then confirm.

The Mac build tells you when a new version is out, but you download it yourself for now. macOS may ask once to let Tokentank use its Keychain item, where your keys are kept: choose **Always Allow**.

## Privacy

- Your keys are encrypted on your computer (Windows DPAPI / macOS Keychain) and sent only to each vendor's own API.
- No accounts, no analytics, no servers of ours. Settings and a short history of numbers stay on your computer.
- The only other network call is the update check, to GitHub Releases.

Endpoints Tokentank calls, all read-only:

| Service | Calls |
|---|---|
| Claude | `GET api.anthropic.com/v1/organizations/analytics/cost` (fallback `/cost_report`), `/v1/organizations/workspaces` for names |
| OpenAI | `GET api.openai.com/v1/organization/costs`, `/v1/organization/projects` for names |
| Grok | `GET management-api.x.ai/auth/management-keys/validation`, `POST /v1/billing/teams/{team}/usage`, `GET …/prepaid/balance` |
| OpenRouter | `GET openrouter.ai/api/v1/credits` |
| DeepSeek | `GET api.deepseek.com/user/balance` |
| Kimi | `GET api.moonshot.ai/v1/users/me/balance` |
| ElevenLabs | `GET api.elevenlabs.io/v1/user/subscription` |
| Together AI | `GET api.together.ai/v1/org/billing/usage` |
| Fireworks | `GET api.fireworks.ai/v1/accounts/{account}/billing/summary` |

These admin and management keys can usually do more than read. Name them clearly, choose read-only where the console offers it, and revoke them if you stop using Tokentank. See [SECURITY.md](SECURITY.md).

## Getting keys

The setup screen walks you through each one. In short:

- **Claude:** [Admin keys](https://platform.claude.com/keys/admin-keys) › Create admin key. Needs the admin role in a Console organization.
- **OpenAI:** [Admin keys](https://platform.openai.com/settings/organization/admin-keys) › Create new admin key. Organization owners only.
- **Grok:** in the [xAI console](https://console.x.ai), Settings › Management Keys › Create management key, as [xAI's guide](https://docs.grok.com/developers/management-api-guide) says. That page may only appear for some accounts or roles. (The guide's `management-api.x.ai` is the API's address, not a web page, so it shows 404 in a browser.) Setup lets you type in the numbers from [Usage & Billing](https://console.x.ai/team/default/billing) instead.
- **OpenRouter:** [Management keys](https://openrouter.ai/settings/management-keys) › Create New Key (Read only, if offered).
- **DeepSeek:** [API keys](https://platform.deepseek.com/api_keys). **Kimi:** [API keys](https://platform.kimi.ai/console/api-keys). **ElevenLabs:** [API keys](https://elevenlabs.io/app/developers/api-keys).
- **Together AI:** [Organization API keys](https://api.together.ai/settings/organization/~current/api-keys) (admins only; a project key won't work). **Fireworks:** [API keys](https://app.fireworks.ai/settings/users/api-keys), plus your account ID.

## Development

```
npm install
npm test         # 60+ tests, no keys needed
npm run demo     # made-up numbers
npm start
npm run dist     # Windows installer + portable (on Windows)
```

```
src/main.js            window, tray, refresh loop, notifications, updates
src/preload.js         the only bridge between UI and app
src/keystore.js        encrypted key storage
src/settings.js        settings, history, cache (JSON)
src/core/              gauges, credits, forecast, spike logic (pure, tested)
src/providers/         one module per service
src/renderer/          the UI (plain HTML/CSS/JS)
docs/brand/            icon set and the script that draws it
.github/               build, test, issue and PR templates
```

Want another service? See [CONTRIBUTING.md](CONTRIBUTING.md) › Add a new platform.

## Roadmap

- **Signed Windows releases**, so SmartScreen stops warning ([#2](https://github.com/ishboogoo/tokentank/issues/2), SignPath's free signing for open source).
- **Install with winget** ([#16](https://github.com/ishboogoo/tokentank/issues/16)).
- **Credit splits for OpenAI** like Claude's, once its cost data allows it ([#14](https://github.com/ishboogoo/tokentank/issues/14)).
- **Signed and notarized macOS build** that updates itself, and a Homebrew cask.
- **More services** as they publish usage or balance APIs: Mistral, Groq, Perplexity, Gemini, Cohere.
- **More interface languages** after English and Japanese. See [docs/i18n.md](docs/i18n.md) to add one.
- **Budgets across services**: one monthly cap for everything.

Ideas and votes are welcome in [Discussions](https://github.com/ishboogoo/tokentank/discussions). Issues marked [good first issue](https://github.com/ishboogoo/tokentank/labels/good%20first%20issue) are a friendly place to start.

## Contributing

Pull requests are welcome, from typo fixes to new providers. Start with [CONTRIBUTING.md](CONTRIBUTING.md): `npm install`, `npm test` and `npm run demo` need no keys. Please follow the [code of conduct](CODE_OF_CONDUCT.md), and report security problems privately as [SECURITY.md](SECURITY.md) describes.

If Tokentank saves you a surprise bill, a star helps other people find it.

## Support

Tokentank is free and maintained in spare time. If it's useful to you, you can support its development on [GitHub Sponsors](https://github.com/sponsors/ishboogoo).

## Licence

MIT. See [LICENSE](LICENSE).
