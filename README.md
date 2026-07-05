# D3 Line Chart — UI Builder custom component

A configurable, multi-series **line chart** for ServiceNow UI Builder, rendered with
[D3.js](https://d3js.org/). The entire look-and-feel is driven by component properties, so
page builders can restyle it from the UI Builder property panel without touching code. It
supports smooth/step curves, point markers, area fill (incl. stacked areas), a continuous
numeric/time **or** category x-axis, a shared "crosshair" tooltip, and emits events you can
hook (click the chart, click/hover a point to drill in).

- **Component tag:** `x-2114311-line-chart-uic`
- **Scope:** `x_2114311_line_0`
- **Renderer:** Seismic (`@servicenow/ui-renderer-snabbdom`) + D3 v7

> **Sibling of the D3 Column Chart.** This component shares the column chart's vendor prefix
> (`x_2114311`) and its **exact** `series` data contract, so the same data resources/Script
> Include feed both. See [Data shape](#data-shape-series-property) for the one optional
> addition (a per-point `x`).

---

## Project layout

```
src/x-2114311-line-chart-uic/
├── index.js        # createCustomElement: properties, view (stable container), lifecycle handlers
├── chart.js        # drawChart(container, props, dispatch) — the D3 rendering
├── sampleData.js   # SAMPLE_SERIES fallback so it renders on drop
├── styles.scss     # host + container sizing, tooltip, hover/focus affordances
└── __tests__/
now-ui.json         # UI Builder manifest: properties + actions exposed to authors
now-cli.json        # CLI build config
package.json        # deps incl. d3
server/             # platform-side Script Include + Data Transform sources (see below)
```

D3 owns the SVG imperatively. The Seismic view renders only a single `.lc-root` div; the
chart is (re)drawn from the `COMPONENT_RENDERED` / `COMPONENT_DOM_READY` lifecycle actions,
and a `ResizeObserver` redraws it when the UI Builder slot resizes. This keeps snabbdom's
virtual DOM and D3's direct DOM mutation on separate elements.

---

## Develop & deploy

> Requires the `snc` CLI with the `ui-component` extension and a configured connection
> profile. This project was scaffolded to mirror a standard `snc` UI-component project, so
> the usual CLI flow applies.

```powershell
# One-time: install the CLI and point it at your instance
npm install -g @servicenow/cli
snc configure profile set            # enter instance URL + credentials

# Install JS deps for this project
npm install

# Local dev harness (hot-reloading), opens example/element.js
snc ui-component develop --open

# Build the deployable update set XML without contacting the instance
snc ui-component generate-update-set --offline

# Build and push the component to the connected instance
snc ui-component deploy
```

After deploying, open **UI Builder → add component → "D3 Line Chart"** (category
_Primitives_). Bind `series` to a data resource (or leave it empty to show sample data),
tune the look-and-feel in the property panel, and wire the events under the component's
**Events** section.

> If you scaffolded a fresh project with `snc ui-component project` instead, copy the
> `src/`, `now-ui.json`, and `server/` files from here over the generated ones.

---

## Data shape (`series` property)

```jsonc
[
  {
    "name": "Submitted",
    "color": "#2E93fA",
    "data": [
      { "label": "Jan", "value": 44 },
      { "label": "Feb", "value": 55 },
    ],
  },
  {
    "name": "Resolved",
    "color": "#66DA26",
    "data": [
      { "label": "Jan", "value": 35 },
      { "label": "Feb", "value": 41 },
    ],
  },
]
```

Each line is one series; each point is `{ label, value }`. With the default **Category**
x-axis, the x positions are the union of the series' `label`s. Leave `series` empty/unbound
to render built-in sample data. Use **Series layout** = `overlaid` or `stacked` for multiple
series.

### Does the data format differ from the column chart? **No — it's identical.**

The line chart accepts the **exact same** `series` array as the D3 Column Chart, so anything
that already feeds the column chart feeds this with **zero changes**. The only difference is
an **optional, additive** field:

|             | Column chart       | Line chart                                    |
| ----------- | ------------------ | --------------------------------------------- |
| Point shape | `{ label, value }` | `{ label, value }` — same                     |
| Extra       | —                  | optional `{ ..., "x": <number \| ISO date> }` |

The `x` field is **only read** when you set **Data · X-axis type** to **Linear** or **Time**
(for true proportional/time spacing). With the default **Category** axis, `x` is ignored and
the payload is byte-for-byte the column chart's. Example with `x`:

```jsonc
{
  "name": "Open",
  "data": [
    { "label": "Jan 2025", "value": 44, "x": "2025-01-01" },
    { "label": "Feb 2025", "value": 55, "x": "2025-02-01" },
  ],
}
```

---

## Feeding data from the platform (Data Transform)

You rarely want to hand-write `series`. The recommended pattern turns real table data into
`series` JSON **on the server** and binds it straight to _Data · Series data_. All transform
logic lives in a reusable **Script Include** (`server/D3ChartData.js`); a **Transform data
resource** calls it and exposes its output to UI Builder.

```
Table ──GlideAggregate──▶ D3ChartData (Script Include) ──series JSON──▶ Transform data resource
                                                                              │ @data.<name>.output
                                                                              ▼
                                                                    Data · Series data
```

> **The Script Include is shared with the column chart.** `server/D3ChartData.js` is a
> backward-compatible **superset** of the column chart's `D3ChartData`. If you already
> created that global Script Include, just paste this version over it — nothing the column
> chart relies on changes; it only **adds** the optional `xAxis` input (which emits the
> per-point `x`). One Script Include can serve both components.

Server-side source files live in **`server/`**:

| File                                           | What it is                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------- |
| `server/D3ChartData.js`                        | Script Include — `fromAggregate()`, `fromRows()`, `fromIndicator()` |
| `server/d3-line-chart-data.transform.js`       | Table-aggregate data resource script                                |
| `server/d3-line-chart-data.properties.json`    | Table-aggregate data resource inputs                                |
| `server/d3-line-chart-data-pa.transform.js`    | Performance Analytics data resource script                          |
| `server/d3-line-chart-data-pa.properties.json` | Performance Analytics data resource inputs                          |
| `server/sanity-test.background.js`             | Verify the table-aggregate transforms                               |
| `server/sanity-test-pa.background.js`          | Verify the PA transform + dump `pa_scores` fields                   |

### Setup (one time)

1. **Create the Script Include** (or reuse the column chart's). _System Definition → Script
   Includes → New_. Name it `D3ChartData`, set **Accessible from = All application scopes**,
   **Client callable = false**, and paste `server/D3ChartData.js`. Save.
2. **Create the Transform data resource.** In UI Builder: **Add data resource → Transform**
   (creates a `sys_ux_data_broker_transform` record).
   - Name it e.g. `D3 Line Chart Data`, leave **Mutates server data** unchecked (read-only).
   - Paste `server/d3-line-chart-data.transform.js` into the **Script** field.
   - Paste the **bare JSON array** from `server/d3-line-chart-data.properties.json` into the
     **Properties** field (must be just the `[ … ]` array).
3. **Create the execute ACL** (required — the resource won't run without it):
   - Get the data broker's **sys_id** (`sys_ux_data_broker_transform.list` → open → copy sys_id).
   - **Elevate roles:** profile menu → **Elevate role** → **security_admin**.
   - **System Security → Access Control (ACL) → New**: **Type** = `ux_data_broker`,
     **Operation** = `execute`, **Name** = paste the data broker **sys_id** (click the padlock
     to switch Name to free text), **Active** = true, and add one permissive criterion
     (e.g. Security Attribute **`UserIsAuthenticated`**). **Submit**, then reload UI Builder.

### Use it: aggregate a table

- **Bind:** _Data · Series data_ → `@data.d3_line_chart_data.output` (use your resource's name).
- **Time series example — incidents opened per day:** `table` = `incident`,
  `categoryField` = `opened_at`, `metric` = `count`, `useDisplayValue` = **false**,
  `xAxis` = `time`, `sort` = `label-asc`. Then set the component's **Data · X-axis type** =
  **Time**. → one continuous time line.
- **Category example — incidents by priority, split by state:** `categoryField` = `priority`,
  `seriesField` = `state`, `xAxis` = `category` (default). → one line per state.

`fromAggregate(cfg)` inputs (all exposed as data-resource inputs): `table`, `filter`,
`categoryField`, `seriesField`, `metric` (`count`/`sum`/`avg`/`min`/`max`), `valueField`,
`seriesName`, `useDisplayValue`, **`xAxis`** (`category`/`linear`/`time`), `colors`,
`maxCategories`, `sort`.

### Use it: reshape rows you already have

```js
function transform(input) {
  return new global.D3ChartData().fromRows(input.rows, {
    categoryField: "month",
    seriesField: "team",
    valueField: "count",
    xAxis: "linear",
  });
}
```

### Use it: Performance / Platform Analytics indicators

Create a **second** Transform data resource (e.g. `D3 Line Chart Data (PA)`) using
`server/d3-line-chart-data-pa.transform.js` + `…-pa.properties.json` (and its own execute
ACL). For a true time series, set `mode` = `trend`, `indicators` = sys_ids/names,
`lastPeriods` = e.g. `12`, **`xAxis` = `time`**, and the component's **X-axis type** = **Time**.
Modes: `trend` (one line per indicator over periods), `latest` (one point per indicator),
`breakdown` (one point per breakdown element). `source` = `auto`/`scores`/`scorecard` works
exactly as in the column chart.

### Verify

Run `server/sanity-test.background.js` (and `…-pa.background.js`) in _Scripts - Background_
(Global scope) to log the `series` JSON — including the emitted `x` — before wiring it in.

> **Note:** these are **platform records** (Script Include / data resource / ACL), not part
> of the component bundle that `snc ui-component deploy` ships. Create them on the instance as
> above; the `server/` files are the version-controlled source.

---

## Configure properties

Panel labels are **prefixed by section** (`Display · …`, `Markers · …`, etc.) to mimic the
native Data Visualization layout. Each entry lists the panel label, the property `name`, the
default, and how to use it.

> **D3 format specifiers** — several properties accept a
> [d3-format](https://github.com/d3/d3-format#locale_format) number string (`.0f`, `,.0f`,
> `$,.0f`, `.0%`, `.2s`) or, for a Time x-axis, a
> [d3-time-format](https://github.com/d3/d3-time-format) string (`%b %Y`, `%m/%d`, `%H:%M`).

### Data

| Property      | `name`         | Default         | Description                                                                                                                                  |
| ------------- | -------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Series data   | `series`       | built-in sample | Array of series `{ name, color, data: [ { label, value, x? } ] }`. Bind to a data resource or edit inline. Leave empty to render the sample. |
| Series layout | `seriesLayout` | `Overlaid`      | **Overlaid** (independent lines) or **Stacked** (each series stacked on the previous; best with Area fill on).                               |
| Stack offset  | `stackOffset`  | `None`          | _Stacked only._ **None** = raw totals; **100% (expand)** = normalized to percent; **Diverging (+/−)** = negatives below the zero line.       |
| X-axis type   | `xAxisType`    | `Category`      | **Category** (labels), **Linear** (numeric `x`), or **Time** (date `x`). Linear/Time give proportional spacing for irregular data.           |

### Header & border

| Property         | `name`             | Default            |
| ---------------- | ------------------ | ------------------ |
| Title            | `chartTitle`       | `Tickets by Month` |
| Title font size  | `titleFontSize`    | `18`               |
| Title color      | `titleColor`       | `#374151`          |
| Width            | `componentWidth`   | `50%`              |
| Padding          | `componentPadding` | `12px`             |
| Background color | `backgroundColor`  | `transparent`      |
| Border color     | `borderColor`      | blank              |
| Border width     | `borderWidth`      | `0`                |
| Border radius    | `borderRadius`     | `0`                |

### Display

| Property                | `name`                       | Default                  | Description                                                                                                                                |
| ----------------------- | ---------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Chart height (px)       | `chartHeight`                | `360`                    | Height of the chart in pixels.                                                                                                             |
| Curve type              | `curveType`                  | `Linear`                 | **Linear**, **Smooth (Catmull-Rom)**, **Monotone (no overshoot)**, **Basis (spline)**, **Step (center)**, **Step before**, **Step after**. |
| Line width (px)         | `lineWidth`                  | `2.5`                    | Stroke width of each line.                                                                                                                 |
| Line style              | `lineStyle`                  | `Solid`                  | **Solid**, **Dashed**, **Dotted**, **Dash-dot**.                                                                                           |
| Line opacity            | `lineOpacity`                | `1`                      | 0 (transparent) → 1 (solid).                                                                                                               |
| Connect gaps            | `connectNulls`               | `false`                  | On bridges missing/null points; Off leaves a visible gap.                                                                                  |
| Drop shadow             | `dropShadow`                 | `false`                  | Soft drop shadow on the lines.                                                                                                             |
| Shadow color / blur     | `shadowColor` / `shadowBlur` | `rgba(0,0,0,0.25)` / `4` | When drop shadow on.                                                                                                                       |
| Hover highlight         | `hoverHighlight`             | `true`                   | Thicken the line + enlarge the marker on hover.                                                                                            |
| Hover color             | `hoverColor`                 | blank                    | Color on hover. Blank = auto-brighten the line's color.                                                                                    |
| Dim others on hover     | `hoverDimOthers`             | `false`                  | Fade the other lines while hovering one.                                                                                                   |
| Animate                 | `animate`                    | `true`                   | Draw lines in (left-to-right reveal) on first render and data change.                                                                      |
| Animation duration (ms) | `animationDuration`          | `800`                    |                                                                                                                                            |
| Animation easing        | `animationEasing`            | `Cubic out`              | Linear, Cubic out, Cubic in-out, Quad out, Exp out, Back out, Bounce out, Elastic out.                                                     |
| Animation stagger (ms)  | `animationStagger`           | `0`                      | Delay between series for a cascade.                                                                                                        |
| Base font family        | `fontFamily`                 | blank                    | Inherit from the page when blank.                                                                                                          |

### Markers

| Property     | `name`        | Default  | Description                                                |
| ------------ | ------------- | -------- | ---------------------------------------------------------- |
| Show markers | `showMarkers` | `true`   | Draw a marker at each point.                               |
| Shape        | `markerShape` | `Circle` | Circle, Square, Diamond, Triangle.                         |
| Size (px)    | `markerSize`  | `6`      |                                                            |
| Style        | `markerStyle` | `Filled` | **Filled** or **Hollow** (white center + colored outline). |

### Area

| Property        | `name`          | Default    | Description                                                 |
| --------------- | --------------- | ---------- | ----------------------------------------------------------- |
| Fill under line | `areaFill`      | `false`    | Turns it into an area chart (always on for Stacked layout). |
| Fill style      | `areaFillStyle` | `Gradient` | **Solid** or **Gradient** (fades down to transparent).      |
| Fill opacity    | `areaOpacity`   | `0.25`     | Opacity for solid fill / gradient top stop.                 |

### Colors

| Property              | `name`            | Default     | Description                                                                                         |
| --------------------- | ----------------- | ----------- | --------------------------------------------------------------------------------------------------- |
| Use per-series colors | `useSeriesColors` | `true`      | Use each series' own `color` when present.                                                          |
| Color scheme          | `colorScheme`     | `Custom`    | A built-in D3 scheme (Category10, Tableau10, Set2, Set3, Paired, Dark2, Pastel1, Accent) or Custom. |
| Color palette         | `colorPalette`    | 6-color set | JSON array used when _Use per-series colors_ is off and scheme is Custom.                           |

### X-axis

| Property            | `name`           | Default | Description                                                                         |
| ------------------- | ---------------- | ------- | ----------------------------------------------------------------------------------- |
| Title               | `xAxisLabel`     | blank   |                                                                                     |
| Tick format         | `xAxisFormat`    | blank   | Linear: a d3-format number spec; Time: a d3-time-format spec. Ignored for Category. |
| Tick label rotation | `xTickRotation`  | `0`     | Degrees (e.g. -45).                                                                 |
| Tick label interval | `xTickInterval`  | `1`     | _Category only:_ show every Nth label.                                              |
| Max tick labels     | `maxXTicks`      | `0`     | Cap the number of x labels (`0` = no cap).                                          |
| Show gridlines      | `showXGridlines` | `false` | Vertical gridlines.                                                                 |

### Y-axis

| Property             | `name`                   | Default   | Description                              |
| -------------------- | ------------------------ | --------- | ---------------------------------------- |
| Title                | `yAxisLabel`             | blank     |                                          |
| Scale type           | `yScaleType`             | `Linear`  | Linear, Logarithmic, Square root.        |
| Minimum / Maximum    | `yMin` / `yMax`          | automatic | Fixed bounds; points beyond are clamped. |
| Mark clipped points  | `clampOverflowIndicator` | `false`   | Mark points clamped by explicit bounds.  |
| Tick count           | `yTickCount`             | `5`       |                                          |
| Explicit tick values | `yAxisTickValues`        | blank     | JSON array, e.g. `[0,25,50,75,100]`.     |
| Label format         | `yAxisFormat`            | blank     | D3 number format for y tick labels.      |
| Show gridlines       | `showGridlines`          | `true`    | Horizontal gridlines.                    |
| Gridline color       | `gridColor`              | `#e5e7eb` |                                          |

### Axes / Legend / Data label

| Property                   | `name`                            | Default                              |
| -------------------------- | --------------------------------- | ------------------------------------ |
| Axis line color            | `axisColor`                       | `#6b7280`                            |
| Axis text color            | `axisTextColor`                   | `#6b7280`                            |
| Axis font size / family    | `axisFontSize` / `axisFontFamily` | `12` / blank                         |
| Show legend                | `showLegend`                      | `true`                               |
| Legend position            | `legendPosition`                  | `Bottom` (Top / Right / Bottom)      |
| Legend font size           | `legendFontSize`                  | `12`                                 |
| Clickable to toggle series | `legendInteractive`               | `false`                              |
| Show data labels           | `showValueLabels`                 | `false`                              |
| Data label position        | `valueLabelPosition`              | `Above point` (Above / Below / None) |
| Data label format          | `valueLabelFormat`                | blank                                |
| Data label font size       | `labelFontSize`                   | `12`                                 |

### Reference line

| Property | `name`               | Default   | Description                                     |
| -------- | -------------------- | --------- | ----------------------------------------------- |
| Value    | `referenceLineValue` | blank     | A number, or `avg`/`mean` for the data average. |
| Color    | `referenceLineColor` | `#ef4444` |                                                 |
| Label    | `referenceLineLabel` | blank     |                                                 |

### Tooltip

| Property                | `name`                                   | Default                           | Description                                                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Show tooltip            | `showTooltip`                            | `true`                            |                                                                                                                                                                                                                                                                     |
| Mode                    | `tooltipMode`                            | `Shared`                          | **Nearest point** (single point) or **Shared (all series at x)**.                                                                                                                                                                                                   |
| Crosshair guide         | `showCrosshair`                          | `true`                            | Vertical guide line at the hovered x.                                                                                                                                                                                                                               |
| Template                | `tooltipTemplate`                        | `<strong>{label}</strong>…`       | _Nearest-point mode only._ Tokens: `{label}`/`{xLabel}`, `{value}`, `{formattedValue}`, `{seriesName}`, `{seriesIndex}`, `{categoryIndex}`, `{percent}`, `{swatch}`, `{color}`, plus any custom point key. Shared mode shows a bold x heading + one row per series. |
| Follow cursor           | `tooltipFollowCursor`                    | `true`                            |                                                                                                                                                                                                                                                                     |
| Background / Text color | `tooltipBackground` / `tooltipTextColor` | `rgba(17,24,39,0.92)` / `#ffffff` |                                                                                                                                                                                                                                                                     |
| Font size               | `tooltipFontSize`                        | `12`                              |                                                                                                                                                                                                                                                                     |

---

## Events (actions)

| Action          | When                                      | Payload                                                        |
| --------------- | ----------------------------------------- | -------------------------------------------------------------- |
| `CHART_CLICKED` | Click anywhere on the chart (not a point) | `seriesCount`, `categoryCount`                                 |
| `POINT_CLICKED` | Click a data point (drill-in)             | `seriesName`, `label`, `value`, `seriesIndex`, `categoryIndex` |
| `POINT_HOVERED` | Hover a data point                        | `seriesName`, `label`, `value`                                 |

In UI Builder, add an event handler on (for example) `POINT_CLICKED` to navigate, open a
record, or set a page parameter using the payload of the clicked point. In **Shared** tooltip
mode, `POINT_CLICKED`/`POINT_HOVERED` report the series nearest the pointer at that x.

---

## What changed vs. the D3 Column Chart

**Carried over (same names/behavior):** title/border/background, width/padding, chart height,
colors (scheme/palette/per-series), axes (line/text color, font, titles), gridlines, y-axis
(scale type, min/max, tick count/values/format, clamp marker), legend (position, font,
interactive toggle), data labels, reference line, tooltip styling, animation (duration/easing/
stagger), hover highlight + dim-others, drop shadow, x-axis title/rotation/interval/max-ticks.

**Dropped (column-only):** 3D extrusion (`bar3D`/`depth3D`), bar corner radius, bar fill
style/opacity, column/group padding, min bar height, orientation. These have no line analog.

**New (line-specific):** `curveType`, `lineWidth`, `lineStyle`, `lineOpacity`, `connectNulls`
(gap handling), markers (`showMarkers`/`markerShape`/`markerSize`/`markerStyle`), area fill
(`areaFill`/`areaFillStyle`/`areaOpacity`), continuous **X-axis type** (`xAxisType` +
`xAxisFormat`), and the **shared crosshair tooltip** (`tooltipMode`/`showCrosshair`).
`groupMode` → `seriesLayout` (overlaid/stacked areas).
