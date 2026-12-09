# Authelia and Caddy contract

Authelia lives in the infra repository, not here. This page is the contract Deck expects from it and from Caddy. Design: [ADR-0004](adr/0004-auth-layers-and-proxy-trust.md).

## How a request gets in

```
browser ──TLS──▶ Cloudflare ──TLS──▶ Caddy (web network)
                                      │ forward_auth ──▶ Authelia: two-factor session?
                                      │   yes: Remote-User, Remote-Groups, Remote-Email, Remote-Name
                                      ▼
                          deck-app:3000 + X-Deck-Proxy-Secret
                                      │
             Deck accepts the identity only if all of these hold:
               1. the TCP peer is inside TRUSTED_PROXY_CIDRS
               2. X-Deck-Proxy-Secret equals /run/secrets/deck_proxy_secret (constant-time compare)
               3. Remote-User is in ALLOWED_USERS
             Otherwise: 403 "Forbidden". The identity headers and the secret are deleted
             from every request either way, so no route ever sees them.
                                      │
             Then Deck's own lock screen (argon2id password), sessions, CSRF and sudo mode.
```

Passing Authelia never unlocks Deck by itself; the Deck password is always required too.

## Caddy site block

`deploy/Caddyfile.snippet` is the source to paste. The essential part:

```caddy
deck.itsqika.com {
	tls /etc/caddy/certs/itsqika.com.pem /etc/caddy/certs/itsqika.com.key

	# Uploads stream through; keep request size bounded by Deck's MAX_UPLOAD_BYTES.
	request_body {
		max_size 21GB
	}

	# route keeps this order. Caddy's default order would run request_header after
	# forward_auth and delete the identity Authelia just set (403 no-user).
	route {
		# Identity headers only ever come from Authelia's answer, never from the client.
		request_header -Remote-User
		request_header -Remote-Groups
		request_header -Remote-Email
		request_header -Remote-Name

		forward_auth authelia:9091 {
			uri /api/authz/forward-auth
			copy_headers Remote-User Remote-Groups Remote-Email Remote-Name
		}

		reverse_proxy deck-app:3000 {
			# Setting replaces any client-sent copy. No `-X-Deck-Proxy-Secret` line: Caddy runs
			# header deletions after sets, so it would drop the real secret (403 bad-secret).
			header_up X-Deck-Proxy-Secret {$DECK_PROXY_SECRET}
			header_up X-Forwarded-For {client_ip}
			# Terminal and monitor WebSockets stay open; uploads and downloads can be long.
			flush_interval -1
			transport http {
				read_timeout 0
				write_timeout 0
			}
		}
	}

	header {
		-Server
	}
}
```

- The `request_header -Remote-*` lines drop any identity header a client sends, so only Authelia's answer can set one.
- `route { }` keeps the handlers in the written order. Without it, Caddy's default directive order runs `request_header` after `forward_auth`, which deletes the identity Authelia just set, and Deck answers 403 (`no-user`).
- `header_up X-Deck-Proxy-Secret …` sets the header, replacing any copy the client sent. Do not add a `header_up -X-Deck-Proxy-Secret` line: Caddy applies deletions after sets, so it would remove the real secret and every request would get 403 (`bad-secret`).
- `uri /api/authz/forward-auth` is the forward-auth endpoint of Authelia 4.38 and later. If the infra repo runs an older Authelia, use `/api/verify?rd=https://auth.itsqika.com/` instead.
- `authelia:9091` is the Authelia container's name and port on the `web` network. Adjust it if the infra repo names it differently.
- The global `trusted_proxies` and `client_ip_headers CF-Connecting-IP` options (in the snippet) make `{client_ip}` the real visitor address. Deck uses it for rate limits and the audit log. Deck sets Fastify's `trustProxy` to `TRUSTED_PROXY_CIDRS`, so it believes `X-Forwarded-For` only from Caddy.
- WebSockets (terminal, monitor) pass through `reverse_proxy` unchanged; the timeouts are off so long sessions are not cut.

## Authelia access control

Add a rule for Deck with two-factor and nothing weaker. Keep the default policy `deny`, and add no `bypass` rule for any Deck path, including `/healthz`. Caddy never needs to reach `/healthz` through Authelia; the container health check calls it locally.

```yaml
access_control:
  default_policy: deny
  rules:
    - domain: deck.itsqika.com
      policy: two_factor
      subject:
        - 'user:qika'
```

## Recommended Authelia session settings

Deck has its own idle lock and absolute limit (ADR-0005). The safe default keeps Authelia at least as strict:

```yaml
session:
  inactivity: 15m
  expiration: 1h
  remember_me: -1 # disables "remember me"
  cookies:
    - domain: itsqika.com
      authelia_url: https://auth.itsqika.com
      same_site: lax
```

The owner's deployment uses longer sessions on purpose, since Deck is a personal workspace: `inactivity: 1d`, `expiration: 7d`, `remember_me: 30d`, with Deck at `SESSION_IDLE_MINUTES=720` and `SESSION_ABSOLUTE_HOURS=168`. That trade-off is in SECURITY.md, residual risk 12.

`remember_me: -1` turns off the "remember me" checkbox. If other apps on the same Authelia need longer sessions, give Deck its own cookie domain or keep these values: the shorter session is the safer default for a shell on the server.

Use TOTP or WebAuthn as the second factor (the brief's setup). WebAuthn is preferred: it resists phishing.

## Rotating the proxy secret

Rotate it after any suspected leak, and from time to time anyway. It is safe to do at any time; for a moment, requests get 403 until both sides match.

1. Make a new value (server):
   ```sh
   openssl rand -base64 48 | tr -d '\n' > ~/infra/stacks/deck/secrets/deck_proxy_secret
   ```
2. Put the same value into Caddy's `DECK_PROXY_SECRET` and reload Caddy.
3. Restart Deck so it reads the new secret file:
   ```sh
   cd ~/infra/stacks/deck && docker compose up -d --force-recreate
   ```
4. Open Deck in the browser: the lock screen means it works. A plain "Forbidden" page means the two values differ.

The secret must be at least 32 characters; Deck refuses to start with a shorter one.

## What proves this works

| Check                                                                                     | Where                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forged identity headers from a non-proxy address are rejected, even with the right secret | `apps/server/src/auth/proxy.test.ts` ("rejects forged headers from a non-proxy address even with the secret") and `apps/server/test/unit/http.test.ts` ("rejects forged identity headers from a non-proxy address") |
| Wrong secret, missing user and users not in `ALLOWED_USERS` are rejected                  | `apps/server/src/auth/proxy.test.ts`                                                                                                                                                                                |
| Identity headers never reach route handlers                                               | `stripProxyHeaders` in `apps/server/src/auth/proxy.ts`, covered by `http.test.ts`                                                                                                                                   |
| Deck still needs its own password after Authelia                                          | `e2e/tests/auth.spec.ts`, `http.test.ts`                                                                                                                                                                            |

## Rejection reasons in the log

Rejected requests are logged at `warn` with `reason`, never with header values:

| reason             | Meaning                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `untrusted-peer`   | The request did not come from inside `TRUSTED_PROXY_CIDRS`. Check the `web` subnet in `.env`. |
| `bad-secret`       | The secret is missing or wrong. Check Caddy's `DECK_PROXY_SECRET`.                            |
| `no-user`          | Authelia sent no `Remote-User`. Check `copy_headers`.                                         |
| `user-not-allowed` | The user is not in `ALLOWED_USERS`.                                                           |
