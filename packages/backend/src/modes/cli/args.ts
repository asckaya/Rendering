import { parseArgs } from "node:util";
import pc from "picocolors";

export interface CliOptions {
	readonly input: string;
	readonly outDir?: string;
	readonly configFile?: string;
	readonly project?: string;
	readonly target?: string;
	readonly verbose: boolean;
}

/** Argument parsing: reads argv only, never configuration or runtime state. */
export function parseCli(argv: readonly string[]): CliOptions | undefined {
	const { values, positionals } = parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			out: { type: "string" },
			config: { type: "string" },
			project: { type: "string" },
			target: { type: "string" },
			verbose: { type: "boolean", default: false },
			help: { type: "boolean", short: "h", default: false },
		},
	});

	if (values.help || positionals.length === 0) return undefined;

	return {
		input: positionals.join(" "),
		verbose: values.verbose,
		...(values.out === undefined ? {} : { outDir: values.out }),
		...(values.config === undefined ? {} : { configFile: values.config }),
		...(values.project === undefined ? {} : { project: values.project }),
		...(values.target === undefined ? {} : { target: values.target }),
	};
}

export function usage(): string {
	return [
		pc.bold("rendering"),
		"",
		'  node src/transports/cli/index.ts "<需求>" [options]',
		"",
		"选项",
		"  --out <dir>     覆盖产物目录",
		"  --config <file> 指定配置文件（默认自动发现 rendering.config.ts）",
		"  --project <名>  产物落到 .rendering/projects/<名>（默认 default）",
		"  --target <id>   static-html | react-vite | vue-vite | arkts",
		"  --verbose       打印流式增量",
		"  -h, --help      显示帮助",
		"",
		"模型、超时、思考档位都在配置文件里；环境变量可覆盖。",
	].join("\n");
}
