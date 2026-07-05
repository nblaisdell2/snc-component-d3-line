/**
 * D3 line-chart renderer.
 *
 * `drawChart` fully (re)renders the chart into `container` on every call. It owns
 * the SVG subtree imperatively while the Seismic/snabbdom view only provides the
 * stable host container. Re-rendering on each property change keeps the
 * look-and-feel fully driven by the UI Builder property panel.
 *
 * We import the specific d3 functions we use as NAMED imports (rather than
 * `import * as d3`): the ServiceNow production build tree-shakes a namespace
 * object that's passed around, which would strip methods like `select`.
 *
 * dispatch(actionName, payload) emits the custom actions declared in now-ui.json
 * (CHART_CLICKED / POINT_CLICKED / POINT_HOVERED) so page authors can hook them
 * as event handlers in UI Builder.
 */
import { select } from 'd3-selection';
import { scalePoint, scaleLinear, scaleLog, scaleSqrt, scaleTime } from 'd3-scale';
import {
	schemeCategory10, schemeTableau10, schemeSet2, schemeSet3,
	schemePaired, schemeDark2, schemePastel1, schemeAccent
} from 'd3-scale-chromatic';
import { axisBottom, axisLeft } from 'd3-axis';
import { format } from 'd3-format';
import { timeFormat, isoParse } from 'd3-time-format';
import { color } from 'd3-color';
import {
	line as d3line, area as d3area,
	curveLinear, curveCatmullRom, curveMonotoneX,
	curveStep, curveStepBefore, curveStepAfter, curveBasis
} from 'd3-shape';
import {
	easeLinear, easeCubicOut, easeCubicInOut, easeQuadOut,
	easeExpOut, easeBackOut, easeBounceOut, easeElasticOut
} from 'd3-ease';

// Named categorical schemes selectable via the `colorScheme` property.
const COLOR_SCHEMES = {
	category10: schemeCategory10,
	tableau10: schemeTableau10,
	set2: schemeSet2,
	set3: schemeSet3,
	paired: schemePaired,
	dark2: schemeDark2,
	pastel1: schemePastel1,
	accent: schemeAccent
};

// Easing curves selectable via the `animationEasing` property.
const EASINGS = {
	linear: easeLinear,
	cubicOut: easeCubicOut,
	cubicInOut: easeCubicInOut,
	quadOut: easeQuadOut,
	expOut: easeExpOut,
	backOut: easeBackOut,
	bounceOut: easeBounceOut,
	elasticOut: easeElasticOut
};

// Curve generators selectable via the `curveType` property.
const CURVES = {
	linear: curveLinear,
	smooth: curveCatmullRom.alpha(0.5),
	monotone: curveMonotoneX,
	basis: curveBasis,
	step: curveStep,
	stepBefore: curveStepBefore,
	stepAfter: curveStepAfter
};

const num = (v, fallback) => {
	const n = typeof v === 'string' ? parseFloat(v) : v;
	return Number.isFinite(n) ? n : fallback;
};

const isBlank = (v) => v === undefined || v === null || v === '';

/** Parse a point's `x` into a Date (number = epoch ms, string = ISO/date string). */
const parseDate = (v) => {
	if (v === undefined || v === null || v === '') return null;
	if (typeof v === 'number') return new Date(v);
	if (v instanceof Date) return v;
	const iso = isoParse(String(v));
	if (iso) return iso;
	const d = new Date(String(v));
	return isNaN(d.getTime()) ? null : d;
};

/** Marker path centered at (cx,cy) with "radius" r, for the chosen shape. */
const symbolPath = (shape, cx, cy, r) => {
	if (shape === 'square') {
		return `M${cx - r},${cy - r}h${2 * r}v${2 * r}h${-2 * r}z`;
	}
	if (shape === 'diamond') {
		return `M${cx},${cy - r}L${cx + r},${cy}L${cx},${cy + r}L${cx - r},${cy}z`;
	}
	if (shape === 'triangle') {
		return `M${cx},${cy - r}L${cx + r},${cy + r}L${cx - r},${cy + r}z`;
	}
	// circle (default) as an arc path so every marker is a uniform <path>
	return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0z`;
};

/** Least-squares linear regression over [{x,y}] -> { m, b } or null. */
const linearRegression = (pairs) => {
	const cleaned = pairs.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
	const n = cleaned.length;
	if (n < 2) return null;
	let sx = 0;
	let sy = 0;
	let sxy = 0;
	let sxx = 0;
	for (let i = 0; i < n; i++) { sx += cleaned[i].x; sy += cleaned[i].y; sxy += cleaned[i].x * cleaned[i].y; sxx += cleaned[i].x * cleaned[i].x; }
	const denom = n * sxx - sx * sx;
	if (denom === 0) return null;
	const m = (n * sxy - sx * sy) / denom;
	const b = (sy - m * sx) / n;
	return { m, b };
};

export function drawChart(container, props, dispatch) {
	// ----- normalize props (values may arrive as strings from the panel) -----
	const legendInteractive = props.legendInteractive === true;
	const allSeries = (Array.isArray(props.series) ? props.series.filter((s) => s && Array.isArray(s.data)) : [])
		.map((s, i) => Object.assign({}, s, { _idx: i }));
	const nameOf = (s) => s.name || `Series ${s._idx + 1}`;
	const hidden = legendInteractive
		? (container.__lcHidden instanceof Set ? container.__lcHidden : (container.__lcHidden = new Set()))
		: new Set();
	const series = allSeries.filter((s) => !hidden.has(nameOf(s)));

	const stacked = props.seriesLayout === 'stacked';
	const xAxisType = ['category', 'linear', 'time'].includes(props.xAxisType) ? props.xAxisType : 'category';
	const yScaleType = ['linear', 'log', 'sqrt'].includes(props.yScaleType) ? props.yScaleType : 'linear';
	const stackOffset = ['none', 'expand', 'diverging'].includes(props.stackOffset) ? props.stackOffset : 'none';
	const colorScheme = props.colorScheme || 'custom';
	const xTickRotation = Math.max(-90, Math.min(90, num(props.xTickRotation, 0)));
	const xTickInterval = Math.max(1, Math.round(num(props.xTickInterval, 1)));
	const maxXTicks = Math.max(0, Math.round(num(props.maxXTicks, 0)));
	const palette = Array.isArray(props.colorPalette) && props.colorPalette.length
		? props.colorPalette
		: ['#2E93fA', '#66DA26', '#546E7A', '#E91E63', '#FF9800', '#9C27B0'];
	const effectivePalette = (colorScheme !== 'custom' && COLOR_SCHEMES[colorScheme]) ? COLOR_SCHEMES[colorScheme] : palette;
	const useSeriesColors = props.useSeriesColors !== false;
	const yTickCount = Math.max(1, Math.round(num(props.yTickCount, 5)));
	const titleFontSize = num(props.titleFontSize, 18);
	const labelFontSize = num(props.labelFontSize, 12);
	const shadowBlur = Math.max(0, num(props.shadowBlur, 4));
	const animationDuration = Math.max(0, num(props.animationDuration, 800));
	const animate = props.animate !== false && animationDuration > 0;
	const animationStagger = Math.max(0, num(props.animationStagger, 0));
	const easeFn = EASINGS[props.animationEasing] || easeCubicOut;

	// line look-and-feel
	const curve = CURVES[props.curveType] || curveLinear;
	const lineWidth = Math.max(0.5, num(props.lineWidth, 2.5));
	const lineOpacity = Math.max(0, Math.min(1, num(props.lineOpacity, 1)));
	const connectNulls = props.connectNulls === true;
	const lineStyle = ['solid', 'dashed', 'dotted', 'dashdot'].includes(props.lineStyle) ? props.lineStyle : 'solid';
	const dashFor = (w) => {
		if (lineStyle === 'dashed') return `${w * 2.6},${w * 1.8}`;
		if (lineStyle === 'dotted') return `0.1,${w * 2}`;
		if (lineStyle === 'dashdot') return `${w * 2.6},${w * 1.6},0.1,${w * 1.6}`;
		return null;
	};
	const dashCap = lineStyle === 'dotted' || lineStyle === 'dashdot' ? 'round' : 'butt';

	// markers
	const showMarkers = props.showMarkers !== false;
	const markerShape = ['circle', 'square', 'diamond', 'triangle'].includes(props.markerShape) ? props.markerShape : 'circle';
	const markerR = Math.max(1, num(props.markerSize, 6) / 2);
	const markerHollow = props.markerStyle === 'hollow';

	// area
	const areaFill = props.areaFill === true || stacked; // stacked layout always fills
	const areaGradient = props.areaFillStyle !== 'solid';
	const areaOpacity = Math.max(0, Math.min(1, num(props.areaOpacity, 0.25)));

	const valueLabelPosition = ['above', 'below', 'none'].includes(props.valueLabelPosition) ? props.valueLabelPosition : 'above';
	const showXGridlines = props.showXGridlines === true;
	const hoverDimOthers = props.hoverDimOthers === true;
	const clampOverflowIndicator = props.clampOverflowIndicator === true;
	const showTrendLine = props.showTrendLine === true;
	const trendLineColor = props.trendLineColor || '';

	const yAxisTickValues = Array.isArray(props.yAxisTickValues)
		? props.yAxisTickValues.map((v) => num(v, NaN)).filter((v) => Number.isFinite(v))
		: [];
	const hasYTickVals = yAxisTickValues.length > 0;

	const refColor = props.referenceLineColor || '#ef4444';
	const refLabel = props.referenceLineLabel || '';
	let refValue = null;
	if (!isBlank(props.referenceLineValue)) {
		const rs = String(props.referenceLineValue).trim().toLowerCase();
		if (rs === 'avg' || rs === 'mean') {
			let sum = 0;
			let cnt = 0;
			series.forEach((s) => s.data.forEach((d) => { const v = num(d.value, NaN); if (Number.isFinite(v)) { sum += v; cnt += 1; } }));
			refValue = cnt ? sum / cnt : null;
		} else {
			const n = num(props.referenceLineValue, NaN);
			refValue = Number.isFinite(n) ? n : null;
		}
	}
	const dropShadow = props.dropShadow === true;
	const showGridlines = props.showGridlines !== false;
	const showLegend = props.showLegend !== false && allSeries.length > 0;
	const showValueLabels = props.showValueLabels === true;
	const hoverHighlight = props.hoverHighlight !== false;
	const legendPosition = ['top', 'right', 'bottom'].includes(props.legendPosition) ? props.legendPosition : 'bottom';
	const axisColor = props.axisColor || '#6b7280';
	const gridColor = props.gridColor || '#e5e7eb';
	const backgroundColor = props.backgroundColor || 'transparent';
	const fontFamily = props.fontFamily || 'inherit';
	const chartTitle = props.chartTitle || '';
	const xAxisLabel = props.xAxisLabel || '';
	const yAxisLabel = props.yAxisLabel || '';
	const hoverColor = props.hoverColor || '';
	const showTooltip = props.showTooltip !== false;
	const tooltipMode = props.tooltipMode === 'point' ? 'point' : 'axis';
	const showCrosshair = props.showCrosshair !== false;
	const tooltipTemplate = isBlank(props.tooltipTemplate)
		? '<strong>{label}</strong><br/>{swatch}{seriesName}: {formattedValue}'
		: props.tooltipTemplate;
	const tooltipFollowCursor = props.tooltipFollowCursor !== false;
	const tooltipBackground = props.tooltipBackground || 'rgba(17,24,39,0.92)';
	const tooltipTextColor = props.tooltipTextColor || '#ffffff';
	const tooltipFontSize = num(props.tooltipFontSize, 12);
	const dateFormatSpec = isBlank(props.dateFormat) ? '%b %-d, %Y' : props.dateFormat;
	let fmtDate;
	try { fmtDate = timeFormat(dateFormatSpec); } catch (e) { fmtDate = timeFormat('%b %-d, %Y'); }
	const titleColor = props.titleColor || '#374151';
	const axisTextColor = props.axisTextColor || '#6b7280';
	const axisFontSize = num(props.axisFontSize, 12);
	const axisFontFamily = props.axisFontFamily || fontFamily;
	const legendFontSize = num(props.legendFontSize, 12);

	const makeFmt = (spec) => {
		if (isBlank(spec)) return (n) => `${n}`;
		try { return format(spec); } catch (e) { return (n) => `${n}`; }
	};
	const fmt = makeFmt(props.valueLabelFormat);
	const yFmt = (stacked && stackOffset === 'expand' && isBlank(props.yAxisFormat))
		? format('.0%')
		: makeFmt(props.yAxisFormat);

	const colorFor = (s, i) => (useSeriesColors && s && s.color ? s.color : effectivePalette[i % effectivePalette.length]);
	const hoverStroke = (base) => {
		if (hoverColor) return hoverColor;
		const c = color(base);
		return c ? c.brighter(0.5).toString() : base;
	};

	// ----- clear previous render -----
	const root = select(container);
	root.selectAll('*').remove();

	// ----- dimensions -----
	const rect = container.getBoundingClientRect();
	const measuredW = Math.floor(rect.width) || container.clientWidth || 0;
	const width = Math.max(220, measuredW || 600);
	const height = Math.max(120, num(props.chartHeight, 360));

	// ----- build the ordered X keys (the shared x positions) -----
	// xKeys: [{ key, label, xv }] where xv is the value the x-scale consumes
	// (label string for category, number for linear, Date for time). Each series
	// is later aligned to these keys so stacking, the shared tooltip and the
	// crosshair all line up.
	let xKeys = [];
	const fmtNum = makeFmt(props.xAxisFormat);
	const tFmt = isBlank(props.xAxisFormat) ? null : timeFormat(props.xAxisFormat);
	if (xAxisType === 'category') {
		const seen = {};
		series.forEach((s) => s.data.forEach((d) => {
			const l = d.label;
			if (l !== undefined && l !== null && !seen[l]) { seen[l] = true; xKeys.push({ key: String(l), label: String(l), xv: String(l) }); }
		}));
	} else {
		const map = {};
		series.forEach((s) => s.data.forEach((d, i) => {
			let xv;
			let kn;
			if (xAxisType === 'time') {
				const dt = parseDate(d.x);
				if (!dt) return;
				kn = dt.getTime();
				xv = dt;
			} else {
				kn = num(d.x, i);
				xv = kn;
			}
			if (!(kn in map)) { map[kn] = { key: String(kn), kn, xv }; }
		}));
		xKeys = Object.keys(map).map((k) => map[k]).sort((a, b) => a.kn - b.kn);
		xKeys.forEach((k) => {
			k.label = xAxisType === 'time'
				? (tFmt ? tFmt(k.xv) : timeFormat('%b %d')(k.xv))
				: (isBlank(props.xAxisFormat) ? String(k.xv) : fmtNum(k.xv));
		});
	}
	xKeys.forEach((k) => { k.ttLabel = xAxisType === 'time' ? fmtDate(k.xv) : k.label; });

	// per-series lookup: key -> { value, raw }
	const seriesMaps = series.map((s) => {
		const m = {};
		s.data.forEach((d, i) => {
			let key;
			if (xAxisType === 'category') key = String(d.label);
			else if (xAxisType === 'time') { const dt = parseDate(d.x); if (!dt) return; key = String(dt.getTime()); }
			else key = String(num(d.x, i));
			const v = num(d.value, NaN);
			m[key] = { value: v, raw: d };
		});
		return m;
	});

	// ----- root svg + click target -----
	const svg = root
		.append('svg')
		.attr('class', 'lc-svg')
		.attr('width', width)
		.attr('height', height)
		.attr('viewBox', `0 0 ${width} ${height}`)
		.style('font-family', fontFamily)
		.style('display', 'block')
		.on('click', () => {
			dispatch('CHART_CLICKED', { seriesCount: series.length, categoryCount: xKeys.length });
		});

	svg.append('rect')
		.attr('class', 'lc-bg')
		.attr('width', width)
		.attr('height', height)
		.attr('fill', backgroundColor);

	if (dropShadow) {
		const defs = svg.append('defs');
		const filter = defs.append('filter')
			.attr('id', 'lc-shadow')
			.attr('x', '-30%').attr('y', '-30%')
			.attr('width', '160%').attr('height', '160%');
		filter.append('feDropShadow')
			.attr('dx', 0).attr('dy', 1)
			.attr('stdDeviation', shadowBlur)
			.attr('flood-color', props.shadowColor || 'rgba(0,0,0,0.25)');
	}

	if (!series.length || !xKeys.length) {
		svg.append('text')
			.attr('x', width / 2).attr('y', height / 2)
			.attr('text-anchor', 'middle')
			.attr('fill', axisColor)
			.style('font-size', `${labelFontSize}px`)
			.text('No data to display');
		return;
	}

	// ----- layout margins -----
	const margin = { top: 12, right: 16, bottom: Math.max(24, axisFontSize + 12), left: Math.max(48, axisFontSize * 3) };
	const longestX = xKeys.reduce((m, k) => Math.max(m, String(k.label).length), 0);
	const rotatedExtent = xTickRotation
		? Math.round(Math.sin(Math.abs(xTickRotation) * Math.PI / 180) * longestX * axisFontSize * 0.6)
		: 0;
	if (rotatedExtent) margin.bottom += rotatedExtent;
	if (chartTitle) margin.top += titleFontSize + 22;
	if (xAxisLabel) margin.bottom += axisFontSize + 10;
	if (yAxisLabel) margin.left += axisFontSize + 8;
	if (showValueLabels && valueLabelPosition !== 'none') margin.top += labelFontSize + 6;

	const legendRowH = legendFontSize + 12;
	const allSeriesNames = allSeries.map((s) => nameOf(s));
	const legendItemW = (name) => 18 + name.length * (legendFontSize * 0.62) + 16;
	if (showLegend) {
		if (legendPosition === 'top') margin.top += legendRowH;
		else if (legendPosition === 'bottom') margin.bottom += legendRowH + 12;
		else margin.right += Math.min(180, Math.max(...allSeriesNames.map(legendItemW)) + 8);
	}

	const innerW = Math.max(10, width - margin.left - margin.right);
	const innerH = Math.max(10, height - margin.top - margin.bottom);
	const plot = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

	// ----- x scale -----
	let x;
	if (xAxisType === 'category') {
		x = scalePoint().domain(xKeys.map((k) => k.xv)).range([0, innerW]).padding(0.5);
	} else if (xAxisType === 'time') {
		const autoLo = xKeys[0].xv;
		const autoHi = xKeys[xKeys.length - 1].xv;
		const lo = isBlank(props.xMin) ? autoLo : new Date(num(props.xMin, +autoLo));
		const hi = isBlank(props.xMax) ? autoHi : new Date(num(props.xMax, +autoHi));
		x = scaleTime().domain([lo, hi]).range([0, innerW]);
	} else {
		const lo = isBlank(props.xMin) ? xKeys[0].xv : num(props.xMin, xKeys[0].xv);
		const hi = isBlank(props.xMax) ? xKeys[xKeys.length - 1].xv : num(props.xMax, xKeys[xKeys.length - 1].xv);
		x = scaleLinear().domain([lo, hi]).range([0, innerW]);
	}
	xKeys.forEach((k) => { k.px = x(k.xv); });

	// ----- value (y) domain -----
	const expandMode = stacked && stackOffset === 'expand';
	let dataMin = 0;
	let dataMax = 0;
	let minPos = Infinity;
	series.forEach((s) => s.data.forEach((d) => { const v = num(d.value, NaN); if (v > 0 && v < minPos) minPos = v; }));
	if (stacked) {
		if (expandMode) {
			dataMax = 1;
		} else if (stackOffset === 'diverging') {
			xKeys.forEach((k) => {
				let pos = 0;
				let neg = 0;
				seriesMaps.forEach((m) => { const c = m[k.key]; const v = c && Number.isFinite(c.value) ? c.value : 0; if (v >= 0) pos += v; else neg += v; });
				dataMax = Math.max(dataMax, pos);
				dataMin = Math.min(dataMin, neg);
			});
		} else {
			xKeys.forEach((k) => {
				let tot = 0;
				seriesMaps.forEach((m) => { const c = m[k.key]; const v = c && Number.isFinite(c.value) ? c.value : 0; tot += Math.max(0, v); });
				dataMax = Math.max(dataMax, tot);
			});
		}
	} else {
		series.forEach((s) => s.data.forEach((d) => { const v = num(d.value, NaN); if (Number.isFinite(v)) { dataMin = Math.min(dataMin, v); dataMax = Math.max(dataMax, v); } }));
	}
	const yLo = expandMode ? 0 : (isBlank(props.yMin) ? Math.min(0, dataMin) : num(props.yMin, Math.min(0, dataMin)));
	const yHi = expandMode ? 1 : (isBlank(props.yMax) ? dataMax || 1 : num(props.yMax, dataMax || 1));

	// ----- value scale (linear | log | sqrt) -----
	const valRange = [innerH, 0];
	const autoBounds = isBlank(props.yMin) && isBlank(props.yMax) && !expandMode;
	let y;
	let valBase;
	if (yScaleType === 'log') {
		const floor = Number.isFinite(minPos) ? minPos : 1;
		const lo = isBlank(props.yMin) ? floor : Math.max(1e-6, num(props.yMin, floor));
		const hi = isBlank(props.yMax) ? (dataMax || 10) : num(props.yMax, dataMax || 10);
		y = scaleLog().domain([lo, Math.max(hi, lo * 10)]).range(valRange).clamp(true);
		if (autoBounds) y.nice();
		valBase = y.domain()[0];
	} else if (yScaleType === 'sqrt') {
		y = scaleSqrt().domain([yLo, yHi]).range(valRange).clamp(true);
		if (autoBounds) y.nice(yTickCount);
		valBase = Math.max(yLo, 0);
	} else {
		y = scaleLinear().domain([yLo, yHi]).range(valRange).clamp(true);
		if (autoBounds) y.nice(yTickCount);
		valBase = Math.max(yLo, 0);
	}
	const valueTicks = (gen) => (hasYTickVals ? gen.tickValues(yAxisTickValues) : gen.ticks(yTickCount));

	// ----- x tick thinning (category only) -----
	let catInterval = xTickInterval;
	if (maxXTicks > 0 && xKeys.length > maxXTicks) {
		catInterval = Math.max(catInterval, Math.ceil(xKeys.length / maxXTicks));
	}
	const xTickVals = xAxisType === 'category'
		? xKeys.filter((k, i) => i % catInterval === 0).map((k) => k.xv)
		: null;

	// ----- gridlines -----
	if (showGridlines) {
		const grid = plot.append('g').attr('class', 'lc-grid')
			.call(valueTicks(axisLeft(y)).tickSize(-innerW).tickFormat(''));
		grid.call((g) => g.select('.domain').remove())
			.call((g) => g.selectAll('line').attr('stroke', gridColor).attr('stroke-dasharray', '2,2'));
	}
	if (showXGridlines) {
		const xg = axisBottom(x).tickSize(-innerH).tickFormat('');
		if (xAxisType === 'category') xg.tickValues(xTickVals); else xg.ticks(maxXTicks > 0 ? maxXTicks : 6);
		const xgrid = plot.append('g').attr('class', 'lc-grid lc-grid-x')
			.attr('transform', `translate(0,${innerH})`).call(xg);
		xgrid.call((g) => g.select('.domain').remove())
			.call((g) => g.selectAll('line').attr('stroke', gridColor).attr('stroke-dasharray', '2,2'));
	}

	// ----- axes -----
	const xAxisGen = axisBottom(x).tickSizeOuter(0);
	if (xAxisType === 'category') xAxisGen.tickValues(xTickVals);
	else {
		xAxisGen.ticks(maxXTicks > 0 ? maxXTicks : 6);
		if (xAxisType === 'time' && tFmt) xAxisGen.tickFormat(tFmt);
		else if (xAxisType === 'linear' && !isBlank(props.xAxisFormat)) xAxisGen.tickFormat(fmtNum);
	}
	const xAxis = plot.append('g').attr('class', 'lc-axis lc-axis-x')
		.attr('transform', `translate(0,${innerH})`).call(xAxisGen);
	const yAxis = plot.append('g').attr('class', 'lc-axis lc-axis-y')
		.call(valueTicks(axisLeft(y)).tickFormat(yFmt));

	[xAxis, yAxis].forEach((axis) => {
		axis.selectAll('path,line').attr('stroke', axisColor);
		axis.selectAll('text').attr('fill', axisTextColor)
			.style('font-size', `${axisFontSize}px`).style('font-family', axisFontFamily);
	});

	if (xTickRotation !== 0) {
		const anchor = xTickRotation < 0 ? 'end' : (xTickRotation > 0 ? 'start' : 'middle');
		xAxis.selectAll('text')
			.attr('transform', `rotate(${xTickRotation})`)
			.style('text-anchor', anchor)
			.attr('dx', xTickRotation < 0 ? '-0.4em' : (xTickRotation > 0 ? '0.4em' : null))
			.attr('dy', Math.abs(xTickRotation) >= 60 ? '0.3em' : '0.6em');
	}

	// ----- build per-series aligned point arrays + stacking -----
	// pts[seriesIndex] = [{ xKey, key, label, value, defined, px, py, py0, py1, raw }]
	const baseline = y(valBase);
	const pts = series.map(() => []);
	if (stacked) {
		xKeys.forEach((k) => {
			let cum = 0;
			let posCum = 0;
			let negCum = 0;
			const expandTotal = expandMode
				? (seriesMaps.reduce((acc, m) => { const c = m[k.key]; return acc + (c && Number.isFinite(c.value) ? c.value : 0); }, 0) || 1)
				: 1;
			series.forEach((s, si) => {
				const cell = seriesMaps[si][k.key];
				const value = cell && Number.isFinite(cell.value) ? cell.value : 0;
				let v0;
				let v1;
				if (expandMode) { v0 = cum; v1 = cum + value / expandTotal; cum = v1; }
				else if (stackOffset === 'diverging') { if (value >= 0) { v0 = posCum; v1 = posCum + value; posCum = v1; } else { v0 = negCum; v1 = negCum + value; negCum = v1; } }
				else { v0 = cum; v1 = cum + value; cum = v1; }
				pts[si].push({
					key: k.key, label: k.label, value,
					defined: true, px: k.px, py: y(v1), py0: y(v0), py1: y(v1),
					raw: cell ? cell.raw : { label: k.label, value }
				});
			});
		});
	} else {
		series.forEach((s, si) => {
			xKeys.forEach((k) => {
				const cell = seriesMaps[si][k.key];
				const has = cell && Number.isFinite(cell.value);
				const value = has ? cell.value : null;
				pts[si].push({
					key: k.key, label: k.label, value,
					defined: has, px: k.px, py: has ? y(value) : baseline, py0: baseline, py1: has ? y(value) : baseline,
					raw: cell ? cell.raw : { label: k.label, value: null }
				});
			});
		});
	}

	// x-position totals (for the {percent} tooltip token)
	const xTotals = {};
	xKeys.forEach((k) => { let t = 0; series.forEach((s, si) => { const p = pts[si].find((q) => q.key === k.key); if (p && Number.isFinite(p.value)) t += p.value; }); xTotals[k.key] = t; });

	// ----- generators -----
	const isDef = (d) => d.defined;
	const lineGen = d3line().x((d) => d.px).y((d) => d.py).curve(curve);
	const areaGen = d3area().x((d) => d.px).y0((d) => d.py0).y1((d) => d.py1).curve(curve);
	if (!connectNulls) { lineGen.defined(isDef); areaGen.defined(isDef); }
	// when connecting gaps, drop the undefined points so the curve bridges them
	const lineData = (arr) => (connectNulls ? arr.filter(isDef) : arr);

	// ----- gradient defs for area fill -----
	if (areaFill && areaGradient) {
		const gdefs = svg.append('defs');
		series.forEach((s, si) => {
			const col = colorFor(s, s._idx);
			const g = gdefs.append('linearGradient').attr('id', `lc-area-${s._idx}`)
				.attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 1);
			g.append('stop').attr('offset', '0%').attr('stop-color', col).attr('stop-opacity', Math.max(areaOpacity, 0.05));
			g.append('stop').attr('offset', '100%').attr('stop-color', col).attr('stop-opacity', 0);
		});
	}

	// ----- per-series clip paths for the draw-in animation -----
	// Animating a left-to-right clip preserves dash patterns (unlike animating
	// stroke-dashoffset) and reveals line + area + markers together.
	const clipDefs = svg.append('defs');
	const clipRects = [];
	series.forEach((s, si) => {
		const cr = clipDefs.append('clipPath').attr('id', `lc-clip-${si}`).attr('clipPathUnits', 'userSpaceOnUse')
			.append('rect').attr('x', -8).attr('y', -markerR - 4).attr('height', innerH + 2 * markerR + 8)
			.attr('width', animate ? 0 : innerW + 16);
		clipRects.push(cr);
	});

	// ----- draw series (area, line, markers) -----
	const layer = plot.append('g').attr('class', 'lc-series-layer')
		.attr('filter', dropShadow ? 'url(#lc-shadow)' : null);

	const seriesGroups = [];
	series.forEach((s, si) => {
		const col = colorFor(s, s._idx);
		const g = layer.append('g').attr('class', 'lc-series').attr('clip-path', `url(#lc-clip-${si})`);
		seriesGroups.push(g);

		if (areaFill) {
			g.append('path').attr('class', 'lc-area')
				.attr('d', areaGen(lineData(pts[si])))
				.attr('fill', areaGradient ? `url(#lc-area-${s._idx})` : col)
				.attr('fill-opacity', areaGradient ? 1 : areaOpacity)
				.attr('stroke', 'none')
				.style('pointer-events', 'none');
		}

		g.append('path').attr('class', 'lc-line')
			.attr('d', lineGen(lineData(pts[si])))
			.attr('fill', 'none')
			.attr('stroke', col)
			.attr('stroke-width', lineWidth)
			.attr('stroke-opacity', lineOpacity)
			.attr('stroke-linejoin', 'round')
			.attr('stroke-linecap', dashCap)
			.attr('stroke-dasharray', dashFor(lineWidth))
			.style('pointer-events', 'none');

		if (showMarkers) {
			g.append('g').attr('class', 'lc-markers').selectAll('path')
				.data(pts[si].filter(isDef)).join('path')
				.attr('class', 'lc-marker')
				.attr('d', (d) => symbolPath(markerShape, d.px, d.py, markerR))
				.attr('fill', markerHollow ? '#ffffff' : col)
				.attr('stroke', col)
				.attr('stroke-width', markerHollow ? Math.max(1.5, lineWidth * 0.7) : 1)
				.style('pointer-events', 'none');
		}
	});

	// ----- value labels -----
	if (showValueLabels && valueLabelPosition !== 'none') {
		const dir = valueLabelPosition === 'below' ? 1 : -1;
		const gap = markerR + 5;
		series.forEach((s, si) => {
			const lg = plot.append('g').attr('class', 'lc-value-labels').attr('clip-path', null);
			lg.selectAll('text').data(pts[si].filter(isDef)).join('text')
				.attr('x', (d) => d.px)
				.attr('y', (d) => d.py + dir * gap)
				.attr('text-anchor', 'middle')
				.attr('dominant-baseline', dir < 0 ? 'auto' : 'hanging')
				.attr('fill', axisTextColor)
				.style('font-size', `${Math.max(9, labelFontSize - 1)}px`)
				.style('font-weight', '600')
				.style('font-family', fontFamily)
				.style('pointer-events', 'none')
				.style('opacity', animate ? 0 : 1)
				.text((d) => fmt(d.value));
		});
	}

	// ----- clamp overflow markers -----
	if (clampOverflowIndicator) {
		const dMin = y.domain()[0];
		const dMax = y.domain()[1];
		const over = [];
		series.forEach((s, si) => pts[si].forEach((p) => { if (p.defined && (p.value > dMax + 1e-9 || p.value < dMin - 1e-9)) over.push(p); }));
		plot.append('g').attr('class', 'lc-overflow').style('pointer-events', 'none')
			.selectAll('path').data(over).join('path')
			.attr('d', (d) => `M${d.px - 5},${d.py + (d.value > dMax ? 4 : -4)}L${d.px},${d.py}L${d.px + 5},${d.py + (d.value > dMax ? 4 : -4)}`)
			.attr('fill', 'none').attr('stroke', refColor).attr('stroke-width', 1.5).attr('stroke-linejoin', 'round');
	}

	// ----- reference line -----
	if (refValue !== null && Number.isFinite(refValue)) {
		const p = y(refValue);
		const refG = plot.append('g').attr('class', 'lc-refline').style('pointer-events', 'none');
		refG.append('line').attr('x1', 0).attr('y1', p).attr('x2', innerW).attr('y2', p)
			.attr('stroke', refColor).attr('stroke-width', 1.5).attr('stroke-dasharray', '6,4');
		if (refLabel) {
			refG.append('text').attr('x', innerW - 4).attr('y', p - 4).attr('text-anchor', 'end')
				.attr('fill', refColor).style('font-size', `${axisFontSize}px`).style('font-family', axisFontFamily)
				.style('font-weight', '600').text(refLabel);
		}
	}

	// ----- trend line(s) (least-squares regression) -----
	if (showTrendLine) {
		const tg = plot.append('g').attr('class', 'lc-trend').style('pointer-events', 'none');
		series.forEach((s, si) => {
			const pairs = [];
			pts[si].forEach((p, i) => {
				if (!p.defined || !Number.isFinite(p.value)) return;
				const xd = xAxisType === 'time' ? +xKeys[i].xv : (xAxisType === 'linear' ? xKeys[i].xv : i);
				pairs.push({ x: xd, y: p.value });
			});
			const reg = linearRegression(pairs);
			if (!reg) return;
			const col = trendLineColor || colorFor(s, s._idx);
			const xs = pairs.map((p) => p.x);
			const xMinD = Math.min.apply(null, xs);
			const xMaxD = Math.max.apply(null, xs);
			const toPx = (xd) => (xAxisType === 'category' ? xKeys[xd].px : x(xAxisType === 'time' ? new Date(xd) : xd));
			tg.append('line')
				.attr('x1', toPx(xMinD)).attr('y1', y(reg.m * xMinD + reg.b))
				.attr('x2', toPx(xMaxD)).attr('y2', y(reg.m * xMaxD + reg.b))
				.attr('stroke', col).attr('stroke-width', 2).attr('stroke-dasharray', '5,4').attr('stroke-opacity', 0.9);
		});
	}

	// ----- tooltip + interaction -----
	const tooltipEl = showTooltip
		? root.append('div').attr('class', 'lc-tooltip')
			.style('background', tooltipBackground).style('color', tooltipTextColor)
			.style('font-size', `${tooltipFontSize}px`).style('font-family', fontFamily)
			.style('opacity', 0).style('display', 'none')
		: null;

	const escapeHtml = (s) => String(s)
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
	const swatchHtml = (cssColor) => {
		const safe = String(cssColor).replace(/[^a-zA-Z0-9#(),.%\s-]/g, '');
		return `<span class="lc-tt-swatch" style="background:${safe}"></span>`;
	};
	const renderPointTemplate = (d, si) => {
		const total = xTotals[d.key] || 0;
		const pct = total ? (d.value / total) * 100 : 0;
		const col = colorFor(series[si], series[si]._idx);
		const ctx = Object.assign({}, d.raw || {}, {
			label: d.label, xLabel: d.label, value: d.value, formattedValue: fmt(d.value),
			seriesName: nameOf(series[si]), seriesIndex: si, categoryIndex: xKeys.findIndex((k) => k.key === d.key),
			percent: `${Math.round(pct * 10) / 10}%`, color: col
		});
		return tooltipTemplate.replace(/\{(\w+)\}/g, (m, key) => {
			if (key === 'swatch') return swatchHtml(col);
			const v = ctx[key];
			return (v === undefined || v === null) ? '' : escapeHtml(v);
		});
	};
	// Shared (axis) tooltip: a bold x heading + one compact row per series.
	const renderSharedTooltip = (xKey) => {
		let html = `<div style="margin-bottom:3px"><strong>${escapeHtml(xKey.label)}</strong></div>`;
		series.forEach((s, si) => {
			const p = pts[si].find((q) => q.key === xKey.key);
			if (!p || !p.defined) return;
			const col = colorFor(s, s._idx);
			html += `<div>${swatchHtml(col)}${escapeHtml(nameOf(s))}: ${escapeHtml(fmt(p.value))}</div>`;
		});
		return html;
	};

	const placeTooltip = (clientX, clientY, anchorPx, anchorPy) => {
		if (!tooltipEl) return;
		const cr = container.getBoundingClientRect();
		const node = tooltipEl.node();
		const tw = node.offsetWidth;
		const th = node.offsetHeight;
		let xPos;
		let yPos;
		if (tooltipFollowCursor) {
			xPos = clientX - cr.left + 14;
			yPos = clientY - cr.top + 14;
			if (yPos + th > cr.height) yPos = clientY - cr.top - th - 14;
		} else {
			xPos = margin.left + anchorPx - tw / 2;
			yPos = margin.top + anchorPy - th - 12;
			if (yPos < 0) yPos = margin.top + anchorPy + 12;
		}
		if (xPos + tw > cr.width) xPos = cr.width - tw - 4;
		if (xPos < 0) xPos = 4;
		if (yPos < 0) yPos = 4;
		tooltipEl.style('left', `${xPos}px`).style('top', `${yPos}px`);
	};

	// crosshair guide
	const crosshair = showCrosshair
		? plot.append('line').attr('class', 'lc-crosshair').attr('y1', 0).attr('y2', innerH)
			.attr('stroke', axisColor).attr('stroke-width', 1).attr('stroke-dasharray', '3,3')
			.style('pointer-events', 'none').style('opacity', 0)
		: null;
	const hoverDots = plot.append('g').attr('class', 'lc-hoverdots').style('pointer-events', 'none');

	const nearestXKey = (plotX) => {
		let best = xKeys[0];
		let bestD = Infinity;
		xKeys.forEach((k) => { const dd = Math.abs(k.px - plotX); if (dd < bestD) { bestD = dd; best = k; } });
		return best;
	};

	const showAtXKey = (xKey, clientX, clientY) => {
		if (crosshair) crosshair.attr('x1', xKey.px).attr('x2', xKey.px).style('opacity', 1);
		// emphasize each series' point at this x
		const dots = [];
		series.forEach((s, si) => { const p = pts[si].find((q) => q.key === xKey.key); if (p && p.defined) dots.push({ p, si, col: colorFor(s, s._idx) }); });
		hoverDots.selectAll('circle').data(dots).join('circle')
			.attr('cx', (d) => d.p.px).attr('cy', (d) => d.p.py).attr('r', markerR + 2)
			.attr('fill', '#ffffff').attr('stroke', (d) => d.col).attr('stroke-width', 2);
		if (tooltipEl) {
			tooltipEl.html(renderSharedTooltip(xKey)).style('display', 'block').style('opacity', 1);
			placeTooltip(clientX, clientY, xKey.px, dots.length ? Math.min(...dots.map((d) => d.p.py)) : innerH / 2);
		}
		// fire POINT_HOVERED for the topmost (closest-to-top) series at this x
		if (dots.length) {
			const top = dots.reduce((a, b) => (a.p.py < b.p.py ? a : b));
			dispatch('POINT_HOVERED', { seriesName: nameOf(series[top.si]), label: xKey.label, value: top.p.value });
		}
	};
	const hideHover = () => {
		if (crosshair) crosshair.style('opacity', 0);
		hoverDots.selectAll('circle').remove();
		if (tooltipEl) tooltipEl.style('opacity', 0).style('display', 'none');
		if (hoverDimOthers) seriesGroups.forEach((g) => g.style('opacity', 1));
	};

	if (tooltipMode === 'axis') {
		// transparent overlay captures pointer movement across the whole plot
		plot.append('rect').attr('class', 'lc-overlay')
			.attr('width', innerW).attr('height', innerH)
			.attr('fill', 'transparent')
			.style('cursor', 'crosshair')
			.on('mousemove', function (event) {
				const cr = container.getBoundingClientRect();
				const plotX = event.clientX - cr.left - margin.left;
				const k = nearestXKey(plotX);
				if (hoverDimOthers) seriesGroups.forEach((g) => g.style('opacity', 0.3));
				showAtXKey(k, event.clientX, event.clientY);
			})
			.on('mouseleave', hideHover)
			.on('click', function (event) {
				event.stopPropagation();
				const cr = container.getBoundingClientRect();
				const plotX = event.clientX - cr.left - margin.left;
				const plotY = event.clientY - cr.top - margin.top;
				const k = nearestXKey(plotX);
				// nearest series at that x by vertical distance
				let best = null;
				let bestSi = -1;
				let bestD = Infinity;
				series.forEach((s, si) => { const p = pts[si].find((q) => q.key === k.key); if (p && p.defined) { const dd = Math.abs(p.py - plotY); if (dd < bestD) { bestD = dd; best = p; bestSi = si; } } });
				if (best) dispatch('POINT_CLICKED', { seriesName: nameOf(series[bestSi]), label: k.label, value: best.value, seriesIndex: bestSi, categoryIndex: xKeys.indexOf(k) });
			});
	} else {
		// point mode: invisible hit targets at each point drive hover + events
		series.forEach((s, si) => {
			const col = colorFor(s, s._idx);
			plot.append('g').attr('class', 'lc-hit').selectAll('circle')
				.data(pts[si].filter(isDef)).join('circle')
				.attr('cx', (d) => d.px).attr('cy', (d) => d.py).attr('r', Math.max(markerR + 3, 8))
				.attr('fill', 'transparent').style('cursor', 'pointer')
				.on('mouseenter', function (event, d) {
					if (hoverHighlight) {
						seriesGroups[si].select('.lc-line').attr('stroke', hoverStroke(col)).attr('stroke-width', lineWidth + 1.2);
						hoverDots.selectAll('circle').data([d]).join('circle').attr('cx', d.px).attr('cy', d.py).attr('r', markerR + 2).attr('fill', '#fff').attr('stroke', col).attr('stroke-width', 2);
					}
					if (hoverDimOthers) seriesGroups.forEach((g, gi) => g.style('opacity', gi === si ? 1 : 0.3));
					if (crosshair) crosshair.attr('x1', d.px).attr('x2', d.px).style('opacity', 1);
					if (tooltipEl) { tooltipEl.html(renderPointTemplate(d, si)).style('display', 'block').style('opacity', 1); placeTooltip(event.clientX, event.clientY, d.px, d.py); }
					dispatch('POINT_HOVERED', { seriesName: nameOf(s), label: d.label, value: d.value });
				})
				.on('mousemove', function (event, d) { if (tooltipEl) placeTooltip(event.clientX, event.clientY, d.px, d.py); })
				.on('mouseleave', function () {
					if (hoverHighlight) seriesGroups[si].select('.lc-line').attr('stroke', col).attr('stroke-width', lineWidth);
					hideHover();
				})
				.on('click', function (event, d) {
					event.stopPropagation();
					dispatch('POINT_CLICKED', { seriesName: nameOf(s), label: d.label, value: d.value, seriesIndex: si, categoryIndex: xKeys.findIndex((k) => k.key === d.key) });
				});
		});
	}

	// ----- draw-in animation (animate each series' clip width) -----
	const maxDelay = animationStagger * Math.max(0, series.length - 1);
	if (animate && typeof requestAnimationFrame === 'function') {
		const fullW = innerW + 16;
		const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : new Date().getTime());
		const t0 = now();
		const tick = () => {
			const elapsed = now() - t0;
			clipRects.forEach((cr, si) => {
				const k = easeFn(Math.max(0, Math.min(1, (elapsed - animationStagger * si) / animationDuration)));
				cr.attr('width', fullW * k);
			});
			if (elapsed < animationDuration + maxDelay) requestAnimationFrame(tick);
			else clipRects.forEach((cr) => cr.attr('width', fullW));
		};
		requestAnimationFrame(tick);
		if (showValueLabels && valueLabelPosition !== 'none') {
			const labels = plot.selectAll('.lc-value-labels text');
			labels.style('transition', `opacity 300ms ease ${Math.round((animationDuration + maxDelay) * 0.6)}ms`);
			requestAnimationFrame(() => labels.style('opacity', 1));
		}
	}

	// ----- title -----
	if (chartTitle) {
		svg.append('text').attr('class', 'lc-title')
			.attr('x', width / 2)
			.attr('y', (showLegend && legendPosition === 'top' ? legendRowH : 0) + titleFontSize + 2)
			.attr('text-anchor', 'middle').attr('fill', titleColor)
			.style('font-size', `${titleFontSize}px`).style('font-weight', '600').text(chartTitle);
	}

	// ----- axis titles -----
	const plotBottom = margin.top + innerH;
	let bottomCursor = plotBottom + Math.max(20, axisFontSize + 8) + rotatedExtent;
	if (xAxisLabel) {
		svg.append('text').attr('class', 'lc-axis-title')
			.attr('x', margin.left + innerW / 2).attr('y', bottomCursor + axisFontSize)
			.attr('text-anchor', 'middle').attr('fill', axisTextColor)
			.style('font-size', `${axisFontSize}px`).style('font-family', axisFontFamily).text(xAxisLabel);
		bottomCursor += axisFontSize + 14;
	}
	if (yAxisLabel) {
		svg.append('text').attr('class', 'lc-axis-title')
			.attr('transform', `translate(${14},${margin.top + innerH / 2}) rotate(-90)`)
			.attr('text-anchor', 'middle').attr('fill', axisTextColor)
			.style('font-size', `${axisFontSize}px`).style('font-family', axisFontFamily).text(yAxisLabel);
	}

	// ----- legend -----
	if (showLegend) {
		const isHidden = (s) => hidden.has(nameOf(s));
		const legend = svg.append('g').attr('class', 'lc-legend');
		const items = legend.selectAll('g').data(allSeries).join('g')
			.style('cursor', legendInteractive ? 'pointer' : 'default')
			.style('opacity', (s) => (isHidden(s) ? 0.4 : 1));
		// a small line + marker swatch reads better than a block for a line chart
		items.append('line').attr('x1', 0).attr('x2', 14).attr('y1', -3).attr('y2', -3)
			.attr('stroke', (s) => colorFor(s, s._idx)).attr('stroke-width', lineWidth);
		items.append('path')
			.attr('d', (s) => symbolPath(markerShape, 7, -3, Math.min(markerR, 4)))
			.attr('fill', (s) => (markerHollow ? '#fff' : colorFor(s, s._idx)))
			.attr('stroke', (s) => colorFor(s, s._idx)).attr('stroke-width', 1);
		items.append('text').attr('x', 20).attr('y', 0).attr('dominant-baseline', 'middle')
			.attr('fill', axisTextColor).style('font-size', `${legendFontSize}px`)
			.style('text-decoration', (s) => (isHidden(s) ? 'line-through' : 'none'))
			.text((s) => nameOf(s));

		if (legendInteractive) {
			items.on('click', function (event, s) {
				event.stopPropagation();
				const nm = nameOf(s);
				if (hidden.has(nm)) hidden.delete(nm);
				else if (allSeries.length - hidden.size > 1) hidden.add(nm);
				else return;
				drawChart(container, Object.assign({}, props, { animate: false }), dispatch);
			});
		}

		if (legendPosition === 'right') {
			const totalH = allSeries.length * legendRowH;
			let yy = margin.top + Math.max(0, (innerH - totalH) / 2);
			items.attr('transform', () => { const tr = `translate(${width - margin.right + 12},${yy + legendFontSize})`; yy += legendRowH; return tr; });
		} else {
			const widths = allSeriesNames.map(legendItemW);
			const totalW = widths.reduce((a, b) => a + b, 0);
			let xx = Math.max(8, margin.left + innerW / 2 - totalW / 2);
			const yPos = legendPosition === 'top' ? legendFontSize + 4 : bottomCursor + legendFontSize;
			items.attr('transform', (s, i) => { const tr = `translate(${xx},${yPos})`; xx += widths[i]; return tr; });
		}
	}
}
