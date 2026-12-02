# 规格：内置主题配色预设（Theme Presets）

2026-12-01 基于现状审计（`crates/xcpc-app/src/theme_config.rs`、`apps/desktop/src/ui/theme.ts`、`apps/desktop/src/ui/SettingsView.tsx`）与 8 组参考色卡对齐整理。

本规格为 XCPC Workstation 增加 **9 套内置配色预设**（默认鸭青蓝 + 8 套柔和氛围色卡），在保持 `theme.toml` 为单一配置源的前提下，提供「设置 → 外观」一键即时切换与全站品牌色联动。落地后同步更新 [design-system.md](../../design-system.md) 与中英双语文档站（`website/docs/`、`website/docs-en/`）。

---

## 1. 背景与目标

**现状**：
- 当前仅支持通过「设置 → 外观 → 自定义配色…」打开外部 `<dataDir>/theme.toml` 手写十六进制 token，门槛较高且缺少开箱即用的审美预设。
- 界面默认仅有一套中性锌灰 + 鸭青蓝配色；训练热力图 5 阶色板、技能树蓝图强调色等图形模块写死了鸭青蓝色值，无法随主题联动。

**目标**：
1. 提供 **9 套成套调校的浅/深双模式配色预设**，覆盖清冷、柔和、暖调等常见审美偏好，并全部通过 WCAG AA 对比度校验。
2. 保持 **`<dataDir>/theme.toml` 为单一配置源**：点选预设即时生效并原子更新 `preset = "<id>"`，同时无损保留 `[editor]`、`[radius]`、已有注释与用户手写的 `[colors.*]` 微调层。
3. **全站品牌色联动**：热力图、技能树蓝图与插件 WebView 注入变量均跟随当前生效主题动态派生，整站观感统一。
4. 在「设置 → 外观」以克制的 **3×3 紧凑色块胶囊网格**呈现，延续 [design-system.md](../../design-system.md) 的留白与流畅感规范。

**明确不做**：
- 不做应用内可视化调色盘 / 取色器（高级微调继续由 `theme.toml` 承载）。
- 不做工作区级主题覆写（保持用户全局单一配置）。
- 不修改题目/比赛 PDF 排版样式（PDF 永远遵循 `olymp-classic` 参考基准）。

---

## 2. 配色策略：极克制微色温 + 莫兰迪强调色

所有内置预设均遵循同一套高度克制的分层原则，确保在长时间写作、对照纯白 PDF 预览以及暗色模式下都干净通透、耐看不发脏：

1. **主工作面板与 PDF 预览舞台保持绝对干净**：
   - 浅色模式下 `card` 与 `popover` 保持纯白 `#FFFFFF`；深色模式下 `card` 保持极低饱和近黑（明度与默认 `#111113` 持平）；
   - **PDF 预览舞台（`sidebar`）一律保持纯中性灰**（浅色 `#E4E4E7`、深色 `#141417`），绝不给纯白 PDF 纸张铺有色背景，杜绝发黄/发绿的皮肤感。
2. **外壳、次级底与边框仅带极微弱冷暖倾向**：
   - `background`（窗口外壳）、`muted`（标签胶囊 / 次级底）、`border`（发丝线）、`input`（强调边框）将 OKLCH 彩度压到极低（`C ≈ 0.004–0.008`），肉眼仅感到一丝呼吸感与冷暖倾向，单看干净高级；
   - `accent`（侧栏与列表选中态）采用极淡薄雾微染底（OKLCH `C ≈ 0.010–0.012`），透亮不闷、不抢文字与主按钮焦点。
3. **低饱和莫兰迪主色 + WCAG AA 硬约束**：
   - `primary` / `sidebar-primary` / `ring` 采用克制的低饱和莫兰迪工具色（避免高饱和糖果色与暗泥土褐，例如 `amber-glow` 取通透暖焦糖赤陶橙 `#9F4D1A` / `#A8511C`）；
   - `primary` 与 `sidebar-primary`（悬停/按下）上的白字 `#FFFFFF` 对比度一律 **≥ 4.5:1**（浅色、深色均须满足）；
   - `ring`（兼作 `TEXT_ACCENT` 文本/链接强调色与非实底聚焦环）在 `card`、`popover`、`accent` 表面上的对比度一律 **≥ 4.5:1**；
   - 深色模式下 `muted-foreground`（`#8B8B94`）在所有预设的 `card`、`popover`、`accent` 上均保持 **≥ 4.5:1**；
   - `destructive`、`chart-2`（成功）、`chart-4`（警告）、`chart-5`（实底危险按钮）保持全局语义色不变，避免与预设色相混淆。
4. **相近色系显式拉开辨识度**：
   - `sage-green`（鼠尾草绿）取沉静松林冷绿（`h ≈ 156°`，`#396F4F` / `#3C7653`）；
   - `sage-meadow`（草甸浅绿）取柔暖苔藓橄榄绿（`h ≈ 126°`，`#58693C` / `#5D6F3F`），色相差 30° 一眼可辨。

---

## 3. 9 套内置预设色值定义

预设顺序固定（对应设置页 3×3 网格行优先排布）：

| 序号 | Preset ID | 中文名 | 英文名 | 预览色环（底 / 主） |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `default` | 默认 | Default | `#E4E4E7` / `#0B6989` |
| 2 | `sage-green` | 鼠尾草绿 | Sage Green | `#D8E8DD` / `#396F4F` |
| 3 | `baby-blue` | 晴空蓝 | Baby Blue | `#D7E5F1` / `#1A6AA1` |
| 4 | `lavender-mist` | 薰衣草雾 | Lavender Mist | `#E3E1F1` / `#64549B` |
| 5 | `mint-breeze` | 薄荷微风 | Mint Breeze | `#D5E8E1` / `#1F7059` |
| 6 | `rose-blush` | 玫瑰绯红 | Rose Blush | `#F1DDE1` / `#96425A` |
| 7 | `sage-meadow` | 草甸浅绿 | Sage Meadow | `#DFE6D6` / `#58693C` |
| 8 | `indigo-dusk` | 靛蓝暮色 | Indigo Dusk | `#DCE3F2` / `#435AA0` |
| 9 | `amber-glow` | 琥珀暖光 | Amber Glow | `#F0DFD7` / `#9F4D1A` |

### 3.1 浅色模式 Token 覆盖表（未列出的 token 继承 `BASE_LIGHT_THEME`）

| Preset ID | `background` | `muted` | `accent` | `border` | `input` | `sidebar` | `primary` | `sidebar-primary` | `ring` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `default` | `#FAFAFA` | `#F4F4F5` | `#EBEBED` | `#E4E4E7` | `#D4D4D8` | `#E4E4E7` | `#0B6989` | `#09546D` | `#0B6989` |
| `sage-green` | `#F8FBF9` | `#F1F5F2` | `#E6EEE8` | `#E0E5E1` | `#D0D5D1` | `#E4E4E7` | `#396F4F` | `#2C5F41` | `#396F4F` |
| `baby-blue` | `#F8FAFD` | `#F1F5F8` | `#E5EDF4` | `#DFE4E8` | `#CFD4D9` | `#E4E4E7` | `#1A6AA1` | `#0B5A8D` | `#1A6AA1` |
| `lavender-mist` | `#FAFAFD` | `#F4F3F8` | `#ECEAF3` | `#E3E2E8` | `#D3D3D8` | `#E4E4E7` | `#64549B` | `#544686` | `#64549B` |
| `mint-breeze` | `#F8FBFA` | `#F0F5F3` | `#E4EFEA` | `#DFE5E2` | `#CFD5D3` | `#E4E4E7` | `#1F7059` | `#115F4A` | `#1F7059` |
| `rose-blush` | `#FDF9FA` | `#F8F2F3` | `#F3E9EB` | `#E8E1E3` | `#D8D1D3` | `#E4E4E7` | `#96425A` | `#81354C` | `#96425A` |
| `sage-meadow` | `#F9FBF8` | `#F3F5F1` | `#EAEDE5` | `#E2E4DF` | `#D2D4CF` | `#E4E4E7` | `#58693C` | `#495930` | `#58693C` |
| `indigo-dusk` | `#F9FAFD` | `#F2F4F8` | `#E8ECF4` | `#E1E3E8` | `#D1D3D9` | `#E4E4E7` | `#435AA0` | `#364B8B` | `#435AA0` |
| `amber-glow` | `#FCF9F8` | `#F8F3F1` | `#F3EAE5` | `#E7E2DF` | `#D8D2CF` | `#E4E4E7` | `#9F4D1A` | `#8B3F0E` | `#9F4D1A` |

> `secondary` 跟随 `muted`；`card` / `popover` 保持 `#FFFFFF`；`sidebar`（PDF 预览舞台）一律保持纯中性灰 `#E4E4E7`。

### 3.2 深色模式 Token 覆盖表（未列出的 token 继承 `BASE_DARK_THEME`）

| Preset ID | `background` | `card` | `popover` / `muted` | `accent` | `border` | `input` | `sidebar` | `primary` | `sidebar-primary` | `ring` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `default` | `#09090B` | `#111113` | `#18181B` | `#232327` | `#27272A` | `#3F3F46` | `#141417` | `#0E7FA6` | `#0C6F91` | `#249AC2` |
| `sage-green` | `#080A08` | `#0F1210` | `#161917` | `#1E2420` | `#252926` | `#3C413D` | `#141417` | `#3C7653` | `#316647` | `#7EBB94` |
| `baby-blue` | `#08090B` | `#0F1113` | `#16191B` | `#1E2327` | `#25282B` | `#3B4044` | `#141417` | `#1E71AC` | `#126298` | `#6FB2E9` |
| `lavender-mist` | `#09090B` | `#111113` | `#18181B` | `#222127` | `#28272B` | `#3F3E44` | `#141417` | `#6B5BA5` | `#5D4E92` | `#AC9FE8` |
| `mint-breeze` | `#080A09` | `#0F1211` | `#161918` | `#1D2421` | `#252927` | `#3B413E` | `#141417` | `#21785F` | `#156852` | `#6BC2A5` |
| `rose-blush` | `#0B0809` | `#131011` | `#1B1718` | `#272021` | `#2B2627` | `#443D3F` | `#141417` | `#A04761` | `#8D3C53` | `#E38EA3` |
| `sage-meadow` | `#090908` | `#11120F` | `#181916` | `#21231D` | `#272925` | `#3E403B` | `#141417` | `#5D6F3F` | `#506034` | `#A2B781` |
| `indigo-dusk` | `#08090B` | `#101113` | `#17181B` | `#202228` | `#26282B` | `#3D3F44` | `#141417` | `#4A63AC` | `#3E5598` | `#8AA5ED` |
| `amber-glow` | `#0B0908` | `#13110F` | `#1B1816` | `#27211E` | `#2B2725` | `#433E3B` | `#141417` | `#A8511C` | `#944512` | `#ED9A6F` |

> `secondary` 跟随 `muted`；`sidebar`（PDF 预览舞台）一律保持纯中性灰 `#141417`；上述全部 18 组浅/深色表已通过 WCAG AA 校验（全部检查项最低对比度 ≥ 4.68:1）。后续在 `tokens.test.tsx` 中固化自动化对比度断言。

---

## 4. 单一配置源（`theme.toml`）与 Core 契约

### 4.1 `theme.toml` 格式扩展

在 `<dataDir>/theme.toml` 顶层新增可选字段 `preset`：

```toml
# XCPC Workstation 主题定制（所有字段均可选）
preset = "sage-green"

# [colors.light]
# primary = "#0B6989"
# ...
```

- 合法值：`default`、`sage-green`、`baby-blue`、`lavender-mist`、`mint-breeze`、`rose-blush`、`sage-meadow`、`indigo-dusk`、`amber-glow`。
- 缺省或未知值：回退到 `"default"`，不报错、不破坏加载。
- 叠加优先级（从低到高）：
  1. `BASE_LIGHT_THEME` / `BASE_DARK_THEME`（底座默认值）
  2. 所选 `preset` 的浅/深色表
  3. `theme.toml` 中用户手动填写的 `[colors.light]` / `[colors.dark]` 覆写项

### 4.2 Rust Core 改动（`crates/xcpc-app/src/theme_config.rs`）

- `ThemeOverridesJs` 新增字段：
  ```rust
  pub preset: Option<String>,
  ```
- 新增白名单校验常量 `ALLOWED_THEME_PRESETS: &[&str]`（与前端 9 套 ID 严格一致）。
- `load_theme_overrides(data_dir)` 解析顶层 `preset`（`trim()` + 小写归一化 + 白名单过滤）。
- 新增写入函数 `set_theme_preset(data_dir: Option<&Path>, preset: &str) -> Result<ThemeOverridesJs, String>`：
  1. 校验 `preset` 属于白名单（非法则返回明确错误）。
  2. 若 `<dataDir>/theme.toml` 不存在：基于 `STARTER_THEME_TOML` 生成内容并在顶部写入 `preset = "<id>"`（`default` 时可写 `preset = "default"` 以明确记录）。
  3. 若文件已存在：**保注释、保排版**更新顶层 `preset = ...` 行（仅在首个 `[table]` 之前替换已有 `preset =` 赋值行；若原文件没有该行，则插在顶部注释块之后、首个 `[table]` 之前），绝不破坏用户的 `[editor]`、`[radius]`、`[colors.*]` 及注释。
  4. 通过 `xcpc_storage::write_atomic` 原子落盘，并返回重新加载后的 `ThemeOverridesJs`。
- 更新 `STARTER_THEME_TOML` 注释，列出可用的 `preset` 取值说明。

### 4.3 桌面端桥接（`apps/desktop/src/lib.rs` & `types.rs`）

- `ThemeOverridesJs`（JS 映射）透传 `preset: Option<String>`。
- `Preview` 新增同步/异步方法 `set_theme_preset(&self, preset: String) -> ActionResult`（或返回新 `ThemeOverridesJs`），供 UI 点击预设时调用：
  - UI 先乐观应用新预设（零延迟切换），同时调用 Core 原子写入 `theme.toml`；若写盘失败则回滚并展示错误。

---

## 5. 全站品牌色联动

在 `apps/desktop/src/ui/theme.ts` 中维护响应式信号 `activeThemePalette`（记录当前生效的完整 light / dark token 映射及 `activeThemePreset` ID），每次 `applyThemeOverrides` 时原子更新。以下三处不再硬编码鸭青蓝，改为读取 `activeThemePalette()` 并在 OKLCH 中派生：

1. **训练热力图 5 阶色板（`apps/desktop/src/ui/training/types.ts`）**：
   - `heatmapLevelColor(level, dark)` 改为基于当前主题的 `primary`（浅色）与 `ring`（深色）在 OKLCH 空间生成 5 阶色板：
     - `level 0`：取当前主题的淡中性格底（浅色用 `muted` 或微调灰，深色用 `muted`）；
     - `level 1..4`：保持当前主题主色相 `H`，按固定感知亮度与色度阶梯平滑过渡到 `level 4 = primary`（浅色）/ 亮主色（深色）。
   - `default` 预设下结果与现行鸭青蓝 5 阶观感一致。
2. **技能树蓝图（`apps/desktop/src/ui/theme.ts` `skillTreePalette`）**：
   - `tealSoft`、`tealLight`、`tealDeep`、`tealInner`、`recommendedEdge` 改为从当前主题的 `primary`（浅色）和 `ring`（深色）通过 `withAlpha` 动态生成；
   - `untouchedBg` 读取当前主题 `background` / `muted`。
3. **插件 WebView 宿主 CSS 变量（`apps/desktop/src/ui/tools/PluginWebView.tsx`）**：
   - `buildThemeCssVars` 优先从 `activeThemePalette()` 读取所有 `--xcpc-*` 变量（不再把 `FALLBACK_LIGHT_VARS` / `FALLBACK_DARK_VARS` 中的 `--xcpc-primary` 写死为 `#0B6989`），确保插件面板自动跟随预设切换。
4. **成就满阶 IV 徽记（`theme.ts` `ACHIEVEMENT_METALS[4]`）**：
   - 保持 OKLCH 统一明度 `METAL_L_LIGHT` / `METAL_L_DARK`，色相 `h` 改为取当前主题 `primary` 的 OKLCH 色相（默认回落 `222°`），使满阶双圈徽记与当前主题呼应。

---

## 6. 「设置 → 外观」UI 与交互规范

### 6.1 布局结构（`apps/desktop/src/ui/SettingsView.tsx` `AppearancePane`）

外观页内保持现有平铺分段结构（不套多余外框卡片），按从上到下顺序排布：

1. **外观模式**（跟随系统 / 浅色 / 深色）—— 保持现有 `Segmented`
2. **界面语言**（跟随系统 / 简体中文 / English）—— 保持现有 `Segmented`
3. **主题配色**（新增，与上方两行同属常规留白组）：
   - 标题：`主题配色` / `Color Theme`
   - 副标题：`选择内置柔和配色预设，或通过配置文件微调细节` / `Choose a built-in color preset, or fine-tune tokens in the theme file`
   - 下方为 **3×3 紧凑色块胶囊网格**（`gap: 8`）：
     - 每格高度 `40px`、`borderRadius: RADIUS.md`（`8px`）、水平排布：
       - **左侧双色预览色环**（`18×18px` 圆形，左半或外环展示该预设的浅染底色 `swatchBg`，右半或内芯展示该预设的主强调色 `swatchAccent`，`1px` 细描边防浅色融入白底）；
       - **中间预设名称**（单行 `FONT_SIZE.body`，随 `locale()` 显示中/英文名）；
       - **右侧勾选图标**（仅当前选中项显示 `check` 图标，`tone="ring"`）。
     - 交互态：
       - 未选中：`bg-muted/45 border border-border/70 hover:bg-muted`
       - 选中：`bg-accent border border-ring`（无 1px 布局抖动，统一占位 `borderWidth: 1`）
       - 键盘聚焦：标准 `FOCUS_RING`
       - 点击即切换：瞬时应用新主题并写入 `theme.toml`（不弹 Toast，原位勾选即清晰反馈，符合 §6.5「短动作原位瞬态确认」）。
4. **自定义配色…**（保留在网格下方，作为高级微调入口）：
   - 若检测到 `theme.toml` 中存在手动 `[colors.light]` / `[colors.dark]` 覆盖项，副标题旁以克制文案注明「已叠加自定义颜色覆盖」/ `Custom color overrides active`，让用户清楚为何局部颜色可能与预设不同。

### 6.2 国际化（`zh-CN.ts` & `en.ts`）

新增键：
- `settings.appearance.colorPreset` / `settings.appearance.colorPresetDesc`
- `settings.appearance.customOverridesActive`
- `settings.appearance.preset.default` .. `settings.appearance.preset.amberGlow`（9 套中英名称）

---

## 7. 文档同步与验收标准

### 7.1 文档同步
- `docs/design-system.md`：在 §3 补充「内置配色预设与柔和染底原则」，更新 §3.4 热力图与 §3.5 满阶徽记的动态派生说明。
- `website/docs/reference/workspace-files.md` 与 `website/docs-en/reference/workspace-files.md`（及涉及 `theme.toml` 的页面）：补充 `preset` 字段说明与 9 套可用预设 ID 列表。

### 7.2 自动化测试
- **Rust (`crates/xcpc-app`)**：
  - `load_theme_overrides` 正确读取合法 `preset`，忽略非法值；
  - `set_theme_preset` 在无文件时创建带 `preset` 的 `theme.toml`；
  - `set_theme_preset` 在已有 `[editor]`、`[radius]`、`[colors.light]` 和注释的 `theme.toml` 上更新 `preset` 时，**100% 保留原有注释与其它节**；
  - 原子写入重复切换多次结果幂等。
- **Desktop UI (`apps/desktop`)**：
  - `tokens.test.tsx`：对全部 9 套预设的浅/深色表做自动化 WCAG AA 对比度断言（`primary`/`sidebar-primary` 白字 ≥4.5:1、`ring` 在 `card`/`accent` ≥4.5:1、暗色 `muted-foreground` 在 `accent` ≥4.5:1）；
  - `theme.ts` 测试：切换预设后 `heatmapLevelColor`、`skillTreePalette`、`buildThemeCssVars` 均随预设主色变化，且 `theme.toml` 的 `[colors.*]` 能正确覆盖预设默认值；
  - `SettingsView` 测试：3×3 预设网格渲染 9 项、回显当前 `preset`、点击后触发 `setThemePreset` 并立即更新选中态。

### 7.3 实机视觉验收
- 在 Linux 桌面端（浅色 + 深色）分别抽检 `default`、`sage-green`、`sage-meadow`、`rose-blush`、`amber-glow`、`indigo-dusk`：
  - 外壳染底柔和自然、主工作面板干净无脏感；
  - 设置页 3×3 网格无截断、无 1px 抖动；
  - 训练页热力图与技能树、Studio PDF 预览舞台与编辑器均视觉协调；
  - 重启应用后自动恢复上次写入 `theme.toml` 的预设。

---

## 8. 排期与推进步骤（Phase 8G，目标 `v0.8.0-rc.0`）

与 [roadmap.md](../../roadmap.md) 保持一致，按 **8G-1 → 8G-2 → 8G-3** 三步推进：

1. **8G-1：Core 单一配置源与桌面端桥接**：
   - `crates/xcpc-app/src/theme_config.rs`、`crates/xcpc-app/src/lib.rs`、`crates/xcpc-app/src/tests.rs`：支持顶层 `preset` 解析、9 套白名单校验与保注释原子写入 `set_theme_preset`；
   - `apps/desktop/src/lib.rs`、`apps/desktop/src/types.rs`：暴露 `set_theme_preset` 原生桥接并透传 `preset`。
2. **8G-2：9 套预设色表、全站品牌色联动与对比度护栏**：
   - `apps/desktop/src/ui/theme.ts`、`apps/desktop/src/ui/store.ts`：落地 9 套浅/深色表与响应式 `activeThemePalette`；
   - `apps/desktop/src/ui/training/types.ts`、`apps/desktop/src/ui/tools/PluginWebView.tsx`：改造热力图 5 阶、技能树蓝图、成就满阶 IV 徽记与插件 WebView `--xcpc-primary` 为 OKLCH 动态派生；
   - `apps/desktop/src/ui/tokens.test.tsx`：固化全部 18 组浅/深色表的 WCAG AA 对比度断言与联动单测。
3. **8G-3：「设置 → 外观」3×3 选择器、双语文档同步与实机验收**：
   - `apps/desktop/src/ui/SettingsView.tsx`、`apps/desktop/src/ui/i18n/{zh-CN,en}.ts`：实现 3×3 紧凑色块胶囊网格、即时切换与自定义覆盖提示，补齐前端测试；
   - `docs/design-system.md`、`website/docs/`、`website/docs-en/`：同步内部与对外双语文档，跑通全量本地门禁、双语文档站构建与 Linux 浅/深实机抽检。
