/**
 * Built-in sample data so the component renders something meaningful the moment
 * it is dropped onto a page, before the author binds the `series` property to a
 * real data resource. Mirrors the `series` defaultValue in now-ui.json.
 *
 * Shape: Array<{ name: string, color?: string, data: Array<{ label, value, x? }> }>
 *
 * Each point is { label, value } — identical to the column chart. The optional
 * `x` field (a number or ISO date string) is ONLY read when the X-axis type is
 * set to Linear or Time; with the default Category axis it is ignored, so this
 * shape is byte-for-byte compatible with the column chart's `series`.
 */
export const SAMPLE_SERIES = [
	{
		name: 'Submitted',
		color: '#2E93fA',
		data: [
			{ label: 'Jan', value: 44, x: '2025-01-01' },
			{ label: 'Feb', value: 55, x: '2025-02-01' },
			{ label: 'Mar', value: 41, x: '2025-03-01' },
			{ label: 'Apr', value: 67, x: '2025-04-01' },
			{ label: 'May', value: 22, x: '2025-05-01' },
			{ label: 'Jun', value: 43, x: '2025-06-01' },
			{ label: 'Jul', value: 51, x: '2025-07-01' },
			{ label: 'Aug', value: 49, x: '2025-08-01' }
		]
	},
	{
		name: 'Resolved',
		color: '#66DA26',
		data: [
			{ label: 'Jan', value: 35, x: '2025-01-01' },
			{ label: 'Feb', value: 41, x: '2025-02-01' },
			{ label: 'Mar', value: 36, x: '2025-03-01' },
			{ label: 'Apr', value: 50, x: '2025-04-01' },
			{ label: 'May', value: 18, x: '2025-05-01' },
			{ label: 'Jun', value: 39, x: '2025-06-01' },
			{ label: 'Jul', value: 44, x: '2025-07-01' },
			{ label: 'Aug', value: 47, x: '2025-08-01' }
		]
	},
	{
		name: 'Reopened',
		color: '#E91E63',
		data: [
			{ label: 'Jan', value: 8, x: '2025-01-01' },
			{ label: 'Feb', value: 12, x: '2025-02-01' },
			{ label: 'Mar', value: 7, x: '2025-03-01' },
			{ label: 'Apr', value: 15, x: '2025-04-01' },
			{ label: 'May', value: 5, x: '2025-05-01' },
			{ label: 'Jun', value: 9, x: '2025-06-01' },
			{ label: 'Jul', value: 11, x: '2025-07-01' },
			{ label: 'Aug', value: 6, x: '2025-08-01' }
		]
	}
];
