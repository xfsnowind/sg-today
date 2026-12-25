#!/usr/bin/env python3
"""Parse a social caption.md and emit the text/JSON needed for one platform.

Used by the sg-today-social-publish skill. Each platform's caption.md has a
different layout because the upstream generator prompt is platform-specific:
Facebook has a hook + body, Instagram has caption + hashtags, Threads has
a main thread + reply variants, Xiaohongshu has 标题 + 正文 + inline 标签.

The publish skill itself only drives Xiaohongshu. The facebook / threads /
instagram parsers are kept for the caption.md files of earlier weeks — the
parser is the convenient way to pull the right section out for a manual
copy-paste. The Facebook group posts (`fb-groups/`) have another layout.

Usage:
    parse_caption.py --platform facebook    --file caption.md   # prints text
    parse_caption.py --platform instagram   --file caption.md   # prints text
    parse_caption.py --platform threads     --file caption.md   # prints text
    parse_caption.py --platform xiaohongshu --file caption.md   # prints JSON {title, body}
    parse_caption.py --platform rednote     --file caption.md   # alias for xiaohongshu
"""

import argparse
import json
import re
import sys
from pathlib import Path


def extract_section(text: str, heading_prefix: str) -> str:
    """Lines between '## <heading_prefix>...' and the next '## ...' (or EOF).

    Heading match is case-insensitive prefix match — callers don't need to
    quote the full heading verbatim. This matters because some captions append
    parenthetical hints like '## Threads post (text-only, ≤500 chars)' that
    aren't worth hardcoding.
    """
    out = []
    in_section = False
    for line in text.split("\n"):
        stripped = line.strip()
        if stripped.startswith("## "):
            heading = stripped[3:].strip()
            if heading.lower().startswith(heading_prefix.lower()):
                in_section = True
                continue
            if in_section:
                break  # next H2 reached — stop
        if in_section:
            out.append(line)
    return "\n".join(out).strip()


def take_after_bold_label(section: str, label: str) -> str:
    """Return everything in `section` after the line `**<label>...**`.

    Captions use bold labels like `**Body (Page post):**` and `**Main thread:**`
    as in-section markers. We strip everything up to and including that line.
    Falls back to the section as-is if the label isn't found — better to show
    too much than to silently lose content.
    """
    pattern = re.compile(
        r"^\s*\*\*" + re.escape(label) + r"[^*\n]*\*\*\s*$", re.MULTILINE
    )
    m = pattern.search(section)
    if not m:
        return section
    return section[m.end():].strip()


_FB_TAGLINE_PATTERNS = (
    # The "SG Today aggregates 14+ verified sources every 6 hours..." tagline
    # the upstream FB caption generator appends to each post. Strip it so the
    # rendered FB post stays focused on the events — the meta-data line reads
    # like marketing boilerplate on the platform.
    re.compile(r"^—\s*SG Today aggregates [^\n]*\n?", re.MULTILINE),
    re.compile(r"^SG Today aggregates [^\n]*\n?", re.MULTILINE),
)


def for_facebook(text: str) -> str:
    section = extract_section(text, "Page post")
    body = take_after_bold_label(section, "Body (Page post)")
    for pattern in _FB_TAGLINE_PATTERNS:
        body = pattern.sub("", body)
    return body.rstrip()


def for_instagram(text: str) -> str:
    # Caption only — hashtags are pasted manually into the first comment after
    # publishing (IG ranks first-comment hashtags identically to caption hashtags
    # but keeps the post body visually clean for the reader). The Hashtags
    # section in caption.md is still parsed by `for_instagram_hashtags` so the
    # user can copy them separately.
    return extract_section(text, "Caption")


def for_instagram_hashtags(text: str) -> str:
    return extract_section(text, "Hashtags")


def for_threads(text: str) -> dict:
    """Parse Threads caption.md into main + chained reply variants.

    Handles two equivalent caption.md shapes:
    1. Variants under an H2 heading `## Reply-bait variants` (legacy).
    2. Variants inline within `## Threads post`, separated by
       `**Reply-bait variants:**` bold marker (current upstream convention).

    Each variant is a `**Variant X (label):**` block whose body becomes
    one chained reply via the Threads composer's "Add to thread" button.
    """
    # Prefer the canonical `## Threads post` heading, fall back to
    # `## Caption` for older captions that used the same heading as IG.
    section = extract_section(text, "Threads post") or extract_section(text, "Caption")

    # Split main from variants. The bold marker `**Reply-bait variants:**`
    # is the source-of-truth separator inside the Threads-post section.
    marker_re = re.compile(
        r"^\s*\*\*Reply-bait variants[^*\n]*\*\*\s*$", re.MULTILINE
    )
    marker = marker_re.search(section)
    if marker:
        main_part = section[: marker.start()]
        variants_part = section[marker.end():]
    else:
        # Fall back to the legacy `## Reply-bait variants` H2 layout
        main_part = section
        variants_part = extract_section(text, "Reply-bait variants")

    # `**Main thread:**` is the preferred marker; if missing (e.g. legacy
    # captions that put the main body directly under `## Caption`), fall
    # back to the raw section body.
    main = take_after_bold_label(main_part, "Main thread").strip()

    replies: list[str] = []
    variant_re = re.compile(
        r"^\s*\*\*Variant\s+[A-Z][^*\n]*\*\*\s*\n(.*?)(?=^\s*\*\*Variant\s+[A-Z]|\Z)",
        re.DOTALL | re.MULTILINE,
    )
    for m in variant_re.finditer(variants_part):
        body = m.group(1).strip()
        if body:
            replies.append(body)
    return {"main": main, "replies": replies}


def for_xiaohongshu(text: str) -> dict:
    return {
        "title": extract_section(text, "标题"),
        "body": extract_section(text, "正文"),
    }


PLATFORMS = {
    "facebook": for_facebook,
    "instagram": for_instagram,
    "instagram-hashtags": for_instagram_hashtags,  # for first-comment paste
    "threads": for_threads,
    "xiaohongshu": for_xiaohongshu,
    "rednote": for_xiaohongshu,  # alias — disk uses rednote/, prompts use 小红书
}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--platform", required=True, choices=sorted(PLATFORMS.keys()))
    parser.add_argument("--file", required=True, type=Path)
    args = parser.parse_args()

    if not args.file.exists():
        print(f"error: caption file not found: {args.file}", file=sys.stderr)
        return 2

    text = args.file.read_text(encoding="utf-8")
    result = PLATFORMS[args.platform](text)

    if isinstance(result, dict):
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
