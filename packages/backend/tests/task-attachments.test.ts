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
it("extracts a real text PDF through the server parser", async () => {
	const root = await mkdtemp(join(tmpdir(), "rendering-attachments-"));
	try {
		const objects = [
			"<< /Type /Catalog /Pages 2 0 R >>",
			"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
			"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		];
		const stream = "BT /F1 12 Tf 20 100 Td (Flight budget reference) Tj ET";
		objects.push(
			`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		);
		let pdf = "%PDF-1.4\n";
		const offsets = [0];
		for (const [index, obj] of objects.entries()) {
			offsets.push(Buffer.byteLength(pdf));
			pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
		}
		const offset = Buffer.byteLength(pdf);
		pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
			.slice(1)
			.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
			.join(
				"",
			)}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;
		const f = await saveTaskAttachment(root, "alice", {
			name: "budget.pdf",
			content: Buffer.from(pdf).toString("base64"),
		});
		expect(
			await stageTaskAttachments(root, "alice", join(root, "task"), [f.id]),
		).toContain("Flight budget reference");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
