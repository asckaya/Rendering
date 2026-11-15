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
  // 一轮完整流程（设计→实现→评审→返工）实测 20 分钟起，给足预算
  timeoutMs: 3_600_000,
  thinkingLevel: 'low',
  // 交付目标：static-html | react-vite | vue-vite | arkts
  target: 'static-html',
  theme: 'brand-blue',
  fontScale: 'md',
  agentDir: '.pi/agent',
  workspaceRoot: '.rendering/projects',
  keepWorkspace: true,
  maxRepairRounds: 2,
  // 编排：parallel | sequential | delegate（子代理隔离目录）
  orchestrator: 'parallel',

  // 模型仓库：专家用 alias 选
  models: [
    {
      alias: 'qwen',
      provider: 'llab',
      providerName: 'LLab Gateway',
      baseUrl: 'http://127.0.0.1:8084/v1',
      api: 'openai-completions',
      modelId: 'luban/Qwen3.8-27B',
      contextWindow: 262144,
      // 整页 HTML 动辄上万 token；思考还会再占一份，8k 必然被截断
      maxTokens: 32768,
      reasoning: true,
    },
  ],

  // 每位专家：模型、技能、MCP 都可单独配
  // 对应需求「专家」：品牌VIS规范专家、生成设计页面专家、规范检查专家
  // 「界面设计专家团」= 这三位按编排总控顺序协作
  experts: [
    {
      id: 'brand-vis',
      title: '品牌VIS规范专家',
      brief: '把品牌 VIS、IT 设计规范落成可执行约束：标准色、字体层级、素材与图片用法、禁用项',
      model: 'qwen',
      skills: ['extract-design-system', 'frontend-design'],
      mcp: [],
    },
    {
      id: 'page-designer',
      title: '生成设计页面专家',
      brief: '基于品牌规范生成页面代码：信息架构、首屏、区块装配、多端适配与交付产物',
      model: 'qwen',
      skills: ['web-artifacts-builder', 'frontend-design'],
      mcp: [],
    },
    {
      id: 'page-checker',
      title: '规范检查专家',
      brief: '对照品牌与组件规范检查交付物：覆盖度、流程完整性、可访问性与代码质量，列出问题',
      model: 'qwen',
      skills: ['webapp-testing'],
      mcp: [],
    },
  ],
});
