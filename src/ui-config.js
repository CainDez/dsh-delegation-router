import z from '@deepseek-ai/schemastery';

// Preserve the raw ui source through native Settings. The schema must never
// default, relabel or silently rewrite an unsupported configuration source.
export const RouterConfig = z.object({
  ui: z.any().default(undefined).volatile().description('独立委派预设（schemaVersion 6）。每个候选固定 provider、model 和 effort。可选 roles 按职责设置 1–8 个任务难度等级，各级引用本预设档案。启用时当前预设必须指定 defaultCandidateId；开关、单模型并发上限和元数据超时由所有预设共享。可在设置页编辑或通过 delegation_config 预览并审批保存。'),
  auditFile: z.string().description('审计文件的绝对路径，每个 Profile 独占；不覆盖既有日志或锁。'),
});
