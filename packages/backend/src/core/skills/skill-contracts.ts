import { createHash } from "node:crypto";
import { z } from "zod";

const id = z.string().regex(/^[a-z0-9][a-z0-9.-]*$/u);
const scalar = z.union([z.string(), z.number().finite(), z.boolean()]);
const values = z.record(z.string(), scalar);
const field = z
	.object({
		type: z.enum(["string", "number", "boolean", "date"]),
		required: z.boolean(),
		values: z.array(scalar).min(1).optional(),
		minimum: z.number().optional(),
		maximum: z.number().optional(),
		defaultValue: scalar.optional(),
	})
	.strict();
const fields = z.record(z.string().min(1), field);
const contract = z
	.object({
		id,
		version: z.string().min(1),
		concept: id,
		title: z.string().min(1),
		inputs: fields,
		outputs: fields,
		capabilities: z.array(id),
		constraints: z.array(id),
	})
	.strict();
const implementation = z
	.object({
		id,
		version: z.string().min(1),
		contract: id,
		complete: z.boolean(),
		source: z.string().min(1),
		inputs: fields,
		outputs: fields,
		capabilities: z.array(id),
		constraints: z.array(id),
	})
	.strict();
const adapter = z
	.object({
		id,
		version: z.string().min(1),
		implementation: id,
		inputMap: z.record(z.string(), z.string().min(1)),
		outputMap: z.record(z.string(), z.string().min(1)),
		defaults: values,
	})
	.strict();
const binding = z
	.object({
		skill: z.string().min(1),
		contract: id,
		version: z.string().min(1),
		implementation: id,
		adapter: id.optional(),
		// Explicit review ties a changed requirement to the exact skill package reviewed.
		reviewedSkillHash: z
			.string()
			.regex(/^[a-f0-9]{64}$/u)
			.optional(),
		scenarios: z.array(
			z
				.object({
					id,
					input: values,
					providerOutput: values,
					expectedInput: values,
					expectedOutput: values,
					expectedValid: z.boolean().optional(),
				})
				.strict(),
		),
	})
	.strict();
export const contractRegistrySchema = z
	.object({
		version: z.literal(1),
		source: z.string().min(1),
		contracts: z.array(contract),
		implementations: z.array(implementation),
		adapters: z.array(adapter),
		bindings: z.array(binding),
		constraintRules: z
			.array(
				z
					.object({
						id,
						scope: z.enum(["input", "output"]),
						kind: z.enum(["not-equal", "less-or-equal", "sum-equals"]),
						fields: z.array(z.string().min(1)).min(2).max(3),
						tolerance: z.number().finite().nonnegative().optional(),
					})
					.strict(),
			)
			.optional(),
	})
	.strict();
export type ContractRegistry = z.infer<typeof contractRegistrySchema>;
type Field = z.infer<typeof field>;
type Values = z.infer<typeof values>;
export type ContractBinding = ContractRegistry["bindings"][number];
export type ContractAssessment = ReturnType<typeof assessBinding>;

/** Stable fingerprints include content, never object insertion order. */
export function contractFingerprint(value: unknown): string {
	const canonical = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.map(canonical);
		if (v !== null && typeof v === "object")
			return Object.fromEntries(
				Object.entries(v)
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([k, x]) => [k, canonical(x)]),
			);
		return v;
	};
	return createHash("sha256")
		.update(JSON.stringify(canonical(value)))
		.digest("hex");
}

export function validateContractRegistry(input: unknown): ContractRegistry {
	const graph = contractRegistrySchema.parse(input);
	const unique = (items: string[], label: string) => {
		if (new Set(items).size !== items.length) throw new Error(`${label}重复`);
	};
	unique(
		graph.contracts.map((c) => `${c.id}@${c.version}`),
		"契约版本",
	);
	unique(
		graph.implementations.map((c) => c.id),
		"组件标识",
	);
	unique(
		graph.adapters.map((c) => c.id),
		"适配器标识",
	);
	unique(
		graph.bindings.map((b) => `${b.skill}:${b.contract}`),
		"技能契约绑定",
	);
	unique(
		(graph.constraintRules ?? []).map((r) => r.id),
		"约束规则",
	);
	for (const rule of graph.constraintRules ?? []) {
		if (rule.fields.length !== (rule.kind === "sum-equals" ? 3 : 2))
			throw new Error(`约束规则字段数不正确：${rule.id}`);
		for (const c of graph.contracts.filter((c) =>
			c.constraints.includes(rule.id),
		)) {
			const spec = rule.scope === "input" ? c.inputs : c.outputs;
			for (const key of rule.fields)
				if (!spec[key])
					throw new Error(`约束规则引用未知字段：${rule.id} / ${key}`);
			if (
				rule.kind === "sum-equals" &&
				rule.fields.some((key) => spec[key]?.type !== "number")
			)
				throw new Error(`求和约束只能使用数值字段：${rule.id}`);
			if (
				rule.kind === "less-or-equal" &&
				!rule.fields.every(
					(key) =>
						spec[key]?.type === spec[rule.fields[0] ?? ""]?.type &&
						["number", "date"].includes(spec[key]?.type ?? ""),
				)
			)
				throw new Error(`顺序约束需要同类型数值或日期：${rule.id}`);
		}
	}
	for (const c of [...graph.contracts, ...graph.implementations]) {
		unique(c.capabilities, "能力");
		unique(c.constraints, "约束");
		for (const f of Object.values({ ...c.inputs, ...c.outputs })) {
			if (
				(f.minimum !== undefined || f.maximum !== undefined) &&
				f.type !== "number"
			)
				throw new Error("数值边界只能用于 number 字段");
			if (
				f.minimum !== undefined &&
				f.maximum !== undefined &&
				f.minimum > f.maximum
			)
				throw new Error("字段最小值大于最大值");
			if (f.values?.some((v) => !accepts({ ...f, values: undefined }, v)))
				throw new Error("字段枚举与类型或边界冲突");
			if (f.defaultValue !== undefined && !accepts(f, f.defaultValue))
				throw new Error("组件声明的默认值与字段约束冲突");
		}
	}
	for (const impl of graph.implementations)
		if (!graph.contracts.some((c) => c.id === impl.contract))
			throw new Error(`组件引用未知契约：${impl.contract}`);
	for (const a of graph.adapters) {
		const impl = graph.implementations.find((p) => p.id === a.implementation);
		if (!impl) throw new Error(`适配器引用未知组件：${a.implementation}`);
		unique(Object.values(a.inputMap), "输入映射目标");
		for (const key of [
			...Object.values(a.inputMap),
			...Object.keys(a.defaults),
		])
			if (!impl.inputs[key]) throw new Error(`适配器引用未知输入：${key}`);
		for (const key of Object.values(a.outputMap))
			if (!impl.outputs[key]) throw new Error(`适配器引用未知输出：${key}`);
		for (const [key, value] of Object.entries(a.defaults))
			if (
				!accepts(impl.inputs[key], value) ||
				impl.inputs[key]?.defaultValue !== value
			)
				throw new Error(`适配器默认值必须等于组件明确声明的默认值：${key}`);
	}
	for (const b of graph.bindings) {
		const c = graph.contracts.find(
			(c) => c.id === b.contract && c.version === b.version,
		);
		const impl = graph.implementations.find((p) => p.id === b.implementation);
		if (!c || !impl || impl.contract !== b.contract)
			throw new Error(`技能契约引用无效：${b.skill}`);
		const a = graph.adapters.find((a) => a.id === b.adapter);
		if (b.adapter && (!a || a.implementation !== b.implementation))
			throw new Error(`技能适配器引用无效：${b.skill}`);
		if (a) {
			for (const key of Object.keys(a.inputMap))
				if (!c.inputs[key]) throw new Error(`契约没有输入：${key}`);
			for (const key of Object.keys(a.outputMap))
				if (!c.outputs[key]) throw new Error(`契约没有输出：${key}`);
			const targets = Object.keys(c.inputs).map(
				(key) => a.inputMap[key] ?? key,
			);
			unique(targets, "有效输入映射目标");
			if (Object.keys(a.defaults).some((key) => targets.includes(key)))
				throw new Error("默认值不能覆盖契约输入");
		}
		unique(
			b.scenarios.map((s) => s.id),
			"验证样例",
		);
	}
	return graph;
}

function accepts(f: Field | undefined, value: unknown): boolean {
	if (!f) return false;
	if (f.type === "date") {
		if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
			return false;
		const date = new Date(`${value}T00:00:00Z`);
		if (
			!Number.isFinite(date.getTime()) ||
			date.toISOString().slice(0, 10) !== value
		)
			return false;
	} else if (typeof value !== f.type) return false;
	if (
		typeof value === "number" &&
		(!Number.isFinite(value) ||
			(f.minimum !== undefined && value < f.minimum) ||
			(f.maximum !== undefined && value > f.maximum))
	)
		return false;
	return !f.values || f.values.includes(value as string | number | boolean);
}
function validateValues(spec: Record<string, Field>, data: Values): boolean {
	return (
		Object.entries(spec).every(([key, f]) =>
			key in data ? accepts(f, data[key]) : !f.required,
		) && Object.keys(data).every((key) => key in spec)
	);
}
/** Is every value allowed by a also allowed by b? Input and output variance are opposite. */
function subset(a: Field, b: Field): boolean {
	if (a.type !== b.type) return false;
	if (a.values) return a.values.every((v) => accepts(b, v));
	if (b.values) return false;
	return (
		(b.minimum === undefined ||
			(a.minimum !== undefined && a.minimum >= b.minimum)) &&
		(b.maximum === undefined ||
			(a.maximum !== undefined && a.maximum <= b.maximum))
	);
}
export function assessBinding(graph: ContractRegistry, b: ContractBinding) {
	const c = graph.contracts.find(
		(c) => c.id === b.contract && c.version === b.version,
	);
	const impl = graph.implementations.find((p) => p.id === b.implementation);
	if (!c || !impl) throw new Error(`技能契约引用无效：${b.skill}`);
	const a = graph.adapters.find((a) => a.id === b.adapter);
	const reasons: string[] = [];
	for (const [key, f] of Object.entries(c.inputs)) {
		const p = impl.inputs[a?.inputMap[key] ?? key];
		if (!p || !subset(f, p) || (p.required && !f.required))
			reasons.push(`输入不兼容：${key}`);
	}
	const supplied = new Set([
		...Object.keys(c.inputs).map((k) => a?.inputMap[k] ?? k),
		...Object.keys(a?.defaults ?? {}),
	]);
	for (const [key, f] of Object.entries(impl.inputs))
		if (f.required && !supplied.has(key))
			reasons.push(`组件新增必填输入：${key}`);
	for (const [key, f] of Object.entries(c.outputs)) {
		const p = impl.outputs[a?.outputMap[key] ?? key];
		if (!p || !subset(p, f) || (f.required && !p.required))
			reasons.push(`输出不兼容：${key}`);
	}
	for (const capability of c.capabilities)
		if (!impl.capabilities.includes(capability))
			reasons.push(`缺少交互能力：${capability}`);
	for (const constraint of c.constraints)
		if (!impl.constraints.includes(constraint))
			reasons.push(`缺少约束：${constraint}`);
	const rules = (graph.constraintRules ?? []).filter((r) =>
		c.constraints.includes(r.id),
	);
	const unverified = c.constraints.filter(
		(id) => !rules.some((r) => r.id === id),
	);
	const tests = b.scenarios.map((s) => {
		const input: Values = { ...a?.defaults };
		for (const [key, value] of Object.entries(s.input))
			input[a?.inputMap[key] ?? key] = value;
		const output: Values = {};
		for (const key of Object.keys(c.outputs)) {
			const value = s.providerOutput[a?.outputMap[key] ?? key];
			if (value !== undefined) output[key] = value;
		}
		const ruleResults = rules.map((rule) => {
			const data = rule.scope === "input" ? s.input : output;
			const spec = rule.scope === "input" ? c.inputs : c.outputs;
			const verified = rule.fields.every((key) =>
				accepts(spec[key], data[key]),
			);
			const [left, right, total] = rule.fields.map((key) => data[key]);
			const passed =
				verified &&
				(rule.kind === "not-equal"
					? left !== right
					: rule.kind === "less-or-equal"
						? (typeof left === "number" &&
								typeof right === "number" &&
								left <= right) ||
							(typeof left === "string" &&
								typeof right === "string" &&
								left <= right)
						: typeof left === "number" &&
							typeof right === "number" &&
							typeof total === "number" &&
							Math.abs(left + right - total) <= (rule.tolerance ?? 0));
			return { id: rule.id, verified, passed };
		});
		const valid =
			validateValues(c.inputs, s.input) &&
			validateValues(impl.inputs, input) &&
			validateValues(impl.outputs, s.providerOutput) &&
			validateValues(c.outputs, output) &&
			ruleResults.every((r) => r.passed);
		return {
			id: s.id,
			rules: ruleResults,
			passed:
				s.expectedValid === false
					? !valid
					: valid &&
						contractFingerprint(input) ===
							contractFingerprint(s.expectedInput) &&
						contractFingerprint(output) ===
							contractFingerprint(s.expectedOutput),
		};
	});
	for (const test of tests)
		if (!test.passed) reasons.push(`适配样例失败：${test.id}`);
	for (const rule of rules) {
		const positive = tests.some(
			(test, i) =>
				b.scenarios[i]?.expectedValid !== false &&
				test.passed &&
				test.rules.some((r) => r.id === rule.id && r.verified && r.passed),
		);
		const negative = tests.some(
			(test, i) =>
				b.scenarios[i]?.expectedValid === false &&
				test.passed &&
				test.rules.some((r) => r.id === rule.id && r.verified && !r.passed),
		);
		if (!positive || !negative) unverified.push(rule.id);
	}
	const positiveSample = b.scenarios.some((s) => s.expectedValid !== false);
	const status: "compatible" | "adaptable" | "incompatible" | "unknown" =
		!impl.complete
			? "unknown"
			: reasons.length
				? "incompatible"
				: !positiveSample || unverified.length > 0
					? "unknown"
					: a
						? "adaptable"
						: "compatible";
	if (!impl.complete) reasons.push("组件能力清单不完整，不能推断兼容性");
	if (!tests.length) reasons.push("缺少适配验证样例");
	else if (!positiveSample) reasons.push("缺少成功路径样例");
	if (unverified.length)
		reasons.push(`约束缺少可执行规则或正反例验证：${unverified.join("、")}`);
	return {
		skill: b.skill,
		contract: b.contract,
		version: b.version,
		implementation: b.implementation,
		adapter: b.adapter,
		status,
		reasons,
		tests,
		validationScope: "schema-and-fixtures" as const,
	};
}

/** A frozen registry is passed to a run; subsequent activations cannot rewrite it. */
export function skillContractContext(
	graph: ContractRegistry,
	names: readonly string[],
): string {
	const selected = graph.bindings.filter((b) => names.includes(b.skill));
	for (const b of selected) {
		const result = assessBinding(graph, b);
		if (result.status === "incompatible" || result.status === "unknown")
			throw new Error(
				`技能契约未通过：${b.skill} / ${b.contract}：${result.reasons.join("；")}`,
			);
	}
	if (!selected.length) return "";
	const contracts = graph.contracts.filter((c) =>
		selected.some((b) => b.contract === c.id && b.version === c.version),
	);
	const implementations = graph.implementations.filter((p) =>
		selected.some((b) => b.implementation === p.id),
	);
	const constraints = new Set(
		[...contracts, ...implementations].flatMap((c) => c.constraints),
	);
	const context = {
		bindings: selected.map(
			({ skill, contract, version, implementation, adapter }) => ({
				skill,
				contract,
				version,
				implementation,
				adapter,
			}),
		),
		contracts,
		implementations,
		adapters: graph.adapters.filter((a) =>
			selected.some((b) => b.adapter === a.id),
		),
		constraintRules: graph.constraintRules?.filter((rule) =>
			constraints.has(rule.id),
		),
	};
	return `# 本轮冻结的规范契约\n按契约使用业务字段与能力，组件参数按适配映射转换。验证仅覆盖结构与样例。\n${JSON.stringify(context)}`;
}
