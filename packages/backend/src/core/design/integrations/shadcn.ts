// Card and Badge adapted from the shadcn/ui New York registry (MIT).
// The original utilities are expressed as project token styles so existing Vite setups can use them.
export const shadcnTokensFile = "src/components/ui/design-tokens.css";

export const shadcnFiles = {
	"src/components/ui/card.jsx": `import './components.css';

export function Card({ className, ...props }) {
  return <div data-slot="card" className={className} {...props} />;
}

export function CardHeader({ className, ...props }) {
  return <div data-slot="card-header" className={className} {...props} />;
}

export function CardTitle({ className, ...props }) {
  return <h2 data-slot="card-title" className={className} {...props} />;
}

export function CardDescription({ className, ...props }) {
  return <p data-slot="card-description" className={className} {...props} />;
}

export function CardContent({ className, ...props }) {
  return <div data-slot="card-content" className={className} {...props} />;
}
`,
	"src/components/ui/badge.jsx": `import './components.css';

export function Badge({ variant = 'default', className, ...props }) {
  return <span data-slot="badge" data-variant={variant} className={className} {...props} />;
}
`,
	"src/components/ui/components.css": `@import './design-tokens.css';

[data-slot="card"] {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  gap: calc(2 * var(--space-unit, 8px));
  padding: calc(2.5 * var(--space-unit, 8px));
  border: 1px solid var(--color-line, GrayText);
  border-radius: var(--radius-card, 12px);
  background: var(--color-surface, Canvas);
  color: var(--color-ink, CanvasText);
}

[data-slot="card-header"] {
  display: grid;
  gap: var(--space-unit, 8px);
}

[data-slot="card-title"],
[data-slot="card-description"] {
  margin: 0;
  font: inherit;
}

[data-slot="card-title"] {
  font-weight: 650;
}

[data-slot="card-description"] {
  color: var(--color-ink-muted, GrayText);
}

[data-slot="card-content"] {
  min-inline-size: 0;
}

[data-slot="badge"] {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  border: 1px solid transparent;
  border-radius: var(--radius-button, 8px);
  padding: 0.125em 0.625em;
  font-size: 0.875em;
  font-weight: 600;
  color: var(--color-brand-primary, LinkText);
  background: color-mix(in srgb, currentColor 10%, var(--color-surface, Canvas));
}

[data-slot="badge"][data-variant="secondary"] {
  color: var(--color-ink-muted, GrayText);
}

[data-slot="badge"][data-variant="outline"] {
  border-color: var(--color-line, GrayText);
  color: var(--color-ink, CanvasText);
  background: transparent;
}
`,
	[shadcnTokensFile]: "",
	"licenses/shadcn-ui.txt": `Card and Badge are adapted from https://github.com/shadcn-ui/ui.

MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
} as const;
