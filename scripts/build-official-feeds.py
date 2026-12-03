#!/usr/bin/env python3
"""Generate static JSON feeds for the built-in `xcpc-official` plugin.

Reads:
- `CHANGELOG.md` -> `<out-dir>/releases.json`
- `announcements/*.md` (excluding `README.md`) -> `<out-dir>/announcements.json`

Intended to run locally or in `.github/workflows/docs.yml` right after Zensical
builds `website/site`, publishing the feeds under
`https://lihaoze123.github.io/xcpc-workstation/feed/`.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path
from typing import Any

DEFAULT_SITE_URL = "https://lihaoze123.github.io/xcpc-workstation/"
DEFAULT_RELEASE_URL_PREFIX = (
    "https://github.com/lihaoze123/xcpc-workstation/releases/tag/v"
)
DEFAULT_AUTHOR = "XCPC Workstation"

CHANGELOG_HEADING_RE = re.compile(
    r"^##\s+\[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?\s*$"
)


def parse_timestamp(raw: str, *, context: str) -> int:
    value = raw.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        parsed = dt.datetime.strptime(value, "%Y-%m-%d").replace(
            tzinfo=dt.timezone.utc
        )
        return int(parsed.timestamp())
    normalized = value.replace("Z", "+00:00")
    try:
        parsed = dt.datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ValueError(f"{context}: invalid date {raw!r}") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    return int(parsed.timestamp())


def strip_inline_markdown(text: str) -> str:
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"\*([^*]+)\*", r"\1", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def extract_summary(markdown: str, max_chars: int = 180) -> str:
    paragraph_lines: list[str] = []
    first_bullet = ""
    in_code_fence = False

    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("```"):
            in_code_fence = not in_code_fence
            continue
        if in_code_fence:
            continue
        if not stripped:
            if paragraph_lines:
                break
            continue
        if stripped.startswith("#"):
            if paragraph_lines:
                break
            continue
        if stripped.startswith(("- ", "* ")):
            if paragraph_lines:
                break
            if not first_bullet:
                first_bullet = stripped[2:].strip()
            continue
        paragraph_lines.append(stripped)

    candidate = " ".join(paragraph_lines) if paragraph_lines else first_bullet
    plain = strip_inline_markdown(candidate)
    if len(plain) > max_chars:
        return plain[: max_chars - 1].rstrip() + "…"
    return plain


def parse_changelog(changelog_path: Path) -> list[dict[str, Any]]:
    text = changelog_path.read_text(encoding="utf-8")
    sections: list[tuple[str, str | None, list[str]]] = []

    current_version: str | None = None
    current_date: str | None = None
    current_lines: list[str] = []

    for line in text.splitlines():
        match = CHANGELOG_HEADING_RE.match(line)
        if match:
            if current_version is not None:
                sections.append((current_version, current_date, current_lines))
            current_version = match.group(1).strip()
            current_date = match.group(2)
            current_lines = []
        elif current_version is not None:
            current_lines.append(line)

    if current_version is not None:
        sections.append((current_version, current_date, current_lines))

    released: list[tuple[str, str, str]] = []
    for version, date_str, lines in sections:
        if version.lower() == "unreleased":
            continue
        if not date_str:
            raise ValueError(
                f"{changelog_path}: release [{version}] is missing a YYYY-MM-DD date"
            )
        body = "\n".join(lines).strip()
        released.append((version, date_str, body))

    # Assign a tiny monotonic tie-breaker for multiple releases on the same day so
    # entries preserve CHANGELOG.md top-to-bottom order when sorted by published_at.
    date_totals: dict[str, int] = {}
    for _, date_str, _ in released:
        date_totals[date_str] = date_totals.get(date_str, 0) + 1

    date_seen: dict[str, int] = {}
    items: list[dict[str, Any]] = []
    for version, date_str, body in released:
        base_ts = parse_timestamp(date_str, context=f"{changelog_path} [{version}]")
        offset = date_totals[date_str] - date_seen.get(date_str, 0) - 1
        date_seen[date_str] = date_seen.get(date_str, 0) + 1

        is_prerelease = "-" in version
        tags = ["预发布"] if is_prerelease else ["正式版"]
        item: dict[str, Any] = {
            "id": f"release-{version}",
            "title": f"XCPC Workstation v{version}",
            "url": f"{DEFAULT_RELEASE_URL_PREFIX}{version}",
            "author": DEFAULT_AUTHOR,
            "published_at": base_ts + offset,
            "content": body,
            "content_format": "markdown",
            "tags": tags,
        }
        summary = extract_summary(body)
        if summary:
            item["summary"] = summary
        items.append(item)

    return items


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def parse_frontmatter(text: str, *, path: Path) -> tuple[dict[str, Any], str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError(f"{path}: missing YAML frontmatter opening '---'")

    end_idx: int | None = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            end_idx = idx
            break
    if end_idx is None:
        raise ValueError(f"{path}: missing YAML frontmatter closing '---'")

    meta: dict[str, Any] = {}
    current_list_key: str | None = None

    for raw_line in lines[1:end_idx]:
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("- ") and current_list_key is not None:
            meta[current_list_key].append(_unquote(stripped[2:]))
            continue

        current_list_key = None
        if ":" not in raw_line:
            raise ValueError(f"{path}: invalid frontmatter line {raw_line!r}")
        key, raw_val = raw_line.split(":", 1)
        key = key.strip()
        val = raw_val.strip()

        if not val:
            meta[key] = []
            current_list_key = key
        elif val.startswith("[") and val.endswith("]"):
            inner = val[1:-1].strip()
            if not inner:
                meta[key] = []
            else:
                meta[key] = [_unquote(part) for part in inner.split(",") if part.strip()]
        else:
            meta[key] = _unquote(val)

    body = "\n".join(lines[end_idx + 1 :]).strip()
    return meta, body


def parse_announcements(announcements_dir: Path) -> list[dict[str, Any]]:
    if not announcements_dir.exists():
        return []

    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for md_path in sorted(announcements_dir.glob("*.md")):
        if md_path.name.lower() == "readme.md":
            continue
        text = md_path.read_text(encoding="utf-8")
        meta, body = parse_frontmatter(text, path=md_path)

        item_id = str(meta.get("id") or md_path.stem).strip()
        title = str(meta.get("title") or "").strip()
        date_raw = str(meta.get("date") or "").strip()

        if not title:
            raise ValueError(f"{md_path}: frontmatter 'title' is required")
        if not date_raw:
            raise ValueError(f"{md_path}: frontmatter 'date' is required")
        if item_id in seen_ids:
            raise ValueError(f"{md_path}: duplicate announcement id {item_id!r}")
        seen_ids.add(item_id)

        published_at = parse_timestamp(date_raw, context=str(md_path))
        url = str(meta.get("url") or DEFAULT_SITE_URL).strip()
        author = str(meta.get("author") or DEFAULT_AUTHOR).strip()

        raw_tags = meta.get("tags")
        if isinstance(raw_tags, list):
            tags = [str(t).strip() for t in raw_tags if str(t).strip()]
        elif isinstance(raw_tags, str) and raw_tags.strip():
            tags = [raw_tags.strip()]
        else:
            tags = ["公告"]
        if not tags:
            tags = ["公告"]

        summary = str(meta.get("summary") or "").strip() or extract_summary(body)

        item: dict[str, Any] = {
            "id": item_id,
            "title": title,
            "url": url,
            "author": author,
            "published_at": published_at,
            "content": body,
            "content_format": "markdown",
            "tags": tags,
        }
        if summary:
            item["summary"] = summary
        items.append(item)

    items.sort(key=lambda entry: (entry["published_at"], entry["id"]), reverse=True)
    return items


def build_feed_payload(feed_id: str, items: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "feed_id": feed_id,
        "generated_at": int(dt.datetime.now(dt.timezone.utc).timestamp()),
        "items": items,
    }


def main(argv: list[str] | None = None) -> int:
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(
        description="Build static official JSON feeds for XCPC Workstation."
    )
    parser.add_argument(
        "--changelog",
        type=Path,
        default=repo_root / "CHANGELOG.md",
        help="Path to CHANGELOG.md (default: <repo>/CHANGELOG.md)",
    )
    parser.add_argument(
        "--announcements-dir",
        type=Path,
        default=repo_root / "announcements",
        help="Path to announcements markdown directory (default: <repo>/announcements)",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=repo_root / "website" / "site" / "feed",
        help="Output directory for generated JSON feeds (default: <repo>/website/site/feed)",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Validate inputs without writing output files.",
    )
    args = parser.parse_args(argv)

    releases = parse_changelog(args.changelog)
    announcements = parse_announcements(args.announcements_dir)

    if args.check:
        print(
            f"OK: validated {len(announcements)} announcement(s) and {len(releases)} release(s)"
        )
        return 0

    args.out_dir.mkdir(parents=True, exist_ok=True)
    releases_path = args.out_dir / "releases.json"
    announcements_path = args.out_dir / "announcements.json"

    releases_path.write_text(
        json.dumps(build_feed_payload("releases", releases), ensure_ascii=False, indent=2)
        + "\n",
        encoding="utf-8",
    )
    announcements_path.write_text(
        json.dumps(
            build_feed_payload("announcements", announcements),
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    print(
        f"Generated {announcements_path} ({len(announcements)} items) and "
        f"{releases_path} ({len(releases)} items)"
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1)
