# Easy Investment Odds — hosted version

A private web app (installable on your phone) that watches gold, oil and the major currency pairs around the clock. It tells you in plain English when there's a good trade, and places it on your **OANDA practice account** with one tap. The stop loss and targets are set automatically, and the trade is managed for you afterwards.

## What it does

- **Watches markets 24/7** using OANDA's own prices. The app checks every 2 minutes while markets are open, then updates its view.
- **Gives a plain verdict for each market:** BUY now, SELL now, Wait, Skip, and so on, with a confidence level, the reasons in everyday words, and the app's recent track record on that market.
- **Checks the news before every alert** (needs an Anthropic API key).
- **One-tap trading.** It opens two half-size trades with the stop loss and two take-profit levels already set at the broker.
- **Manages your trades:**
  - when the first half hits its target, it moves the stop on the rest to your entry price, so that part can't lose
  - it closes anything still open after 24 hours
  - it warns you if the market turns against you
- **Phone notifications** for new setups and for anything that happens to your trades.
- **Safety rules the app enforces:**
  - risk per trade (capped at 5%; a warning shows above 2%)
  - a daily loss limit
  - a maximum number of open trades
  - an emergency "close everything" button
  - auto-trading is only allowed on the practice account
- **Safeguards for trading while you sleep** (Settings → Auto-trading):
  - **Most automatic trades per day** (default 4).
  - **Pause after losses in a row:** after 2 losing trades in a row (by default), auto-trading stops until midnight, your time.
  - **Only trade in sessions that have worked:** if signals on a market have lost money in the current session (Asia, London or New York), the app waits.
  - **Daily summary notification** at a time you choose (default 7:00 am): overnight results, open trades and balance.
  - Skipped trades are listed quietly in the app's Alerts, without buzzing your phone.
- **Profit & loss statements:** Today, This week, This month and All time in the app, each downloadable as a spreadsheet (CSV). A daily statement arrives at your summary time, a weekly one on Mondays and a monthly one on the 1st.
- **Profit targets** (daily, weekly, monthly). When one is reached you choose what happens: stop auto-trading for the rest of the period (lock in profits), keep trading with take-profits 50% closer (same size, or half size), or keep trading normally. Targets never make the app take bigger risks.
- **Rebound trades (on/off switch, off by default):** when the market is going sideways and there is no trend to follow, the app can also trade bounces: BUY near the bottom of the range when selling runs out of steam, SELL near the top when buying does. Smaller, quicker targets (1R and 2R, stop 1.2 × ATR). It keeps its own track record per market and is skipped where it hasn't worked.
- **Goal-driven choices, safely:** when several setups appear, the app trades the ones with the best expected payoff first. With **Smart trade size** on, it sizes each trade by setup quality (125% of normal for high confidence on a market that has been working, 75% for medium; never above 5% of the balance). It never sizes up to catch up to a target. A **Target check** shows what is realistic from the app's own recent results.
- **Pay yourself (weekly):** every Monday morning the app works out a set share of last week's trading profit (default 50%), notifies you with the amount, and opens OANDA so you can request the withdrawal. Switch it on or off in the Profit & loss panel; change the % in Settings. The app never withdraws money itself.
- **Compact view:** the app shows at 80% size by default; switch to normal size under Settings → Display size.
- **Deposits and withdrawals** made in your OANDA account are detected, listed on the statements and never counted as profit or loss, so they can't trip the daily loss limit. The app cannot move money; use the OANDA app or Hub for that.

## Setup (about 20 minutes)

### 1. OANDA practice account
1. Sign up for a free **demo / practice** account at oanda.com (choose Australia).
2. Log in. Under **Manage API Access** (in the account hub, under your profile or Tools → API), generate a **personal access token** and copy it.
3. Copy your **v20 account ID**. It looks like `101-011-12345678-001`.

### 2. Put the code on GitHub
Create an **empty private repository** called `easy-investment-odds` on github.com. Then either ask Claude to push the code to it, or upload these files yourself.

### 3. Host it on Render (always on)
1. Sign up at render.com with your GitHub account.
2. Click **New → Blueprint** and pick the `easy-investment-odds` repository. Render reads `render.yaml` and sets up:
   - one small always-on web service (0.5 CPU, 512 MB) in the Singapore region
   - a 1 GB disk for your settings and trade history
3. Fill in these values when asked:

| Setting | What to put |
|---|---|
| `OANDA_TOKEN` | The token from step 1 |
| `OANDA_ACCOUNT_ID` | The account ID from step 1 |
| `APP_PASSWORD` | A long password only you know. Anyone with it can trade your account. |
| `ANTHROPIC_API_KEY` | Optional. A key from console.anthropic.com turns on the news checks. |

4. Click **Apply**. After a few minutes Render shows your app's address, like `https://easy-investment-odds.onrender.com`.

Don't use Render's free plan. It goes to sleep after 15 minutes without visitors, so the app would stop watching markets.

### 4. Put it on your phone
1. Open the address on your phone and log in.
2. Add it to your home screen:
   - **iPhone:** tap Share → **Add to Home Screen**, then open it from the home screen.
   - **Android:** use the browser menu → **Install app**.
3. Tap **Turn on phone alerts**.

## How to use it safely
1. Leave it on the **practice account** for at least a few weeks. Tap the trades it suggests, or switch on auto-trading in Settings.
2. Compare your results in **Finished trades** with the track record the app shows for each market.
3. Only if the practice results hold up: create a live OANDA account, start with **small risk (0.5–1%)**, and change `OANDA_ENV` to `live` with the live token and account ID. On a live account the app always asks you to confirm, and auto-trading is switched off.

## Optional settings

| Variable | Default | Meaning |
|---|---|---|
| `OANDA_ENV` | `practice` | `practice` or `live` |
| `REFRESH_MINUTES` | `2` | How often prices are re-analysed |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Model used for news checks |
| `CONTACT_EMAIL` | — | Shown to push services as the sender contact |
| `DATA_DIR` | `./data` | Where settings and trade history are kept |

## Try it without an account (simulator)
```
npm install
npm run simulate      # then open http://localhost:3000 and log in with: demo
```
The simulator uses fake prices that move fast (one 15-minute candle every 15 seconds) and a fake AUD 10,000 account. It's useful for seeing how trades are placed and managed.

## Files
- `server.js`: the market watcher, trade manager, login, alerts and API.
- `lib/oanda.js`: the OANDA connection, plus the simulator.
- `public/engine.js`: the indicators and the replay of past signals.
- `public/core.js`: the decision logic and plain-English advice (shared by the server and the phone app).
- `public/index.html`: the app screen.
- `public/sw.js`, `public/manifest.webmanifest`: what lets it install on a phone and receive notifications.

This is a decision tool, not financial advice. Losing trades will happen. The stop loss on every trade keeps each loss to the amount you chose.
