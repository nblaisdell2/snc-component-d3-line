/**
 * Sanity test for the D3ChartData Script Include (table side).
 * Run in System Definition → Scripts - Background (Global scope) AFTER creating
 * the D3ChartData Script Include. It logs the `series` JSON so you can confirm
 * the shape before wiring it into the page. Adjust the cfg objects to your data.
 */
(function () {
	var api = new global.D3ChartData();

	gs.info('--- fromAggregate: multi-series (category x) ---');
	gs.info(JSON.stringify(api.fromAggregate({
		table: 'incident',
		categoryField: 'priority',
		seriesField: 'state',
		metric: 'count',
		useDisplayValue: true,
		sort: 'label-asc'
	}), null, 2));

	gs.info('--- fromAggregate: single series, TIME x-axis (opened_at by day) ---');
	gs.info(JSON.stringify(api.fromAggregate({
		table: 'incident',
		categoryField: 'opened_at',
		metric: 'count',
		useDisplayValue: false,   // keep raw date so x parses
		xAxis: 'time',
		sort: 'label-asc'
	}), null, 2));

	gs.info('--- fromRows: reshape plain objects (linear x) ---');
	var rows = [
		{ month: 1, team: 'A', count: 10 },
		{ month: 2, team: 'A', count: 14 },
		{ month: 1, team: 'B', count: 7 },
		{ month: 2, team: 'B', count: 9 }
	];
	gs.info(JSON.stringify(api.fromRows(rows, {
		categoryField: 'month', seriesField: 'team', valueField: 'count', xAxis: 'linear'
	}), null, 2));
})();
