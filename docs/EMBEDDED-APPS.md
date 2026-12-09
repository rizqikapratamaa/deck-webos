# Framed apps: Hermes, VS Code, OpenCode

Deck can show three apps that run on the server in windows:

- **Hermes**: Hermes Agent's Webapp.
- **VS Code**: Microsoft's `code serve-web`.
- **OpenCode**: OpenCode's web UI.

Each app runs as a `systemd --user` service of `qika`, bound to `172.19.0.1`, the host side of the Docker network `web`. Caddy serves each one at its own origin behind Authelia two-factor. Deck only frames that origin: it never proxies the app, calls it, or shares a cookie with it. Design and trade-offs: [ADR-0023](adr/0023-hermes-window.md).

**Every one of these apps acts on the host as `qika`, which is root-equivalent.** Inside Deck each app is guarded by Authelia two-factor and its own sign-in. Deck's password, sudo mode, idle lock and audit log do not apply to it.

| App      | Deck variable  | Origin                         | Host port | Service          | Own sign-in                                |
| -------- | -------------- | ------------------------------ | --------- | ---------------- | ------------------------------------------ |
| Hermes   | `HERMES_URL`   | `https://hermes.itsqika.com`   | 9120      | `hermes-gateway` | `hermes dashboard password` (user `admin`) |
| VS Code  | `VSCODE_URL`   | `https://code.itsqika.com`     | 9130      | `vscode-web`     | connection token, added by Caddy           |
| OpenCode | `OPENCODE_URL` | `https://opencode.itsqika.com` | 9140      | `opencode-web`   | password in `~/.config/opencode-web/env`   |

## Shared steps for each app

1. Firewall. UFW blocks host ports from containers by default, so let Caddy's network reach the app's port:

   ```sh
   sudo ufw allow from 172.19.0.0/16 to 172.19.0.1 port <port> proto tcp comment '<app> via Caddy'
   ```

   Check it: `docker exec caddy nc -zv 172.19.0.1 <port>` reports `open`.

2. Proxy and two-factor (homeserver-infra repository). `proxy/Caddyfile` has one block per origin; each block imports the `deck_framed_app` snippet. The snippet does four things:
   - runs `forward_auth` to Authelia;
   - proxies to the app's port;
   - rewrites the app's own `frame-ancestors` to `'self' https://deck.itsqika.com`;
   - drops `X-Frame-Options`.

   Authelia has a `two_factor` rule for each origin. Its forward-auth endpoint uses only the session cookie (`authn_strategies: CookieSession`). Otherwise Authelia takes OpenCode's `Authorization: Basic` header as an Authelia sign-in and answers 401. OpenCode then reports "Could not connect".

3. DNS. In Cloudflare, add a proxied record for the subdomain: a CNAME to `itsqika.com`, like the other subdomains. The origin certificate covers `*.itsqika.com`.

4. Deck. Add the variable to `~/infra/stacks/deck/.env`, then recreate the container with `cd ~/infra/stacks/deck && docker compose up -d --force-recreate`. The dock then shows the app.

## Hermes

1. Turn on the Webapp. Add this to `~/.hermes/config.yaml`:

   ```yaml
   webapp:
     enabled: true
     host: 172.19.0.1
     port: 9120
     public_url: https://hermes.itsqika.com
   ```

2. Build the bundle with `hermes webapp --build-only`.
3. Set the sign-in password with `hermes dashboard password`. You type the password, and it is stored as a hash.
4. Run `hermes gateway restart`. This briefly interrupts Hermes's messaging platforms.
5. Check it with `hermes webapp --status`.

## VS Code

The standalone VS Code CLI is installed at `~/.local/bin/code`. Its source is `https://code.visualstudio.com/sha/download?build=stable&os=cli-alpine-x64`.

The unit is `~/.config/systemd/user/vscode-web.service`. It runs:

```sh
code serve-web --host 172.19.0.1 --port 9130 \
  --connection-token-file ~/.config/vscode-web/token \
  --accept-server-license-terms --disable-telemetry --default-folder ~/code
```

The owner accepted the [VS Code Server licence](https://aka.ms/vscode-server-license) on 2026-12-09. The licence allows a single user and forbids hosting it as a service for others.

- **Token.** The token is 32 random bytes in hex, in a file with mode `600`. The same value is `VSCODE_TOKEN` in homeserver-infra's `~/infra/proxy/.env`. To change the token, follow these steps in order:
  1. Write the new token to the file.
  2. Set `VSCODE_TOKEN` in `~/infra/proxy/.env` to the same value.
  3. Run `systemctl --user restart vscode-web`.
  4. Run `docker compose up -d` in `~/infra/proxy`.
- **Sign-in.** None after Authelia. When a request has no `vscode-tkn` cookie, Caddy adds the token to it after Authelia's check; Authelia never sees the token. VS Code then sets the cookie and redirects to the same page without the token. VS Code ignores its cookie on requests marked `Sec-Fetch-Site: same-site`, and every request from Deck's frame is marked that way. For `code.itsqika.com` only, Caddy passes such requests on as `same-origin`. Cross-site requests are still refused.
- **Updates.** `code serve-web` downloads the matching VS Code server build from Microsoft by itself.
- **Extensions.** The Marketplace is the official one. Extensions that only work in desktop VS Code are not available in the browser.

## OpenCode

1. Install OpenCode as `qika`. The installer puts the binary in `~/.opencode/bin` and adds that folder to `PATH` in `~/.bashrc`:

   ```sh
   curl -fsSL https://opencode.ai/v2/install | bash
   ```

2. Generate a password into a file that only `qika` can read. The command prints nothing:

   ```sh
   install -d -m 700 ~/.config/opencode-web
   (umask 077; printf 'OPENCODE_PASSWORD=%s\n' "$(openssl rand -hex 24)" > ~/.config/opencode-web/env)
   ```

3. Create the unit file `~/.config/systemd/user/opencode-web.service`. It runs `opencode serve --hostname 172.19.0.1 --port 9140` from `~/code`, with `EnvironmentFile=%h/.config/opencode-web/env`.
4. Start it with `systemctl --user enable --now opencode-web`.
5. Sign in. The OpenCode page shows **Connect to a server**:
   1. Choose **Use password**.
   2. Server address: `https://opencode.itsqika.com`.
   3. Password: the value in `~/.config/opencode-web/env`. Read it with `grep OPENCODE_PASSWORD ~/.config/opencode-web/env` in a Deck terminal.

   OpenCode's client sends its API calls, including the event stream `/api/event`, with these Basic credentials and without cookies. Authelia would redirect such calls, and the UI would show "Can't reach this server". So on `opencode.itsqika.com`, requests that carry `Authorization: Basic` skip Authelia instead:
   - Caddy checks the password against `OPENCODE_BASIC_HASH` in `~/infra/proxy/.env`, a bcrypt hash encoded in base64.
   - OpenCode then checks the password again.

   To change the password, follow these steps in order:
   1. Write the new password to the env file.
   2. Hash it with `caddy hash-password --algorithm bcrypt --bcrypt-cost 6` and encode the hash in base64. Cost 6 is enough for a random password; the default cost of about 1 s per check makes OpenCode's client time out.
   3. Put the result in `OPENCODE_BASIC_HASH` in `~/infra/proxy/.env`.
   4. Restart `opencode-web`.
   5. Run `docker compose up -d` in `~/infra/proxy`.

   The page's hint, `opencode service get password`, is for OpenCode's own background service. That service is not used here. The API alone takes basic auth with user `opencode`.

6. Connect your AI subscriptions inside OpenCode, with `/connect` or the provider settings. OpenCode keeps those credentials under `~/.local/share/opencode` on the server.

## Checks

- **Authelia in front.** From outside, without an Authelia cookie, `curl -sI https://<app>.itsqika.com/` answers `302` to `auth.itsqika.com`.
- **Framing.** Open the app from the dock. It must not be a blank page.
- **A blank window.** Use **Open in a new tab** in the window's toolbar to see what the app says. This is usually the app's sign-in page, or Authelia after its session ended.

## Turning an app off

1. Empty the app's variable in Deck's `.env` and recreate the container.
2. Stop the service:
   - VS Code: `systemctl --user disable --now vscode-web`.
   - OpenCode: `systemctl --user disable --now opencode-web`.
   - Hermes: set `webapp.enabled: false`, then run `hermes gateway restart`.
