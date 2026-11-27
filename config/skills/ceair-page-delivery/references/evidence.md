# 交付案例
- 回归：成功结果与“计算未完成”同时可见，检查 hidden 属性和 computed display；不只检查有没有 h1 或 viewport。
- 回归：上一版字体在 assets/fonts，下一轮把 HTML 移到 dist 后仍须保证同级资源可解析且 ZIP 包含资源。
- 正例：保留概览、试算、方案对比、预算收支和历史记录，仅增加筛选控件。
- 反例：用户第二轮只提贷款，就删除第一轮预算与收支；声明“已导出”却没有生成 CSV。
- 用户存储：模拟方案和收支可用本机存储；说明清理浏览器或换设备的影响。数据恢复需校验类型与范围，损坏数据不能导致整页白屏。
- 变更定位：ui.state、ui.resources、ui.responsive、ui.keyboard、workflow.continuation；只复测实际改动与关联回归。
