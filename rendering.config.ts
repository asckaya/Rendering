import { defineConfig } from '@rendering/backend';

/**
 * 工作台配置。改这里，CLI 与 HTTP 一起生效。
 *
 * 环境变量覆盖：RENDERING_OUT / RENDERING_DB / RENDERING_TIMEOUT / RENDERING_THINKING
 * 密钥只写环境变量名，明文放 .env.local（已 gitignore）。
 */
export default defineConfig({
  outDir: 'out',
  database: '.rendering/history.db',
  // 一轮完整流程（结构→视觉→实现→校验→返工）实测 20 分钟起，给足预算
  timeoutMs: 3_600_000,
  thinkingLevel: 'low',
  // 交付目标：static-html | react-vite | vue-vite | arkts
  target: 'react-vite',
  uiKit: 'react-base',
  theme: 'brand-blue',
  designSystem: 'eastern',
  fontScale: 'md',
  skillPolicy: {
    namespace: 'ceair',
    publisher: 'rendering-ceair',
    ontologyFile: 'ceair.yaml',
  },
  agentDir: '.pi/agent',
  workspaceRoot: '.rendering/projects',
  keepWorkspace: true,
  maxRepairRounds: 2,

  // 模型仓库：专家用 alias 选。核心 registry 不内置任何厂商或网关默认值。
  models: [
    {
      alias: 'deepseek',
      provider: 'llab',
      providerName: 'LLab Gateway',
      baseUrl: 'http://127.0.0.1:8084/v1',
      api: 'openai-completions',
      modelId: 'llab-rl/DeepSeek-V4.1-Flash',
      contextWindow: 1048576,
      // 整页 HTML 动辄上万 token；思考还会再占一份，8k 必然被截断
      maxTokens: 384000,
      reasoning: true,
    },
  ],

  // 每位专家的职责说明在 config/experts/<id>/AGENTS.md，这里只配模型、技能与设计工具。
  // 「界面设计专家团」= 这四位按 config/workflows/page.yaml 的顺序协作。
  experts: [
    {
      id: 'ux',
      title: 'UX 结构与流程专家',
      brief: '决定页面结构：目标用户与主任务、信息架构、关键流程与状态、区块顺序与断点取舍',
      model: 'deepseek',
      skills: ['information-architecture', 'user-flow-diagram', 'wireframe-spec'],
      // 设计稿里的页面结构优先读，不靠猜
      designTools: ['figma', 'penpot'],
      // 接设计工具 MCP 时填服务器名，例如 ["mastergo"]；配置写在 .pi/agent/mcp.json
      mcp: [],
    },
    {
      id: 'ui',
      title: 'UI 视觉专家',
      brief: '把结构细化成视觉系统：颜色、字体、间距、组件规格、视觉层级与明暗两套取值',
      model: 'deepseek',
      // theme-factory 提供主题与令牌的组织方式，六个默认色系从这里取方法
      skills: [
        'visual-design-foundations',
        'layout-grid',
        'frontend-design',
        'theme-factory',
        'ceair-web-system',
      ],
      designTools: ['figma', 'penpot'],
      mcp: [],
    },
    {
      id: 'page-designer',
      title: '页面实现专家',
      brief: '按设计源生成页面代码：语义结构、设计令牌、多端适配与真实状态',
      model: 'deepseek',
      skills: [
        'web-artifacts-builder',
        'frontend-design',
        'web-component-design',
        'ceair-web-system',
      ],
      mcp: [],
    },
    {
      id: 'page-checker',
      title: '规范检查专家',
      brief: '对照结构与品牌规范检查交付物：覆盖度、可访问性、代码质量，逐条给出证据',
      model: 'deepseek',
      // 检查要能引用 WCAG 条款与设计系统约定，而不是凭感觉挑毛病
      skills: [
        'webapp-testing',
        'accessibility-compliance',
        'design-system-patterns',
        'ceair-web-system',
      ],
      designTools: ['figma', 'penpot'],
      mcp: [],
    },
  ],
});
