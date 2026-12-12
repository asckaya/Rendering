/**
 * The structural address of one element inside a delivered page.
 *
 * A path addresses every element without rewriting the markup, including pages a model wrote
 * with few `data-ui-id` tags.
 *
 * Example: `main > section:nth-of-type(2) > h1`. Ids are used when present (`header#site-header`)
 * because they survive sibling insertions that would renumber `:nth-of-type`.
 */
const SEGMENT = String.raw`[a-z][a-z0-9-]*(?:#[^\s>]{1,64})?(?::nth-of-type\(\d{1,3}\))?`;

const PATH = new RegExp(`^${SEGMENT}(?: > ${SEGMENT})*$`, "u");

export const ELEMENT_PATH_MAX = 240;

export const ELEMENT_TAG = /^[a-z][a-z0-9-]{0,40}$/u;

export const ELEMENT_TEXT_MAX = 120;

export function isElementPath(value: string): boolean {
	return (
		value.length > 0 && value.length <= ELEMENT_PATH_MAX && PATH.test(value)
	);
}

/** The tag of the last segment: the element the comment is about. */
export function tagOfPath(value: string): string | undefined {
	const last = value.split(" > ").at(-1);
	if (last === undefined) return undefined;
	return /^[a-z][a-z0-9-]*/u.exec(last)?.[0];
}
