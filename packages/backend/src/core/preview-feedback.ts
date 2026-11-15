/** A fixed, unprivileged script shared by the isolated preview and the demo. */
const bridge = `(() => {
  const protocol = 'rendering-feedback-v1';
  let channel = '', enabled = false, selected = null, hovered = null;
  const outline = document.createElement('div');
  outline.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #507bbd;background:#507bbd0c;display:none;box-sizing:border-box;';
  document.documentElement.append(outline);
  const anchors = () => Array.from(document.querySelectorAll('[data-ui-id]')).filter(el => el.getAttribute('data-ui-id'));
  const send = (type, extra = {}) => parent.postMessage({protocol,channel,type,...extra}, '*');
  const rect = el => { const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
  const paint = el => {
    if (!enabled || !el || !el.isConnected) { outline.style.display = 'none'; return; }
    const r = rect(el);
    Object.assign(outline.style, {display:'block',left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'});
  };
  const choose = el => {
    if (!el) { selected = null; paint(null); send('clear'); return; }
    const id = el.getAttribute('data-ui-id');
    if (anchors().filter(item => item.getAttribute('data-ui-id') === id).length !== 1) {
      send('invalid', {message:'这个区块的 data-ui-id 重复，暂时无法准确定位。'}); return;
    }
    selected = el; paint(el);
    send('select', {uiId:id,tag:el.tagName.toLowerCase(),rect:rect(el)});
  };
  addEventListener('message', event => {
    const value = event.data;
    if (event.source !== parent || !value || value.protocol !== protocol || value.type !== 'configure' || typeof value.channel !== 'string' || value.channel.length > 100 || typeof value.enabled !== 'boolean') return;
    channel = value.channel; enabled = value.enabled; selected = null; hovered = null; paint(null);
    send('ready', {count:anchors().length});
  });
  addEventListener('pointermove', event => {
    if (!enabled || selected) return;
    hovered = event.target instanceof Element ? event.target.closest('[data-ui-id]') : null;
    paint(hovered);
  }, true);
  addEventListener('click', event => {
    if (!enabled) return;
    event.preventDefault(); event.stopImmediatePropagation();
    choose(event.target instanceof Element ? event.target.closest('[data-ui-id]') : null);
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
      selected = null; hovered.scrollIntoView({block:'nearest'}); paint(hovered);
    }
    if (event.key === 'Enter' && hovered) { event.preventDefault(); event.stopImmediatePropagation(); choose(hovered); }
  }, true);
  const update = () => { paint(selected || hovered); if(enabled && selected) send('position', {rect:rect(selected)}); };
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
			type: "ready";
			count: number;
	  }
	| {
			protocol: "rendering-feedback-v1";
			channel: string;
			type: "select";
			uiId: string;
			tag: string;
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
	if (value.type === "ready")
		return (
			"count" in value &&
			Number.isInteger(value.count) &&
			Number(value.count) >= 0
		);
	if (value.type === "invalid")
		return (
			"message" in value &&
			typeof value.message === "string" &&
			value.message.length <= 200
		);
	if (value.type !== "position" && value.type !== "select") return false;
	if (!("rect" in value) || !value.rect || typeof value.rect !== "object")
		return false;
	const rect = value.rect;
	if (
		!("x" in rect) ||
		!("y" in rect) ||
		!("width" in rect) ||
		!("height" in rect)
	)
		return false;
	if (
		![rect.x, rect.y, rect.width, rect.height].every(
			(item) =>
				typeof item === "number" &&
				Number.isFinite(item) &&
				Math.abs(item) < 10000000,
		)
	)
		return false;
	if (
		typeof rect.width !== "number" ||
		typeof rect.height !== "number" ||
		rect.width < 0 ||
		rect.height < 0
	)
		return false;
	return (
		value.type === "position" ||
		("uiId" in value &&
			typeof value.uiId === "string" &&
			value.uiId.length > 0 &&
			value.uiId.length <= 120 &&
			"tag" in value &&
			typeof value.tag === "string" &&
			/^[a-z][a-z0-9-]{0,40}$/.test(value.tag))
	);
}
