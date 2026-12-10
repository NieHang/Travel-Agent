# Hilda 前端设计规范（Liquid Glass UI）

`clients/chat-web` 的设计系统基于 [Liquid Glass UI](https://liquidglass.onemorethink.dev/docs)，原生支持浅色、深色与跟随系统三种外观。新增或修改界面前先读本文件。

token 定义在 [app/globals.css](app/globals.css)，主题切换逻辑在 [lib/theme.ts](lib/theme.ts)，动效参数在 [lib/motion.ts](lib/motion.ts)。本文件与代码不一致时，先改到一致再继续。

## 1. 原则

1. **玻璃用在控件，面板保持素净。** 按钮、工具栏、标签页、输入框、弹窗、气泡菜单和通知提示使用 `components/liquid-glass/`。侧栏、抽屉、聊天列和行程长内容面板使用普通语义底色与细描边，不用 `GlassCard` 包裹整块布局或长文本。
2. **给透明玻璃可折射的真实底景。** `material="clear"` 仅用于压在实景照片、SVG 地图、滚动消息流或 DOM 径向氛围渐变之上的控件。压在纯色平底上时改用 `material="tinted"` 配显式 `bg-*`。
3. **原样保留引擎文件。** `components/liquid-glass/` 内的文件保持与上游完全一致，禁止修改着色器常量、弹簧参数或引擎代码，仅通过 props、`className` 和 `--glass-tint` 定制。
4. **单 WebGL2 上下文与静息零开销。** 全站只使用 `engine.ts` 单例上下文（不引入启动第二上下文的 `controls/*`），无动画时渲染循环自动停止。
5. **能看懂就不写字。** 信息用“图标 + 短数值”、照片、位置和分组表达。

## 2. 浅/深色主题与色彩 token

主题状态存在 `hilda_theme` cookie（`light` | `dark` | `system`），由 `app/layout.tsx` 的服务端解析与首屏阻塞脚本同步写入 `<html>` 的 `class`、`data-theme` 与 `color-scheme`，确保 Tailwind v4（`@custom-variant dark`）、HeroUI v3 与 Liquid Glass `engine.ts` 三者同时切换且无闪烁。点击 `ThemeSwitch` 时懒加载 `glass-sweep.ts`（`sweepPage` + `sweepFrom`），以官网同款光波扫屏特效完成切换，在“减少动态效果”下自动降级为直接切换。

### 2.1 语义底色、文字与边框

| 用途 | Tailwind token | 浅色值 | 深色值 |
|---|---|---|---|
| 页面外层底色 | `surface-canvas` | `#ffffff` | `#0b0b0c` |
| 行程面板、抽屉、底部弹层 | `surface-panel` | `#ffffff` | `#0f0f11` |
| 卡片底色 | `surface-card` | `#ffffff` | `#141417` |
| 次级填充、用户气泡、骨架屏 | `surface-muted` | `#f4f4f6` | `#1c1c20` |
| 图片占位、轨道底 | `surface-tile` | `#f4f4f6` | `#161619` |
| 弹窗遮罩 | `surface-scrim` | `rgb(0 0 0 / 0.36)` | `rgb(0 0 0 / 0.65)` |
| 细描边 | `border-subtle` | `rgb(0 0 0 / 0.08)` | `rgb(255 255 255 / 0.09)` |
| 强调描边、输入框与虚线框 | `border-strong` | `rgb(0 0 0 / 0.14)` | `rgb(255 255 255 / 0.16)` |
| 主文字、主图标 | `text-primary` | `#0b0b0c` | `#f5f5f7` |
| 次要文字（日期、元信息） | `text-secondary` | `#66666e` | `#8e8e93` |
| 主按钮反色文字 | `text-on-accent` | `#ffffff` | `#0b0b0c` |
| 品牌点与单一强调色 | `accent-brand` | `#007aff` | `#0a84ff` |
| 主操作填充 | `accent-primary` | `#0b0b0c` | `#f5f5f7` |
| 完成、在线状态 | `accent-success` | `#007044` | `#30d158` |
| 危险、错误状态 | `accent-danger` | `#d92d20` | `#ff453a` |

### 2.2 极简降噪与地图色

- 主页、登录页与空对话页使用纯白/黑曜石底面叠加 `<StageGrid />` 细网格作为玻璃折射底景，禁止全屏大图加雾面遮罩。
- 行程面板、清单与 `DayMap` 以中性黑白灰为主，仅用 `accent-brand` 作极克制的当前项与重点提示，避免多色高饱和色块干扰玻璃质感。
- 禁止在业务组件中写死 `bg-white`、`text-white`（照片遮罩上白字除外）或十六进制色值。

## 3. 字体与字阶

- 全局唯一字体栈：`Outfit` + `Noto Sans SC`（旧 `Plus Jakarta Sans` 随落地页迁移删除）。
- 七档字阶通过 `@theme inline` token 使用：`text-hero`（44px）、`text-display`（32px）、`text-heading`（24px）、`text-title`（18px）、`text-body`（15px）、`text-label`（13px）、`text-caption`（12px）。
- 价格、日期、人数、时间戳统一加 `tabular-nums`。

## 4. 间距、行高与圆角

- 间距取 4 的倍数：`4 · 8 · 12 · 16 · 20 · 24 · 32 · 48 · 64`。
- **同排等高：** 一排玻璃控件只用同一个 `size`（`sm` = 32 px、`md` = 40 px、`lg` = 48 px），禁止用 `h-*` 或 `scale-*` 覆盖。
- **8 px 最小间距：** 两个独立 `GlassButton` 之间至少 `gap-2`（8 px），距离小于 6 px 会产生视觉粘连；同一组相关动作放进 `GlassButtonGroup`。
- 嵌套圆角保持同心：内圆角 = 外圆角 − 内边距（不小于 8 px）。

## 5. 组件选型边界

| 场景 | 使用组件 | 规则 |
|---|---|---|
| 常规按钮与图标按钮 | `GlassButton`（经 `PillButton`） | 仅图标按钮用 `w-10 !px-0`（`md`），必带 `aria-label` |
| 每屏唯一异步主操作 | `GlassActionButton` | 每屏最多一个（开始规划、登录/注册、保存行程） |
| 关联工具栏按钮 | `GlassButtonGroup` | 共享同一块玻璃透镜 |
| 分段切换、语言切换 | `GlassTabs` | 选中态以放大透镜滑动切换 |
| 自定义标签滑动透镜 | `GlassLens` | 用于 `DayPicker` 等自定义结构 |
| 极短角标 | `GlassBadge` | 最多约 6 个字符单词，长状态改用普通标签 |
| 单行输入与搜索 | `GlassInput` + `@ui-sdk/react/field` | 自带液滴清空、校验抖动与浮层错误提示 |
| 确认与阻塞表单弹窗 | `GlassDialog` | 遵循 HIG 按钮顺序（取消在前，主操作在后） |
| 控件就地展开面板 | `GlassPopover` | `UserMenu`、`TripSentence` 编辑器 |
| 行内更多菜单 | `GlassDropdownMenu` | `ConversationItem` 重命名与删除 |
| 全局通知 | `GlassToaster` + `toast` | 根布局挂载一次，支持堆叠与滑动关闭 |
| 照片或渐变上的小浮卡 | `GlassCard` | 仅作紧凑摘要，禁止包布局或长文 |
| 多行聊天输入 | 普通 `<textarea>` + `GlassButton` | 遵循 `input.md` 规范 |
| 日期区间、人数步进、抽屉、底部弹层、提示气泡、推理折叠 | HeroUI `RangeCalendar` / `NumberField` / `Drawer` / `Modal` / `Tooltip` / `Disclosure` | 自动跟随 `data-theme="dark"` 切换深色 |

## 6. 动效与无障碍

- 控件按压、透镜滑动、弹窗升降由 Liquid Glass 内置物理弹簧驱动；其余列表与抽屉动效参数统一从 `lib/motion.ts` 读取。
- 必须响应三项系统偏好：`prefers-reduced-motion: reduce`（停止弹簧位移与循环动画）、`prefers-reduced-transparency: reduce`（提升面板不透明度与边框）、`prefers-contrast: more`（加强描边对比度）。
- 浅色与深色模式下所有页面均须通过 `@axe-core/playwright` 0 条 serious/critical 违规。

## 7. 验收清单

- [ ] 桌面（1440px）与移动端（375px）在浅色和深色模式下无溢出、遮挡或对比度失效。
- [ ] 中英文切换、浅/深色切换刷新后保持一致，无水合报错与闪烁。
- [ ] 同一排玻璃控件高度一致，独立玻璃按钮间距不小于 8 px。
- [ ] 静息状态下无持续 `requestAnimationFrame` 空转，全页 WebGL2 上下文数不超过 1。
- [ ] 开启“减少动态效果”与“降低透明度”后界面清晰可用。
