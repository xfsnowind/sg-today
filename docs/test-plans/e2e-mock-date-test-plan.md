# E2E Test Plan — mockDate Feature & Page Layout Behavior

**Base URL:** `http://localhost:3000`
**mockDate format:** `YYYY-MM-DDTHH:mm:ss` (treated as SGT, UTC+8)
**Prerequisite:** Dev mode (`pnpm dev`), database has events from scraper run

---

## 1. Date Pills — Correct Labels by Day of Week

### Weekday mockDates → "This Week" pill visible

| # | URL | Mock Day | Expected Pills |
|---|-----|----------|---------------|
| 1.1 | `?mockDate=2026-04-20T12:00:00` | Monday | Today, Tomorrow, This Weekend, **This Week**, Past Events |
| 1.2 | `?mockDate=2026-04-22T12:00:00` | Wednesday | Today, Tomorrow, This Weekend, **This Week**, Past Events |
| 1.3 | `?mockDate=2026-04-24T12:00:00` | Friday | Today, Tomorrow, This Weekend, **This Week**, Past Events |

### Weekend mockDates → "Next Week" pill visible

| # | URL | Mock Day | Expected Pills |
|---|-----|----------|---------------|
| 1.4 | `?mockDate=2026-04-18T12:00:00` | Saturday | Today, Tomorrow, This Weekend, **Next Week**, Past Events |
| 1.5 | `?mockDate=2026-04-19T12:00:00` | Sunday | Today, Tomorrow, This Weekend, **Next Week**, Past Events |

### Verification
- Only one of "This Week" / "Next Week" appears, never both
- Active pill is highlighted with orange gradient
- Clicking a pill updates the URL query param (and preserves `mockDate`)

---

## 2. Today Filter — Time-Based Sections

### Morning mockDate

| # | URL | Expected Layout |
|---|-----|----------------|
| 2.1 | `?mockDate=2026-04-22T08:00:00` | **Exhibitions & Attractions** section (all "Open"). **Early Birds** section (active). **Afternoon Plans** section (future, no "Ended" badge). **After Dark** section (future). |

### Afternoon mockDate

| # | URL | Expected Layout |
|---|-----|----------------|
| 2.2 | `?mockDate=2026-04-22T15:00:00` | **Exhibitions & Attractions** (all "Open"). **Early Birds** → has **"Ended"** badge. **Afternoon Plans** (active). **After Dark** (future). |

### Evening mockDate

| # | URL | Expected Layout |
|---|-----|----------------|
| 2.3 | `?mockDate=2026-04-22T21:00:00` | **Exhibitions & Attractions** (all **"Closed"** at 50% opacity). **Early Birds** → "Ended". **Afternoon Plans** → "Ended". **After Dark** (active). |

### Late night mockDate

| # | URL | Expected Layout |
|---|-----|----------------|
| 2.4 | `?mockDate=2026-04-22T23:30:00` | **Exhibitions & Attractions** (all "Closed"). All time sections → "Ended" or no events remaining. |

---

## 3. Tomorrow Filter

| # | URL | Expected Layout |
|---|-----|----------------|
| 3.1 | `?date=tomorrow&mockDate=2026-04-22T10:00:00` | Shows events for **Apr 23**. No "Ended" badges (all future). Sections: Early Birds, Afternoon Plans, After Dark (grouped by time, not date). |
| 3.2 | `?date=tomorrow&mockDate=2026-04-19T10:00:00` | Shows events for **Apr 20** (Monday). |

---

## 4. Weekend Filter

### On a weekday — shows this coming Sat-Sun

| # | URL | Expected Layout |
|---|-----|----------------|
| 4.1 | `?date=weekend&mockDate=2026-04-22T10:00:00` | Events grouped by date: **Saturday, 25 Apr** section, **Sunday, 26 Apr** section. NOT grouped by time (no Early Birds etc). |

### On Saturday — shows Sat-Sun

| # | URL | Expected Layout |
|---|-----|----------------|
| 4.2 | `?date=weekend&mockDate=2026-04-18T10:00:00` | Events grouped by date: **Today** (Saturday) section, **Sunday, 19 Apr** section. |

### On Sunday — shows only Sunday (NOT past Saturday)

| # | URL | Expected Layout |
|---|-----|----------------|
| 4.3 | `?date=weekend&mockDate=2026-04-19T10:00:00` | Only **Today** (Sunday) section. No Saturday events. No events from Jan or past dates. |

### Weekend does NOT show ongoing exhibitions from months ago

| # | URL | Expected Behavior |
|---|-----|-------------------|
| 4.4 | `?date=weekend&mockDate=2026-04-18T10:00:00` | Exhibitions that started in Jan with `end_time` in the future should NOT appear. Only events with `start_time` within Sat-Sun range. |

---

## 5. This Week Filter (weekday mockDate)

### Monday — full week Mon-Sun

| # | URL | Expected Layout |
|---|-----|----------------|
| 5.1 | `?date=week&mockDate=2026-04-20T10:00:00` | Events grouped by date: **Today** (Mon 20), **Tue 21**, **Wed 22**, **Thu 23**, **Fri 24**, **Sat 25**, **Sun 26**. Each date is a collapsible section. |

### Wednesday — rest of week Wed-Sun

| # | URL | Expected Layout |
|---|-----|----------------|
| 5.2 | `?date=week&mockDate=2026-04-22T10:00:00` | Events grouped by date: **Today** (Wed 22), **Thu 23**, **Fri 24**, **Sat 25**, **Sun 26**. No Mon/Tue events. |

### Friday — Fri-Sun only

| # | URL | Expected Layout |
|---|-----|----------------|
| 5.3 | `?date=week&mockDate=2026-04-24T10:00:00` | Events grouped by date: **Today** (Fri 24), **Sat 25**, **Sun 26**. |

### This Week does NOT show ongoing exhibitions

| # | URL | Expected Behavior |
|---|-----|-------------------|
| 5.4 | `?date=week&mockDate=2026-04-22T10:00:00` | Only events with `start_time` in Wed-Sun range. No exhibitions from Jan. |

---

## 6. Next Week Filter (weekend mockDate)

### Saturday — next Mon-Sun

| # | URL | Expected Layout |
|---|-----|----------------|
| 6.1 | `?date=next-week&mockDate=2026-04-18T10:00:00` | Events grouped by date: **Mon 20**, **Tue 21**, **Wed 22**, **Thu 23**, **Fri 24**, **Sat 25**, **Sun 26**. No events from this weekend. |

### Sunday — next Mon-Sun

| # | URL | Expected Layout |
|---|-----|----------------|
| 6.2 | `?date=next-week&mockDate=2026-04-19T10:00:00` | Same as 6.1 — Mon 20 through Sun 26. |

### Next Week also works on weekdays (shows the FOLLOWING week)

| # | URL | Expected Layout |
|---|-----|----------------|
| 6.3 | `?date=next-week&mockDate=2026-04-22T10:00:00` | Events for Mon 27 - Sun May 3. |

---

## 7. Exhibitions & Attractions — Museum Hours

### During opening hours

| # | URL | Expected Layout |
|---|-----|----------------|
| 7.1 | `?mockDate=2026-04-22T14:00:00` | "Exhibitions & Attractions" section visible. Venues show **"Open"** with green badge and pulsing dot. Count: "N open now". |

### Near closing time

| # | URL | Expected Layout |
|---|-----|----------------|
| 7.2 | `?mockDate=2026-04-22T18:00:00` | Some venues show **"Closing soon"** (amber badge). Others still "Open". |

### After closing

| # | URL | Expected Layout |
|---|-----|----------------|
| 7.3 | `?mockDate=2026-04-22T22:00:00` | All venues show **"Closed"** (gray badge, 50% opacity, "Closed now" overlay). Section still visible with "All closed now" subtitle. |

### Friday extended hours

| # | URL | Expected Layout |
|---|-----|----------------|
| 7.4 | `?mockDate=2026-04-24T20:00:00` | Friday 8PM. NHB museums (ACM, Peranakan Museum) should show **"Open"** (extended Friday hours to 9PM). Others may be "Closed". |

### Closed day (Science Centre on Monday)

| # | URL | Expected Layout |
|---|-----|----------------|
| 7.5 | `?mockDate=2026-04-20T14:00:00` | Monday 2PM. Science Centre events show "Closed" while other museums show "Open". |

---

## 8. Category + Date Combinations

| # | URL | Expected Behavior |
|---|-----|-------------------|
| 8.1 | `?date=week&category=music&mockDate=2026-04-22T10:00:00` | Only music events, grouped by date (Wed-Sun). |
| 8.2 | `?date=weekend&category=free&mockDate=2026-04-18T10:00:00` | Only free events on Sat-Sun. |
| 8.3 | `?date=next-week&category=workshops&mockDate=2026-04-19T10:00:00` | Only workshop events for next Mon-Sun. |

---

## 9. URL Preservation

| # | Action | Expected URL |
|---|--------|-------------|
| 9.1 | Load `?mockDate=2026-04-22T14:00:00`, click "This Weekend" | `?date=weekend&mockDate=2026-04-22T14:00:00` |
| 9.2 | From 9.1, click "Music" category | `?date=weekend&category=music&mockDate=2026-04-22T14:00:00` |
| 9.3 | From 9.2, click "Today" pill | `?category=music&mockDate=2026-04-22T14:00:00` |
| 9.4 | Load `?mockDate=invalid-date` | Falls back to real current time, no errors |

---

## 10. Edge Cases

| # | URL | Expected Behavior |
|---|-----|-------------------|
| 10.1 | `?mockDate=2026-12-31T23:59:00` | Year boundary — "Tomorrow" shows Jan 1 2027. |
| 10.2 | `?mockDate=2026-01-01T00:00:00` | New Year midnight — "Today" shows Jan 1 events. |
| 10.3 | `?mockDate=2026-04-22T00:00:00` | Midnight — all time sections should show (nothing "Ended"). |
| 10.4 | `?mockDate=2026-04-18T10:00:00&date=week` | Saturday + "week" filter — since pill shows "Next Week" on weekends but URL says `date=week`, should show this week (today → Sunday) based on the query param. |
| 10.5 | No `mockDate` param | Normal behavior — uses real server time. |
| 10.6 | `?mockDate=not-a-date` | Invalid format — silently falls back to real time. |

---

## 11. Production Safety

| # | Test | Expected Behavior |
|---|------|-------------------|
| 11.1 | Build production (`pnpm build`), serve, load `?mockDate=2026-04-22T14:00:00` | `mockDate` is **completely ignored**. Page uses real current time. |

---

## Quick Smoke Test Checklist

Run these 5 URLs to verify the core behavior:

1. **Weekday morning:** `?mockDate=2026-04-22T09:00:00` → Today view, Early Birds active, museums Open
2. **Weekday evening:** `?mockDate=2026-04-22T21:00:00` → Today view, Early Birds/Afternoon "Ended", museums Closed
3. **Saturday + weekend:** `?date=weekend&mockDate=2026-04-18T14:00:00` → Sat+Sun date sections
4. **Sunday + next week:** `?date=next-week&mockDate=2026-04-19T10:00:00` → Mon-Sun next week date sections
5. **Wednesday + this week:** `?date=week&mockDate=2026-04-22T10:00:00` → Wed-Sun date sections
