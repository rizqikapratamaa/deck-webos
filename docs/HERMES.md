# Hermes window

Deck can show Hermes Agent's Webapp in a window. The Webapp runs on the server as part of the `hermes-gateway` user service. Caddy serves it at its own origin behind Authelia. Deck only frames that origin; it never proxies or calls it. Design and trade-offs: [ADR-0023](adr/0023-hermes-window.md).

**Hermes acts on the host as `qika`, which is root-equivalent.** Inside Deck it is guarded by Authelia two-factor and Hermes's own password, not by Deck's password, sudo mode, idle lock or audit log.

## Setup

Run these as `qika` on the server.

1. Turn on the Webapp. Bind it to the host side of the Docker network `web` (`docker network inspect web -f '{{(index .IPAM.Config 0).Gateway}}'`). Add this to `~/.hermes/config.yaml`:

   ```yaml
   webapp:
     enabled: true
     host: 172.19.0.1
     port: 9120
     public_url: https://hermes.itsqika.com
   ```

2. Build the bundle:

   ```sh
   hermes webapp --build-only
   ```

3. Set the Webapp sign-in. You type the password; it is stored as a hash in `config.yaml`:

   ```sh
   hermes dashboard password
   ```

4. Restart the gateway. This briefly interrupts Hermes's messaging platforms:

   ```sh
   hermes gateway restart
   ```

   Check it: `hermes webapp --status`, and `curl -sI http://172.19.0.1:9120/` should answer.

   The host firewall must let Caddy's network reach that port (UFW blocks it by default; port 22 for Deck is already open):

   ```sh
   sudo ufw allow from 172.19.0.0/16 to 172.19.0.1 port 9120 proto tcp comment 'Hermes Webapp via Caddy'
   ```

   Check it: `docker exec caddy nc -zv 172.19.0.1 9120` reports `open`.

5. Proxy and two-factor (homeserver-infra repository):
   - `proxy/Caddyfile` has the `hermes.itsqika.com` block. It runs `forward_auth` to Authelia, `reverse_proxy 172.19.0.1:9120`, and adds `frame-ancestors 'self' https://deck.itsqika.com`.
   - Authelia has a `two_factor` rule for `hermes.itsqika.com`.

6. DNS: in Cloudflare, add a proxied record for `hermes` (a CNAME to `itsqika.com`, like the other subdomains). The origin certificate covers `*.itsqika.com`.

7. Deck: add `HERMES_URL=https://hermes.itsqika.com` to `~/infra/stacks/deck/.env`, then recreate the container:

   ```sh
   cd ~/infra/stacks/deck && docker compose up -d --force-recreate
   ```

   The dock now shows **Hermes**.

## Checks

- `curl -sI https://hermes.itsqika.com/` from outside, without an Authelia cookie, answers `302` to `auth.itsqika.com`.
- Hermes from the dock shows the Webapp. Sign in with the Hermes password once per browser.
- If a Hermes page stays blank inside Deck, use **Open in a new tab** in the window's toolbar. Hermes's one-use sign-in pages refuse every frame.

## Turning it off

Empty `HERMES_URL` in Deck's `.env` and recreate the container. To stop serving the Webapp at all, set `webapp.enabled: false` and run `hermes gateway restart`.
