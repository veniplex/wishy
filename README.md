<div align="center">

<img src="docs/logo.svg" alt="" width="88" height="88">

# Wishy

**Wish lists, gift ideas and shared gift planning – self-hosted.**

[![CI](https://github.com/veniplex/wishy/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/veniplex/wishy/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/veniplex/wishy?color=c4381f)](https://github.com/veniplex/wishy/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0-c4381f)](LICENSE)
[![Image](https://img.shields.io/badge/image-ghcr.io%2Fveniplex%2Fwishy-c4381f?logo=docker&logoColor=white)](https://github.com/veniplex/wishy/pkgs/container/wishy)

[Quick start](#quick-start) · [Features](#features) · [Configuration](#configuration) · [Operations guide](docs/operations.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard.png" alt="The Wishy home page with upcoming occasions" width="880">
</picture>

</div>

Plan gifts around the people you give them to: collect ideas, keep track of birthdays and occasions, share the cost and
stay within budget. Share your own wish lists with anyone, and never see what has been reserved for you. Everything runs
in one container with one SQLite file. The interface is available in English and German.

## Features

- 🎁 **Wish lists:** as many as you like, shared by link (no account needed) or with other users. Guests reserve items
  (and can manage them later with a personal link, also on other devices); the owner never finds out which.
- 🧑‍🤝‍🧑 **Person-centred planning:** each person has a birthday, ideas and gifts, grouped by occasion. Occasions apply to
  everyone or to selected people, and you can leave individuals out.
- 📅 **Calendar:** month grid and list, recurring occasions and birthdays, your own occasion types.
- 🏠 **Spaces:** plan together with invite links and permissions per member. What you plan *for* a member stays hidden from that member (ideas, gifts, notes, budgets, pictures, audit entries); invite someone *as* the person you already planned for, or assign them later, and Wishy warns you until every member is assigned to a person.
- 💶 **Budgets and cost sharing:** gift status, payments, who owes what, spending overview.
- 🔗 **Link import:** title, image and price from product pages, with headless Chromium when needed.
- 📱 **Works offline:** install it as an app (PWA, needs HTTPS). Your data is available without a connection; changes are
  kept on the device and synchronised as soon as the server is reachable again.
- 🔐 **Accounts:** email and password, 2FA (TOTP), passkeys (sign in without a password), Google sign-in; open, invite-only or closed registration.
- 🛠️ **Administration:** users, audit log, REST API with API keys, optional AI features (Anthropic, OpenAI, Google), always marked in the app; link import works with the built-in page parser or with AI (admin default, choosable per import).
- 🔄 **Operations:** encrypted backups, signed updates of the app or the whole image, automatic rollback.

## Screenshots

| Planning for a person | Planning an occasion |
| --- | --- |
| <img src="docs/screenshots/person.png" alt="Person page with gifts and ideas by occasion"> | <img src="docs/screenshots/occasion.png" alt="Occasion page grouped by person"> |
| **Calendar** | **Wish list** |
| <img src="docs/screenshots/calendar.png" alt="Calendar month view"> | <img src="docs/screenshots/wishlist.png" alt="A wish list"> |

<div align="center"><img src="docs/screenshots/mobile.png" alt="Wishy on a phone" width="260"></div>

## Quick start

You need Docker with the Compose plugin.

**1.** Save this as `docker-compose.yml` (the same as [the file in the repository](docker-compose.yml)). It works as it is;
every available setting is listed as a comment:

```yaml
# Wishy. All settings are optional: remove the "# " in front of a variable to set it. The value shown is the default or an example.
# Google, AI, base URL, proxy and backup passphrase can also be set in the app (Admin); a variable set here wins.
services:
  wishy:
    image: ${WISHY_IMAGE:-ghcr.io/veniplex/wishy:latest}
    # build: .                                      # build from a checkout of the repository instead
    container_name: wishy
    restart: unless-stopped
    stop_grace_period: 30s
    ports:
      - "3000:3000"                                 # host:container
    volumes:
      - wishy-data:/data                            # database, images, keys, backups; Docker creates the volume by itself
      # Alternative, a folder next to this file. Create it first: mkdir data && sudo chown 1000:1000 data
      # - ./data:/data
      # Docker API, only for updating the WHOLE image from within the app, option A (see the end of this file):
      # - /var/run/docker.sock:/var/run/docker.sock
    # group_add: ["999"]                            # option A: GID of the socket on the host (stat -c %g /var/run/docker.sock)
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    # read_only: true                               # stricter, then also:
    # tmpfs: [/tmp]

    environment:
      # --- General -----------------------------------------------------------------------------------------
      TZ: Europe/Berlin                             # time zone (backup schedule, "today"); without it: UTC
      # BASE_URL: https://wishy.example.com         # public address for links, invitations and Google sign-in; default: from the request
      # TRUST_PROXY: "1"                            # behind a reverse proxy: number of proxies in front of the container, "true" or subnets
      # ALLOWED_ORIGINS: https://wishy.example.com  # further addresses the app is opened under (comma separated)
      # PORT: "3000"                                # port inside the container (then change "ports" as well)
      # HOST: 0.0.0.0                               # bind address inside the container
      # APP_PORT: "3001"                            # internal port between launcher and app; default: PORT + 1
      # DATA_DIR: /data                             # data folder inside the container (then change "volumes" as well)

      # --- Google sign-in ----------------------------------------------------------------------------------
      # GOOGLE_CLIENT_ID: ""                        # both are needed; redirect URI: <BASE_URL>/api/auth/google/callback
      # GOOGLE_CLIENT_SECRET: ""

      # --- AI features (switched on in Admin) --------------------------------------------------------------
      # AI_PROVIDER: anthropic                      # anthropic | openai | google | openai_compatible
      # AI_API_KEY: ""
      # AI_MODEL: ""                                # empty: default model (Anthropic only), otherwise required
      # AI_BASE_URL: http://ollama:11434/v1         # only for openai_compatible (Ollama, LM Studio, Mistral ...)

      # --- Link import -------------------------------------------------------------------------------------
      # PREVIEW_BROWSER: "off"                      # never start headless Chromium (plain fetch only)
      # PREVIEW_BROWSER_NO_SANDBOX: "1"             # already set in the image (a container has no user namespaces)
      # CHROME_PATH: /usr/bin/chromium              # already set in the image

      # --- Backups -----------------------------------------------------------------------------------------
      # BACKUP_PASSPHRASE: ""                       # overrides the one in Admin; encrypted backups cannot be restored without it

      # --- Updates -----------------------------------------------------------------------------------------
      # UPDATE_REPO: veniplex/wishy                 # source of updates (forks)
      # UPDATE_TOKEN: ""                            # GitHub token, only against the rate limit or for a private fork
      # UPDATE_PUBLIC_KEY: ""                       # Base64 public key, only for forks that sign their own releases
      # UPDATE_API_BASE: https://api.github.com     # other GitHub API (GitHub Enterprise)
      # UPDATE_ALLOWED_HOSTS: ""                    # further download hosts (comma separated)
      # WISHY_IMAGE_UPDATES: "off"                  # never update the image, even if the Docker API is reachable
      # DOCKER_HOST: tcp://docker-proxy:2375        # option B, or unix:///path; default: /var/run/docker.sock if mounted
      # DOCKER_REGISTRY_AUTH: ""                    # X-Registry-Auth header for a private registry
      # WISHY_CONTAINER_ID: wishy                   # own container, only if it is not detected automatically
      # WISHY_HEALTH_TIMEOUT_MS: "90000"            # a new version must be healthy within this time
      # WISHY_SWAP_TIMEOUT_MS: "150000"             # image update: limit for replacing the container; default: health timeout + 60 s
      # WISHY_PROVEN_MS: "600000"                   # a new version counts as stable after this time
      # WISHY_MAX_ARTIFACT_MB: "512"                # largest accepted app update

      # --- Special cases -----------------------------------------------------------------------------------
      # WISHY_MAX_CONNECTIONS: "2000"               # limit of open connections
      # WISHY_ALLOW_NEW_SECRET_KEY: "1"             # ONE start after losing secret.key: makes a new one, 2FA and stored secrets are lost

# ---- Updates and the Docker API ---------------------------------------------------------------------------
# Not needed for app updates: they work out of the box and replace the app and its npm packages.
# Only an update of the whole image (Node, Alpine, Chromium, launcher) from within the app needs the Docker API. Without it:
# "docker compose pull && docker compose up -d". Access to the Docker API is roughly root on the host, so it is off by default.
#   Option A (simple, full access): remove the "# " before the docker.sock volume and "group_add" above.
#   Option B (recommended, only the needed calls): socket proxy on an internal network. Remove the "# " before DOCKER_HOST above and
#   the "#" from the lines below, and add to the wishy service:
#     networks: [default, docker-api]
#     depends_on: [docker-proxy]
#
#  docker-proxy:
#    image: wollomatic/socket-proxy:1.14.0
#    restart: unless-stopped
#    read_only: true
#    cap_drop: [ALL]
#    security_opt: [no-new-privileges:true]
#    user: "65534:999"                              # 999 = GID of the socket on the host
#    volumes:
#      - /var/run/docker.sock:/var/run/docker.sock:ro
#    networks: [docker-api]
#    command:
#      - -loglevel=info
#      - -listenip=0.0.0.0
#      - -allowGET=^/(v1\.4[1-5]/)?version$|^/v1\.4[1-5]/(containers/[a-zA-Z0-9_.-]+/json|images/[a-zA-Z0-9_.:/@-]+/json)$
#      - -allowPOST=^/v1\.4[1-5]/(containers/create|containers/[a-zA-Z0-9_.-]+/(start|stop|rename)|images/create|networks/[a-zA-Z0-9_.-]+/connect)
#      - -allowDELETE=^/v1\.4[1-5]/(containers/[a-zA-Z0-9_.-]+|images/[a-zA-Z0-9_.:@-]+)
#      - -allowHEAD=^/_ping$

volumes:
  wishy-data:
    name: wishy-data                                # survives "docker compose down"; "down -v" DELETES it with all data

#networks:
#  docker-api:
#    internal: true                                 # no internet, only Wishy <-> proxy
```

**2.** Start it and open <http://localhost:3000> to create the administrator account:

```bash
docker compose up -d
```

That is all. Docker creates the volume `wishy-data` for the database, images, keys and backups; it survives updates and
`docker compose down` (but not `down -v`).

<details>
<summary><b>Back up the data, or use a folder instead of a volume</b></summary>

*Admin › Backups* creates scheduled backups, optionally encrypted, and lets you download them. To copy files out of the volume:

```bash
docker compose cp wishy:/data/backups ./wishy-backups
docker compose cp wishy:/data/secret.key ./secret.key     # keep it safe, see "Security"
```

To keep the data in a folder next to the Compose file, create it for the container's user (UID 1000) and swap the two lines
under `volumes:` in the service:

```bash
mkdir data && sudo chown 1000:1000 data
```

</details>

<details>
<summary><b>Pin a version</b></summary>

Replace `latest` with a version, for example `ghcr.io/veniplex/wishy:1.0.0`. With a fixed tag you have to raise the tag
yourself after an in-app image update; with `latest`, `docker compose up -d` stays up to date.

</details>

<details>
<summary><b>Update</b></summary>

*Admin › Updates* shows and installs new versions (signed, with a backup and rollback). Or manually:

```bash
docker compose pull && docker compose up -d
```

These updates replace the app and its npm packages and need no access to Docker. Updating the whole image (Node, Alpine,
Chromium) from within the app needs the Docker API: mount `docker.sock` (option A) or use the socket proxy (option B), both
prepared in the Compose file. This access is roughly root on the host, so it is off by default; please read
[the notes](docs/operations.md#32-image-updates-whole-container) first.

</details>

<details>
<summary><b>Reverse proxy and HTTPS</b></summary>

On the internet, only run Wishy behind HTTPS (session cookies, passkeys, Google sign-in). Set `BASE_URL` and
`TRUST_PROXY` (number of proxy hops in front of the container). Details: [docs/operations.md](docs/operations.md#2-docker).
Passkeys only work on `https://` (or `http://localhost`) and are bound to the host name of `BASE_URL`: if the host name changes, existing passkeys
stop working (sign in with password and set them up again).

If the proxy has its own sign-in (Pangolin, Authelia, …), let `/w/*`, `/api/shared/*`, `/api/images/*`, `/api/v1/*`,
`/api/auth/google/callback`, `/healthz` and `/assets/*` through without it (listed in Admin › General): public wish list links
then work for people without an account, including reserving.

</details>

<details>
<summary><b>Google sign-in (optional)</b></summary>

In the Google Cloud Console, create an OAuth client ID (type "Web application"), add `<BASE_URL>/api/auth/google/callback`
as the redirect URI, and set the client ID and secret in *Admin › Sign-in* (or via
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`).

</details>

## Configuration

All environment variables are listed with their defaults in the [Compose file](#quick-start). The ones you are most likely
to need:

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | from the request | Public address (links, Google redirect), e.g. `https://wishy.example.com` |
| `TRUST_PROXY` | – | Behind a reverse proxy: number of hops, `true` or subnets |
| `TZ` | UTC | Time zone (backup schedule, "today") |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | – | Google sign-in |
| `AI_PROVIDER` / `AI_API_KEY` / `AI_MODEL` / `AI_BASE_URL` | – | AI features |
| `BACKUP_PASSPHRASE` | – | Overrides the passphrase set in *Admin › Backups* |
| `DOCKER_HOST` | – | Docker API for image updates (see [Security](#security)) |

Without Docker (`npm start`), `HOST` defaults to `127.0.0.1` and `DATA_DIR` to `./data`. More about updates, proxies and
backups: [docs/operations.md](docs/operations.md).

## Security

> **Found a vulnerability?** Please report it privately via
> [Report a vulnerability](https://github.com/veniplex/wishy/security/advisories/new), not as a public issue. Details:
> [SECURITY.md](SECURITY.md).

- **Back up `secret.key` (in `DATA_DIR`).** It seals 2FA secrets, passphrases and tokens. Unencrypted backups
  deliberately do not contain it; encrypted backups cannot be restored without the passphrase.
- **Docker access for image updates is powerful** (roughly root on the host). Without it, Wishy only updates the app and
  npm packages. If you grant it, use the restricted socket proxy from `docker-compose.yml` (option B), not the directly
  mounted socket. See [docs/operations.md](docs/operations.md#32-image-updates-whole-container).
- Only run behind HTTPS.
- **What is logged (for your privacy notice):** the audit log records activities of signed-in users and every wish reservation
  with the **IP address and browser/device string** of the request, never contents or secrets. Guests without an account get a pseudonymous guest ID per list (name they typed, hash of a key kept in their browser and personal link, never the key itself). IPs and devices are anonymised
  after 90 days by default (Admin › General › Retention); entries themselves are kept 365 days. Only admins can see them, and an admin
  does not see reservations on their own wishlists or plans made for them in a shared space (surprise) unless they reveal them deliberately, which is logged. Set `TRUST_PROXY`
  behind a reverse proxy so the real client IP is recorded. Details: [docs/operations.md](docs/operations.md#2-docker).

## Development

Requires Node.js 24 or newer (built-in SQLite, no native dependencies); the Docker image and CI use Node.js 26 (LTS), CI also tests on 24.

```bash
npm ci
npm run dev          # API on :3000, frontend with hot reload on http://localhost:5173
npm run typecheck
npm run build        # type check + frontend build into dist/
npm start            # production mode on http://localhost:3000
npm run test:smoke   # HTTP smoke tests (own servers, temporary data folders)
npm run test:e2e     # backup/update end-to-end (long-running, needs dist/)
```

Test descriptions: [scripts/tests/README.md](scripts/tests/README.md). Release process for maintainers:
[docs/RELEASING.md](docs/RELEASING.md). Changes: [CHANGELOG.md](CHANGELOG.md).

Layout: `server/` (Express API + SQLite), `src/` (React/Vite/Tailwind, `i18n/` translations), `launcher/` (process
supervision, updates), `scripts/` (release, tests).

## License

Copyright © 2026 veniplex

Wishy is free software under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). You may use, study,
change and share it. If you distribute it, or let others use a modified version over a network, you must offer them the
complete source code of that version under the same license. There is no warranty. This summary does not replace the license.

Third-party packages keep their own licenses.
