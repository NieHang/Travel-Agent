# ToDoList：已知问题与待办

更新日期：2026-12-15（Asia/Shanghai）
分析基线：`origin/main` 43dac53，加上分支 `fix/p1-p2-todos` 的改动

本文整理认证、对话、行程流程与面板中仍未解决的问题。依据为代码静态检查与相关测试，未做线上复现。验收标准是待完成工作的目标，不代表已经验证。

优先级：P1 为对话可靠性与产品闭环；P2 为维护性与体验；P3 为规模扩大或需求明确后再实施的能力。

## 已解决

上一版（2026-10-04，基线 `35e1c4b`）的条目中，以下已由后续改动解决，编号保留以便对照：

- **TODO-01 实验接口越权**：LangChain 演示接口（`/requirement/extract`、`/api/langchain/*`、`/api/memory`、`/api/files`、`/api/embedding`、`/api/agents`、`/api/advanced`）默认不再注册，只有设置 `LLM_DEMO_ROUTES=1` 才挂载，生产环境开启该变量会拒绝启动。
- **TODO-02 发送幂等**、**TODO-03 同会话并发**：每次发送带上 `revision`，服务端在事务里认领该 revision（`services/chat/src/trip/turn.ts`）。重复提交、断线重试和多标签页并发都只有一个请求认领成功，其余返回 409；认领存在数据库里，多实例同样生效。
- **TODO-04 本地消息与服务端消息的对应关系**：`Message` 表与 `@autix/contracts` 增加 `replyToMessageId`，助手回复落库时记录对应用户消息 ID；`useMessages` 按 `replyToMessageId` 精确锚定与替换本地占位消息并限制 10 秒轮询窗口，`MessageList` 优先按 `replyToMessageId` 匹配 key 与重试命令。
- **TODO-05 进程崩溃后的生成恢复**：`Conversation` 记录 `tripClaimedAt` 与 `tripClaimMessageId`，`saveTurn` / `saveAssistant` 按 `tripClaimMessageId` 校验所有权；`TurnService.load` 与 `ConversationsService.listMessages` 对超过 3 分钟的失联认领执行幂等收敛，生成单条带当前阶段可操作组件的 `error` 助手消息并清空认领标记。
- **TODO-06 「保存行程」的含义**：行程状态已随每轮对话自动落库，且短期无独立跨会话保存/导出需求，已移除仅弹“即将上线”提示的 `SaveTripButton` 及相关死属性与文案。
- **TODO-07 模型上下文**：`TurnService` 为每个会话维护 `ContextManager`，超出预算时压缩；出行条件保存在行程状态里，每轮都随状态传给模型，不依赖历史条数。
- **TODO-08 JSON 响应校验**：`api(path, schema, init)` 在 API 边界按 contracts 的 Schema 解析响应，不符合契约时抛 `INTERNAL_ERROR` 并保留 status。
- **TODO-09 区分认证刷新失败与临时网络故障**：`AuthState` 新增可恢复的 `error(network | server)` 态；凭证失效或重用时退出为 `guest`，冷启动遇网络/5xx 故障在 `AuthGate` 提供手动重试且不跳登录页，已登录态遇临时刷新故障保留会话与缓存并向上抛真实错误，登出与切换账号仍通过 `generation` 优先于在途重试。
- **TODO-10 需求抽取**：旧的需求分析发送路径（`ChatService`）已删除，消息只走行程流程。
- **TODO-11 拆分聊天流与缓存协调逻辑**：将流式缓存协调集中到 `features/chat/message-cache.ts`，从 `ChatScreen.tsx` 提取 `useConversationSwitch` 与 `useTurnSubmit`，保留 `useChatStream` 与 `ChatScreen` 原有入口。
- **TODO-12 加固长连接传输**：`ChatController.send()` 输出 `Cache-Control: no-cache, no-transform` 与 `X-Accel-Buffering: no`，启动 15 秒 `: ping` 注释心跳并在背压期间暂停，按 `res.write` 返回值等待 `drain` 并设置 60 秒慢客户端超时中止。

## P3：按需求推进的能力与架构决策

### [ ] TODO-13 评估流断线后的续读能力

- **触发条件**：产品要求断线后继续同一次生成，而非停止后重新查询。
- **现状**：没有事件 ID、事件重放或续读接口；断线即中止本轮，已流出的文字作为 `partial` 保存。
- **建议**：基于生成 ID 定义事件序号、保留时间和续读协议；明确“主动停止”与“暂时掉线”是否采用不同规则。
- **依赖**：TODO-04、TODO-05。

### [ ] TODO-14 多实例部署

- **触发条件**：后端从单实例扩展到多实例。
- **现状**：限流计数在实例内存中（`ThrottlerModule.forRoot` 默认存储）。`TurnService` 也把每个会话的模型上下文缓存在实例内存（`contexts`），同一会话的轮次落在不同实例时，某个实例缓存的上下文会缺少其他实例处理的轮次。revision 认领在数据库里，不受影响。
- **建议**：限流改用共享存储；模型上下文改为每轮从数据库重建或按 revision 校验缓存。
- **验收**：同一用户跨实例请求遵守统一额度；同一会话在实例间交替处理时，模型看到的历史与重新加载一致。
- **代码**：`services/chat/src/app.module.ts`、`services/chat/src/auth/app-throttler.guard.ts`、`services/chat/src/trip/turn.ts`。

### [ ] TODO-15 明确 Access Token 撤销时效

- **触发条件**：产品需要退出登录、禁用用户或撤销会话后立即阻止已签发的 Access Token。
- **现状**：`JwtAuthGuard` 只验签名与过期时间；退出会吊销刷新链，但已签发的 Access Token 在过期前（默认 15 分钟）仍然有效。
- **建议**：明确是否接受短有效期策略；若要求立即撤销，再评估会话版本或撤销记录及其查询成本。
- **代码**：`services/chat/src/auth/jwt-auth.guard.ts`、`services/chat/src/auth/access-token.service.ts`、`services/chat/src/config/auth.config.ts`。

### [ ] TODO-16 私有页面的认证恢复体验

- **触发条件**：启动加载时间或私有页面首屏体验成为实际问题。
- **现状**：前端启动后先刷新认证，`AuthGate` 在登录态恢复前显示加载界面；浏览器直接调用后端，没有 BFF。
- **建议**：先测量认证恢复与首屏耗时，优先优化现有路径；收益明确时再评估同源代理或服务端会话。
- **代码**：`clients/chat-web/app/providers.tsx`、`clients/chat-web/features/auth/AuthGate.tsx`。

### [ ] TODO-17 Langfuse 追踪脱敏

- **触发条件**：正式环境开启 Langfuse 追踪（在 `services/chat/.env` 配置 `LANGFUSE_*`），或追踪数据需要给团队以外的人查看。
- **现状**：开启后每轮对话的用户消息、模型输入输出和工具返回会原文发送到 Langfuse 云端（美国区），没有脱敏。用户标识是内部用户 ID，不含邮箱。目前密钥只在 `.env.eval`，正式服务不发送。
- **建议**：先确定需要遮蔽的内容（姓名、联系方式、证件号等），再用 `LangfuseSpanProcessor` 的 `mask` 选项在导出前统一处理。
- **验收**：含上述信息的消息在 Langfuse 的追踪输入输出里已被遮蔽；模型实际收到的内容不变。
- **代码**：`services/chat/src/observability/langfuse.ts`、`services/chat/src/chat/chat.controller.ts`。

## 建议推进顺序

1. P1 与 P2 条目均已解决；P3（TODO-13～17）在需求或测量结果支持时再实施。
