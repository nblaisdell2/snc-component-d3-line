/**
 * Sanity test for the D3ChartData Performance Analytics path (fromIndicator).
 * Run in Scripts - Background (Global scope). Replace the indicator sys_ids/names
 * with your own. Also dumps a couple of pa_scores rows so you can verify the
 * date/value/breakdown/element column names match your instance.
 */
(function () {
	var api = new global.D3ChartData();

	// 1) Probe pa_scores column names + a sample row.
	gs.info('--- pa_scores sample (verify column names) ---');
	var gr = new GlideRecord('pa_scores');
	gr.orderByDesc('date');
	gr.setLimit(3);
	gr.query();
	while (gr.next()) {
		gs.info('indicator=' + gr.getValue('indicator') + ' date=' + gr.getValue('date') +
			' value=' + gr.getValue('value') + ' breakdown=' + gr.getValue('breakdown') +
			' element=' + gr.getValue('element'));
	}

	// 2) Trend as a TIME series (one line per indicator). Replace names/sys_ids.
	gs.info('--- fromIndicator trend (time x) ---');
	gs.info(JSON.stringify(api.fromIndicator({
		mode: 'trend',
		indicators: 'Number of open incidents',  // sys_id or name; comma-separate for more
		lastPeriods: 12,
		xAxis: 'time',
		source: 'auto'
	}), null, 2));

	// 3) Latest snapshot (one point per indicator).
	gs.info('--- fromIndicator latest ---');
	gs.info(JSON.stringify(api.fromIndicator({
		mode: 'latest',
		indicators: 'Number of open incidents',
		source: 'auto'
	}), null, 2));
})();
