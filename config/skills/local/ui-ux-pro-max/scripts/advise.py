#!/usr/bin/env python3
"""Return selected design guidance from the bundled UI UX Pro Max datasets."""

import argparse
import json

from core import search

ADVICE_FIELDS = {
    "style": ("Style Category", "Keywords", "Best For", "Accessibility"),
    "chart": (
        "Best Chart Type",
        "When to Use",
        "When NOT to Use",
        "Accessibility Notes",
        "A11y Fallback",
    ),
    "ux": ("Issue", "Description", "Do", "Don't"),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--domain", required=True, choices=ADVICE_FIELDS)
    parser.add_argument("query", help="Short English keywords describing one design question")
    args = parser.parse_args()
    response = search(args.query, domain=args.domain, max_results=2)
    if response.get("error"):
        parser.exit(1, response["error"] + "\n")
    fields = ADVICE_FIELDS[args.domain]
    advice = [
        {field: result[field] for field in fields if result.get(field)}
        for result in response["results"]
    ]
    print(json.dumps(advice, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
