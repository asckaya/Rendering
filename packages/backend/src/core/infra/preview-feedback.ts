import {
	ELEMENT_PATH_MAX,
	ELEMENT_TAG,
	ELEMENT_TEXT_MAX,
	isElementPath,
} from "../design/element-path.ts";

/**
 * A fixed, unprivileged script shared by the isolated preview and the demo.
 *
 * It addresses every element, not just `[data-ui-id]` blocks: the pointer picks the element it
 * is over, and the message carries tag, structural path, text and the enclosing block. Tab still
 * walks the blocks, because a whole section is usually the thing worth commenting on.
 */
const bridge = `(() => {
  const protocol = 'rendering-feedback-v1';
  let channel = '', enabled = false, hovered = null, selected = null;
  const box = style => {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;display:none;box-sizing:border-box;' + style;
    document.documentElement.append(el);
    return el;
  };
  const exact = box('border:2px solid #507bbd;background:#507bbd14;');
  const region = box('border:1px dashed #507bbdd9;');
  const send = (type, extra = {}) => parent.postMessage({ protocol, channel, type, ...extra }, '*');
  const rect = el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const paintable = el => !!el && el.isConnected && el !== document.documentElement && el !== document.body;
  const paint = (el, target) => {
    if (!enabled || !paintable(el)) { target.style.display = 'none'; return; }
    const r = rect(el);
    Object.assign(target.style, { display: 'block', left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px' });
  };
  const anchors = () => Array.from(document.querySelectorAll('[data-ui-id]')).filter(el => el.getAttribute('data-ui-id'));
  const blockOf = el => el && el.closest ? el.closest('[data-ui-id]') : null;
  const pathOf = el => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      let part = node.tagName.toLowerCase();
      if (node.id) part += '#' + node.id;
      else {
        const siblings = Array.from((node.parentElement && node.parentElement.children) || []).filter(item => item.tagName === node.tagName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
    }
    return parts.join(' > ').slice(0, ${ELEMENT_PATH_MAX});
  };
  const textOf = el => (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, ${ELEMENT_TEXT_MAX});
  const show = el => {
    paint(el, exact);
    const block = paintable(el) ? blockOf(el) : null;
    paint(block && block !== el ? block : null, region);
  };
  const choose = el => {
    if (!paintable(el)) { selected = null; show(null); send('clear'); return; }
    const uiId = el.getAttribute('data-ui-id');
    if (uiId && anchors().filter(item => item.getAttribute('data-ui-id') === uiId).length !== 1) {
      send('invalid', { message: '这个区块的 data-ui-id 重复，暂时无法准确定位。' }); return;
    }
    const detail = { tag: el.tagName.toLowerCase(), path: pathOf(el) };
    const text = textOf(el);
    const block = blockOf(el);
    if (text) detail.text = text;
    if (uiId) detail.uiId = uiId;
    else if (block) detail.region = block.getAttribute('data-ui-id');
    selected = el; show(el);
    send('select', { ...detail, rect: rect(el) });
  };
  addEventListener('message', event => {
    const value = event.data;
    if (event.source !== parent || !value || value.protocol !== protocol || value.type !== 'configure' || typeof value.channel !== 'string' || value.channel.length > 100 || typeof value.enabled !== 'boolean') return;
    channel = value.channel; enabled = value.enabled; selected = null; hovered = null; show(null);
  });
  addEventListener('pointermove', event => {
    if (!enabled || selected) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === hovered) return;
    hovered = target;
    show(target);
  }, true);
  addEventListener('click', event => {
    if (!enabled) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const target = event.target instanceof Element ? event.target : null;
    const block = target && event.shiftKey ? blockOf(target) : null;
    choose(block || target);
  }, true);
  addEventListener('submit', event => { if(enabled) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
  addEventListener('keydown', event => {
    if (!enabled) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); send('escape'); }
    if (event.key === 'Tab') {
      const items = anchors().filter(el => el.getBoundingClientRect().height > 0);
      if (!items.length) return;
      event.preventDefault();
      const current = items.indexOf(hovered || selected);
      hovered = items[(current + (event.shiftKey ? -1 : 1) + items.length) % items.length];
      selected = null; hovered.scrollIntoView({block:'nearest'}); show(hovered);
    }
    if (event.key === 'Enter' && hovered) { event.preventDefault(); event.stopImmediatePropagation(); choose(hovered); }
  }, true);
  const update = () => { show(selected || hovered); if(enabled && selected) send('position', {rect:rect(selected)}); };
  addEventListener('scroll', update, true); addEventListener('resize', update);
})();`;

export function withFeedbackBridge(html: string) {
	const script = `<script>${bridge}</script>`;
	return /<\/body\s*>/i.test(html)
		? html.replace(/<\/body\s*>/i, `${script}</body>`)
		: `${html}${script}`;
}

export interface FeedbackRect {
	x: number;
	y: number;
	width: number;
	height: number;
}
export type PreviewFeedbackMessage =
	| {
			protocol: "rendering-feedback-v1";
			channel: string;
			type: "select";
			/** Tag of the element the user picked. */
			tag: string;
			/** Structural address inside the document, e.g. `main > section:nth-of-type(2) > h1`. */
			path: string;
			/** Visible text, so a rework pass can confirm it found the same element. */
			text?: string;
			/** Set when the element itself carries `data-ui-id`. */
			uiId?: string;
			/** The enclosing block, when the element is not the block itself. */
			region?: string;
			rect: FeedbackRect;
	  }
	| {
			protocol: "rendering-feedback-v1";
			channel: string;
			type: "position";
			rect: FeedbackRect;
	  }
	| {
			protocol: "rendering-feedback-v1";
			channel: string;
			type: "invalid";
			message: string;
	  }
	| {
			protocol: "rendering-feedback-v1";
			channel: string;
			type: "clear" | "escape";
	  };

function isFeedbackRect(value: unknown): value is FeedbackRect {
	if (!value || typeof value !== "object" || !("x" in value)) return false;
	if (!("y" in value) || !("width" in value) || !("height" in value))
		return false;
	const rect = value;
	if (
		![rect.x, rect.y, rect.width, rect.height].every(
			(item) =>
				typeof item === "number" &&
				Number.isFinite(item) &&
				Math.abs(item) < 10000000,
		)
	)
		return false;
	return (
		typeof rect.width === "number" &&
		typeof rect.height === "number" &&
		rect.width >= 0 &&
		rect.height >= 0
	);
}

/** Payloads are only UI hints; the service independently verifies the source anchor. */
export function isPreviewFeedbackMessage(
	value: unknown,
	channel: string,
): value is PreviewFeedbackMessage {
	if (
		!value ||
		typeof value !== "object" ||
		!("protocol" in value) ||
		value.protocol !== "rendering-feedback-v1" ||
		!("channel" in value) ||
		value.channel !== channel ||
		!("type" in value)
	)
		return false;
	if (value.type === "clear" || value.type === "escape") return true;
	if (value.type === "invalid")
		return (
			"message" in value &&
			typeof value.message === "string" &&
			value.message.length <= 200
		);
	if (value.type !== "position" && value.type !== "select") return false;
	if (!("rect" in value) || !isFeedbackRect(value.rect)) return false;
	if (value.type === "position") return true;
	if (
		!("tag" in value) ||
		typeof value.tag !== "string" ||
		!ELEMENT_TAG.test(value.tag) ||
		!("path" in value) ||
		typeof value.path !== "string" ||
		!isElementPath(value.path)
	)
		return false;
	const label = (item: unknown, max: number) =>
		item === undefined ||
		(typeof item === "string" && item.length > 0 && item.length <= max);
	return (
		label("uiId" in value ? value.uiId : undefined, 120) &&
		label("region" in value ? value.region : undefined, 120) &&
		label("text" in value ? value.text : undefined, ELEMENT_TEXT_MAX)
	);
}
