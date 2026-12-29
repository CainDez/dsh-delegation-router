import z from '@deepseek-ai/schemastery';

// Preserve the raw ui source through native Settings. The schema must never
// default, relabel or silently rewrite an unsupported configuration source.
export const RouterConfig = z.object({
  ui: z.any().default(undefined).volatile().description('委派预设（schemaVersion 8）。模型池按 provider、model 和 effort 指定可用项，启用时当前池至少有一项已启用。兼容 schemaVersion 7 经典预设（启用时需指定 defaultModel）及 schemaVersion 6。模型能力说明、开关、单模型并发上限和元数据超时由所有预设共享。会话工具 delegation_config 可预览创建并激活、切换预设和开关，须本人确认保存。'),
  auditFile: z.string().description('审计文件的绝对路径，每个 Profile 独占；不覆盖既有日志或锁。'),
});
