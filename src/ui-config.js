import z from '@deepseek-ai/schemastery';

// Preserve the raw ui source through native Settings. The schema must never
// default, relabel or silently rewrite an unsupported configuration source.
export const RouterConfig = z.object({
  ui: z.any().default(undefined).volatile().description('仅支持模型池（schemaVersion 8）。按 provider、model 和 effort 指定目标，开启路由时活动池至少有一项启用。模型能力说明、开关、单模型并发上限和元数据超时由所有池共享。全局委派倾向仅引导主智能体，不自动创建子会话。会话工具 delegation_config 可预览建池、切池、委派倾向和开关变更，须本人确认保存。'),
  auditFile: z.string().description('审计文件的绝对路径，每个 Profile 独占；不覆盖既有日志或锁。'),
});
