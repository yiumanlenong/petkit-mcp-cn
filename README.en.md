# petkit-mcp-cn

> Language: [中文](README.md) | **English**

> **Fork notice:** Independently maintained fork of [`dirkjanfaber/mcp-server-petkit`](https://github.com/dirkjanfaber/mcp-server-petkit), published as `petkit-mcp-cn`. It adds mainland-China device support (D4sh/D4H dual-hopper feeders), BLE water fountains (CTW2/CTW3 etc.) and litter boxes. The upstream [PR #1](https://github.com/dirkjanfaber/mcp-server-petkit/pull/1) has been open since 2026-10-23, so this fork makes the fixes usable without waiting for it.

[![CI](https://github.com/yiumanlenong/petkit-mcp-cn/actions/workflows/ci.yml/badge.svg)](https://github.com/yiumanlenong/petkit-mcp-cn/actions/workflows/ci.yml)

MCP (Model Context Protocol) server for the [PetKit](https://www.petkit.com) cloud API. Exposes status and control for the **D4-family feeders** (`D4`, `D4H`, `D4S`, `D4SH` - Fresh Element Solo and its siblings) and read-only status for the **BLE water fountains** (`W4`, `W5`, `CTW2`, `CTW3`) as MCP tools.

> **Disclaimer:** This project is not affiliated with, endorsed by, or in any way associated with PetKit. It is an independent, community-developed integration created by a happy user of their hardware and software. PetKit and Fresh Element Solo are trademarks of their respective owner. Use of this package is at your own risk. The underlying API is unofficial and reverse-engineered by the community - it may change or break without notice.

## Tools

| Tool | Description |
|---|---|
| `list_feeders` | List all Fresh Element Solo feeders and their live state (food/battery/desiccant status, lock/light/sound settings, today's feed totals) |
| `feed_now` | Dispense food immediately |
| `update_feeder_setting` | Change a numeric setting (child lock, indicator light, dispense tone, shortage alarm, ...) |
| `skip_scheduled_feed` | Skip one of today's scheduled meals (`d4/removeDailyFeed`), leaving the recurring plan untouched |
| `restore_scheduled_feed` | Undo a skip for today (`d4/restoreDailyFeed`) |
| `list_litter_boxes` | List litter boxes with warnings, sand level and waste bag usage (read-only) |
| `list_water_fountains` | List BLE water fountains with power/battery/filter/warning state and today's pump run time (read-only) |

### Device model mapping

How the `type` values map to retail models. Codes follow the reference client's [Supported Devices wiki](https://github.com/Jezza34000/homeassistant_petkit/wiki/Supported-Devices); devices verified on real hardware are called out.

**Feeders (D4 family)**

| type | Product | Hoppers | Camera |
|---|---|---|---|
| `D4` | Fresh Element Solo (base model) | single | no |
| `D4H` | YumShare Solo (cloud device name `Feeder SOLO camera`) | single | yes |
| `D4S` | Fresh Element Gemini (base dual-hopper) | dual | no |
| `D4SH` | YumShare Dual-hopper 2 camera | dual | yes |

`H` marks the camera variant and `S` the dual-hopper (Gemini) family. `D4H` and `D4SH` were verified on real devices; `D4` and `D4S` are inferred from the naming convention, cloud API grouping and the reference client's product list, so check PetKit's official names. The two families use different dispense units, see below.

**Water fountains (BLE)**

| type | Product | Notes |
|---|---|---|
| `CTW3` | Eversweet Max | Verified on real hardware (cloud name `Fountain MAX`); Max 2 / Max 2 UVC share this code family |
| `W5` | Eversweet family: Solo 2, 3 Pro, 3 Pro UVC, 5 Mini | One code covers several products, not verified here |
| `W4` | No reliable product name found | Not listed by the reference client or the wiki; only known to report a string firmware field |
| `CTW2` | No reliable product name found | Not listed by the reference client or the wiki |
| `W7H` | Eversweet ULTRA AI (Wi-Fi) | Not implemented here; cloud control goes through `w7h/controlDevice` |

**Litter boxes**

| type | Product | Notes |
|---|---|---|
| `T3` | PuraX | Reference client wiki |
| `T4` | PuraMax / PuraMax 2 | Reference client wiki |
| `T5` | Purobot Max Pro / Max Pro 2 | Reference client wiki |
| `T6` | Purobot Ultra | Verified on real hardware (cloud name `Smart litter box ULTRA`) |
| `T7` | Purobot Crystal Duo | Reference client wiki |

### Feed amounts

`feed_now` takes **portions** - one portion is what the app calls 一份. The raw amount the
cloud expects per portion differs by model, so it is never exposed:

| Feeder | Raw amount per portion | Portions per call |
|---|---|---|
| `D4` / `D4H` | 10 (cloud accepts 10/20/30/40/50) | 1-5 |
| `D4S` / `D4SH` | 1 (cloud accepts 1-10) | 1-10 |

Verified live on 2026-10-23: sending 10 raw units to a D4SH dispenses **ten** portions, not
one - the two families do not share a unit, and an earlier version of this server got that
wrong.

Dual hopper feeders (`D4S`, `D4SH`) split a meal over two hoppers, so `feed_now` also needs
a `hopper` of `1` or `2` and always sends `amount1`/`amount2` (the unused hopper at 0). An
`amount`-only request is accepted by the cloud but dispenses nothing. Their plan totals are
reported per hopper summed, the food level as the emptier hopper, and dual hopper meals as
the total of both hoppers.

### Feed totals are per device, not per cat

`list_feeders` also returns `feedPlanToday`: today's scheduled meals from the feeder's weekly plan (`d4/device_detail`'s `multiFeedItem`), each with its readable `time`, the `feedTime` (seconds since midnight) that `skip_scheduled_feed` takes, the portion `amount` in `feed_now`'s units, and the meal `name`.

`list_feeders`' `fedToday`/`fedTodayScheduled`/`fedTodayExtra`/`fedTodayPlanned`/`dispensesToday`/`feedTimesToday` fields reflect what each *physical feeder* dispensed - PetKit has no way to attribute a dispense to a specific cat. If your cats share or steal from each other's bowls, these numbers won't tell you what any one cat actually ate.

### Common setting keys

| Key | Meaning |
|---|---|
| `manualLock` | Child lock (0/1) |
| `lightMode` | Indicator light |
| `feedSound` | Dispense tone (0/1) |
| `foodWarn` | Shortage alarm (0/1) |

Other numeric keys the device reports via `list_feeders` may also work but are unconfirmed.

### Device faults

A fault shows up as `error` and a `faults` code list on the feeder (`null` / `[]` when
healthy). PetKit only sends these four flat `state` fields while something is wrong:

| Field | Example |
|---|---|
| `errorCode` | `blk_d` |
| `errorMsg` | `Food has piled up at the dispenser chute. Please clean it.` |
| `errorLevel` | `2` |
| `errorDetail` | longer advice (e.g. feed more meals with less food) |

A jammed feeder still *accepts* `feed_now` - it just piles the food up at the chute - so
`feed_now` reads the device state first and refuses with the device's own message while a
fault is reported. The pre-check is best effort: if that read fails, the dispense is not
blocked by it.

Litter boxes and fountains use different fields - booleans (`boxFull`, `sandLack`,
`filterWarning`, `lackWarning`, ...) instead of an error envelope, and no message text. See
[docs/device-faults.md](docs/device-faults.md) for the full list of what each family reports
and what is deliberately left unmapped.

## Water fountains

`list_water_fountains` covers the **BLE** fountains (`W4`, `W5`, `CTW2`, `CTW3`) from
`<type>/deviceData`: power/run/suspend state, battery, filter life and the filter / low
water / breakdown / low battery warnings, today's pump run time in minutes, do-not-disturb
and lamp ring settings.

It is **read-only on purpose**: PetKit only accepts fountain commands over the BLE relay
(`ble/connect` + `ble/controlDevice` with hex frames), which needs a BLE client in range of
the fountain - a server-side MCP client cannot do that. W7H is Wi-Fi and could be
controlled from the cloud, but it is not implemented. See
[docs/water-fountain-api.md](docs/water-fountain-api.md) for the endpoint analysis, the
live payload and the caveats (`-1` sentinels, filter percentage semantics, shared devices
appearing in several groups).

## Configuration

Set the following environment variables before starting the server:

```bash
export PETKIT_EMAIL="your@email.com"
export PETKIT_PASSWORD="yourpassword"
export PETKIT_REGION="China"   # must match the name the regionservers API returns;
                               # the server sends an en-US Accept-Language header, so the list
                               # comes back in English - "China", not "中国"
export PETKIT_TIMEZONE="Asia/Shanghai"   # optional, defaults to the host's own timezone
export PETKIT_SESSION_FILE="$HOME/.petkit-mcp-cn/session.json"   # optional, login session cache
```

**Note:** PetKit account passwords are capped at 6-14 characters. A longer password
fails login with a generic "incorrect username or password" error indistinguishable
from an actually-wrong one - if login fails unexpectedly, check that first.

**Note:** Mainland-China accounts sign in with their **phone number**, not an email -
put the registered phone number in `PETKIT_EMAIL`. Signing in with an email fails
with error 125 ("phone number is not registered").

**Session cache:** the login session lasts ~36 hours and is cached at
`~/.petkit-mcp-cn/session.json` (owner-only; `PETKIT_SESSION_FILE` overrides the
path, empty string disables it). A later run reuses it instead of logging in again.
A fresh login signs the mobile app out (one session per account), a reused session
does not; when the cached session expires, or the phone app signs in first and
invalidates it, the next call re-logs in once (signing the app out that one time)
and re-caches.

**Recommended: give the server its own account.** The session cache only reduces
sign-outs, it cannot fix them: one PetKit account allows one session, so sharing
your main account between the phone app and this server means they keep signing
each other out (verified live: signing in on the app invalidates the cached
session immediately). Instead, register a second PetKit account for the server:

1. Register a second account with another phone number (mainland-China accounts
   register and sign in by phone number).
2. From your main account in the app, share the devices with it: open PetKit,
   tap + at the top right, pick the device to share, then Settings → Share.
3. Point the server at the second account (its phone number in `PETKIT_EMAIL`).

The two accounts are independent sessions that never disturb each other, so the
app stays signed in. Shared devices show up in the second account's family
groups and the server de-duplicates them when listing. What the second account
can see or do (including remote feeding or changing plans) depends on the
permissions granted when sharing, and the owner can revoke sharing at any time.

## Usage with Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "petkit": {
      "command": "npx",
      "args": ["petkit-mcp-cn"],
      "env": {
        "PETKIT_EMAIL": "your@email.com",
        "PETKIT_PASSWORD": "yourpassword",
        "PETKIT_REGION": "中国"
      }
    }
  }
}
```

## Remote use: claude.ai connector (HTTP + OAuth)

To use the server from claude.ai and the Claude mobile apps, run it in HTTP mode on an
always-on machine and add it as a custom connector. claude.ai connects from the
internet, so the server needs a public `https://` URL. A Cloudflare Tunnel or
Tailscale Funnel gives you one without opening ports on your router (see below).

HTTP mode is single-user: when you connect Claude, the server shows a page asking for
your **owner passphrase**. Anyone who knows it can authorize a client, and anyone with
a token can dispense food or change the feeding plan - pick a strong one.

```bash
npx petkit-mcp-cn --http   # or MCP_TRANSPORT=http
```

| Variable | Default | |
|----------|---------|-|
| `MCP_PUBLIC_URL` | (required) | The `https://` URL claude.ai reaches the server on |
| `MCP_OWNER_PASSWORD` | (required) | Passphrase for authorizing Claude, at least 12 characters |
| `MCP_HOST` | `127.0.0.1` | Interface to listen on; the Docker image sets `0.0.0.0` |
| `MCP_PORT` | `3000` | |
| `MCP_STATE_FILE` | `~/.petkit-mcp-cn/oauth-state.json` | Registered clients and refresh-token hashes, so Claude stays connected across restarts |

plus the `PETKIT_*` variables from [Configuration](#configuration).

### Docker (e.g. on a Raspberry Pi)

Each release publishes `ghcr.io/yiumanlenong/petkit-mcp-cn` for amd64, arm64 and
arm/v7 (32-bit Raspberry Pi OS), tagged with the version and `latest`. Put the PetKit and `MCP_*` settings in a `.env`
next to the compose file (`chmod 600 .env`), and give the server a public URL with one
of the two options below.

Private overlay networks such as ZeroTier or plain Tailscale aren't enough on their
own: claude.ai connects from Anthropic's servers, not from your devices.

#### Option 1: Cloudflare Tunnel (needs a domain on Cloudflare)

With a Cloudflare Tunnel alongside the server, no port needs publishing: in the
Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels**, create a Cloudflared
tunnel, and point its public hostname at `http://petkit-mcp:3000` (service type HTTP).
Put the tunnel's token in `.env` as `TUNNEL_TOKEN`:

```yaml
# docker-compose.yml
services:
  petkit-mcp:
    image: ghcr.io/yiumanlenong/petkit-mcp-cn:latest   # or pin a version, e.g. :0.1.0
    restart: unless-stopped
    env_file: .env   # PETKIT_*, MCP_PUBLIC_URL, MCP_OWNER_PASSWORD
    volumes:
      - petkit-data:/data
  cloudflared:
    image: cloudflare/cloudflared:latest
    command: tunnel run
    restart: unless-stopped
    environment:
      TUNNEL_TOKEN: ${TUNNEL_TOKEN}
volumes:
  petkit-data:
```

Don't put Cloudflare Access in front of the hostname: claude.ai can't get past its
login page, and the owner passphrase already guards the server.

#### Option 2: Tailscale Funnel (no domain needed)

Tailscale Funnel gives the Pi a public `https://<machine>.<tailnet>.ts.net` URL. It runs
fine next to ZeroTier or other VPNs.

1. Install Tailscale on the Pi and log in:
   `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up`
2. In the Tailscale admin console, enable **MagicDNS** and **HTTPS Certificates**
   (under DNS) and allow Funnel for the machine. `tailscale funnel` offers a link
   to switch it on when it isn't allowed yet.
3. Publish the server's port on loopback only, so Funnel is the only way in:

   ```yaml
   # docker-compose.yml
   services:
     petkit-mcp:
       image: ghcr.io/yiumanlenong/petkit-mcp-cn:latest
       restart: unless-stopped
       env_file: .env   # PETKIT_*, MCP_PUBLIC_URL, MCP_OWNER_PASSWORD
       ports:
         - "127.0.0.1:3000:3000"
       volumes:
         - petkit-data:/data
   volumes:
     petkit-data:
   ```

4. Start the funnel. The setting persists across reboots:
   `sudo tailscale funnel --bg 3000`. `tailscale funnel status` shows the public URL.
   Put it in `.env` as `MCP_PUBLIC_URL`, then run `docker compose up -d`.

The URL contains the machine name, so rename the machine first if you want a nicer one.
Changing the URL later means updating `MCP_PUBLIC_URL` and reconnecting Claude.

#### Either way

Check the public URL before connecting Claude:

```bash
curl https://<your public host>/.well-known/oauth-authorization-server
```

It should return JSON whose `issuer` matches `MCP_PUBLIC_URL`. A freshly enabled
Funnel can take a minute to start answering.

Update with `docker compose pull && docker compose up -d`. To build the image yourself
instead, replace `image:` with `build: https://github.com/yiumanlenong/petkit-mcp-cn.git`.

The server trusts one proxy hop (`X-Forwarded-For` from the tunnel in front of it) for
rate limiting. Don't also publish its port directly to the internet.

### Connecting Claude

In claude.ai: **Settings → Connectors → Add custom connector**, with URL
`https://<your public host>/mcp`. Claude registers itself, opens the passphrase page,
and once you allow it, the tools show up in claude.ai and the mobile apps.

**PetKit allows one session per account.** The server's login signs the PetKit app
out (and vice versa). The session cache (see Configuration) means the server
re-logs in only when its cached session expires or the app signs in first, but
it cannot remove the conflict entirely - the lasting fix is to give the server
its own second account and share the devices with it (see Configuration).
Running the stdio server, Node-RED's PetKit nodes, or a second HTTP instance on
the same account makes them take turns signing each other out.

## References

- Actively maintained reference client (Python) - https://github.com/Jezza34000/py-petkit-api - source of the confirmed-working client fingerprint and current endpoint constants
- Sibling Node-RED package with fuller protocol notes - [`node-red-contrib-petkit`](https://github.com/dirkjanfaber/node-red-contrib-petkit)'s `CLAUDE.md`
