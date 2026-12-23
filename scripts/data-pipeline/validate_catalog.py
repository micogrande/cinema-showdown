#!/usr/bin/env python3
"""
Strict integrity, schema, and authenticity validator for Cinema Showdown's data/catalog.json.
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
CATALOG_PATH = REPO_ROOT / "data" / "catalog.json"
STATS_PATH = REPO_ROOT / "data" / "catalog-stats.json"

WIKI_USER_AGENT = (
    "CinemaShowdownCatalogBot/1.0 (https://github.com/micogrande/cinema-showdown)"
)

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

SUSPICIOUS_LEAK_PATTERNS = [
    re.compile(r"^national theatre live\b", re.I),
    re.compile(r"\bstand-?up\b", re.I),
    re.compile(r"\bthe eras tour\b", re.I),
    re.compile(r"\bstop making sense\b", re.I),
    re.compile(r"\bband of brothers\b", re.I),
    re.compile(r"^chernobyl$", re.I),
    re.compile(r"\bover the garden wall\b", re.I),
    re.compile(r"^dekalog\b", re.I),
    re.compile(r"^planet earth\b", re.I),
    re.compile(r"\bbo burnham\b", re.I),
    re.compile(r"\bdave chappelle\b", re.I),
    re.compile(r"\bjohn mulaney\b", re.I),
    re.compile(r"\bmaking of\b", re.I),
    re.compile(r"\bbehind the scenes\b", re.I),
    re.compile(r"\battack on titan\b", re.I),
    re.compile(r"\bcowboy bebop\b", re.I),
]


def check_portrait_url(url: str, retries: int = 3) -> tuple[str, int | str, str]:
    req = urllib.request.Request(
        url, method="HEAD", headers={"User-Agent": WIKI_USER_AGENT}
    )
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                return url, resp.status, resp.headers.get("Content-Type", "")
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt + 1 < retries:
                time.sleep(1.5 * (2**attempt))
                continue
            return url, e.code, ""
        except Exception as e:
            if attempt + 1 < retries:
                time.sleep(1.0 * (attempt + 1))
                continue
            return url, f"err:{e}", ""
    return url, "err:exhausted", ""


def validate() -> int:
    errors: list[str] = []
    warnings: list[str] = []

    if not CATALOG_PATH.exists():
        print(f"FAIL: {CATALOG_PATH} does not exist")
        return 1

    t0 = time.time()
    raw = CATALOG_PATH.read_text(encoding="utf-8")
    catalog = json.loads(raw)
    load_ms = (time.time() - t0) * 1000
    size_mb = len(raw.encode("utf-8")) / (1024 * 1024)

    # 1. Root keys
    for key in ("metadata", "movies", "actors"):
        if key not in catalog:
            errors.append(f"Missing root key: {key}")

    meta = catalog["metadata"]
    movies = catalog["movies"]
    actors = catalog["actors"]

    # 2. Validate movies
    movie_by_id: dict[str, dict] = {}
    seen_slugs: set[str] = set()
    req_movie_keys = {
        "id",
        "slug",
        "title",
        "year",
        "runtime",
        "rating",
        "genres",
        "directors",
        "posterUrl",
        "letterboxdUrl",
        "popularityRank",
        "cast",
    }

    for i, m in enumerate(movies):
        missing = req_movie_keys - set(m.keys())
        if missing:
            errors.append(f"Movie[{i}] missing keys: {missing}")
            continue
        mid = m["id"]
        if mid in movie_by_id:
            errors.append(f"Duplicate movie id: {mid}")
        movie_by_id[mid] = m

        slug = m["slug"]
        if slug in seen_slugs:
            errors.append(f"Duplicate movie slug: {slug}")
        seen_slugs.add(slug)

        if not (isinstance(m["year"], int) and 1880 <= m["year"] <= 2030):
            errors.append(f"Invalid year on {mid}: {m['year']}")
        if not (isinstance(m["runtime"], int) and 65 <= m["runtime"] <= 260):
            errors.append(f"Invalid runtime on {mid}: {m['runtime']}")
        if not (isinstance(m["rating"], (int, float)) and 0.50 <= m["rating"] <= 5.00):
            errors.append(f"Invalid rating on {mid}: {m['rating']}")
        if round(float(m["rating"]), 2) != float(m["rating"]):
            errors.append(f"Rating not rounded to 2 decimals on {mid}: {m['rating']}")
        if not (isinstance(m["posterUrl"], str) and m["posterUrl"].startswith("https://")):
            errors.append(f"Invalid posterUrl on {mid}: {m['posterUrl']}")
        if not (
            isinstance(m["letterboxdUrl"], str)
            and m["letterboxdUrl"].startswith("https://letterboxd.com/")
        ):
            errors.append(f"Invalid letterboxdUrl on {mid}: {m['letterboxdUrl']}")
        if not (isinstance(m["cast"], list) and 1 <= len(m["cast"]) <= 20):
            errors.append(f"Invalid cast length on {mid}: {len(m['cast'])}")
        if len(m["cast"]) != len(set(m["cast"])):
            errors.append(f"Duplicate actor in cast on {mid}")

        if not (isinstance(m["genres"], list) and len(m["genres"]) >= 1):
            errors.append(f"Empty genres on {mid} ({m['title']})")
        if not (isinstance(m["directors"], list) and len(m["directors"]) >= 1):
            errors.append(f"Empty directors on {mid} ({m['title']})")
        lower_genres = {g.lower() for g in m["genres"]}
        bad_g = lower_genres & EXCLUDED_GENRES_LOWER
        if bad_g:
            errors.append(f"Excluded genre {bad_g} leaked on {mid} ({m['title']})")
        if m["genres"] == ["Music"]:
            errors.append(f"Music-only concert film leaked: {mid} ({m['title']})")
        if "Animation" in m["genres"] and m["runtime"] >= 170:
            errors.append(f"Long animation series leaked: {mid} ({m['title']} {m['runtime']}m)")

        for rx in SUSPICIOUS_LEAK_PATTERNS:
            if rx.search(m["title"]):
                errors.append(f"Suspicious non-narrative title leaked: {m['title']} ({m['year']})")

    # Build authoritative actor -> set of movie IDs from catalog.movies
    truth_actor_movies: dict[str, set[str]] = {}
    for m in movies:
        for actor_name in m["cast"]:
            truth_actor_movies.setdefault(actor_name, set()).add(m["id"])

    # 3. Validate actors
    seen_actor_ids: set[str] = set()
    seen_actor_names: set[str] = set()
    req_actor_keys = {
        "id",
        "name",
        "photoUrl",
        "difficulty",
        "notableEra",
        "filmCount",
        "eligibleMovieIds",
        "bestHighestMovieIds",
        "bestLowestMovieIds",
        "highestRating",
        "lowestRating",
    }

    for i, a in enumerate(actors):
        missing = req_actor_keys - set(a.keys())
        if missing:
            errors.append(f"Actor[{i}] missing keys: {missing}")
            continue
        aid = a["id"]
        name = a["name"]
        if aid in seen_actor_ids:
            errors.append(f"Duplicate actor id: {aid}")
        seen_actor_ids.add(aid)
        if name in seen_actor_names:
            errors.append(f"Duplicate actor name: {name}")
        seen_actor_names.add(name)

        if a["difficulty"] not in ("easy", "medium", "hard"):
            errors.append(f"Invalid difficulty on {aid}: {a['difficulty']}")

        pu = a["photoUrl"]
        if not (
            isinstance(pu, str)
            and pu.startswith("https://upload.wikimedia.org/")
            and ".svg" not in pu.lower()
        ):
            errors.append(f"Invalid photoUrl on {aid}: {pu}")

        elig = a["eligibleMovieIds"]
        if len(elig) != len(set(elig)):
            errors.append(f"Duplicate eligibleMovieIds on {aid}")
        if a["filmCount"] != len(elig):
            errors.append(f"filmCount mismatch on {aid}: {a['filmCount']} != {len(elig)}")
        if a["filmCount"] < 6:
            errors.append(f"Actor {aid} has < 6 eligible films: {a['filmCount']}")

        truth_set = truth_actor_movies.get(name, set())
        if set(elig) != truth_set:
            errors.append(
                f"Referential integrity mismatch for {name}: "
                f"actor has {len(elig)}, movies index has {len(truth_set)}"
            )

        for mid in elig:
            if mid not in movie_by_id:
                errors.append(f"Actor {aid} references missing movie id {mid}")

        ratings = [movie_by_id[mid]["rating"] for mid in elig if mid in movie_by_id]
        hi = max(ratings)
        lo = min(ratings)
        if a["highestRating"] != hi:
            errors.append(f"highestRating mismatch on {aid}: {a['highestRating']} != {hi}")
        if a["lowestRating"] != lo:
            errors.append(f"lowestRating mismatch on {aid}: {a['lowestRating']} != {lo}")
        if round(hi - lo, 2) < 0.70:
            errors.append(f"Rating spread < 0.70 on {aid}: {hi - lo:.2f}")

        expected_hi = {mid for mid in elig if movie_by_id[mid]["rating"] == hi}
        expected_lo = {mid for mid in elig if movie_by_id[mid]["rating"] == lo}
        if set(a["bestHighestMovieIds"]) != expected_hi:
            errors.append(f"bestHighestMovieIds mismatch on {aid}")
        if set(a["bestLowestMovieIds"]) != expected_lo:
            errors.append(f"bestLowestMovieIds mismatch on {aid}")

    # 4. Validate metadata consistency
    if meta["movieCount"] != len(movies):
        errors.append(f"metadata.movieCount {meta['movieCount']} != {len(movies)}")
    if meta["actorCount"] != len(actors):
        errors.append(f"metadata.actorCount {meta['actorCount']} != {len(actors)}")
    actual_tiers = {
        t: sum(1 for a in actors if a["difficulty"] == t)
        for t in ("easy", "medium", "hard")
    }
    if meta["tierCounts"] != actual_tiers:
        errors.append(f"metadata.tierCounts {meta['tierCounts']} != {actual_tiers}")
    actual_decades = sorted({(m["year"] // 10) * 10 for m in movies})
    if meta["decades"] != actual_decades:
        errors.append(f"metadata.decades mismatch")
    actual_genres = sorted({g for m in movies for g in m["genres"]})
    if meta["genres"] != actual_genres:
        errors.append(f"metadata.genres mismatch")
    if meta["minRating"] != min(m["rating"] for m in movies):
        errors.append(f"metadata.minRating mismatch")
    if meta["maxRating"] != max(m["rating"] for m in movies):
        errors.append(f"metadata.maxRating mismatch")

    if len(actors) < 400:
        warnings.append(f"Actor count {len(actors)} is below 400 target")

    # 5. Live HTTP HEAD check on 9 stratified actor portrait URLs (3 per tier)
    sample_urls: list[tuple[str, str]] = []
    for tier in ("easy", "medium", "hard"):
        t_actors = [a for a in actors if a["difficulty"] == tier]
        step = max(1, len(t_actors) // 3)
        for idx in range(0, len(t_actors), step):
            if len([u for u in sample_urls if u[0] == tier]) < 3:
                sample_urls.append((tier, t_actors[idx]["photoUrl"]))

    live_ok = 0
    live_fail = []
    for idx, (tier, url) in enumerate(sample_urls):
        _, status, ctype = check_portrait_url(url)
        if status == 200 and ctype.startswith("image/"):
            live_ok += 1
        else:
            live_fail.append((tier, status, ctype, url))
        if idx + 1 < len(sample_urls):
            time.sleep(0.6)

    if live_fail:
        errors.append(f"Failed live HTTP HEAD check on {len(live_fail)} portrait URLs: {live_fail[:3]}")

    print("=" * 70)
    print("CINEMA SHOWDOWN CATALOG VALIDATION REPORT")
    print("=" * 70)
    print(f"File:          {CATALOG_PATH} ({size_mb:.2f} MB, parsed in {load_ms:.1f} ms)")
    print(f"Movies:        {len(movies):,} (ratings {meta['minRating']:.2f} - {meta['maxRating']:.2f})")
    print(f"Actors:        {len(actors)} (easy={actual_tiers['easy']}, medium={actual_tiers['medium']}, hard={actual_tiers['hard']})")
    print(f"Decades:       {meta['decades'][0]}s .. {meta['decades'][-1]}s ({len(meta['decades'])} decades)")
    print(f"Genres ({len(meta['genres'])}):   {', '.join(meta['genres'])}")
    print(f"Live Portraits:{live_ok}/{len(sample_urls)} returned HTTP 200 image/*")
    print(f"Errors:        {len(errors)}")
    print(f"Warnings:      {len(warnings)}")

    for w in warnings:
        print(f"  WARN: {w}")
    for e in errors[:25]:
        print(f"  FAIL: {e}")

    if not errors:
        print("STATUS:        PASS (all schema, eligibility, integrity, and portrait checks passed)")
        return 0
    print("STATUS:        FAIL")
    return 1


if __name__ == "__main__":
    sys.exit(validate())
