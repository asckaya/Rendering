import type { ExpertInfo, Metadata, RenderingEvent, RunView } from './types';

const steps = [
  ['classify', '识别页面类型', 1200],
  ['discover', '对齐需求与目标', 18000],
  ['assemble', '组建专家团队', 800],
  ['plan', '制定设计计划', 15000],
  ['brief', '整理设计简报', 8000],
  ['design', '建立视觉方向', 112000],
  ['spec', '提取设计规范', 25000],
  ['implement', '生成页面代码', 168000],
  ['scaffold', '准备页面结构', 6000],
  ['build', '构建页面', 11000],
  ['compose', '装配交付页面', 14000],
  ['verify', '检查设计规范', 34000],
  ['verify-browser', '验证浏览器表现', 28000],
  ['review', '专家联合评审', 72000],
  ['critique', '整理评审意见', 18000],
  ['refine', '优化页面细节', 64000],
  ['deliver', '整理交付文件', 3000],
] as const;
const exampleOutputs: Record<string, { text: string; tools: string[] }> = {
  plan: {
    text: '### 先把出发这件事变简单\n\n这次首页围绕两个目标展开：**快速找到航班**，以及**发现值得出发的目的地**。\n\n- 航班搜索放在首屏，保留清楚的出发地、目的地与日期。\n- 品牌红只用于预订等关键操作，减少大面积色彩的干扰。\n- 用目的地内容承接探索需求，让功能与旅行期待自然衔接。',
    tools: [],
  },
  design: {
    text: '### 品牌视觉方向\n\n保留东航的品牌辨识度，用更轻盈的留白建立秩序。视觉由三层组成：\n\n| 设计元素 | 选择 | 用途 |\n| --- | --- | --- |\n| 品牌主色 | `#C8102E` | 预订与关键操作 |\n| 正文颜色 | `#18243B` | 阅读与导航 |\n| 页面底色 | `#FAFAF7` | 柔和的内容底色 |\n\n**设计判断：** 首屏用自然景色营造出发的期待，搜索区域保持清晰、直接。',
    tools: ['read_file', 'write_file'],
  },
  implement: {
    text: '### 把视觉方向落实到页面\n\n已实现导航、目的地首屏、航班搜索与推荐目的地。页面在桌面、平板和手机宽度下使用各自合适的布局。\n\n- 搜索表单使用可识别的标签与明确的操作按钮。\n- 移动端搜索区换行，避免把字段和文字一起缩小。\n- 交互区块保留 `data-ui-id`，便于在预览里定位和反馈。',
    tools: ['write_file', 'bash', 'browser'],
  },
  review: {
    text: '### 联合评审\n\n本轮示例检查记录：**12 项通过，1 项待确认**。\n\n- 品牌颜色与设计规范一致。\n- 航班搜索具有完整的表单语义。\n- 375 / 768 / 1440 视口未发现横向溢出。\n\n> 待确认：目的地图片的替代文本可以更具体。定位与证据见检查报告。',
    tools: ['browser', 'read_file'],
  },
  refine: {
    text: '### 本轮交付说明\n\n页面、设计规范和检查报告已整理完成。保留品牌红作为关键操作的视觉锚点，让航班搜索与目的地探索形成清晰的主次。\n\n你可以切换右侧的**页面预览 / 设计规范 / 检查报告**，也可以在作品上圈选区块，把修改意见加入下一轮需求。',
    tools: ['write_file'],
  },
};
const events: RenderingEvent[] = steps.flatMap(([step, title, ms]): RenderingEvent[] => {
  const output = exampleOutputs[step];
  return [
    { type: 'step:start', step, title },
    ...(output
      ? [
          ...output.tools.map((name): RenderingEvent => ({ type: 'agent:tool', step, name })),
          ...(output.text.match(/[\s\S]{1,55}/g) ?? []).map(
            (text): RenderingEvent => ({ type: 'agent:delta', step, text }),
          ),
        ]
      : []),
    { type: 'step:done', step, ms },
  ];
});
export const demoRun: RunView = {
  record: {
    id: 'demo-airline',
    project: '东方航空',
    userId: 'default',
    workflow: 'page',
    input:
      '帮我设计一个东方航空的官网首页，遵循品牌视觉规范。希望页面清爽、有品质感，突出航班搜索和旅行目的地。',
    status: 'done',
    startedAt: Date.now() - 724000,
    endedAt: Date.now(),
    durationMs: 724000,
    error: null,
    summary: { pass: 12, warn: 1, fail: 0 },
  },
  events: [
    ...events,
    { type: 'run:done', ms: 724000, files: ['page.html', 'tokens.json', 'report.md'] },
  ],
};
export const demoQuestion: RunView = {
  record: {
    ...demoRun.record,
    id: 'demo-question',
    input: '设计一个极简的个人作品集，展示我的设计项目。',
    project: '个人作品集',
    status: 'running',
    durationMs: null,
    endedAt: null,
    summary: null,
  },
  events: [
    events[0],
    events[1],
    { type: 'step:start', step: 'discover', title: '对齐需求与目标' },
    {
      type: 'question:asked',
      formId: 'demo-form',
      form: 'demo-form',
      title: '先对齐一个方向',
      questions: [
        {
          id: 'style',
          label: '你希望作品集给人什么样的第一印象？',
          type: 'radio',
          options: [
            '克制、专业，让作品自己说话',
            '大胆、鲜明，有强烈的个人风格',
            '温暖、亲切，像与设计师的一次交谈',
          ],
          required: true,
        },
      ],
    },
  ],
};
const demoExperts: ExpertInfo[] = [
  {
    id: 'brand-vis',
    title: '品牌视觉专家',
    brief: '把品牌语言转化成统一的色彩、字体与视觉规范。',
    instructions: null,
    model: 'deepseek',
    skills: ['extract-design-system', 'frontend-design'],
    mcp: [],
  },
  {
    id: 'page-designer',
    title: '界面设计专家',
    brief: '从信息架构到页面实现，让想法成为可以使用的界面。',
    instructions: null,
    model: 'deepseek',
    skills: ['frontend-design', 'web-artifacts-builder'],
    mcp: [],
  },
  {
    id: 'page-checker',
    title: '设计评审专家',
    brief: '检查视觉一致性、响应式布局与可访问性。',
    instructions: null,
    model: 'deepseek',
    skills: ['webapp-testing'],
    mcp: [],
  },
];
export const demoMetadata: Metadata = {
  experts: demoExperts,
  skills: [
    {
      name: 'extract-design-system',
      description: '从品牌与参考资料中提取可复用的视觉规范。',
      designSystems: [],
    },
    {
      name: 'frontend-design',
      description: '建立有辨识度的视觉语言与清晰的信息层级。',
      designSystems: [],
    },
    {
      name: 'web-artifacts-builder',
      description: '把设计转化为可预览、可交付的页面。',
      designSystems: [],
    },
    {
      name: 'webapp-testing',
      description: '检查页面交互、响应式布局与可访问性。',
      designSystems: [],
    },
  ],
  workflows: [
    {
      id: 'page',
      plugin: 'page',
      title: '界面设计专家团',
      description: '演示：从需求分析到页面交付的一次完整协作。',
      steps: steps.map(([id, title]) => ({
        id,
        title,
        kind: 'internal',
        enabled: true,
        role: ['design', 'spec'].includes(id)
          ? 'brand-vis'
          : ['implement', 'refine'].includes(id)
            ? 'page-designer'
            : 'page-checker',
      })),
    },
  ],
  themes: [],
};
export const demoTokens = JSON.stringify(
  {
    color: {
      brand: '#C8102E',
      navy: '#14213D',
      background: '#FAFAF7',
      text: '#18243B',
      muted: '#667085',
    },
    typography: { family: 'system-ui, PingFang SC, sans-serif', heading: 48, body: 16 },
    radius: { card: 12, button: 6 },
    spacing: [4, 8, 12, 16, 24, 32, 48, 64],
  },
  null,
  2,
);
export const demoReport =
  '# 页面检查报告\n\n结论：可交付 · 12 项通过，1 项建议\n\n## 建议\n\n- WARN · 图片替代文本可以更具体。证据：page.html:94\n\n## 已通过\n\n- PASS · 品牌主色符合规范。证据：tokens.json#color.brand\n- PASS · 航班搜索具有完整表单语义。证据：page.html:48\n- PASS · 375 / 768 / 1440 视口无横向溢出。证据：viewport 检查\n- PASS · 文字对比度达到 WCAG AA。证据：tokens.json#color\n';
export const demoHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
*{box-sizing:border-box}body{margin:0;background:#fafaf7;color:#18243b;font:14px -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif}button{font:inherit;cursor:pointer}header{height:72px;display:flex;align-items:center;justify-content:space-between;padding:0 6%;background:#fff}.brand{display:flex;gap:9px;align-items:center;font-weight:700;font-size:17px}.mark{font-size:30px;color:#c8102e;transform:rotate(-25deg)}.brand small{display:block;font-size:7px;letter-spacing:2px;margin-top:3px}nav{display:flex;gap:26px;font-size:11px;color:#525e70}nav span:first-child{color:#c8102e}.login{border:1px solid #e4e5e8;background:white;padding:8px 15px;border-radius:5px;font-size:11px}.hero{height:355px;position:relative;overflow:hidden;background:linear-gradient(180deg,#a2c0d0 0%,#cbdbe0 60%,#f2e4d1 100%)}.sun{position:absolute;width:95px;height:95px;right:27%;top:65px;border-radius:50%;background:#f6e4c8;box-shadow:0 0 90px 50px #f8ecd350}.mountain{position:absolute;bottom:-50px;width:110%;height:260px;clip-path:polygon(0 80%,8% 65%,19% 72%,33% 34%,43% 48%,55% 10%,69% 35%,80% 24%,90% 55%,100% 25%,100% 100%,0 100%);background:#678490}.m2{left:15%;bottom:-95px;opacity:.9;background:#42636e;transform:scaleX(-1)}.m3{bottom:-160px;background:#274c58;transform:scale(1.2)}.hero-copy{position:relative;z-index:2;padding:54px 7%;color:#233a48}.eyebrow{font-size:10px;letter-spacing:3px;margin-bottom:17px}.hero h1{font-size:43px;font-weight:500;letter-spacing:1px;line-height:1.4;margin:0 0 13px}.hero p{font-size:11px;opacity:.8;letter-spacing:1px}.hero button{margin-top:13px;background:transparent;border:0;border-bottom:1px solid #29414c;padding:8px 0;font-size:11px;color:#29414c}.search-wrap{position:relative;z-index:3;max-width:88%;margin:-31px auto 0;background:white;border-radius:9px;box-shadow:0 6px 26px #14213d0b;padding:22px 25px}.search-tabs{display:flex;gap:22px;font-size:11px;border-bottom:1px solid #eee;padding-bottom:13px}.search-tabs b{color:#c8102e}.fields{display:flex;gap:11px;align-items:end;margin-top:17px}.field{background:#f7f8fa;border-radius:5px;padding:11px;flex:1;min-width:0}.field label{display:block;font-size:9px;color:#8891a1;margin-bottom:6px}.field strong{font-size:13px;font-weight:500}.search{padding:17px 23px;color:#fff;background:#c8102e;border:0;border-radius:5px;white-space:nowrap;font-size:11px}.destinations{padding:38px 6%}.section-top{display:flex;align-items:end;justify-content:space-between;margin-bottom:20px}.section-top h2{font-size:23px;font-weight:500;margin:0 0 8px}.section-top p{font-size:10px;color:#86909b;margin:0}.section-top a{font-size:10px;color:#687587}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:15px}.destination{height:175px;position:relative;border-radius:7px;overflow:hidden;background:#c3d7d5}.land{position:absolute;inset:0;overflow:hidden;background:linear-gradient(160deg,#c7dce5,#ecdfcc)}.land:after{content:'';position:absolute;inset:50% -20% -25%;background:#708d83;clip-path:polygon(0 50%,20% 10%,40% 35%,60% 0,80% 30%,100% 10%,100% 100%,0 100%)}.city .land{background:linear-gradient(180deg,#b6cad6,#e6c8b1)}.city .land:after{background:#6b7a89;clip-path:polygon(0 100%,0 45%,12% 45%,12% 20%,20% 20%,20% 42%,32% 42%,32% 0,40% 0,40% 30%,50% 30%,50% 60%,64% 60%,64% 15%,72% 15%,72% 40%,84% 40%,84% 25%,92% 25%,92% 70%,100% 70%,100% 100%)}.sea .land{background:linear-gradient(165deg,#b7dcd9 35%,#79b3b4 36%,#458a92 58%,#d5c6a4 59%,#eee0be 78%)}.sea .land:after{display:none}.caption{position:absolute;bottom:0;left:0;right:0;background:linear-gradient(transparent,#102b3cb3);padding:35px 15px 14px;color:white}.caption strong{font-size:18px;font-weight:500}.caption small{display:block;font-size:9px;opacity:.8;margin-top:5px}footer{text-align:center;padding:15px 10px 30px;font-size:9px;color:#9aa0a9;letter-spacing:2px}@media(max-width:550px){header{height:58px}nav{display:none}.brand{font-size:14px}.hero{height:320px}.hero-copy{padding-top:48px}.hero h1{font-size:34px}.search-wrap{padding:17px}.fields{flex-wrap:wrap}.field{flex-basis:40%}.search{flex:1}.cards{gap:8px}.destination{height:140px}.caption strong{font-size:15px}.section-top h2{font-size:20px}}</style></head><body>
<header data-ui-id="site-header"><div class="brand"><span class="mark">✈</span><div>中国东方航空<small>CHINA EASTERN</small></div></div><nav><span>预订行程</span><span>出行服务</span><span>东方万里行</span></nav><button class="login">登录 / 注册</button></header>
<section class="hero" data-ui-id="hero"><div class="sun"></div><div class="mountain"></div><div class="mountain m2"></div><div class="mountain m3"></div><div class="hero-copy"><div class="eyebrow">JOURNEY BEYOND</div><h1>每一次出发<br>都有新的向往</h1><p>随东航，遇见世界的另一种美好。</p><button>探索春日目的地 ↗</button></div></section>
<div class="search-wrap" data-ui-id="flight-search"><div class="search-tabs"><b>机票预订</b><span>我的行程</span><span>办理值机</span><span>航班动态</span></div><div class="fields"><div class="field"><label>出发城市</label><strong>上海 SHA</strong></div><div class="field"><label>到达城市</label><strong>你想去哪里</strong></div><div class="field"><label>出发日期</label><strong>选择日期</strong></div><button class="search" onclick="this.textContent='演示页面 · 仅供预览'">搜索航班 →</button></div></div>
<section class="destinations" data-ui-id="destinations"><div class="section-top"><div><h2>下一站，心之所向</h2><p>把日常留在身后，让世界成为灵感。</p></div><a>更多目的地 ↗</a></div><div class="cards"><div class="destination" data-ui-id="destination-dali"><div class="land"></div><div class="caption"><strong>大理</strong><small>风花雪月，自在山海</small></div></div><div class="destination city" data-ui-id="destination-shanghai"><div class="land"></div><div class="caption"><strong>上海</strong><small>在城市里，发现新意</small></div></div><div class="destination sea" data-ui-id="destination-sanya"><div class="land"></div><div class="caption"><strong>三亚</strong><small>向着阳光，慢一点生活</small></div></div></div></section><footer data-ui-id="site-footer">世界很大 · 东航带你去看看</footer></body></html>`;
