# Logo 选用与交付

## 内部业务页面

优先 assets/lockup-bilingual-horizontal.png，白底，包含 0.2a 安全区。禁止重新排组合中的燕形和中英文名称。assets/manifest.json 中 artworkSizePx 记录去掉外部白边后的整体图形尺寸，width/height 是带白边 PNG 尺寸。

第 20 页 A3.05 规定数字媒体组合标识高度至少 45 像素。输出 CSS 尺寸前按下面的比例计算，让可见组合而不是空白画布达到 45px。示例计算口径是本项目 Web 实施建议。

实际图形高度 = CSS 图像高度 × artworkSizePx[1] / height。

例：先从 manifest 读取当前 PNG 的尺寸，计算 45 × height / artworkSizePx[1]，向上取整得到包含白边的最小 CSS 高度。保持 width:auto；容器预留足够宽度，避免 object-fit:cover 裁掉标准字。

## 复制进交付目录

将原 PNG 复制到本轮交付目录（如 dist/assets/ceair-logo.png），HTML 引用 ./assets/ceair-logo.png。禁止引用仓库源目录或 /home 下的绝对路径。导出 ZIP 后核对文件存在。

## 单文件 HTML

读取原 PNG 并转换 base64，写入 img 的 src=data:image/png;base64,...。alt 写“中国东方航空”。比例按原图，避免给图片使用滤镜、蒙版、着色、变形或渐变。

以下命令从仓库根目录执行。生成的字符串应完整写入 HTML，禁止截短。

    node --input-type=module -e 'import { readFileSync } from "node:fs"; process.stdout.write("data:image/png;base64," + readFileSync("config/design-systems/eastern/assets/lockup-bilingual-horizontal.png").toString("base64"));'

## 小尺寸与深色界面

只有燕形的 symbol-color.png 可用于适合独立标志的空间。组合标识的 45px 下限不能直接当成独立标志的 PDF 原文下限，第 7 页对独立标志只给印刷 4mm。

白底 PNG 的背景是白色。深色页面可保留独立白色品牌区域，再放标准组合；需要反白则选用手册已有的红底反白稿。禁止对标准彩色图使用 invert 或直接改成白色。

英文横向稿标为 restricted，仅供手册指定的联盟规范场景。天合联盟、部门锁定组合与反向中文应按 source/brand-basics.pdf 查用途后使用。

## 交付前逐项检查

- 品牌素材是否实际存在于 HTML data URI 或 ZIP 中，引用能否解析。
- 名称、图形、方向和组合比例是否与原稿一致。
- 图形是否清晰，是否保留安全区，可见组合高度是否达到数字媒体下限。
- 原稿是否被拉伸、裁切、滤镜或渐变改变。
- 业务内容、图表、表单和交互是否满足用户确认的需求。
- 对原始 PDF 的特殊用途限制是否有遵守。
