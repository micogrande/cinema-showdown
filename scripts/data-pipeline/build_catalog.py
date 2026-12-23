#!/usr/bin/env python3
"""
Authentic Letterboxd Movie & Actor Catalog Pipeline for Cinema Showdown.

Data Sources (100% authentic Letterboxd ratings — never fabricated or substituted):
  - Dataset A (CC0-1.0): codealchemist01/letterboxd-movies
    Popularity-ordered top ~16,246 Letterboxd films with runtime & feature-length metadata.
  - Dataset B (MIT): pkchwy/letterboxd-all-movie-data
    Authentic Letterboxd ratings ("X.XX out of 5"), cast lists, directors, genres, poster URLs.
  - Actor Portraits: Wikimedia Commons via English Wikipedia REST API summary endpoint.

Outputs:
  - data/catalog.json        Compact production catalog matching packages/shared/src/catalog.ts
  - data/catalog-stats.json  Audit metrics, distributions, and 15 spot-check actor samples
"""

from __future__ import annotations

import csv
import json
import math
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
CACHE_DIR = SCRIPT_DIR / ".cache"
DATA_DIR = REPO_ROOT / "data"

DATASET_A_URL = (
    "https://huggingface.co/datasets/codealchemist01/letterboxd-movies/"
    "resolve/main/letterboxd_movies_dataset.csv"
)
DATASET_B_URL = (
    "https://huggingface.co/datasets/pkchwy/letterboxd-all-movie-data/"
    "resolve/main/full_dump.jsonl"
)

DATASET_A_CACHE = CACHE_DIR / "letterboxd_movies_dataset.csv"
DATASET_B_MATCHED_CACHE = CACHE_DIR / "matched_dump.jsonl"
WIKI_CACHE_PATH = CACHE_DIR / "wiki_portraits.json"

CATALOG_OUT = DATA_DIR / "catalog.json"
STATS_OUT = DATA_DIR / "catalog-stats.json"

WIKI_USER_AGENT = (
    "CinemaShowdownCatalogBot/1.0 (https://github.com/micogrande/cinema-showdown)"
)

MIN_RUNTIME = 65
MAX_RUNTIME = 260
MAX_ANIMATION_RUNTIME = 169  # Eliminates animated/anime TV series (>=170m) while keeping all theatrical anime features
MAX_CAST_PER_MOVIE = 20

MIN_ACTOR_FILMS = 6
MIN_ACTOR_TOP8_FILMS = 4
MIN_RATING_SPREAD = 0.70

# Target candidate pool to query Wikipedia for, and final tier sizes
WIKI_CANDIDATE_LIMIT = 650
TIER_EASY_COUNT = 200
TIER_MEDIUM_COUNT = 200
TIER_HARD_COUNT = 200  # 600 total verified actors (200 Easy / 200 Medium / 200 Hard)

# Genres strictly excluded if present in Dataset A OR Dataset B
EXCLUDED_GENRES_LOWER = {
    "documentary",
    "tv movie",
    "mini-series",
    "miniseries",
    "short",
    "news",
    "reality",
    "talk",
}

# Standard official narrative film genres (excludes Letterboxd nanogenres / "Show All…")
STANDARD_NARRATIVE_GENRES = {
    "Action",
    "Adventure",
    "Animation",
    "Comedy",
    "Crime",
    "Drama",
    "Family",
    "Fantasy",
    "History",
    "Horror",
    "Music",
    "Mystery",
    "Romance",
    "Science Fiction",
    "Thriller",
    "War",
    "Western",
}

# Non-narrative / TV / concert / stand-up / filmed-stage title patterns
# Carefully anchored so legitimate narrative features like "Spider-Man: Homecoming",
# "We Live in Time", "The Skin I Live In", "I Live in Fear", "Escape from Planet Earth",
# "Chernobyl Diaries", and "Twin Peaks: Fire Walk with Me" are NOT falsely excluded.
BANNED_TITLE_REGEXES = [
    re.compile(r"\blive at\b", re.I),
    re.compile(r"\blive from\b", re.I),
    re.compile(
        r"\blive in (london|paris|new york|tokyo|berlin|pompeii|chicago|los angeles|austin|boston|dublin|sydney|wembley|concert|hq|hd)\b",
        re.I,
    ),
    re.compile(r"^live in\b", re.I),
    re.compile(r"\bmaking of\b", re.I),
    re.compile(r"\bbehind the scenes\b", re.I),
    re.compile(r"\bstand-?up\b", re.I),
    re.compile(r"\bthe eras tour\b", re.I),
    re.compile(r"\breputation stadium tour\b", re.I),
    re.compile(r"\bworld tour\b", re.I),
    re.compile(r"\bstop making sense\b", re.I),
    re.compile(r"^homecoming:", re.I),
    re.compile(r"^national theatre live\b", re.I),
    re.compile(r"^metropolitan opera\b", re.I),
    re.compile(r"\bband of brothers\b", re.I),
    re.compile(r"^chernobyl$", re.I),
    re.compile(r"^twin peaks($|: the return)", re.I),
    re.compile(r"\bover the garden wall\b", re.I),
    re.compile(r"^dekalog\b", re.I),
    re.compile(r"^planet earth\b", re.I),
    re.compile(r"\bcowboy bebop\b", re.I),
    re.compile(r"\battack on titan\b", re.I),
    re.compile(r"\bbo burnham\b", re.I),
    re.compile(r"\bdave chappelle\b", re.I),
    re.compile(r"\bjohn mulaney\b", re.I),
    re.compile(r"\bjames acaster\b", re.I),
    re.compile(r"\blouis c\.?k\.?\b", re.I),
    re.compile(r"^snl\d+", re.I),
    re.compile(r"^cunk on\b", re.I),
    re.compile(r"\banniversary special\b", re.I),
    re.compile(r"\bcomedy special\b", re.I),
    re.compile(r"^eddie murphy (raw|delirious)$", re.I),
    re.compile(r"^richard pryor: live\b", re.I),
    re.compile(r"^we will rock you$", re.I),
    re.compile(r"\bchromatica ball\b", re.I),
    re.compile(r"^doctor who:", re.I),
    re.compile(r"\bprime premiere\b", re.I),
    re.compile(r": the musical$", re.I),
    re.compile(r"\bvery potter musical\b", re.I),
]

# Audited TV miniseries, anime series, filmed specials, and non-feature entries
# keyed by (compact_normalized_title, year) so real feature films sharing a title
# in another year (e.g. "Boiling Point" 2021, "Nana" 2005, "Fullmetal Alchemist" 2017)
# remain intact.
BANNED_TITLE_YEARS: set[tuple[str, int]] = {
    ("adolescence", 2025),
    ("babyreindeer", 2024),
    ("it", 1990),
    ("swarm", 2023),
    ("echo", 2024),
    ("unorthodox", 2020),
    ("goblin", 2016),
    ("itsasin", 2021),
    ("allthelightwecannotsee", 2023),
    ("thepatient", 2022),
    ("imavirgo", 2023),
    ("fiasco", 2024),
    ("itsokaytonotbeokay", 2020),
    ("hometownchachacha", 2021),
    ("extraordinaryattorneywoo", 2022),
    ("boilingpoint", 2023),
    ("selfmadeinspiredbythelifeofmadamcjwalker", 2020),
    ("knuckles", 2024),
    ("thewomaninthehouseacrossthestreetfromthegirlinthewindow", 2022),
    ("thecreeptapes", 2024),
    ("theboyspresentsdiabolical", 2022),
    ("adventuretimeislands", 2017),
    ("adventuretimedistantlands", 2020),
    ("tearalongthedottedline", 2021),
    ("thisworldcanttearmedown", 2023),
    ("flcl", 2000),
    ("nana", 2006),
    ("takopisoriginalsin", 2025),
    ("another", 2012),
    ("fullmetalalchemist", 2003),
    ("middleditchandschwartz", 2020),
    ("whoisamerica", 2018),
    ("scottpilgrimtakesoff", 2023),
    ("cyberpunkedgerunners", 2022),
    ("devilmancrybaby", 2018),
    ("thetatamigalaxy", 2010),
    ("pingpongtheanimation", 2014),
    ("themidnightgospel", 2020),
    ("given", 2019),
    ("undone", 2019),
    ("anohanatheflowerwesawthatday", 2011),
    ("asterixandobelixthebigfight", 2025),
    ("terrorinresonance", 2014),
    ("winorlose", 2025),
    ("tokyorevengers", 2021),
    ("stevenuniversefuture", 2019),
    ("wotakoiloveishardforotaku", 2018),
    ("watershipdown", 2018),
    ("linkclick", 2021),
    ("princessjellyfish", 2010),
    ("primal", 2019),
    ("cats", 1998),
    ("wethotamericansummertenyearslater", 2017),
    ("insideman", 2022),
    ("merlin", 1998),
    ("afrosamurai", 2007),
    ("inhumansthefirstchapter", 2017),
    ("entergalactic", 2022),
    ("ifthesewallscouldtalk2", 2000),
    ("thenormalheart", 2014),
}

# Disambiguation hints ONLY for famous Letterboxd actor stage names whose bare
# Wikipedia page is a disambiguation page and doesn't match "(actor)"/"(actress)".
WIKI_TITLE_OVERRIDES: dict[str, str] = {
    "Tony Leung": "Tony Leung Chiu-wai",
    "Steve Martin": "Steve Martin",
    "Chris Evans": "Chris Evans (actor)",
    "Michelle Williams": "Michelle Williams (actress)",
    "Michael Sheen": "Michael Sheen",
    "James Mason": "James Mason",
    "Paul Newman": "Paul Newman",
    "John Williams": "John Williams (actor)",
    "Brian Cox": "Brian Cox (actor)",
    "Martin Sheen": "Martin Sheen",
    "John Carroll Lynch": "John Carroll Lynch",
    "Peter Jackson": "Peter Jackson",
    "Steve McQueen": "Steve McQueen",
    "Michael Keaton": "Michael Keaton",
    "Robbie Coltrane": "Robbie Coltrane",
    "Anthony Hopkins": "Anthony Hopkins",
    "Michael Gambon": "Michael Gambon",
    "John Hurt": "John Hurt",
    "Christopher Lee": "Christopher Lee",
}

ACTOR_SUMMARY_KEYWORDS_RE = re.compile(
    r"\b(actor|actress|acting|film|films|cinema|comedian|filmmaker|performer|"
    r"entertainer|voice actor|voice actress|singer|screenwriter|director|"
    r"theatre|theater|stage|television|broadway|movie|movies|academy award|"
    r"oscar|emmy|bafta|golden globe|hollywood|bollywood|martial artist|stunt)\b",
    re.I,
)

BAD_IMAGE_PATTERNS_RE = re.compile(
    r"(\.svg($|/|\?)|placeholder|no[_-]?image|silhouette|flag_of|coat_of_arms|"
    r"logo|signature|autograph|question_mark|icon|blank|replace_this_image|"
    r"commons-logo|ambox|padlock|map_of|locator)",
    re.I,
)


# ---------------------------------------------------------------------------
# Normalization Helpers
# ---------------------------------------------------------------------------


def strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in nfkd if unicodedata.category(ch) != "Mn")


def norm_compact(title: str) -> str:
    s = strip_accents(title).lower().replace("&", "and")
    return re.sub(r"[^a-z0-9]+", "", s)


def strip_leading_the(compact: str) -> str:
    return compact[3:] if compact.startswith("the") and len(compact) > 5 else compact


def slugify(text: str) -> str:
    s = strip_accents(text).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "unknown"


def parse_letterboxd_rating(raw: Any) -> float | None:
    if not raw:
        return None
    m = re.match(r"^(\d+(?:\.\d+)?)\s+out of\s+5$", str(raw).strip())
    if not m:
        return None
    val = round(float(m.group(1)), 2)
    if 0.50 <= val <= 5.00:
        return val
    return None


def parse_year(raw: Any) -> int | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        y = int(float(s))
        if 1880 <= y <= 2030:
            return y
    except ValueError:
        pass
    return None


def extract_slug_from_url(url: str, fallback_title: str, year: int) -> str:
    m = re.search(r"/film/([^/]+)/?", url or "")
    if m:
        return m.group(1).strip().lower()
    return f"{slugify(fallback_title)}-{year}"


# ---------------------------------------------------------------------------
# Step 1 & 2: Download & Cache Source Datasets
# ---------------------------------------------------------------------------


def ensure_dataset_a() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if DATASET_A_CACHE.exists() and DATASET_A_CACHE.stat().st_size > 1_000_000:
        print(f"[cache] Using cached Dataset A: {DATASET_A_CACHE}")
        return
    print(f"[download] Fetching Dataset A from Hugging Face...")
    subprocess.run(
        ["curl", "-sSL", "--fail", DATASET_A_URL, "-o", str(DATASET_A_CACHE)],
        check=True,
    )
    print(f"[download] Saved Dataset A ({DATASET_A_CACHE.stat().st_size / 1e6:.2f} MB)")


def ensure_dataset_b_matched(a_keys: set[str]) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if DATASET_B_MATCHED_CACHE.exists() and DATASET_B_MATCHED_CACHE.stat().st_size > 1_000_000:
        print(f"[cache] Using cached matched Dataset B: {DATASET_B_MATCHED_CACHE}")
        return

    print("[stream] Streaming Dataset B (~1.12 GB) and caching matched records...")
    t0 = time.time()
    tmp_path = DATASET_B_MATCHED_CACHE.with_suffix(".jsonl.tmp")
    proc = subprocess.Popen(
        ["curl", "-sSL", "--fail", DATASET_B_URL],
        stdout=subprocess.PIPE,
    )
    assert proc.stdout is not None
    total = 0
    matched = 0
    with tmp_path.open("w", encoding="utf-8") as out:
        for raw in proc.stdout:
            total += 1
            try:
                obj = json.loads(raw)
            except Exception:
                continue
            title = obj.get("title") or ""
            c = norm_compact(title)
            if c in a_keys or strip_leading_the(c) in a_keys:
                rec = {
                    "url": obj.get("url"),
                    "title": title,
                    "year": obj.get("year"),
                    "directors": obj.get("directors") or [],
                    "genres": obj.get("genres") or [],
                    "cast": (obj.get("cast") or [])[:30],
                    "rating": obj.get("rating"),
                    "poster_url": obj.get("poster_url"),
                }
                out.write(json.dumps(rec, ensure_ascii=False) + "\n")
                matched += 1
    rc = proc.wait()
    if rc != 0:
        tmp_path.unlink(missing_ok=True)
        raise RuntimeError(f"curl failed while streaming Dataset B (exit {rc})")
    tmp_path.rename(DATASET_B_MATCHED_CACHE)
    dt = time.time() - t0
    print(
        f"[stream] Scanned {total:,} records in {dt:.1f}s -> cached {matched:,} matches "
        f"({DATASET_B_MATCHED_CACHE.stat().st_size / 1e6:.1f} MB)"
    )


# ---------------------------------------------------------------------------
# Step 3: Load, Match & Strictly Filter Movies
# ---------------------------------------------------------------------------


def is_banned_non_narrative(
    title: str,
    year: int,
    runtime: int,
    genres: list[str],
    cast: list[str],
) -> tuple[bool, str]:
    c = norm_compact(title)
    if (c, year) in BANNED_TITLE_YEARS:
        return True, "audited_tv_or_special"

    for rx in BANNED_TITLE_REGEXES:
        if rx.search(title):
            return True, f"title_pattern:{rx.pattern}"

    # Pure concert films (only genre is Music)
    if genres == ["Music"]:
        return True, "music_only_concert"

    # Animated / anime TV series masquerading as long entries
    if "Animation" in genres and runtime > MAX_ANIMATION_RUNTIME:
        return True, "animation_long_series"

    # Solo stand-up comedy specials
    if len(cast) == 1 and "Comedy" in genres:
        return True, "solo_comedy_special"

    # "{Performer}: ..." title pattern for stand-up specials & musician tour films
    if cast and len(cast[0]) >= 5:
        lead_prefix = f"{cast[0].lower()}:"
        if title.lower().startswith(lead_prefix):
            return True, "performer_colon_special"

    return False, ""


def build_eligible_movies() -> tuple[list[dict[str, Any]], dict[str, int]]:
    ensure_dataset_a()

    a_rows: list[tuple[int, dict[str, str], str]] = []
    a_keys: set[str] = set()
    a_title_counts: Counter[str] = Counter()

    with DATASET_A_CACHE.open("r", encoding="utf-8") as f:
        for rank, row in enumerate(csv.DictReader(f), start=1):
            c = norm_compact(row.get("title") or "")
            a_rows.append((rank, row, c))
            a_keys.add(c)
            a_keys.add(strip_leading_the(c))
            a_title_counts[c] += 1

    ensure_dataset_b_matched(a_keys)

    # Index Dataset B records by exact compact title and strip-"the" compact title
    b_exact: dict[str, list[dict[str, Any]]] = defaultdict(list)
    b_stripped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    b_total = 0
    with DATASET_B_MATCHED_CACHE.open("r", encoding="utf-8") as f:
        for line in f:
            rec = json.loads(line)
            b_total += 1
            c = norm_compact(rec.get("title") or "")
            b_exact[c].append(rec)
            st = strip_leading_the(c)
            if st != c:
                b_stripped[st].append(rec)

    print(f"[match] Dataset A rows: {len(a_rows):,} | Dataset B cached rows: {b_total:,}")

    counters: Counter[str] = Counter()
    movies: list[dict[str, Any]] = []
    seen_slugs: set[str] = set()
    used_b_urls: set[str] = set()

    def pick_best_b(candidates: list[dict[str, Any]]) -> dict[str, Any] | None:
        valid = [
            x
            for x in candidates
            if parse_letterboxd_rating(x.get("rating")) is not None
            and (x.get("poster_url") or "").startswith("https://")
            and (x.get("url") or "") not in used_b_urls
        ]
        if not valid:
            return None
        valid.sort(
            key=lambda x: (
                len(x.get("cast") or []),
                len(x.get("directors") or []),
                len(x.get("genres") or []),
            ),
            reverse=True,
        )
        return valid[0]

    for rank, row, c in a_rows:
        title_a = (row.get("title") or "").strip()
        if row.get("is_feature_length") != "True":
            counters["drop_not_feature_length"] += 1
            continue

        year = parse_year(row.get("year"))
        try:
            runtime = int(round(float(row.get("runtime") or "")))
        except ValueError:
            counters["drop_missing_runtime"] += 1
            continue

        if year is None or not (MIN_RUNTIME <= runtime <= MAX_RUNTIME):
            counters["drop_runtime_out_of_range"] += 1
            continue

        a_genres_raw = [g.strip() for g in (row.get("genres") or "").split(",") if g.strip()]
        if {g.lower() for g in a_genres_raw} & EXCLUDED_GENRES_LOWER:
            counters["drop_excluded_genre_a"] += 1
            continue

        # Match Dataset B: exact (title, year) first
        cands_exact = b_exact.get(c, [])
        cands_strip = b_stripped.get(strip_leading_the(c), [])

        matched_b = pick_best_b(
            [x for x in cands_exact if parse_year(x.get("year")) == year]
        )
        match_mode = "exact"

        if matched_b is None and cands_strip:
            matched_b = pick_best_b(
                [x for x in cands_strip if parse_year(x.get("year")) == year]
            )
            match_mode = "exact_strip_the"

        # Careful ±1 year fallback ONLY when exact title has a single unambiguous row in Dataset A
        if matched_b is None and a_title_counts[c] == 1:
            pm1 = [
                x
                for x in cands_exact
                if (y := parse_year(x.get("year"))) is not None and abs(y - year) == 1
            ]
            if len(pm1) >= 1:
                matched_b = pick_best_b(pm1)
                match_mode = "pm1_unambiguous"

        if matched_b is None:
            counters["drop_unmatched_or_unrated"] += 1
            continue

        b_genres_raw = [g.strip() for g in (matched_b.get("genres") or []) if g.strip()]
        if {g.lower() for g in b_genres_raw} & EXCLUDED_GENRES_LOWER:
            counters["drop_excluded_genre_b"] += 1
            continue

        rating = parse_letterboxd_rating(matched_b.get("rating"))
        if rating is None:
            counters["drop_invalid_rating"] += 1
            continue

        poster_url = (matched_b.get("poster_url") or "").strip()
        if not poster_url.startswith("https://"):
            counters["drop_missing_poster"] += 1
            continue

        # Deduplicated cleaned cast, top 20 billed
        cast_clean: list[str] = []
        seen_cast: set[str] = set()
        for raw_actor in matched_b.get("cast") or []:
            actor_name = str(raw_actor or "").strip()
            if len(actor_name) < 2 or actor_name.lower() == "show all…":
                continue
            if actor_name in seen_cast:
                continue
            seen_cast.add(actor_name)
            cast_clean.append(actor_name)
            if len(cast_clean) >= MAX_CAST_PER_MOVIE:
                break

        if not cast_clean:
            counters["drop_empty_cast"] += 1
            continue

        # Standard narrative genres from Dataset B, falling back to Dataset A
        clean_genres: list[str] = []
        for g in b_genres_raw:
            if g in STANDARD_NARRATIVE_GENRES and g not in clean_genres:
                clean_genres.append(g)
        if not clean_genres:
            for g in a_genres_raw:
                if g in STANDARD_NARRATIVE_GENRES and g not in clean_genres:
                    clean_genres.append(g)
        if not clean_genres:
            counters["drop_no_standard_genre"] += 1
            continue

        title_clean = (matched_b.get("title") or title_a).strip()
        year_final = parse_year(matched_b.get("year")) or year

        banned, reason = is_banned_non_narrative(
            title_clean, year_final, runtime, clean_genres, cast_clean
        )
        if banned:
            counters[f"drop_{reason}"] += 1
            continue

        lb_url = (matched_b.get("url") or "").strip()
        if not lb_url.startswith("https://letterboxd.com/"):
            slug_fallback = extract_slug_from_url(lb_url, title_clean, year_final)
            lb_url = f"https://letterboxd.com/film/{slug_fallback}/"
        slug = extract_slug_from_url(lb_url, title_clean, year_final)

        if slug in seen_slugs:
            counters["drop_duplicate_slug"] += 1
            continue
        seen_slugs.add(slug)
        if lb_url:
            used_b_urls.add(lb_url)

        directors_clean: list[str] = []
        for d in matched_b.get("directors") or []:
            dn = str(d or "").strip()
            if dn and dn not in directors_clean:
                directors_clean.append(dn)

        counters[f"kept_{match_mode}"] += 1
        movies.append(
            {
                "id": f"m-{slug}",
                "slug": slug,
                "title": title_clean,
                "year": year_final,
                "runtime": runtime,
                "rating": rating,
                "genres": clean_genres,
                "directors": directors_clean,
                "posterUrl": poster_url,
                "letterboxdUrl": lb_url,
                "popularityRank": rank,
                "cast": cast_clean,
            }
        )

    movies.sort(key=lambda m: m["popularityRank"])
    print(f"[movies] Built {len(movies):,} eligible feature films.")
    return movies, dict(counters)


# ---------------------------------------------------------------------------
# Step 4 & 5: Rank Candidate Actors & Fetch Verified Wikipedia Portraits
# ---------------------------------------------------------------------------


def normalize_wikimedia_url(raw_url: str) -> str | None:
    if not raw_url or not raw_url.startswith("https://"):
        return None
    parsed = urllib.parse.urlsplit(raw_url)
    host = parsed.netloc.lower()
    if host not in ("upload.wikimedia.org", "thumb.wikimedia.org"):
        return None
    path = parsed.path
    filename = path.rsplit("/", 1)[-1]
    if ".svg" in path.lower() or BAD_IMAGE_PATTERNS_RE.search(filename):
        return None
    # Canonicalize thumb.wikimedia.org -> upload.wikimedia.org and strip utm tracking params
    return f"https://upload.wikimedia.org{path}"


def fetch_wiki_batch(titles: list[str], retries: int = 4) -> dict[str, dict[str, Any]]:
    """
    Query up to 50 Wikipedia pages in a single polite MediaWiki API request.
    Returns a dict mapping each requested title -> resolved page object (or {}).
    """
    if not titles:
        return {}
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "redirects": "1",
            "prop": "pageimages|description|pageprops",
            "piprop": "thumbnail",
            "pithumbsize": "330",
            "pilimit": "max",
            "titles": "|".join(titles),
        }
    )
    url = f"https://en.wikipedia.org/w/api.php?{params}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": WIKI_USER_AGENT,
            "Accept": "application/json",
        },
    )
    data = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                break
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt + 1 < retries:
                retry_after = e.headers.get("Retry-After")
                wait = float(retry_after) if retry_after and retry_after.isdigit() else 2.0 * (2**attempt)
                print(f"[wiki] HTTP {e.code}, backing off {wait:.1f}s...", flush=True)
                time.sleep(wait)
                continue
            raise
        except Exception:
            if attempt + 1 < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise

    query = (data or {}).get("query") or {}
    norm_map = {x["from"]: x["to"] for x in (query.get("normalized") or [])}
    redir_map = {x["from"]: x["to"] for x in (query.get("redirects") or [])}
    pages_by_title = {p["title"]: p for p in (query.get("pages") or []) if "title" in p}

    resolved: dict[str, dict[str, Any]] = {}
    for orig in titles:
        cur = norm_map.get(orig, orig)
        seen_r: set[str] = set()
        while cur in redir_map and cur not in seen_r:
            seen_r.add(cur)
            cur = redir_map[cur]
        resolved[orig] = pages_by_title.get(cur, {})
    return resolved


def fetch_wiki_rest_summary(title: str, retries: int = 3) -> dict[str, Any] | None:
    encoded = urllib.parse.quote(title.replace(" ", "_"), safe="")
    url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{encoded}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": WIKI_USER_AGENT,
            "Accept": "application/json",
        },
    )
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (429, 500, 502, 503, 504) and attempt + 1 < retries:
                time.sleep(1.5 * (2**attempt))
                continue
            return None
        except Exception:
            if attempt + 1 < retries:
                time.sleep(1.0 * (attempt + 1))
                continue
            return None
    return None


def verify_mw_page(page: dict[str, Any]) -> tuple[str | None, str]:
    if not page or page.get("missing"):
        return None, "not_found"
    if "disambiguation" in (page.get("pageprops") or {}):
        return None, "disambiguation"
    desc = str(page.get("description") or "")
    thumb = (page.get("thumbnail") or {}).get("source") or ""
    norm_url = normalize_wikimedia_url(thumb)
    if not norm_url:
        return None, "missing_or_invalid_thumbnail"
    if desc and ACTOR_SUMMARY_KEYWORDS_RE.search(desc):
        return norm_url, "ok"
    if not desc:
        return None, "empty_description"
    return None, f"not_actor_bio:{desc[:60]}"


def fetch_portraits_cached(actor_names: list[str]) -> dict[str, dict[str, Any]]:
    cache: dict[str, dict[str, Any]] = {}
    if WIKI_CACHE_PATH.exists():
        try:
            cache = json.loads(WIKI_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cache = {}

    missing = [n for n in actor_names if n not in cache]
    if not missing:
        print(
            f"[wiki] All {len(actor_names)} actor portrait lookups served from cache.",
            flush=True,
        )
        return cache

    print(
        f"[wiki] Fetching portraits for {len(missing)} actors via batched MediaWiki API "
        f"({len(actor_names) - len(missing)} cached)...",
        flush=True,
    )
    t0 = time.time()

    def run_batched_queries(title_pairs: list[tuple[str, str]], pass_label: str) -> list[tuple[str, str]]:
        """Query (actor_name, wiki_title) pairs in batches of 50. Returns pairs needing REST bio check."""
        needs_rest: list[tuple[str, str]] = []
        unique_titles = list(dict.fromkeys(t for _, t in title_pairs))
        title_results: dict[str, dict[str, Any]] = {}

        batch_size = 50
        total_batches = (len(unique_titles) + batch_size - 1) // batch_size
        for i in range(0, len(unique_titles), batch_size):
            batch = unique_titles[i : i + batch_size]
            res = fetch_wiki_batch(batch)
            title_results.update(res)
            if i + batch_size < len(unique_titles):
                time.sleep(0.35)

        for actor_name, wiki_title in title_pairs:
            if cache.get(actor_name, {}).get("verified"):
                continue
            page = title_results.get(wiki_title, {})
            photo_url, reason = verify_mw_page(page)
            if photo_url:
                cache[actor_name] = {
                    "verified": True,
                    "photoUrl": photo_url,
                    "wikiTitle": page.get("title") or wiki_title,
                    "description": page.get("description") or "",
                    "reason": "ok",
                }
            elif reason == "empty_description":
                needs_rest.append((actor_name, page.get("title") or wiki_title))
            else:
                prev = cache.get(actor_name)
                if not prev or not prev.get("verified"):
                    cache[actor_name] = {
                        "verified": False,
                        "photoUrl": None,
                        "wikiTitle": page.get("title"),
                        "description": page.get("description") or "",
                        "reason": reason,
                    }

        verified_cnt = sum(1 for n in actor_names if cache.get(n, {}).get("verified"))
        print(
            f"[wiki] {pass_label}: {total_batches} batches ({len(unique_titles)} titles) -> "
            f"{verified_cnt}/{len(actor_names)} verified ({time.time() - t0:.1f}s)",
            flush=True,
        )
        return needs_rest

    # Pass 1: Primary title (respecting explicit disambiguation overrides)
    pass1_pairs = [(n, WIKI_TITLE_OVERRIDES.get(n, n)) for n in missing]
    rest_check_queue = run_batched_queries(pass1_pairs, "Pass 1 (primary)")

    # Pass 2: Disambiguation fallback "(actor)" and "(actress)" for unverified actors
    still_missing = [n for n in missing if not cache.get(n, {}).get("verified")]
    if still_missing:
        pass2_pairs: list[tuple[str, str]] = []
        for n in still_missing:
            pass2_pairs.append((n, f"{n} (actor)"))
            pass2_pairs.append((n, f"{n} (actress)"))
        rest_check_queue.extend(run_batched_queries(pass2_pairs, "Pass 2 (actor/actress)"))

    # Pass 3: ASCII-folded fallback for accented names still unverified
    still_missing = [n for n in missing if not cache.get(n, {}).get("verified")]
    pass3_pairs: list[tuple[str, str]] = []
    for n in still_missing:
        ascii_n = strip_accents(n)
        if ascii_n != n:
            pass3_pairs.append((n, ascii_n))
            pass3_pairs.append((n, f"{ascii_n} (actor)"))
            pass3_pairs.append((n, f"{ascii_n} (actress)"))
    if pass3_pairs:
        rest_check_queue.extend(run_batched_queries(pass3_pairs, "Pass 3 (ASCII fallback)"))

    # Pass 4: Polite REST summary verification ONLY for pages that had a thumbnail but empty short description
    rest_todo = [
        (n, t) for n, t in rest_check_queue if not cache.get(n, {}).get("verified")
    ]
    if rest_todo:
        print(
            f"[wiki] Pass 4 (REST bio check for {len(rest_todo)} empty-description pages)...",
            flush=True,
        )
        for actor_name, wiki_title in rest_todo:
            if cache.get(actor_name, {}).get("verified"):
                continue
            summary = fetch_wiki_rest_summary(wiki_title)
            if summary and summary.get("type") == "standard":
                combined = f"{summary.get('description') or ''} {summary.get('extract') or ''}"
                thumb = (summary.get("thumbnail") or {}).get("source") or ""
                norm_url = normalize_wikimedia_url(thumb)
                if norm_url and ACTOR_SUMMARY_KEYWORDS_RE.search(combined):
                    cache[actor_name] = {
                        "verified": True,
                        "photoUrl": norm_url,
                        "wikiTitle": summary.get("title") or wiki_title,
                        "description": summary.get("description") or "",
                        "reason": "ok_rest_extract",
                    }
            time.sleep(0.25)

    WIKI_CACHE_PATH.write_text(
        json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return cache


def compute_notable_era(years: list[int]) -> str:
    min_dec = (min(years) // 10) * 10
    max_dec = (max(years) // 10) * 10
    if min_dec == max_dec:
        return f"{min_dec}s"
    return f"{min_dec}s–{max_dec}s"


def build_actors(
    movies: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    # Index actor appearances in exact catalog movies
    actor_movies: dict[str, list[tuple[dict[str, Any], int]]] = defaultdict(list)
    for movie in movies:
        for pos, actor_name in enumerate(movie["cast"]):
            actor_movies[actor_name].append((movie, pos))

    candidates: list[tuple[float, str, list[tuple[dict[str, Any], int]]]] = []
    for actor_name, appearances in actor_movies.items():
        if len(appearances) < MIN_ACTOR_FILMS:
            continue
        top8 = [a for a in appearances if a[1] < 8]
        if len(top8) < MIN_ACTOR_TOP8_FILMS:
            continue
        ratings = [a[0]["rating"] for a in appearances]
        if max(ratings) - min(ratings) < MIN_RATING_SPREAD:
            continue

        # Balanced prominence score: rewards starring roles in high-popularity films
        # without letting sheer volume of minor credits drown out iconic modern/classic leads
        contribs = sorted(
            [
                (1.4 if pos < 3 else 1.0) / math.log2(m["popularityRank"] + 5)
                for m, pos in top8
            ],
            reverse=True,
        )
        score = sum(contribs[:12]) + 0.35 * sum(contribs[12:])
        candidates.append((score, actor_name, appearances))

    candidates.sort(key=lambda x: x[0], reverse=True)
    print(f"[actors] Total eligible candidate actors: {len(candidates):,}")

    shortlist = candidates[:WIKI_CANDIDATE_LIMIT]
    wiki_cache = fetch_portraits_cached([name for _, name, _ in shortlist])

    verified_entries: list[tuple[float, str, list[tuple[dict[str, Any], int]], str]] = []
    rejected_reasons: Counter[str] = Counter()
    rejected_samples: list[tuple[str, str]] = []

    for score, name, appearances in shortlist:
        info = wiki_cache.get(name, {})
        if info.get("verified") and info.get("photoUrl"):
            verified_entries.append((score, name, appearances, info["photoUrl"]))
        else:
            reason = str(info.get("reason") or "unknown")
            rejected_reasons[reason.split(":")[0]] += 1
            if len(rejected_samples) < 20:
                rejected_samples.append((name, reason))

    print(
        f"[actors] Verified portraits: {len(verified_entries)} / {len(shortlist)} "
        f"(rejected: {dict(rejected_reasons)})"
    )

    total_target = TIER_EASY_COUNT + TIER_MEDIUM_COUNT + TIER_HARD_COUNT
    if len(verified_entries) < total_target:
        # Still split cleanly into thirds if fewer than target
        n = len(verified_entries)
        easy_cut = n // 3
        med_cut = (2 * n) // 3
        selected = verified_entries
    else:
        easy_cut = TIER_EASY_COUNT
        med_cut = TIER_EASY_COUNT + TIER_MEDIUM_COUNT
        # Keep top Easy + Medium, and take Hard starting cleanly right after Medium
        selected = verified_entries[:total_target]

    actors: list[dict[str, Any]] = []
    used_ids: set[str] = set()

    for idx, (_score, name, appearances, photo_url) in enumerate(selected):
        if idx < easy_cut:
            difficulty = "easy"
        elif idx < med_cut:
            difficulty = "medium"
        else:
            difficulty = "hard"

        base_id = f"a-{slugify(name)}"
        actor_id = base_id
        suffix = 2
        while actor_id in used_ids:
            actor_id = f"{base_id}-{suffix}"
            suffix += 1
        used_ids.add(actor_id)

        # Movies sorted by popularityRank ascending
        sorted_movies = sorted(
            [m for m, _ in appearances], key=lambda m: m["popularityRank"]
        )
        eligible_ids = [m["id"] for m in sorted_movies]
        ratings = [m["rating"] for m in sorted_movies]
        highest_rating = max(ratings)
        lowest_rating = min(ratings)
        best_highest_ids = [
            m["id"] for m in sorted_movies if m["rating"] == highest_rating
        ]
        best_lowest_ids = [
            m["id"] for m in sorted_movies if m["rating"] == lowest_rating
        ]
        notable_era = compute_notable_era([m["year"] for m in sorted_movies])

        actors.append(
            {
                "id": actor_id,
                "name": name,
                "photoUrl": photo_url,
                "difficulty": difficulty,
                "notableEra": notable_era,
                "filmCount": len(eligible_ids),
                "eligibleMovieIds": eligible_ids,
                "bestHighestMovieIds": best_highest_ids,
                "bestLowestMovieIds": best_lowest_ids,
                "highestRating": highest_rating,
                "lowestRating": lowest_rating,
            }
        )

    actor_audit = {
        "totalEligibleCandidates": len(candidates),
        "shortlistQueried": len(shortlist),
        "verifiedPortraitsInShortlist": len(verified_entries),
        "selectedActorCount": len(actors),
        "rejectedPortraitReasons": dict(rejected_reasons),
        "rejectedPortraitSamples": rejected_samples[:15],
    }
    return actors, actor_audit


# ---------------------------------------------------------------------------
# Step 6: Assemble Catalog, Stats, & Run Strict Validation
# ---------------------------------------------------------------------------


def build_and_write_catalog() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    t_start = time.time()

    movies, filter_counters = build_eligible_movies()
    actors, actor_audit = build_actors(movies)

    tier_counts = {
        "easy": sum(1 for a in actors if a["difficulty"] == "easy"),
        "medium": sum(1 for a in actors if a["difficulty"] == "medium"),
        "hard": sum(1 for a in actors if a["difficulty"] == "hard"),
    }

    decades = sorted({(m["year"] // 10) * 10 for m in movies})
    all_genres = sorted({g for m in movies for g in m["genres"]})
    min_rating = min(m["rating"] for m in movies)
    max_rating = max(m["rating"] for m in movies)

    catalog = {
        "metadata": {
            "source": (
                "Authentic Letterboxd ratings (pkchwy/letterboxd-all-movie-data MIT + "
                "codealchemist01/letterboxd-movies CC0) + Wikimedia Commons actor portraits"
            ),
            "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "movieCount": len(movies),
            "actorCount": len(actors),
            "tierCounts": tier_counts,
            "decades": decades,
            "genres": all_genres,
            "minRating": min_rating,
            "maxRating": max_rating,
        },
        "movies": movies,
        "actors": actors,
    }

    # Write compact JSON for fast Node.js startup (<100ms)
    CATALOG_OUT.write_text(
        json.dumps(catalog, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    catalog_size_mb = CATALOG_OUT.stat().st_size / (1024 * 1024)

    # Build rich audit stats + 15 spot-check samples (5 Easy, 5 Medium, 5 Hard)
    movie_by_id = {m["id"]: m for m in movies}

    def summarize_actor(actor: dict[str, Any]) -> dict[str, Any]:
        hi_movies = [movie_by_id[mid] for mid in actor["bestHighestMovieIds"]]
        lo_movies = [movie_by_id[mid] for mid in actor["bestLowestMovieIds"]]
        return {
            "id": actor["id"],
            "name": actor["name"],
            "difficulty": actor["difficulty"],
            "notableEra": actor["notableEra"],
            "photoUrl": actor["photoUrl"],
            "filmCount": actor["filmCount"],
            "highestRating": actor["highestRating"],
            "highestMovies": [
                {"title": m["title"], "year": m["year"], "rating": m["rating"]}
                for m in hi_movies
            ],
            "lowestRating": actor["lowestRating"],
            "lowestMovies": [
                {"title": m["title"], "year": m["year"], "rating": m["rating"]}
                for m in lo_movies
            ],
            "ratingSpread": round(actor["highestRating"] - actor["lowestRating"], 2),
        }

    def pick_tier_samples(tier: str, count: int = 5) -> list[dict[str, Any]]:
        tier_list = [a for a in actors if a["difficulty"] == tier]
        if len(tier_list) <= count:
            return [summarize_actor(a) for a in tier_list]
        step = max(1, len(tier_list) // count)
        picked = [tier_list[min(i * step, len(tier_list) - 1)] for i in range(count)]
        return [summarize_actor(a) for a in picked]

    # Benchmark famous reference films to confirm authentic Letterboxd ratings
    ref_titles = [
        ("Parasite", 2019),
        ("The Godfather", 1972),
        ("Fight Club", 1999),
        ("Jack and Jill", 2011),
        ("Come and See", 1985),
        ("Harakiri", 1962),
        ("Dragonball Evolution", 2009),
        ("Cats", 2019),
        ("Interstellar", 2014),
        ("Barbie", 2023),
        ("Gone with the Wind", 1939),
        ("Lawrence of Arabia", 1962),
    ]
    movie_by_ty = {(m["title"].lower(), m["year"]): m for m in movies}
    reference_film_checks = []
    for t, y in ref_titles:
        m = movie_by_ty.get((t.lower(), y))
        reference_film_checks.append(
            {
                "title": t,
                "year": y,
                "found": m is not None,
                "rating": m["rating"] if m else None,
                "runtime": m["runtime"] if m else None,
                "popularityRank": m["popularityRank"] if m else None,
                "posterUrl": m["posterUrl"] if m else None,
                "letterboxdUrl": m["letterboxdUrl"] if m else None,
            }
        )

    decade_dist = dict(sorted(Counter((m["year"] // 10) * 10 for m in movies).items()))
    genre_dist = dict(
        Counter(g for m in movies for g in m["genres"]).most_common()
    )
    rating_buckets = {
        "< 2.00": sum(1 for m in movies if m["rating"] < 2.0),
        "2.00 - 2.99": sum(1 for m in movies if 2.0 <= m["rating"] < 3.0),
        "3.00 - 3.49": sum(1 for m in movies if 3.0 <= m["rating"] < 3.5),
        "3.50 - 3.99": sum(1 for m in movies if 3.5 <= m["rating"] < 4.0),
        "4.00 - 4.49": sum(1 for m in movies if 4.0 <= m["rating"] < 4.5),
        ">= 4.50": sum(1 for m in movies if m["rating"] >= 4.5),
    }

    stats = {
        "generatedAt": catalog["metadata"]["generatedAt"],
        "buildDurationSec": round(time.time() - t_start, 2),
        "catalogFileSizeMB": round(catalog_size_mb, 2),
        "metadata": catalog["metadata"],
        "movieFilterAudit": filter_counters,
        "actorSelectionAudit": actor_audit,
        "decadeDistribution": {f"{k}s": v for k, v in decade_dist.items()},
        "genreDistribution": genre_dist,
        "ratingDistribution": rating_buckets,
        "actorFilmCountStats": {
            "min": min(a["filmCount"] for a in actors),
            "median": sorted(a["filmCount"] for a in actors)[len(actors) // 2],
            "max": max(a["filmCount"] for a in actors),
        },
        "actorSpreadStats": {
            "min": round(min(a["highestRating"] - a["lowestRating"] for a in actors), 2),
            "median": round(
                sorted(a["highestRating"] - a["lowestRating"] for a in actors)[
                    len(actors) // 2
                ],
                2,
            ),
            "max": round(max(a["highestRating"] - a["lowestRating"] for a in actors), 2),
        },
        "referenceFilmChecks": reference_film_checks,
        "spotCheckSamples": {
            "easy": pick_tier_samples("easy", 5),
            "medium": pick_tier_samples("medium", 5),
            "hard": pick_tier_samples("hard", 5),
        },
    }

    STATS_OUT.write_text(
        json.dumps(stats, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print(
        f"\n[done] Wrote {CATALOG_OUT} ({catalog_size_mb:.2f} MB) and {STATS_OUT} "
        f"in {time.time() - t_start:.1f}s"
    )
    print(
        f"       Movies: {len(movies):,} | Actors: {len(actors)} "
        f"(easy={tier_counts['easy']}, medium={tier_counts['medium']}, hard={tier_counts['hard']})"
    )


if __name__ == "__main__":
    build_and_write_catalog()
