import type { FileConfig } from '@rendering/backend/contracts';

/**
 * 工作台配置。改这里，CLI 与 HTTP 一起生效。
 *
 * 环境变量覆盖：RENDERING_OUT / RENDERING_DB / RENDERING_TIMEOUT / RENDERING_THINKING
 * 密钥只写环境变量名，明文放 .env.local（已 gitignore）。
 */
export default {
  outDir: 'out',
  database: '.rendering/history.db',
  // 实测：设计阶段单独 37 分钟，实现阶段更长；两小时是当前流水线的合理上限
  timeoutMs: 7_200_000,
  thinkingLevel: 'low',
  // 交付目标：static-html | react-vite | vue-vite | arkts
  // 内网离线环境默认生成单页 HTML/CSS/JS 原型，不在任务运行时联网安装前端依赖；
  // 需要 React/Vue 工程时改用对应目标，并由管理员配置内部 npm 镜像与离线缓存。
  target: 'static-html',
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

  // 模型连接只写地址与模型信息；密钥在应用的「设置 → 模型与连接」填写，保存到 .pi/agent/auth.json。
  models: [
    {
      alias: 'qwen3.8-27b',
      provider: 'dashscope',
      providerName: '阿里云 DashScope',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      api: 'openai-completions',
      modelId: 'qwen3.8-27b',
      contextWindow: 262144,
      reasoning: true,
      input: ['text', 'image'],
    },
  ],

  // 每位专家的职责说明在 config/experts/<id>/AGENTS.md，这里只配技能与设计工具。
  // 「界面设计专家团」= 这四位按 config/workflows/page.yaml 的顺序协作。
  experts: [
    {
      id: 'ux',
      title: 'UX 结构与流程专家',
      brief: '决定页面结构：目标用户与主任务、信息架构、关键流程与状态、区块顺序与断点取舍',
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
} satisfies Partial<FileConfig>;
