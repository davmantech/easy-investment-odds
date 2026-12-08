# Tests

Run `npm test`. The full-system tests start the real server against a scripted broker and a controllable clock
(`test/harness.js`, loaded with `node -r`), so they never touch an OANDA account. They use ports 8199 and 8299.

- `unit1.js`: market hours and daily breaks (summer and winter), next-open times, leverage, risk modes, Profit-only close times.
- `unit2.js`: no look-ahead, trade sizing, daily loss room, Profit-only plans and gates, the Profit-only replay (lock, trail, disaster, close times, financing).
- `t_normal.js`: normal trading end to end: targets, stops, pauses, time stop, flips, outside trades, emergency stop, deposits, financing, half-filled orders, holidays, OANDA outages, login protection.
- `t_po.js`: Profit-only end to end: 4 positions, lock and trail at the broker, midnight and morning closes, re-entry, holds, disaster stop and rest, safety net, restarts, winter clock.
- `t_misc.js`: profit targets, statements, daily summary, pay-yourself reminder.
