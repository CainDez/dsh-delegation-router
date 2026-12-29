import z from '@deepseek-ai/schemastery';

// Preserve the raw ui source through native Settings. The schema must never
// default, relabel or silently rewrite an unsupported configuration source.
export const RouterConfig = z.object({
  ui: z.any().default(undefined).volatile().description('委派预设（schemaVersion 7）。职责各级和默认模型直接指定 provider、model 和 effort。启用时当前预设必须指定 defaultModel。模型能力说明、开关、单模型并发上限和元数据超时由所有预设共享。兼容 schemaVersion 6，首次实际保存时迁移。可在设置页编辑或通过 delegation_config 预览并审批保存。'),
  auditFile: z.string().description('审计文件的绝对路径，每个 Profile 独占；不覆盖既有日志或锁。'),
});
