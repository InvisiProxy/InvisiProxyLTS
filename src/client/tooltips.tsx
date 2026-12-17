import tippy from 'tippy.js';
import { values } from 'build:invisiproxy';

const { tag } = values.fontCipher;
const targets = document.querySelectorAll<HTMLElement>(
	'.tippy-button, .pr-tippy'
);
const cipherContent = (reference: Element) => {
	const content = document.createElement(tag);
	content.textContent = reference.getAttribute('data-tippy-content') ?? '';
	return content;
};
tippy(targets, {
	delay: 50,
	placement: 'bottom',
	...(tag && { ignoreAttributes: true, content: cipherContent }),
});
