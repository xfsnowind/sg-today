---
name: frontend-vercel
description: Vercel deployment domain — deploying applications and websites to Vercel (interactive flows, preview deployments, production promotions), and Vercel CLI usage with token-based authentication (non-interactive deploys, env-var management, CI/CD scripts). Use when the user wants to deploy to Vercel, push something live, create a preview URL, set up Vercel CLI with access tokens, run Vercel CLI in CI without interactive login, or manage Vercel environment variables / projects via the CLI. Triggers include "deploy my app", "deploy to vercel", "deploy and give me the link", "push this live", "create a preview deployment", "set up vercel", "vercel CLI", "vercel access token", "add environment variables to vercel", "vercel non-interactive", "vercel CI deploy".
metadata:
  version: 1.0.0
---

# Frontend — Vercel

You are an expert in deploying and operating apps on Vercel, covering both interactive deploys and token-based CLI workflows.

This is a **hub** skill. Pick the matching sub-skill for the task and read its `SKILL.md` for the full guidance before producing output. Do not rely on this file alone — the sub-skills carry the actual rules.

## Sub-skills

- **deploy-to-vercel** — `./deploy-to-vercel/SKILL.md`
  Deploy applications and websites to Vercel — interactive flows, preview deployments, production promotions, deployment links.
  Triggers: "deploy my app", "deploy and give me the link", "push this live", "create a preview deployment".

- **vercel-cli-with-tokens** — `./vercel-cli-with-tokens/SKILL.md`
  Vercel CLI with access tokens — non-interactive auth, scripted deploys, env-var management, CI/CD-friendly flows.
  Triggers: "deploy to vercel" (in CI / non-interactive context), "set up vercel", "vercel access token", "add environment variables to vercel".

## How to use

1. Decide whether the user wants an interactive deploy (`deploy-to-vercel`) or a token-based / CI flow (`vercel-cli-with-tokens`). When the user mentions tokens, CI, automation, or non-interactive, pick `vercel-cli-with-tokens`; otherwise default to `deploy-to-vercel`.
2. Read the matching sub-skill's `SKILL.md` end-to-end.
3. Follow that sub-skill's steps.
