# 验收案例
- 结构检查发现 viewport 不能证明手机布局可用；需要在相应设备档实际查看。
- Logo CSS 高度不等于可见图形高度，核对资产 manifest。
- CSS 变量名包含编号（如 --color-chart-1）并不属于硬编码颜色违规；区分变量定义与组件中的直接字面量。
- “重试”不能代替原因：区分输入无效、过期表单、没有待回答问题、网络失败与真正执行错误。
- 关联检查：check.hidden-state、check.local-fonts、check.keyboard-scroll、check.touch-targets、check.brand-logo、check.requirements、check.memory。
- 测试样例：计算成功后错误与骨架隐藏；30 年图表可键盘滚动；无障碍隐藏 caption 保留；修改后五个模块与原始 Logo 不丢失。
