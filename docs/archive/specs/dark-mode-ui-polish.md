# 规格：暗色模式 UI 表现修复与打磨

2026-11-30 基于全仓静态审计（Design Token、基础组件、工作区视图、训练看板、插件宿主、诊断窗口）与实机暗色截屏核查（Niri Wayland `1560×1000`，`tests/fixtures/olymp-ref/contest-zh/workspace`）整理。

本规格聚焦暗色模式下已确认的可读性阻塞、交互状态缺失、对比度不达标与主题同步缺陷；落地后同步更新 [design-system.md](../../design-system.md) 中的暗色 Token 数值与 `sheet-rim` 规格。

---

## 1. `<Text>` / `<TruncText>` 默认前景色兜底（P0）

**现状**：NSH 中未显式声明 `text-*` 类的 `<Text>` 在暗色模式下回退为纯黑 `#000000`，在 `#111113` / `#18181B` 表面上对比度接近 `1:1`。实机复现于：
- 命令面板全部列表项主标题（`CommandPalette.tsx:580`）
- 设置页当前/最近工作区名称（`SettingsView.tsx:178`）与 AI 助手接入提示（`SettingsView.tsx:366`）
- 静态排查同类漏写项（`PreviewCanvas.tsx:1570` 等多处 `<TruncText>`）

**方案**：
- 在 `kit.tsx` 的 `TruncText` 中检查 `props.class`：未包含 `text-` 工具类（且 `style` 未显式设置 `color`）时默认附加 `text-foreground`。
- 全仓扫描 `apps/desktop/src/ui/` 中所有无 `text-*` 类且无内联 `color` 的 `<Text>`，补齐显式 `class="text-foreground"`（或对应语义色）。
- 补充单测或 lint 约束，防止后续新增无色 `<Text>`。

---

## 2. 暗色表面层级与浮层交互态（P0 + P1）

**现状**：`BASE_DARK_THEME` 中 `popover` 与 `muted` 同为 `#18181B`，导致全应用浮层内的 `hover:bg-muted` / `focus:bg-muted` 对比度为 `1.00:1`，鼠标悬停与方向键导航完全无视觉反馈：
- `Menu.tsx:55,80`、`CommandPalette.tsx:574`、`App.tsx:542`、`ErrorDisplay.tsx:87`
- `PreviewCanvas.tsx:1453,1467,1546,1565,1598`、`SlashPopover.tsx:509,585,703`、`LibraryView.tsx:90,118,945`

同时存在以下暗色层级反转/碰撞：
- `Segmented`（`kit.tsx:424-455`）：轨道为 `bg-muted`（`#18181B`），激活滑块为更暗的 `bg-card`（`#111113`），悬停 `hover:bg-background/60` 同样更暗，呈下陷感。
- `BatchFloatingBar`（`library/BatchFloatingBar.tsx:62`）与底层题库列表同为 `bg-card`（`#111113`）。
- `Dialogs.tsx:48`、`PickProblemsModal.tsx:300` 输入框与弹窗底面同为 `bg-card`，边框辨识度弱（规范 §3.1 要求输入框用 `--bg-elevated`）。
- `Tooltip` 内嵌 `<Kbd>`（`kit.tsx:36,62-65`）与 `bg-popover` 同为 `#18181B`。

**方案**：
- 浮层（`bg-popover`）内所有可交互项的 hover/focus 统一改为 `hover:bg-accent` / `focus:bg-accent`（`#232327`），未选中胶囊用 `bg-accent/45 hover:bg-accent`。
- `Segmented` 暗色轨道改为 `bg-background` 或 `bg-card`，激活滑块提亮至 `bg-accent`（`#232327`）或 `bg-muted` + 1px `border-border`。
- `BatchFloatingBar` 改为 `bg-popover border-border`；弹窗内输入框统一改为 `bg-muted border-border focus:border-input`；`Tooltip` 内 `<Kbd>` 改为 `bg-accent` 或 `bg-background/60`。

---

## 3. 暗色对比度 Token 与焦点环修正（P0 + P1）

**现状**（均实测 WCAG 对比度）：
1. **实色按钮焦点环不可见（P0）**：`kit.tsx:188,192,207` 的 `FOCUS_RING`（`ring-1 ring-inset ring-ring`，`#249AC2`）绘制在 `bg-primary`（`#0E7FA6`）与 `bg-chart-5`（`#DC2626`）内部，对比度仅 **1.41:1** / **1.49:1**（远低于 WCAG 1.4.11 的 3.0:1）。
2. **`muted-foreground` 全表面不达 AA 4.5:1（P1）**：`#71717A` 在 `background/card/popover/accent` 上为 **4.12 / 3.90 / 3.67 / 3.24:1**；叠加禁用态 `opacity: 0.5–0.58` 后跌至 **1.86–2.10:1**，同时导致训练图表 10px 坐标轴刻度与比赛/模板副标题偏暗。
3. **`text-primary` 作文字/链接偏暗且主按钮 Hover 白字跌破 4.5:1（P1）**：`#0E7FA6` 在 `card/popover/accent` 上仅 **4.14 / 3.89 / 3.43:1**；`sidebar-primary`（`#118EB8`）作主按钮 Hover 底色时白字对比度跌至 **3.76:1**。
4. **`EDITOR_INK_DARK.codeComment`（`#787882`）** 在 `#111113` 上仅 **4.32:1**。

**方案**：
- 为 `primary` / `danger` 实底按钮定义高对比内环：`focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-foreground/85`（其余非实底控件沿用 `FOCUS_RING`）。
- 暗色 `muted-foreground` 提亮至 `#8B8B94`（在 `card/popover/accent` 上分别达 **5.55 / 5.21 / 4.61:1**）；禁用行避免在 `text-muted-foreground` 上叠加 `opacity: 0.5` 双重降权。
- 暗色文本/链接强调色与实底按钮色解耦：暗色链接、高亮文字与语法强调使用 `#249AC2`（`card/popover/accent` 达 **5.82 / 5.46 / 4.83:1**）；暗色主按钮 Hover（`sidebar-primary`）压深至 `#0C6F91`（白字 **5.62:1**）。
- `EDITOR_INK_DARK.codeComment` 提亮至 `#82828C`（**4.92:1**）。
- 移除 `Dialogs.tsx:956,962` 在 `bg-primary/15` 浅色衬底上放 `text-primary` 的写法，回归 `docs/design-system.md` §3.4 规范。

---

## 4. Studio 编辑器与 PDF 预览画布（P0 + P1）

**现状**：
- `MarkdownEditor.tsx:90-109,1462-1565`：暗色下行号、Markdown 标记符、`$` 数学定界符与空行 `/` 提示叠 `/40`–`/45` 后对比度仅 **~1.6–1.7:1**；当前行（`activeLine`）、公式块、代码块用 `bg-muted/35`–`/45`，在 `bg-card` 上仅差 2–5 RGB，几乎不可辨。
- `PreviewCanvas.tsx:1382-1388,1441-1454`：纯白 PDF 页面外侧使用浅色描边 `rgba(255,255,255,0.09)` 显虚，阴影在 `#141417` 上偏弱；底部缩放 HUD 胶囊用不透明 `bg-popover` 导致 `backdropFilter: "blur(12px)"` 失效，在纯白纸面上反差生硬。

**方案**：
- `MarkdownEditor` 暗色行号与符号提亮至 `text-muted-foreground/80`（配合 §3 新 `muted-foreground`），空行提示提至 `/75`；当前行/公式块/代码块底色改用 `bg-accent/55`、`bg-accent/45`、`bg-accent/80`；Vim Normal 块状光标（`:1467`）暗色改用 `bg-ring/45 border-l-2 border-ring`。
- `PreviewCanvas` 暗色下白纸描边改为 `rgba(0,0,0,0.45)` + `0 4px 18px rgba(0,0,0,0.55)`；HUD 胶囊改为 `bg-popover/85 border-input/80` 使毛玻璃生效并柔化边缘过渡。

---

## 5. 冷启动零闪白与标题栏原生 Chrome（P1）

**现状**：
- `App.tsx:193,630-632`：`mount(App)` 仅等待字体注册，未等待 `hydrateAppearancePrefs()`。系统浅色而应用偏好为深色时，首帧以浅色挂载后再切换暗色，产生全屏及 GTK 标题栏闪白。
- 实机截屏可见所有页面右上角最小化 `-` 按钮持续出现突兀的亮灰实心圆角底块，与 `□`/`×` 按钮不一致。

**方案**：
- 在 `App.tsx` 挂载前并行 `await Promise.allSettled([registerBundledUiFonts(), hydrateAppearancePrefs()])`，确保首帧即应用持久化主题。
- 排查 `TitleBar.tsx`、`apps/desktop/src/linux_chrome.rs` 与 NSH GTK 窗口按钮默认焦点/背景样式，消除最小化按钮的异常灰底。

---

## 6. 插件与 WebView 暗色适配（P1）

**现状**：
- **【实机复现】`<select>` 下拉框箭头平铺遮挡文字**：`tools/pluginHostCss.ts:18-19` 中暗色规则 `:root[data-theme="dark"] :where(select)` 优先级为 `(0,2,0)`，高于浅色 `:where(select)` 的 `(0,0,0)`，覆盖插件样式并在交互/重绘后引发箭头横纵平铺。
- **加载前黑块/闪白与主题切换竞态**：`tools/PluginWebView.tsx:401-476,576-584` 外壳未设宿主暗色背景（实机加载前呈 `#000000` 纯黑块）；`injectPluginHtml` 先注入 `color-scheme:light` 再由脚本切暗；`iframe.srcdoc` 加载前触发的主题 `postMessage` 会丢失。
- **无头插件透明 SVG 输出不可见**：`tools/OutputRenderer.tsx:461-483` 将透明背景 PNG 直接置于 `#111113` 卡片上，黑线/黑字 SVG 几乎消失。
- **`GraphBlockView` 未显式订阅 `colorScheme()`**：`tools/OutputRenderer.tsx:588-605`。

**方案**：
- `pluginHostCss.ts:18-19` 改为 `:where(:root[data-theme="dark"] select){background-image:${CHEVRON_DARK};background-repeat:no-repeat;}`，保持 `(0,0,0)` 优先级。
- `PluginWebView.tsx` 外壳与内层 `<html>` 初始即写入 `data-theme="${opts.theme}"`、`color-scheme:${opts.theme}` 与宿主 `--xcpc-bg` 背景色；缓存最新主题消息并在 `iframe` `load` 事件后重放一次。
- `OutputRenderer.tsx` 暗色下为 `SvgBlockView` 容器提供浅色纸面衬底（`#FFFFFF` + 圆角与内边距）；`GraphBlockView` 改为 `class="border border-border"` 并在 `draw` 中读取 `void colorScheme()`。

---

## 7. 专项视图暗色适配（P1）

- **诊断窗口（`o11y/DiagnosticsWindow.tsx`）**：
  - `:80-97`：`selection` 直接传不透明 `primary`（避免与 `nsh-o11y` 内部 `0.08` 二次叠乘导致 `0.014` 失效）；`grid` 改用 `token("border")` 或 `withAlpha(muted, dark ? 0.2 : 0.14)`；补充 `background: token("card")`。
  - `:142-168,853`：状态点与 50ms 阈值线改用语义 Token（`chart-4` / `chart-2`），折线按 `colorScheme() === "dark"` 切换暗色高对比色板（复用 `nsh-o11y` 暗色盘）。
  - `:591-599`：`o11y-baseline-name-input` 补齐 `border-border bg-card text-foreground placeholder:text-muted-foreground`。
- **训练技能树（`theme.ts:345`、`training/SkillTreePane.tsx:123,945`）**：将 `SKILL_TREE_DARK.untouchedBg` 从 `#141417`（与 `bg-sidebar` 同色）调整为 `#18181B` 或 `#111113` + 清晰描边。
- **算法模板与 TRD（`snippets/`）**：
  - `snippetLogic.ts:179-196` 的 `snippetStatusStyle` 增加 `dark: boolean` 参数，暗色对齐 `verdictBadgeStyle` 色板与高对比中性字色。
  - `SnippetsView.tsx:1112` 硬编码 `rgba(244,63,94,0.12)` 改为 `bg-destructive/12`。
  - `SnippetStudio.tsx:431,461` 与 `BundlerModal.tsx:214,249` 的 `<Editor>` 补齐 `class="bg-card"`，消除发黑凹陷块。
- **新建工作区弹窗（`NewWorkspaceModal.tsx:131-151`）**：移除硬编码 `#63c4c4`、`#d1d5db` 与 `rgba(68,178,178,0.16)`，改用 `bg-muted` + 语义图标色与 `bg-muted/60 hover:bg-muted` 选项卡片。

---

## 8. 细节一致性清理（P2）

- 暗色下多处 `bg-background/30`、`bg-muted/30`–`/50` 在 `bg-card` 上区分度过低（`BuildConsole.tsx`、`BuildDetailPane.tsx`、`Samples.tsx`、`GroupedProblemList.tsx`、`BatchInspector.tsx`、`Inspector.tsx`），适当提高不透明度以保持分组头/只读区辨识度。
- `MatrixCell.tsx:77,101` 过期态 `opacity: 0.5` 提至 `0.65`。
- 硬编码清理：`Switch` 滑块 `bg-white`（`TemplateOptionsEditor.tsx:373`、`BundlerModal.tsx:148`、`NewSnippetModal.tsx:172`）改 `bg-primary-foreground`；分裂按钮分隔线 `rgba(255,255,255,0.18–0.22)`（`TrdStudio.tsx:423,452`、`ExportButton.tsx:210`）改 `primary-foreground/20`；`SlashPopover.tsx:715` 图标色 `#e5e7eb`/`#334155` 改 `token("foreground")`；`TemplateOptionsEditor.tsx:615,635-638` 非法色值回退由 `#0000ff` 改 `transparent` + `bg-muted` 占位；`SettingsView.tsx:1024,1040` 补 `placeholder:text-muted-foreground`。
- 文档同步：对齐 `docs/design-system.md:103` 中 `sheet-rim`（`0.08` vs `0.12`）及 §3 暗色 Token 表。

---

## 9. 执行顺序与验收

按三批落地，每批独立 `jj commit`，每次提交前跑通全量本地检查（`cargo fmt --check`、`cargo clippy`、`cargo test`、`cd apps/desktop && nsh check && nsh test`）：

1. **Batch 1（P0 止血 + 插件 `<select>` 缺陷）**：§1（`TruncText` / `<Text>` 默认前景色）、§2（浮层 `hover:bg-accent`）、§3（实色按钮 `FOCUS_RING`）、§6（`pluginHostCss.ts` `<select>` 修复）。
2. **Batch 2（暗色对比度、编辑器与启动/标题栏）**：§3（`muted-foreground` / 链接色 / 主按钮 Hover / `codeComment`）、§4（`MarkdownEditor` 与 `PreviewCanvas`）、§5（冷启动零闪白与标题栏最小化按钮排查）、§2（`Segmented` / 输入框 / `BatchFloatingBar` / `Tooltip Kbd`）。
3. **Batch 3（专项视图、插件 WebView 与 P2 清理）**：§6（`PluginWebView` / `OutputRenderer`）、§7（`DiagnosticsWindow` / `SkillTree` / `snippets` / `NewWorkspaceModal`）、§8（P2 细节与 `docs/design-system.md` 同步）。

**验收标准**：
- `tokens.test.tsx` 增加暗色关键前景/背景组合的 WCAG 对比度断言（常规文本 ≥ 4.5:1，实底按钮焦点环 ≥ 3.0:1）。
- 在 Niri Wayland 下以相同窗口尺寸（`1560×1000`）对暗色模式的命令面板、设置、Studio、题库、训练、工具（含 `<select>` 交互）、比赛、模板与诊断窗口重新实机截屏逐项核对，同时抽检浅色模式无回归。

---

## 10. 明确不做

- 不对 PDF 题面预览纸张做暗色反色或滤镜着色（题面出版预览需保持白纸黑字真实观感，只优化纸张阴影与画布/HUD 衔接）。
- 不新增第三套主题（如纯黑 OLED 或高对比主题），不改变 `theme.toml` 自定义主题格式。
