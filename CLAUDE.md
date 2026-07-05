# CLAUDE.md — D3 Line Chart UI component

Context for Claude Code (or any agent) continuing work on this project.

## What this is

A ServiceNow **Next Experience / UI Builder** custom component that renders a configurable,
multi-series **line chart** with D3 v7. It is the sibling of an existing **D3 Column Chart**
component (in `../now-experience-cli-components`) and was built to mirror its architecture,
conventions, and data contract.

- Component tag: `x-2114311-line-chart-uic` · Scope: `x_2114311_line_0`
- Vendor prefix `x_2114311` is shared with the column chart (same instance/publisher).

## Architecture (important conventions)

- **Seismic + D3 split.** The snabbdom `view` renders only a single stable `<div class="lc-root">`.
  D3 owns the SVG imperatively. `drawChart(container, props, dispatch)` in
  `src/x-2114311-line-chart-uic/chart.js` fully re-renders on every property change. Never mix
  snabbdom virtual DOM with D3 mutation on the same nodes.
- **Lifecycle** (`index.js`): redraw on `COMPONENT_RENDERED` and `COMPONENT_PROPERTY_CHANGED`;
  a `ResizeObserver` (wired in `COMPONENT_DOM_READY`) redraws on width changes only, and skips
  re-animating so the draw-in isn't snapped to its end state.
- **D3 imports must be NAMED submodule imports** (`import { select } from 'd3-selection'`), not
  `import * as d3`. The ServiceNow prod build tree-shakes a passed-around namespace object and
  would strip methods. Only the `d3` meta-package is a dependency; submodules resolve through it.
- **No `d3-transition`.** The draw-in animation animates a per-series **clipPath rect width**
  via `requestAnimationFrame` (this also preserves dashed line patterns). Don't introduce
  `d3-transition` — it gets tree-shaken out of the prod bundle.
- **Indentation is TABS** in JS (see `.editorconfig`); ESLint uses `@tectonic/tectonic/servicenow`.
- **Server files are ES5** (`server/*.js`) — scoped/global ServiceNow compatibility (no `let`/
  arrow funcs/template literals in those).

## Files

- `src/x-2114311-line-chart-uic/index.js` — `createCustomElement`: property defaults + lifecycle.
- `src/x-2114311-line-chart-uic/chart.js` — the D3 renderer (the bulk of the logic).
- `src/x-2114311-line-chart-uic/sampleData.js` — `SAMPLE_SERIES` fallback.
- `src/x-2114311-line-chart-uic/styles.scss` — host/container/tooltip styles.
- `now-ui.json` — UI Builder manifest: every property (with section-prefixed labels) + the
  `CHART_CLICKED` / `POINT_CLICKED` / `POINT_HOVERED` actions. **Keep this in sync with the
  `properties` block in `index.js` and the prop reads in `chart.js`.**
- `server/` — platform-side sources (Script Include + Data Transform scripts + properties JSON
  - sanity-test background scripts). These are NOT shipped by `snc ui-component deploy`; they're
    created as platform records on the instance. See README "Feeding data from the platform".

## Data contract

`series` = `[ { name, color?, data: [ { label, value, x? } ] } ]`. **Identical to the column
chart**, with one optional additive field: a per-point `x` (number or ISO date), read only when
`xAxisType` is `linear` or `time`. `server/D3ChartData.js` is a backward-compatible superset of
the column chart's Script Include (adds the `xAxis` input that emits `x`); one Script Include
can serve both components.

## Build / dev / deploy

```bash
npm install
snc ui-component develop --open          # local hot-reload harness (example/element.js)
snc ui-component generate-update-set --offline
snc ui-component deploy                   # push to the connected instance
```

Requires the `snc` CLI (`npm i -g @servicenow/cli`) + a configured profile
(`snc configure profile set`). The CLI needs a real instance connection; it can't run in a
sandbox without one.

## How to verify changes without an instance

`chart.js` imports only d3 submodules, so it can be bundled and run headless. A harness that
proved out the initial build:

1. `npm i d3@7 jsdom esbuild` in a temp dir.
2. esbuild-bundle `chart.js` to CJS (set `nodePaths` to the temp `node_modules`).
3. In jsdom, stub `container.getBoundingClientRect`, `requestAnimationFrame`, `performance`,
   then call `drawChart(container, props, () => {})` across property combinations and assert an
   `<svg>` is produced with the expected `path.lc-line` count and no exceptions.
4. Server logic: load `server/D3ChartData.js` with `Class = { create: () => function(){} }`
   stubbed and exercise `fromRows(...)` (pure JS; `fromAggregate`/`fromIndicator` need Glide).

The whole property matrix (44 scenarios) passed this way during the initial build.

## Likely next tasks / ideas

- Add unit tests under `__tests__/` (currently a stub) using the jsdom approach above.
- Optional: dual y-axis, point-value-driven marker sizing (bubble-ish), live-data transitions.
- If adding a property: update `now-ui.json` (manifest), `index.js` (default), and read it in
  `chart.js` — all three.
