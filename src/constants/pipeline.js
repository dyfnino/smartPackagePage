// 子 Agent 流水线步骤定义（参考 智能包裹核验.html 中各 Agent 的 steps）
// 详情页「执行流程」与总览「当前阶段」共用，避免两处重复定义。

export const PIPELINE = {
  A1: [
    { title: '接收申报单与过机记录', desc: '从图像接入读取包裹过机记录与申报单' },
    { title: '申报字段解析与标准化', desc: '抽取商品名、数量、价值、HS-CODE 等字段' },
    { title: '必填字段完整性校验', desc: '缺失 / 格式异常字段标记并转人工' },
  ],
  A2: [
    { title: '接收 X 光原始图像', desc: '从图像存储读取原始 X 光图像' },
    { title: 'Phase1 人工审图后台', desc: '人工标注可疑区域并回填结论' },
    { title: 'Phase2 AI 审图', desc: 'SSD300-Xray 模型推理输出类别与置信度' },
  ],
  A3: [
    { title: '接收商品 URL 列表', desc: '汇总申报附带的电商商品链接' },
    { title: '网页解析提取', desc: '解析京东 / 阿里商品页结构化字段' },
    { title: '多模态 RAG 结构化', desc: '图文融合生成商品画像' },
  ],
  A4: [
    { title: '汇聚多源输入', desc: '商品申报信息 + 审图结论 + 电商信息' },
    { title: '调用报关知识库', desc: 'HS-CODE 匹配与黑白名单比对' },
    { title: '多维度交叉核验', desc: '融合多源输出放行 / 转人工判定' },
  ],
  A5: [
    { title: '接收转人工任务', desc: '综合查验判定为 HITL 的包裹进入工单' },
    { title: '生成人工核查工单', desc: '按风险等级生成工单并分配复核人' },
    { title: '等待复核裁决', desc: '人工给出放行 / 查验 / 退回结论' },
  ],
  A6: [
    { title: '接收综合查验检索请求', desc: '请求来源：综合查验 Agent' },
    { title: 'RAGWiki 商品知识检索', desc: '向量 + 全文混合检索商品知识条目' },
    { title: 'HS-CODE 编码匹配', desc: '返回编码与置信度供裁决引用' },
  ],
  A7: [
    { title: '读取合格/不合格记录文件', desc: '读取当日 pass / fail 台账明细' },
    { title: '统计异常与合格明细', desc: '按风险等级与商品类别分组汇总' },
    { title: '上报 CEO 并推送管理员', desc: '生成日报并推送管理员' },
  ],
}
PIPELINE.CEO = [
  { title: '接收海关查验主管指令', desc: '过机触发，创建核验任务' },
  { title: '编排子 Agent 流水线', desc: '按 ①→⑦ 顺序调度并等待回流' },
  { title: '终裁落账与推送', desc: '台账唯一写者，落账并推送结果' },
]

export const agentPipeline = key => PIPELINE[String(key || '').toUpperCase()] || PIPELINE.A1

/**
 * 由最近一条子任务状态推导各步骤标记：done / running / idle / fail。
 * 无任务 → 全部 idle；RUNNING → 前步 done、第 2 步 running；DONE → 全部 done；FAILED → 末步 fail。
 */
export function stepMarker(status, index) {
  if (!status) return ''
  if (status === 'DONE') return 'done'
  if (status === 'RUNNING') return index === 0 ? 'done' : index === 1 ? 'running' : ''
  return index < 2 ? 'done' : 'fail'
}
