# gweinger-kit-welcome Worker

Sends the masterclass welcome email (Kit sequence 2847532, M1) as a small private
broadcast to each batch of new masterclass sign-ups. Kit's free plan pauses
sequences, and this replaces that one-email sequence. It runs hourly on a cron
and has no public route.

- **State is two Kit tags:** `mc_welcome_pending` (a broadcast is out for them)
  and `mc_welcomed` (done). A batch moves to welcomed only after its broadcast
  reports `completed`, so nobody gets it twice.
- **Copy is read live** from the sequence email at send time. Edit M1 in Kit,
  and the next send uses the edit.
- **It stays idle until `START_AT`** (the Creator renewal, 2027-01-02). Until
  then the sequence still sends M1 itself.
- **Failures email gweinger@gmail.com** through Email Routing, as `workers/contact` does.
- **Logic** is in `src/welcome.js`. Tests: `npm test` (`node --test`, no deps).

## Setup
```bash
cd workers/kit-welcome
npm install
./node_modules/.bin/wrangler secret put KIT_API_KEY   # Kit v4 API key
./node_modules/.bin/wrangler deploy
```

## Test send (Greg's address only)
`mc_welcome_test` is applied only to gweinger@gmail.com. Run
`./node_modules/.bin/wrangler dev --remote`, then open `/__test`. It sends the
current M1 to that tag, even before START_AT, and changes no tags. Set
`DRY_RUN = "true"` in wrangler.toml to log without sending.
