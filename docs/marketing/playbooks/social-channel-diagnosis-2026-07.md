# Social Channel Diagnosis — Why RedNote grows but IG/FB don't

**Date:** 2026-07-05
**Scope:** Live inspection of the three owned accounts (RedNote / Instagram / Facebook) via authenticated browser session.
**Question:** RedNote (小红书) is gaining followers; Instagram and Facebook are flat. Why?

---

## 1. Measured data (2026-07-05)

| Metric | RedNote 小红书 | Instagram | Facebook |
|---|---|---|---|
| Handle | 新加坡最新活动 | `@sgtodaysg` | `Sgtoday` (Local service) |
| Followers | **10+ (growing)** | **1** | **0** |
| Following | 0 | 0 | 0 |
| Content volume | 10 notes (~2 weeks) | 17 posts (12 visible) | ~3 posts |
| Cadence | Weekly theme matrix, active | ~3/week, steady | **All clustered 3–5 Jul (page is days old)** |
| Format | 100% image (3:4 vertical covers) | **100% carousel · 0 Reels · 0 single** | Multi-image poster posts · **no Group distribution** |
| Engagement | 4–14 likes/note (forward-looking best) | 0–1 across the board | ~1/post (likely self) |
| Bio link | ✅ sgtoday.sg | ✅ sgtoday.sg | ✅ sgtoday.sg |

Accounts: RedNote `xiaohongshu.com/user/profile/6990235d000000002101375b` · IG `instagram.com/sgtodaysg` · FB `facebook.com/profile.php?id=61589266501043`.

**Critical framing:** the *content* is essentially identical across all three (same P×S poster pipeline, same weekly themes, same bio + link). So content quality is not the differentiator. Two things are: (a) account maturity is not comparable — the FB Page is only days old and IG is at 1 follower, so "not growing" is partly "barely started"; (b) the three platforms distribute content by completely different mechanics, and all three accounts are run with the *same* RedNote-style playbook.

## 2. Root cause — one distribution model applied to three platforms that don't share it

**RedNote is discovery-first.** New-account reach comes from **search + the recommendation feed**, independent of follower count. A note with a clear cover and keyword-matched title ("新加坡 周末 好去处") is served to strangers browsing/searching that topic. SG Today's content *is* that topic, so a zero-network account still earns teens of likes and steady follower growth. **Content → reach → followers, no network required.** This is why it works.

**Instagram is graph + Reels-first.** Stranger distribution (Feed/Explore) now flows almost entirely through **Reels (video)**. The account posts **100% carousels, 0 Reels** — and carousels barely reach non-followers in 2026. So the content is effectively invisible to strangers, and a 1-follower account has no graph to fall back on. **This is the single biggest gap on IG.** Note: the IG playbook (`instagram.md` §2.2, §6.4) *already* prescribes "2–3 Reels/week" — this is an execution gap, not a knowledge gap.

**Facebook Pages have the worst organic reach of the three.** FB throttles Page organic reach to ~1–5%; a 0-follower Page reaches almost no one. For this use case FB growth comes **only from cross-posting into Groups** (parent / expat / neighbourhood groups) — which `strategy/overview.md` explicitly prescribes and which is **not happening** (no Group distribution signal, just a standalone Page). A brand Page posting into the void will not grow organically.

**One-line summary:** IG and FB are being operated as RedNote clones (post a carousel, wait for the feed). But IG rewards **Reels** and FB rewards **Group sharing** — neither of which is being done.

## 3. Fixes, by priority

### Instagram — primary lever: Reels
1. Turn each weekly carousel into a 7–15s vertical **Reel** (pan/zoom over the same event images + text hooks + trending audio). Reels are the only real stranger-discovery surface on IG. Aligns with `instagram.md` §6.4.
2. Full hashtag set + location tags (Singapore, specific venues); write captions as searchable keyword sentences (port the RedNote keyword approach).
3. Engage the graph: follow + comment on local events/lifestyle accounts; reply to "what to do this weekend in SG" posts with one specific pick.
4. Cross-post Reels to the linked Threads (the P3 companion in `overview.md`).

### Facebook — primary lever: Groups, not the Page
1. Execute the documented Group strategy (`overview.md` FB plan): join Singapore Mums/Dads/Expat groups; post **one valuable weekly list per group** per group rules (the curated list *is* the value — never "check out my site").
2. Post **Reels** on FB too (FB actively pushes Reels).
3. Invite friends to break the Page cold-start; adopt FB's auto-generated **Event** drafts (an extra discovery surface).

### RedNote — keep winning, amplify
- Lean into **forward-looking "planning" content** (its top performers: "下周/周末攻略" hit 14 likes vs recap posts).
- Add search keywords in the body + topic tags (#新加坡周末 #新加坡遛娃 #新加坡展览); keep the weekly cadence — discovery platforms reward consistency + keywords.

## 4. Measurement note

Follower count — especially on FB — is a lagging vanity metric (`overview.md` says as much). At cold-start the signal that matters is whether strangers are seeing the content: read **reach / impressions / profile visits / outbound link clicks** from **IG Professional dashboard** and **Meta Business Suite → Insights**, not the follower number.

## 5. Follow-ups
- ✅ **Reels output shipped (skill-rendered 9:16 frames).** Two steps: (1) the sg-today-instagram skill renders the reel's frames **at reel size (1080×1920)** with the same bespoke P×S design language as the carousel — re-laid-out to fill the taller frame — into a `{dir}/reel/` subfolder (`00-cover.jpg`, `01.jpg`, …); the canonical render pattern is a one-shot script mirroring the 4:5 render with `H=1920` (e.g. `apps/scraper/scripts/_render-2026-07-05-instagram-next-week-reel.mjs`, gitignored). (2) `pnpm --filter @sg-today/scraper social:reel -- --date <d> --platform <p> --theme <t>` (`apps/scraper/src/social/reel.ts`) composes the `reel/` frames verbatim into a silent 1080×1920 H.264 MP4 (`reel.mp4`) via static crossfades. Rendering the frames at reel size (rather than padding the 4:5 carousel slides) is what fills the whole vertical frame and gives good style/structure/design — padding the 4:5 slides remains only a last-resort fallback when no `reel/` set exists. **Silent by design**: add trending audio in-app at publish (that audio is what drives reach and can't be baked in server-side). Not yet wired into the weekly batch skill or a publish path — run it per post for now, upload via the IG/FB app.
- Consider a `playbooks/facebook.md` (there is none today; the FB plan lives only inside `overview.md`).
- Next: fold `social:reel` into the weekly-batch skill so each IG/FB theme emits a `reel.mp4` alongside the carousel; investigate Graph API Reel upload for business accounts (web-composer publish can't post Reels).
