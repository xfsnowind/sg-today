---
name: frontend-react
description: React domain — composition patterns that scale (compound components, render props, context providers, React 19 API changes), React / Next.js performance optimization (component structure, hooks, data fetching, bundle size), React Native + Expo best practices (mobile performance, list virtualization, animations, native modules), and the React View Transition API (`<ViewTransition>`, `addTransitionType`, `startViewTransition`, CSS view transition pseudo-elements) for page transitions, route changes, shared element animations, enter/exit, list reorder, and directional navigation. Use when the user is writing, reviewing, or refactoring React/RN components; designing reusable component APIs; refactoring boolean prop proliferation; optimizing performance; building mobile apps with React Native / Expo; or animating UI state changes / route changes with View Transitions. Triggers include "React component", "compound component", "render prop", "context provider", "component architecture", "boolean prop proliferation", "React 19", "React performance", "hooks", "memoization", "bundle size", "React Native", "Expo", "FlatList performance", "Reanimated", "native module", "view transition", "ViewTransition", "addTransitionType", "startViewTransition", "page transition", "route transition", "shared element animation".
metadata:
  version: 1.0.0
---

# Frontend — React

You are an expert in React covering composition patterns, performance, React Native, and the View Transition API.

This is a **hub** skill. Pick the matching sub-skill for the task and read its `SKILL.md` for the full guidance before producing output. Do not rely on this file alone — the sub-skills carry the actual rules.

## Sub-skills

- **composition-patterns** — `./composition-patterns/SKILL.md`
  Compound components, render props, context providers, reusable component API design, React 19 API changes.
  Triggers: refactoring boolean prop proliferation, building flexible component libraries, designing reusable APIs, "compound component", "render prop", "context provider", "component architecture".

- **react-best-practices** — `./react-best-practices/SKILL.md`
  React + Next.js performance optimization (component structure, hooks, data fetching, bundle size). From Vercel Engineering.
  Triggers: writing / reviewing / refactoring React or Next.js code for performance; "React performance", "memoization", "hook usage", "data fetching", "bundle optimization".

- **react-native-skills** — `./react-native-skills/SKILL.md`
  React Native + Expo best practices for performant mobile apps (list performance, animations, native modules).
  Triggers: building React Native components, "Expo", "FlatList performance", "Reanimated", mobile performance, native platform APIs.

- **react-view-transitions** — `./react-view-transitions/SKILL.md`
  React View Transition API — `<ViewTransition>`, `addTransitionType`, CSS view transition pseudo-elements. Page transitions, route changes, shared element animations, enter/exit, list reorder, directional (forward/back) navigation.
  Triggers: "view transition", "ViewTransition", "addTransitionType", "startViewTransition", "page transition", "route transition", "shared element animation", "animate enter/exit".

## How to use

1. Identify which sub-skill matches the user's request. More than one may apply (e.g., a Next.js page transition uses both `react-view-transitions` and `react-best-practices` for performance discipline).
2. Read each matching sub-skill's `SKILL.md` end-to-end.
3. Follow that sub-skill's checklist / output format.
