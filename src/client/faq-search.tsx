import { plainText } from 'build:invisiproxy';

const normalizeSearch = (value: string) =>
	value
		.replace(/[\u00ad\u200b-\u200d\u2060-\u206f\ufeff]|\ufe0f/g, '')
		.trim()
		.toLocaleLowerCase();

const input = document.querySelector<HTMLInputElement>(
	'#faq-search-root input'
);
if (input) {
	const entries = Array.from(
		document.querySelectorAll<HTMLElement>('#faqs > div'),
		(entry) => ({
			entry,
			heading: normalizeSearch(
				plainText(entry.firstElementChild?.textContent || '')
			),
		})
	);
	const filter = () => {
		const search = normalizeSearch(input.value);
		for (const { entry, heading } of entries)
			entry.style.display = heading.includes(search) ? '' : 'none';
	};
	input.addEventListener('input', filter);
	filter();
}
