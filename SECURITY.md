# Security

## API tokens

digi.farm never needs an every.farm token in the code. Tokens are personal: each user creates their own in app.every.farm (account menu, API Tokens), and every.farm shows it only once.

- Put your token in `.env` (git ignores it) or pass it as `EVERYFARM_TOKEN` on the command line.
- In the web app the token field keeps it in memory for that tab only. It is not saved.
- The local proxy (`proxy/server.mjs`) binds to 127.0.0.1 and adds the token server-side, so the browser never sees it.
- Use a `read`-only token unless you need write-back, and give it an expiry.

If a token is ever committed, revoke it in every.farm straight away. Deleting the commit is not enough, because the token stays in git history and forks.

## Farm data

Exported bundles (`*.bundle.json`) can contain field boundaries and yields. Git ignores them by default; only the fictional demo farm is tracked.

## Reporting a vulnerability

Please open a private security advisory on GitHub (Security tab, "Report a vulnerability") instead of a public issue.
