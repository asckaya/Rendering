/**
 * Product assets, all under `config/` and versioned with the product. Resolved once by the
 * composition entry; nothing guesses a location from its own depth.
 */
export const PRODUCT_DIRS = {
	/** Orchestration specs: which steps run, in what order, with which expert. */
	workflows: "config/workflows",
	/** Bundled skills the product's experts read. Earlier skill roots win, so these override installs. */
	builtinSkills: "config/skills",
	/** One directory per expert, holding its `AGENTS.md` role description. */
	experts: "config/experts",
	/** Brand and design systems available to a task. */
	designSystems: "config/design-systems",
	/** Delivery templates: starting points with real structure, not blank files. */
	templates: "config/design-templates",
	/** Checkable standards, one JSON pack per standard (`eastern-it.json`). */
	standards: "config/standards",
	/** Routing and matching policies: customer decisions kept out of the code. */
	policies: "config/policies",
	/** Device matrix file location (`config/devices.json`), optional. */
	devices: "config",
} as const;

/**
 * The skills SDK resolves `.agents/skills` itself for project scope, so the in-app library shares
 * it with the development CLI. Gitignored, restored from `skills-lock.json`.
 */
export const MANAGED_SKILL_DIR = ".agents/skills";
