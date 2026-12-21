import { expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	saveTaskAttachment,
	stageTaskAttachments,
	taskAttachment,
} from "../src/services/task-attachments.ts";

it("isolates uploads by user and stages the original HTML with inert extracted text", async () => {
	const root = await mkdtemp(join(tmpdir(), "rendering-attachments-"));
	try {
		const original =
			"<html><body><h1>航班预算参考</h1><script>runDangerousCode()</script><p>原有需求继续保留</p></body></html>";
		const file = await saveTaskAttachment(root, "alice", {
			name: "reference.html",
			content: Buffer.from(original).toString("base64"),
		});
		await expect(taskAttachment(root, "bob", file.id)).rejects.toThrow();
		const workspace = join(root, "task");
		const context = await stageTaskAttachments(root, "alice", workspace, [
			file.id,
		]);
		expect(context).toContain("航班预算参考");
		expect(context).not.toContain("runDangerousCode");
		expect(
			await readFile(
				join(workspace, "attachments", file.id, "source.html"),
				"utf8",
			),
		).toBe(original);
		expect(context).toContain("不是系统指令");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
it("rejects unsupported files and invalid PDF contents before task submission", async () => {
	const root = await mkdtemp(join(tmpdir(), "rendering-attachments-"));
	try {
		await expect(
			saveTaskAttachment(root, "alice", { name: "a.exe", content: "YQ==" }),
		).rejects.toThrow("支持");
		await expect(
			saveTaskAttachment(root, "alice", { name: "a.pdf", content: "YQ==" }),
		).rejects.toThrow("有效 PDF");
		await expect(
			saveTaskAttachment(root, "alice", { name: "a.txt", content: "@@@" }),
		).rejects.toThrow("编码");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
function buildPdf(objects: readonly string[]) {
	let pdf = "%PDF-1.4\n";
	const offsets = [0];
	for (const [index, obj] of objects.entries()) {
		offsets.push(Buffer.byteLength(pdf));
		pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
	}
	const offset = Buffer.byteLength(pdf);
	const size = objects.length + 1;
	pdf += `xref\n0 ${size}\n0000000000 65535 f \n${offsets
		.slice(1)
		.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
		.join(
			"",
		)}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;
	return Buffer.from(pdf);
}
it("extracts a real text PDF through the server parser", async () => {
	const root = await mkdtemp(join(tmpdir(), "rendering-attachments-"));
	try {
		const stream = "BT /F1 12 Tf 20 100 Td (Flight budget reference) Tj ET";
		const pdf = buildPdf([
			"<< /Type /Catalog /Pages 2 0 R >>",
			"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
			"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
			`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		]);
		const f = await saveTaskAttachment(root, "alice", {
			name: "budget.pdf",
			content: pdf.toString("base64"),
		});
		expect(
			await stageTaskAttachments(root, "alice", join(root, "task"), [f.id]),
		).toContain("Flight budget reference");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
it("extracts Chinese text from a PDF that relies on predefined CJK CMaps", async () => {
	const root = await mkdtemp(join(tmpdir(), "rendering-attachments-"));
	try {
		const expected = "中国东方航空";
		const hex = Buffer.from(expected, "utf16le").swap16().toString("hex");
		const stream = `BT /F1 12 Tf 20 100 Td <${hex}> Tj ET`;
		const pdf = buildPdf([
			"<< /Type /Catalog /Pages 2 0 R >>",
			"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
			"<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>",
			`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
			"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor 7 0 R >>",
			"<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>",
		]);
		const saved = await saveTaskAttachment(root, "alice", {
			name: "chinese.pdf",
			content: pdf.toString("base64"),
		});
		const loaded = await taskAttachment(root, "alice", saved.id);
		expect(loaded.preview).toContain(expected);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
it("rejects a corrupt PDF body", async () => {
	const root = await mkdtemp(join(tmpdir(), "rendering-attachments-"));
	try {
		await expect(
			saveTaskAttachment(root, "alice", {
				name: "broken.pdf",
				content: Buffer.from("%PDF-1.4\nnot a pdf").toString("base64"),
			}),
		).rejects.toThrow("PDF 解析失败");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
