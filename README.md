# Cinema Showdown

**Real-time multiplayer movie knowledge game powered by authentic Letterboxd ratings.**

Create a private 6-character lobby, share an invite link, and race friends to name an actor's **Highest Rated** or **Lowest Rated** feature film on Letterboxd. Picks are validated live on the server without ever leaking ratings or cast lists—then revealed in a dramatic countdown alongside the **Best Possible Answer**.

---

## Overview & Features

- **Private Instant Lobbies (2–8 Players, No Accounts)** — Spin up a room with an unambiguous 6-character code (omits `0/O/1/I`) and copy a direct invite link (`?room=CODE`). No sign-up, passwords, or database required.
- **Two Real-Time Game Modes**
  - **Turn-Based (default):** Rotating starting player each round so everyone gets fair first-pick chances, server-enforced duplicate blocking so no two players can claim the same film, configurable turn timer (`15s`–`90s`), and automatic skip if a turn times out.
  - **Simultaneous:** Everyone races the clock at once with secret picks hidden from opponents until reveal; duplicate answers are allowed.
- **Inline Cast-Verification Retries (Option B)** — Submitting a film that does not credit the round's actor is rejected inline (`ACTOR_NOT_IN_MOVIE`) without consuming your turn or leaking the actor's filmography, allowing you to search and submit another movie before the timer expires.
- **Authentic Letterboxd Ratings & Dramatic Reveal** — After all turns finish, picks are unveiled in dramatic order with real Letterboxd scores (`0.5`–`5.0` scale), posters, genres, directors, runtime, Letterboxd links, and a **Best Possible Answer** spotlight (including all tied optimal films).
- **Tie-Aware Scoring + Optimal Bonus**
  - Standard competition ranking per round: **1st = 100 pts**, **2nd = 75 pts**, **3rd = 50 pts**, **4th+ valid pick = 25 pts**, **timed out / skipped = 0 pts**. Tied players share the exact same placement and base points (e.g., two players tied for 1st both earn `100` pts; next player places 3rd for `50` pts).
  - **+50 Optimal Bonus** awarded on top of placement points to anyone who names an actor's highest- or lowest-rated eligible film for the round.
- **Live Leaderboard, Winner's Podium & Resilient Sessions** — Live scores, round-win and optimal-hit counters, a final winner's podium with instant **Play Again**, automatic tab-refresh reconnection via tab-isolated `sessionStorage`, and automatic host migration after a 12-second disconnect grace period.

### Configurable Lobby Settings

| Setting | Options | Default |
| :--- | :--- | :--- |
| **Players** | 2–8 players | — |
| **Rounds** | 1–15 (presets: `3`, `5`, `7`, `10`) | `5` |
| **Turn / Round Timer** | `15s`–`90s` (presets: `15`, `20`, `30`, `45`, `60`) | `30s` |
| **Actor Difficulty** | `Easy`, `Medium`, `Hard`, `Mixed` | `Mixed` |
| **Game Mode** | `Turn-Based`, `Simultaneous` | `Turn-Based` |

---

## Movie Catalog & Attribution

Cinema Showdown ships with a pre-built, strictly audited dataset (`data/catalog.json`, ~8.91 MB) generated from authentic Letterboxd data—ratings are never fabricated or substituted. Documentaries, TV movies/miniseries, stand-up specials, concert films, and shorts are excluded to keep every prompt focused on narrative feature films.

### Verified Catalog Metrics (`data/catalog-stats.json`)

| Metric | Value |
| :--- | :--- |
| **Eligible Feature Films** | **12,601** |
| **Curated Actors** | **600** (**200 Easy** / **200 Medium** / **200 Hard**) |
| **Actor Filmography Depth** | 10–83 eligible films per actor (median **28**) |
| **Actor Rating Spread** | 0.94–3.27 stars per actor (median **2.03**) |
| **Verified Actor Portraits** | **600 / 600** (100% Wikimedia Commons verified) |
| **Decades Covered** | **12 decades** (`1910s` through `2020s`) |
| **Narrative Genres** | **17 genres** (`Action`, `Adventure`, `Animation`, `Comedy`, `Crime`, `Drama`, `Family`, `Fantasy`, `History`, `Horror`, `Music`, `Mystery`, `Romance`, `Science Fiction`, `Thriller`, `War`, `Western`) |
| **Letterboxd Rating Range** | **0.86** – **4.69** (out of 5.00) |

### Data Sources & Licenses

- **Ratings, Cast, Directors, Genres & Posters:** [`pkchwy/letterboxd-all-movie-data`](https://huggingface.co/datasets/pkchwy/letterboxd-all-movie-data) — **MIT License**
- **Popularity Ordering, Runtime & Feature-Length Metadata:** [`codealchemist01/letterboxd-movies`](https://huggingface.co/datasets/codealchemist01/letterboxd-movies) — **CC0-1.0 (Public Domain)**
- **Actor Portraits:** **Wikimedia Commons** (resolved via the English Wikipedia REST API summary endpoint)

### Rebuilding & Validating the Catalog (Optional)

`data/catalog.json` and `data/catalog-stats.json` are already committed to this repository, so you do **not** need Python to install or run the game. If you want to rebuild or audit the dataset yourself (requires Python 3.12+ standard library only—no `pip` packages):

```bash
# Rebuild data/catalog.json and data/catalog-stats.json (caches upstream files in scripts/data-pipeline/.cache/)
npm run data:build

# Run full schema, authenticity filter, optimal-bound, and portrait URL validation
python3 scripts/data-pipeline/validate_catalog.py
```

---

## Architecture & Project Layout

Cinema Showdown is a TypeScript monorepo using npm workspaces: an Express + Socket.IO authoritative game server, a React 18 + Vite 6 + Tailwind CSS v4 frontend, and a shared contracts package.

```text
cinema-showdown/
├── packages/
│   └── shared/                 # Strict TypeScript DTOs, constants, validators, Socket.IO event maps
├── apps/
│   ├── server/                 # Express + Socket.IO server, catalog search, lobby/turn engine, Vitest tests
│   └── web/                    # React + Vite + Tailwind CSS client (lobby, round play, reveal, podium)
├── scripts/
│   └── data-pipeline/          # Python 3.12 catalog builder & validator (`build_catalog.py`, `validate_catalog.py`)
├── data/
│   ├── catalog.json            # Pre-built production Letterboxd catalog (server-only at runtime)
│   └── catalog-stats.json      # Build audit metrics, distributions, and spot checks
├── Dockerfile                  # Multi-stage Node 22 Alpine production container
├── .env.example                # Documented environment variable overrides
└── package.json                # Root workspace scripts
```

### Server Endpoints

- `GET /api/health` — Returns `{ ok, service, catalog: { movies, actors } }` for container/cloud health checks.
- `GET /api/movies/search?q=<query>&limit=<n>` — Rating-free autocomplete movie search across the 12,601-film catalog (also available over Socket.IO via `catalog:search`).
- `/socket.io` — Real-time bidirectional lobby, gameplay, timer synchronization, and reveal events.
- Static SPA serving — When `apps/web/dist` exists (production build / Docker), Express serves the compiled frontend on the same port and falls back to `index.html` for client routes.

### Security Note: Zero Pre-Reveal Rating Leakage

Anti-cheat isolation is enforced structurally at the server serialization boundary (`packages/shared/src/catalog.ts` & `packages/shared/src/types.ts`):

1. `CatalogMovie` (which holds `rating` and `cast`) and `CatalogActor` (which holds `eligibleMovieIds`, `bestHighestMovieIds`, `bestLowestMovieIds`, `highestRating`, and `lowestRating`) **never leave the server process**.
2. During `lobby` and `round_active`, all HTTP/Socket autocomplete responses and room broadcasts are projected strictly through `toMovieSummary()` (`id`, `title`, `year`, `posterUrl`) and `toActorPublic()` (`id`, `name`, `photoUrl`, `difficulty`, `notableEra`, `filmCount`).
3. In **Simultaneous** mode, other players' locked-in picks are broadcast with `movie: null` until the round ends (players only receive confirmation of their own pick via `mySubmittedMovie`).
4. Full `MovieRevealed` objects (Letterboxd rating, genres, directors, runtime, Letterboxd URL) and optimal answers are serialized exclusively inside `RoundRevealPublic` once the server transitions the room into `round_reveal` or `game_over`.

---

## Local Installation & Running

### Prerequisites

- **Node.js 22+** (minimum supported engine: Node.js 20+; Docker image uses `node:22-alpine`)
- **npm 10+**
- **Python 3.12+** *(optional — only needed if running `npm run data:build` or `validate_catalog.py`)*

### Quick Start

```bash
# 1. Install all workspace dependencies
npm install

# 2. Start in development mode (auto-builds shared package, runs Vite on :5173 and server on :3001)
npm run dev
```

Open **`http://localhost:5173`** in your browser. Vite automatically proxies `/api` and `/socket.io` requests to the backend on `http://localhost:3001`.

### All Workspace Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Runs development mode: Vite web client on `:5173` + Express/Socket.IO server on `:3001` |
| `npm run build && npm start` | Builds all workspaces and serves the full app + WebSockets on a single port (`http://localhost:3001`) |
| `npm test` | Runs the server unit, anti-leak, scoring, and Socket.IO integration tests via Vitest |
| `npm run typecheck` | Builds `@cinema-showdown/shared` and runs strict TypeScript checking across server and web |
| `npm run data:build` | Rebuilds `data/catalog.json` and `data/catalog-stats.json` from upstream Letterboxd datasets |

See [`.env.example`](./.env.example) if you need to customize `PORT`, `CATALOG_PATH`, `CORS_ORIGIN`, or `VITE_SERVER_URL`.

### Local Multi-Device & Multi-Tab Testing

- **Play with friends on phones/tablets on the same Wi-Fi:**
  1. Start single-port production mode so every device reaches both the UI and Socket.IO on one address:
     ```bash
     npm run build && npm start
     ```
  2. Find your computer's local LAN IP address:
     - **macOS:** `ipconfig getifaddr en0`
     - **Linux:** `hostname -I | awk '{print $1}'`
     - **Windows (PowerShell):** `(Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias 'Wi-Fi*').IPAddress`
  3. Open **`http://<your-lan-ip>:3001`** on your machine, create a room, and share the `?room=CODE` invite link with friends on the same network (ensure your local firewall allows inbound TCP traffic on port `3001`).

- **Test multiplayer solo on one computer (multi-tab):**
  - Open 2–8 tabs pointed at `http://localhost:5173` (dev) or `http://localhost:3001` (prod). Active room sessions are stored in **tab-isolated `window.sessionStorage`**, so each tab joins as an independent player while still automatically reconnecting if you refresh that tab.

---

## Production Deployment Guide

Cinema Showdown is designed for effortless single-container cloud deployment: one Node.js process serves the compiled React SPA, REST endpoints, and Socket.IO WebSocket connections on a single port (`8080` in Docker, automatically honoring `PORT`).

> **Important architectural rule:** Active lobbies and round timers live in server memory for low-latency real-time sync. Always deploy as a **single instance (`max-instances=1`) with WebSockets enabled** so every player in a room connects to the same container.

### 1. Docker (Local or Any Container Host)

The repository includes a multi-stage [`Dockerfile`](./Dockerfile) (`node:22-alpine`, non-root `node` user, pre-bundled `data/catalog.json`, default `PORT=8080`):

```bash
# Build the production image
docker build -t cinema-showdown .

# Run on http://localhost:8080
docker run --rm -p 8080:8080 cinema-showdown
```

Verify the running container:

```bash
curl http://localhost:8080/api/health
```

### 2. Google Cloud Run (Free-Tier Friendly)

Google Cloud Run supports WebSockets natively, terminates HTTPS automatically, scales to zero when nobody is playing, and fits well inside the Cloud Run free tier for friend-group play.

```bash
gcloud run deploy cinema-showdown \
  --source . \
  --region us-central1 \
  --port 8080 \
  --memory 512Mi \
  --min-instances=0 \
  --max-instances=1 \
  --session-affinity \
  --allow-unauthenticated
```

**Why these flags matter:**
- **`--max-instances=1`**: Guarantees all players joining a 6-character room code hit the exact same container instance holding in-memory Socket.IO lobby state—no Redis adapter required—and prevents unexpected horizontal scaling charges.
- **`--session-affinity`**: Keeps Socket.IO HTTP long-polling handshakes pinned cleanly before upgrading to persistent WebSockets.
- **`--min-instances=0`**: Scales down to zero when idle so you stay comfortably within Cloud Run's always-free monthly quota.
- **`--allow-unauthenticated`**: Lets friends open your public HTTPS invite URL (`https://<service>.run.app/?room=CODE`) directly on their phones without a Google login.

### 3. Render, Fly.io, or Railway

All three platforms support single-container Docker deployments with native WebSockets and automatic TLS:

- **Render (Web Service):**
  1. Connect your GitHub repo and select **Docker** as the runtime (uses the root `Dockerfile`).
  2. Set the instance count to **1** (Free or Starter tier).
  3. Set the Health Check Path to `/api/health`. Render injects `PORT` automatically and proxies WebSockets out of the box.
- **Fly.io:**
  ```bash
  fly launch --dockerfile Dockerfile --internal-port 8080 --no-deploy
  fly scale count 1
  fly deploy
  ```
  Fly automatically exposes HTTPS + WebSockets on port `443` routed to internal port `8080`.
- **Railway:**
  1. Create a **New Project → Deploy from GitHub Repo** (Railway auto-detects `Dockerfile`).
  2. Keep **Replicas = 1**, set Healthcheck Path to `/api/health`, and generate a public domain under **Settings → Networking**.

### 4. Custom Domain via Cloudflare DNS

You can put a custom domain managed by Cloudflare (e.g., `play.yourdomain.com`) in front of your Cloud Run, Render, Fly.io, or Railway deployment:

1. Map the custom domain in your host's dashboard and add the corresponding `CNAME` (or `A`/`AAAA`) record in **Cloudflare DNS**.
2. In the Cloudflare Dashboard, open **Network** and ensure **WebSockets** is toggled **ON** (required for Socket.IO real-time gameplay when Cloudflare orange-cloud proxying is enabled).
3. Under **SSL/TLS → Overview**, set encryption mode to **Full** or **Full (strict)**.

> **Why Cloudflare Pages alone won't work:** Cloudflare Pages only serves static frontend assets (and stateless Edge Functions), so it cannot host Cinema Showdown's stateful in-memory Socket.IO Node.js server. While you *could* deploy `apps/web` to Cloudflare Pages with `VITE_SERVER_URL` pointing to a separate backend container (and `CORS_ORIGIN` configured on the server), serving both frontend and WebSockets from a single Docker container behind Cloudflare DNS is simpler, faster, and avoids cross-origin issues.
