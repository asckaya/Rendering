import { figmaProvider } from "./figma.ts";
import { openDesignProvider } from "./opendesign.ts";
import { penpotProvider } from "./penpot.ts";
import type { DesignProvider } from "./types.ts";
import { resolveUiKit, resolveUiKitFor, UI_KITS } from "./ui-kits.ts";

/**
 * External tool registry.
 *
 * Adding a design tool or component library registers one line here;
 * orchestration and workflows never need to know whether it is Figma or Penpot.
 */
export const DESIGN_PROVIDERS: readonly DesignProvider[] = [
	figmaProvider,
	penpotProvider,
	openDesignProvider,
];

export function resolveDesignProvider(id: string): DesignProvider | undefined {
	return DESIGN_PROVIDERS.find((provider) => provider.id === id);
}

export type { DesignProvider, UiKit } from "./types.ts";
export { resolveUiKit, resolveUiKitFor, UI_KITS };
