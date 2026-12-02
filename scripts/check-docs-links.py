#!/usr/bin/env python3
"""Check that relative Markdown links in docs/, AGENTS.md, and README.md resolve to existing paths."""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
INLINE_CODE_RE = re.compile(r"`[^`]*`")
SKIP_PREFIXES = ("http://", "https://", "mailto:", "#", "file://", "data:")


def iter_markdown_files() -> list[Path]:
    files = sorted((ROOT / "docs").rglob("*.md"))
    for top in ("AGENTS.md", "README.md"):
        p = ROOT / top
        if p.exists():
            files.append(p)
    return files


def check_file(path: Path) -> list[str]:
    errors: list[str] = []
    rel = path.relative_to(ROOT).as_posix()
    in_fence = False

    for lineno, raw_line in enumerate(
        path.read_text(encoding="utf-8").splitlines(), start=1
    ):
        stripped = raw_line.lstrip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue

        # Strip inline code spans so example links like `[a](./foo.md)` are ignored
        line = INLINE_CODE_RE.sub("", raw_line)

        for match in LINK_RE.finditer(line):
            target = match.group(1)
            if target.startswith("<") and target.endswith(">"):
                target = target[1:-1]
            if target.startswith(SKIP_PREFIXES):
                continue

            path_part = target.split("#", 1)[0].split("?", 1)[0]
            if not path_part:
                continue

            resolved = (path.parent / path_part).resolve()
            if not resolved.exists():
                errors.append(f"{rel}:{lineno}: broken link -> {target}")

    return errors


def main() -> int:
    files = iter_markdown_files()
    all_errors: list[str] = []
    for f in files:
        all_errors.extend(check_file(f))

    if all_errors:
        print("Broken documentation links found:", file=sys.stderr)
        for err in all_errors:
            print(f"  {err}", file=sys.stderr)
        return 1

    print(f"OK: checked {len(files)} markdown files, 0 broken relative links.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
