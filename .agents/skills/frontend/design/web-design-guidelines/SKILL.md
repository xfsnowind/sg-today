---
name: web-design-guidelines
description: Review UI code for Web Interface Guidelines compliance. Use when asked to "review my UI", "check accessibility", "audit design", "review UX", or "check my site against best practices".
metadata:
  author: vercel
  version: "1.1.0"
  argument-hint: <file-or-pattern>
---

# Web Interface Guidelines

Review files for compliance with Web Interface Guidelines.

## How It Works

1. Read all of [`guidelines.md`](guidelines.md) in this folder: the rules and the output format
2. Read the specified files (if none, ask the user which files to review)
3. Check against all rules in `guidelines.md`
4. Output findings in the format it specifies

Do not fetch the rules from the web. The copy is fixed, so that every review uses the same rules.

## Guidelines Source

`guidelines.md` is an unchanged copy:

|         |                                                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source  | https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/4ecfb9fb8d1d3b7009674869b3aaee2f904042e1/command.md                                      |
| Commit  | `4ecfb9fb8d1d3b7009674869b3aaee2f904042e1` of 2026-10-05, the last one that changed the file. The review for the refactor (#69) read this version on 2026-12-21 |
| Copied  | 2026-12-24                                                                                                                                                      |
| Licence | MIT, Copyright (c) 2025 Vercel Labs, in [`LICENSE`](LICENSE)                                                                                                    |

### Refresh

Only when the owner asks for newer rules. Run this in this folder:

1. Get the newest commit of the file:
   `gh api "repos/vercel-labs/web-interface-guidelines/commits?path=command.md&per_page=1" --jq ".[0].sha"`
2. Download `command.md` of that commit to `guidelines.md`, and `LICENSE` to `LICENSE`:
   `curl --fail -o guidelines.md https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/<commit>/command.md`
3. Read `git diff guidelines.md`: a new rule can call for changes to pages that passed before.
4. Update the table above and commit the three files together.
