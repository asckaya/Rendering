import { figmaProvider } from "./figma";
import { openDesignProvider } from "./opendesign";
import { penpotProvider } from "./penpot";
import type { DesignProvider } from "./types";
import { resolveUiKit, UI_KITS } from "./ui-kits";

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

export type { DesignProvider, UiKit } from "./types";
export { resolveUiKit, UI_KITS };
