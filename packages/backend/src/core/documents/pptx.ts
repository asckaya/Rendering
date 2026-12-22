import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { z } from "zod";
import { isMissingPath } from "../../utils/errors.ts";
import { type Deck, deckSchema, type Slide } from "./outline.ts";

const hexColor = /^#?[0-9a-fA-F]{6}$/u;
const colorSchema = z
	.string()
	.regex(hexColor, "颜色须为 6 位十六进制，例如 #0b318f");

const pptTemplateSchema = z.object({
	id: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	source: z.string().max(300).optional(),
	slideSize: z
		.object({
			width: z.number().int().min(1_000_000).max(20_000_000),
			height: z.number().int().min(1_000_000).max(20_000_000),
		})
		.default({ width: 12_192_000, height: 6_858_000 }),
	fonts: z
		.object({
			title: z.string().min(1).max(120).default("Microsoft YaHei"),
			body: z.string().min(1).max(120).default("Microsoft YaHei"),
		})
		.default({ title: "Microsoft YaHei", body: "Microsoft YaHei" }),
	colors: z.object({
		primary: colorSchema,
		accent: colorSchema,
		text: colorSchema,
		muted: colorSchema,
		background: colorSchema,
	}),
	footer: z.string().max(160).optional(),
});
export type PptTemplate = z.infer<typeof pptTemplateSchema>;

export const DEFAULT_PPT_TEMPLATE: PptTemplate = pptTemplateSchema.parse({
	id: "eastern",
	name: "东航模板（内置）",
	source:
		"内置品牌色来自 config/design-systems/eastern/tokens.json；正式公司级 .potx 模板待甲方提供后替换",
	slideSize: { width: 12_192_000, height: 6_858_000 },
	fonts: { title: "Microsoft YaHei", body: "Microsoft YaHei" },
	colors: {
		primary: "#0b318f",
		accent: "#e60012",
		text: "#10233f",
		muted: "#5b6b85",
		background: "#ffffff",
	},
	footer: "中国东方航空 · UX 数字员工",
});

/** Load a brand PPT template manifest from config/ppt-templates/<id>.json; missing eastern falls back built-in. */
export async function loadPptTemplate(
	root: string,
	id = "eastern",
): Promise<PptTemplate> {
	if (!/^[a-zA-Z0-9_-]+$/u.test(id))
		throw new Error(`PPT 模板标识不合法：${id}`);
	const path = join(root, "config", "ppt-templates", `${id}.json`);
	try {
		const raw = JSON.parse(await readFile(path, "utf8"));
		const parsed = pptTemplateSchema.safeParse(raw);
		if (!parsed.success)
			throw new Error(
				`PPT 模板配置无效（${path}）：${parsed.error.issues
					.map((issue) => `${issue.path.join(".") || "(根)"} ${issue.message}`)
					.join("；")}`,
			);
		if (parsed.data.id !== id)
			throw new Error(`PPT 模板 id 与文件名不一致：${parsed.data.id} ≠ ${id}`);
		return parsed.data;
	} catch (error) {
		if (isMissingPath(error) && id === "eastern") return DEFAULT_PPT_TEMPLATE;
		throw error;
	}
}

function esc(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");
}

function cleanText(text: string): string {
	return text
		.replace(/\r\n?/gu, "\n")
		.replace(/\n+/gu, " ")
		.replace(/\t+/gu, "  ")
		.trim();
}

function color(value: string): string {
	return value.replace(/^#/u, "").toUpperCase();
}

function decl(): string {
	return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
}

const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

function rels(
	entries: readonly { id: string; type: string; target: string }[],
): string {
	return `${decl()}<Relationships xmlns="${PKG_REL}">${entries
		.map(
			(entry) =>
				`<Relationship Id="${entry.id}" Type="${entry.type}" Target="${entry.target}"/>`,
		)
		.join("")}</Relationships>`;
}

function spTree(shapes: readonly string[]): string {
	return `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join("")}</p:spTree>`;
}

function rect(
	id: number,
	name: string,
	x: number,
	y: number,
	cx: number,
	cy: number,
	fill: string,
): string {
	return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color(fill)}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`;
}

interface RunStyle {
	readonly size: number;
	readonly bold?: boolean;
	readonly color: string;
	readonly font: string;
	readonly align?: "l" | "ctr" | "r";
	readonly bullet?: boolean;
}

function runProps(style: RunStyle): string {
	return `<a:rPr lang="zh-CN" altLang="en-US" sz="${style.size}"${style.bold ? ' b="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${color(style.color)}"/></a:solidFill><a:latin typeface="${esc(style.font)}"/><a:ea typeface="${esc(style.font)}"/><a:cs typeface="${esc(style.font)}"/></a:rPr>`;
}

function paragraph(text: string, style: RunStyle): string {
	const pPr = style.bullet
		? '<a:pPr marL="342900" indent="-257175" algn="l"><a:buClr><a:srgbClr val="' +
			color(style.color) +
			'"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>'
		: `<a:pPr algn="${style.align ?? "l"}"/>`;
	return `<a:p>${pPr}<a:r>${runProps(style)}<a:t xml:space="preserve">${esc(cleanText(text))}</a:t></a:r></a:p>`;
}

function textBox(
	id: number,
	name: string,
	box: { x: number; y: number; cx: number; cy: number },
	anchor: "t" | "ctr" | "b",
	paragraphs: readonly string[],
): string {
	return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${box.x}" y="${box.y}"/><a:ext cx="${box.cx}" cy="${box.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs.join("")}</p:txBody></p:sp>`;
}

function slideXml(input: {
	deck: Deck;
	slide: Slide;
	index: number;
	total: number;
	template: PptTemplate;
	titleSlide: boolean;
}): string {
	const { deck, slide, index, total, template, titleSlide } = input;
	const { width, height } = template.slideSize;
	const margin = Math.round(width * 0.056);
	const contentWidth = width - margin * 2;
	const shapes: string[] = [];
	let id = 2;

	shapes.push(
		rect(id++, "Background", 0, 0, width, height, template.colors.background),
	);

	if (titleSlide) {
		const barWidth = Math.round(width * 0.012);
		shapes.push(
			rect(id++, "Brand bar", 0, 0, barWidth, height, template.colors.primary),
		);
		shapes.push(
			rect(
				id++,
				"Accent bar",
				barWidth,
				Math.round(height * 0.24),
				margin - barWidth,
				Math.round(height * 0.012),
				template.colors.accent,
			),
		);
		const titleSize = deck.title.length > 26 ? 3200 : 4000;
		shapes.push(
			textBox(
				id++,
				"Title",
				{
					x: margin + Math.round(width * 0.02),
					y: Math.round(height * 0.27),
					cx: contentWidth - Math.round(width * 0.04),
					cy: Math.round(height * 0.24),
				},
				"b",
				[
					paragraph(deck.title, {
						size: titleSize,
						bold: true,
						color: template.colors.primary,
						font: template.fonts.title,
					}),
				],
			),
		);
		const subtitle = deck.subtitle ?? "";
		if (subtitle) {
			shapes.push(
				textBox(
					id++,
					"Subtitle",
					{
						x: margin + Math.round(width * 0.02),
						y: Math.round(height * 0.54),
						cx: contentWidth - Math.round(width * 0.04),
						cy: Math.round(height * 0.16),
					},
					"t",
					[
						paragraph(subtitle, {
							size: 2000,
							color: template.colors.muted,
							font: template.fonts.body,
						}),
					],
				),
			);
		}
	} else {
		shapes.push(
			rect(
				id++,
				"Top bar",
				0,
				0,
				width,
				Math.round(height * 0.022),
				template.colors.primary,
			),
		);
		shapes.push(
			rect(
				id++,
				"Accent bar",
				margin,
				Math.round(height * 0.185),
				Math.round(width * 0.065),
				Math.round(height * 0.009),
				template.colors.accent,
			),
		);
		shapes.push(
			textBox(
				id++,
				"Title",
				{
					x: margin,
					y: Math.round(height * 0.07),
					cx: contentWidth,
					cy: Math.round(height * 0.12),
				},
				"ctr",
				[
					paragraph(slide.title, {
						size: slide.title.length > 24 ? 2400 : 2800,
						bold: true,
						color: template.colors.primary,
						font: template.fonts.title,
					}),
				],
			),
		);
		const bullets =
			slide.bullets.length > 0 ? slide.bullets : ["（本页无正文）"];
		const bodySize =
			bullets.length <= 4
				? 2200
				: bullets.length <= 7
					? 2000
					: bullets.length <= 10
						? 1800
						: 1600;
		shapes.push(
			textBox(
				id++,
				"Body",
				{
					x: margin,
					y: Math.round(height * 0.25),
					cx: contentWidth,
					cy: Math.round(height * 0.62),
				},
				"t",
				bullets.map((bullet) =>
					paragraph(bullet, {
						size: bodySize,
						color: template.colors.text,
						font: template.fonts.body,
						bullet: true,
					}),
				),
			),
		);
	}

	const footerText = [template.footer, titleSlide ? undefined : deck.source]
		.filter((item): item is string => item !== undefined && item.length > 0)
		.join(" · ");
	const footerBox = {
		x: margin,
		y: height - Math.round(height * 0.075),
		cx: contentWidth,
		cy: Math.round(height * 0.045),
	};
	if (footerText) {
		shapes.push(
			textBox(id++, "Footer", footerBox, "t", [
				paragraph(footerText, {
					size: 1000,
					color: template.colors.muted,
					font: template.fonts.body,
				}),
			]),
		);
	}
	shapes.push(
		textBox(
			id++,
			"Slide number",
			{
				...footerBox,
				cx: Math.round(width * 0.12),
				x: width - margin - Math.round(width * 0.12),
			},
			"t",
			[
				paragraph(`${index + 1} / ${total}`, {
					size: 1000,
					color: template.colors.muted,
					font: template.fonts.body,
					align: "r",
				}),
			],
		),
	);

	return `${decl()}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld>${spTree(shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function slideMasterXml(template: PptTemplate): string {
	const bg = color(template.colors.background);
	const tx = color(template.colors.text);
	return `${decl()}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld name="${esc(template.name)}"><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${spTree([])}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="2800" kern="1200"><a:solidFill><a:srgbClr val="${color(template.colors.primary)}"/></a:solidFill><a:latin typeface="${esc(template.fonts.title)}"/><a:ea typeface="${esc(template.fonts.title)}"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-257175" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="2000" kern="1200"><a:solidFill><a:srgbClr val="${tx}"/></a:solidFill><a:latin typeface="${esc(template.fonts.body)}"/><a:ea typeface="${esc(template.fonts.body)}"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang="zh-CN"/></a:defPPr></p:otherStyle></p:txStyles></p:sldMaster>`;
}

function slideLayoutXml(kind: "title" | "obj", name: string): string {
	return `${decl()}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="${kind}" preserve="1"><p:cSld name="${esc(name)}">${spTree([])}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}

function themeXml(template: PptTemplate): string {
	const c = template.colors;
	const solid = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`;
	return `${decl()}<a:theme xmlns:a="${NS_A}" name="${esc(template.name)}"><a:themeElements><a:clrScheme name="${esc(template.name)}"><a:dk1><a:srgbClr val="${color(c.text)}"/></a:dk1><a:lt1><a:srgbClr val="${color(c.background)}"/></a:lt1><a:dk2><a:srgbClr val="${color(c.primary)}"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="${color(c.primary)}"/></a:accent1><a:accent2><a:srgbClr val="${color(c.accent)}"/></a:accent2><a:accent3><a:srgbClr val="4472C4"/></a:accent3><a:accent4><a:srgbClr val="ED7D31"/></a:accent4><a:accent5><a:srgbClr val="A5A5A5"/></a:accent5><a:accent6><a:srgbClr val="FFC000"/></a:accent6><a:hlink><a:srgbClr val="${color(c.primary)}"/></a:hlink><a:folHlink><a:srgbClr val="${color(c.muted)}"/></a:folHlink></a:clrScheme><a:fontScheme name="${esc(template.name)}"><a:majorFont><a:latin typeface="${esc(template.fonts.title)}"/><a:ea typeface="${esc(template.fonts.title)}"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${esc(template.fonts.body)}"/><a:ea typeface="${esc(template.fonts.body)}"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="${esc(template.name)}"><a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/></a:ln><a:ln w="12700" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

/** Create a valid editable .pptx archive from a structured slide deck. */
export function buildPptx(
	deckInput: Deck,
	template: PptTemplate = DEFAULT_PPT_TEMPLATE,
): Uint8Array {
	const deck = deckSchema.parse(deckInput);
	const validatedTemplate = pptTemplateSchema.parse(template);
	const logicalSlides: readonly Slide[] = [
		{ title: deck.title, bullets: [] },
		...deck.slides,
	];
	const total = logicalSlides.length;
	const files: Record<string, Uint8Array> = {};
	const now = new Date().toISOString().replace(/\.\d{3}Z$/u, "Z");

	const slideOverrides = logicalSlides
		.map(
			(_, index) =>
				`<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
		)
		.join("");
	files["[Content_Types].xml"] = strToU8(
		`${decl()}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${slideOverrides}</Types>`,
	);
	files["_rels/.rels"] = strToU8(
		rels([
			{
				id: "rId1",
				type: `${REL}/officeDocument`,
				target: "ppt/presentation.xml",
			},
			{
				id: "rId2",
				type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
				target: "docProps/core.xml",
			},
			{
				id: "rId3",
				type: `${REL}/extended-properties`,
				target: "docProps/app.xml",
			},
		]),
	);
	files["docProps/core.xml"] = strToU8(
		`${decl()}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(deck.title)}</dc:title><dc:creator>Rendering UX 数字员工</dc:creator><cp:lastModifiedBy>Rendering UX 数字员工</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
	);
	files["docProps/app.xml"] = strToU8(
		`${decl()}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Rendering</Application><PresentationFormat>宽屏</PresentationFormat><Slides>${total}</Slides><Notes>0</Notes><HiddenSlides>0</HiddenSlides><MMClips>0</MMClips><ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0000</AppVersion></Properties>`,
	);

	const slideIds = logicalSlides
		.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`)
		.join("");
	const nextRel = total + 2;
	files["ppt/presentation.xml"] = strToU8(
		`${decl()}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${validatedTemplate.slideSize.width}" cy="${validatedTemplate.slideSize.height}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="zh-CN"/></a:defPPr></p:defaultTextStyle></p:presentation>`,
	);
	files["ppt/_rels/presentation.xml.rels"] = strToU8(
		rels([
			{
				id: "rId1",
				type: `${REL}/slideMaster`,
				target: "slideMasters/slideMaster1.xml",
			},
			...logicalSlides.map((_, index) => ({
				id: `rId${index + 2}`,
				type: `${REL}/slide`,
				target: `slides/slide${index + 1}.xml`,
			})),
			{
				id: `rId${nextRel}`,
				type: `${REL}/presProps`,
				target: "presProps.xml",
			},
			{
				id: `rId${nextRel + 1}`,
				type: `${REL}/viewProps`,
				target: "viewProps.xml",
			},
			{
				id: `rId${nextRel + 2}`,
				type: `${REL}/theme`,
				target: "theme/theme1.xml",
			},
			{
				id: `rId${nextRel + 3}`,
				type: `${REL}/tableStyles`,
				target: "tableStyles.xml",
			},
		]),
	);
	files["ppt/presProps.xml"] = strToU8(
		`${decl()}<p:presentationPr xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"/>`,
	);
	files["ppt/viewProps.xml"] = strToU8(
		`${decl()}<p:viewPr xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:slideViewPr><p:cSldViewPr snapToGrid="0"><p:cViewPr varScale="1"><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:guideLst/></p:cSldViewPr></p:slideViewPr><p:notesTextViewPr><p:cViewPr><p:scale><a:sx n="1" d="1"/><a:sy n="1" d="1"/></p:scale><p:origin x="0" y="0"/></p:cViewPr></p:notesTextViewPr><p:gridSpacing cx="72008" cy="72008"/></p:viewPr>`,
	);
	files["ppt/tableStyles.xml"] = strToU8(
		`${decl()}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
	);

	files["ppt/slideMasters/slideMaster1.xml"] = strToU8(
		slideMasterXml(validatedTemplate),
	);
	files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = strToU8(
		rels([
			{
				id: "rId1",
				type: `${REL}/slideLayout`,
				target: "../slideLayouts/slideLayout1.xml",
			},
			{
				id: "rId2",
				type: `${REL}/slideLayout`,
				target: "../slideLayouts/slideLayout2.xml",
			},
			{ id: "rId3", type: `${REL}/theme`, target: "../theme/theme1.xml" },
		]),
	);
	files["ppt/slideLayouts/slideLayout1.xml"] = strToU8(
		slideLayoutXml("title", "标题幻灯片"),
	);
	files["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = strToU8(
		rels([
			{
				id: "rId1",
				type: `${REL}/slideMaster`,
				target: "../slideMasters/slideMaster1.xml",
			},
		]),
	);
	files["ppt/slideLayouts/slideLayout2.xml"] = strToU8(
		slideLayoutXml("obj", "标题和内容"),
	);
	files["ppt/slideLayouts/_rels/slideLayout2.xml.rels"] = strToU8(
		rels([
			{
				id: "rId1",
				type: `${REL}/slideMaster`,
				target: "../slideMasters/slideMaster1.xml",
			},
		]),
	);
	files["ppt/theme/theme1.xml"] = strToU8(themeXml(validatedTemplate));

	for (const [index, slide] of logicalSlides.entries()) {
		const number = index + 1;
		const titleSlide = index === 0;
		files[`ppt/slides/slide${number}.xml`] = strToU8(
			slideXml({
				deck,
				slide,
				index,
				total,
				template: validatedTemplate,
				titleSlide,
			}),
		);
		files[`ppt/slides/_rels/slide${number}.xml.rels`] = strToU8(
			rels([
				{
					id: "rId1",
					type: `${REL}/slideLayout`,
					target: `../slideLayouts/slideLayout${titleSlide ? 1 : 2}.xml`,
				},
			]),
		);
	}

	return zipSync(files, { level: 6 });
}
