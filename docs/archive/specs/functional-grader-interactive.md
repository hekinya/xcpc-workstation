# Spec：函数式交互题（Grader / Stub）

> 状态：已确认并正式排期（目标 `v0.7.1`，在 `v0.7.0` 正式版发布后推进，不单独占用新 Phase 编号；2026-11-29 `/grill-me` 逐项确认）
> 关联文档：[phase-3c-interactive-communication-subtasks.md](./phase-3c-interactive-communication-subtasks.md)、[authoring-ui-refactor.md](./authoring-ui-refactor.md)、[local-polygon.md](./local-polygon.md)、[roadmap.md](../../roadmap.md)、[design-system.md](../../design-system.md)

## 1. 背景、目标与设计原则

Phase 3C 补齐了 Polygon 风格的 stdio 交互题（`interactor.cpp`）、多轮通信题（`runs = N`）与 OI 子任务（`[[subtask]]`），但将函数式 `grader.cpp` 划在了范围之外。实际在 OI（IOI / NOI / APIO / 省选 / UOJ / Hydro）及部分训练题库场景中，函数式交互题与函数式通信题仍是常见题型——选手不写 `main()`，而是 `#include` 题目头文件并实现指定接口函数，由评测端将 `grader.cpp` 与选手源码联合编译。

本规格在**不破坏现有架构与极简理念**的前提下，原生支持**单进程函数式交互**与**双进程分离式函数式交互/通信**两类形态，并打通本地构建、严格检查、内存检查、对拍、验题人代码试跑、Hydro / DOMjudge 导出、桌面端出题面板、CLI 与 MCP 全链路。

### 核心设计原则

1. **与现有能力完全正交**：将「联编交互库（`grader/`）」与「独立交互进程（`interactor.cpp`）」「运行轮数（`runs`）」「子任务（`[[subtask]]`）」解耦为正交维度，一套机制同时覆盖单进程与双进程函数式交互/通信。
2. **零新增 `problem.toml` 必填字段（约定优于配置）**：题目存在 `grader/grader.cpp`（或版本后缀变体）即自动启用函数式联编模式，不侵入现有 schema。
3. **编译期头文件隔离**：将交互库与头文件集中在独立的 `grader/` 子目录，编译解法时仅传入 `-I <problem>/grader`，天然隔绝题目根目录下的 `testlib.h`、`checker.cpp`、`interactor.cpp`。
4. **复用既有双管道与判定管线**：双进程模式直接复用 `xcpc-judge` 现有的 `interactor.cpp` 双管道代理（含 ILE 死锁检测、有界双向交互日志与 `runs >= 2`）；单进程模式直接复用 `[package].checker` 管线（对标 CMS `Batch + grader`）。

### 明确不做（Out of Scope）

- 不新增 CMS / IOI TPS 等全新外部 OJ 导出格式（保留现有 Polygon 导入 + Hydro / DOMjudge 导出）；
- 不引入 CMS 专用的双进程命名管道 / FIFO `argv` 协议（双进程统一复用现有 `stdin`/`stdout` 双管道代理 + `interactor.cpp`）；
- 不支持 C++ 以外语言（如 Java / Python / Pascal）的函数式 ABI 联编；
- 不自动将 `grader/*.h` 函数签名注入 `statement.md`（保持 `statement.md` 为题面单一事实源）；
- 仍不做提交答案题（Output-only）与自定义 Judger。

> 实施落地时，同步修订 [roadmap.md](../../roadmap.md) 与 [phase-3c-interactive-communication-subtasks.md](./phase-3c-interactive-communication-subtasks.md) 中原「不做函数式 `grader.cpp`」的范围说明。

---

## 2. 目录约定与正交题型矩阵

### 2.1 `grader/` 目录布局

```text
problems/<slug>/
├── problem.toml
├── statement.md
├── validator.cpp                   # 校验测试输入
├── checker.cpp                     # 可选；单进程模式下的自定义评测器，或双进程二段复判
├── interactor.cpp                  # 可选；与 grader/ 共存即构成双进程分离式函数交互
├── grader/                         # 存在 grader.cpp 即启用函数式联编模式
│   ├── grader.cpp                  # 评测用交互库（支持 grader.{17,20,23}.cpp），参与正式联编
│   ├── <name>.h                    # 1..N 个选手头文件（*.h / *.hpp），自动加入 -I grader/
│   └── sample_grader.cpp           # 可选；下发给选手的样例交互库（支持 .{17,20,23}.cpp）
├── generators/
├── solutions/
│   └── std.cpp                     # 不含 main()，实现头文件约定的接口函数
├── samples/
└── tests/
```

**文件识别规则**：

- **评测交互库（`grader`）**：按固定优先级查找 `grader/grader.cpp`、`grader/grader.20.cpp`、`grader/grader.23.cpp`、`grader/grader.17.cpp`（与 `checker.cpp` / `interactor.cpp` 查找规则同构）。存在即视为函数式交互题（`has_grader = true`）。
- **头文件（`grader_headers`）**：扫描 `grader/` 顶层所有扩展名为 `.h` / `.hpp` 的文件（按字典序稳定排序）。仅把 `grader/` 目录本身加入 `-I` 搜索路径，**不**把题目根目录加入解法编译的 `-I`。
- **下发样例交互库（`sample_grader`）**：可选，按相同优先级查找 `grader/sample_grader.{cpp,20.cpp,23.cpp,17.cpp}`。它**不参与**任何测试点的正式评测，仅用于：
  1. `--strict` 严格检查时与主标程 `std` 做联合编译检查（防止头文件接口变更后遗漏更新样例交互库）；
  2. 导出 Hydro 数据包时连同 `grader/*.{h,hpp}` 打包进 `additional_file/` 供选手下载。
- **不把 `grader/` 下其他 `.cpp` 通配加入编译**：仅联编识别到的 `grader` 源文件，避免把 `sample_grader.cpp` 或临时文件误编进正式可执行文件。

### 2.2 正交题型组合矩阵

`grader/grader.cpp` 与 `interactor.cpp`、`[package].runs`、`[[subtask]]` 完全正交：

| `grader/grader.cpp` | `interactor.cpp` | 题型语义 | 选手进程编译产物 | 判定方式 |
| :---: | :---: | :--- | :--- | :--- |
| 无 | 无 | 传统题（`runs >= 2` 时为纯多轮串联） | `solution.cpp` | `[package].checker`（默认 `wcmp`） |
| 无 | 有 | stdio 交互题（`runs >= 2` 时为 stdio 多轮通信） | `solution.cpp` | `interactor.cpp`（可选 `checker` 二段复判） |
| **有** | **无** | **单进程函数式交互题**（对标 CMS `Batch + grader`） | `grader/grader.cpp` + `solution.cpp` | `[package].checker`（默认 `wcmp` 或自定义 `checker.cpp`） |
| **有** | **有** | **双进程分离式函数式交互题**（`grader` 充当 `stub`，对标 CMS `Communication`；`runs >= 2` 时为双进程函数式通信题） | `grader/grader.cpp` + `solution.cpp` | `interactor.cpp`（可选 `checker` 二段复判），复用双管道代理、ILE 检测与双向日志 |

> 两种函数式模式均可自由叠加 `[[subtask]]` 与 `quitp` 部分分。

---

## 3. 编译、缓存、运行与判定管线（`xcpc-judge`）

### 3.1 多源文件联合编译与缓存

在 `crates/xcpc-judge/src/toolchain.rs` 中扩展支持多源文件联编缓存（如 `compile_linked_cached` / `compile_linked_cached_sanitized`）：

1. **编译命令**：将 `grader` 与 `solution` 作为两个独立翻译单元一次传给编译器，避免 `grader.cpp` 中的宏与匿名命名空间污染选手源码：
   ```text
   <cxx> <flags> -I <problem>/grader <grader_cpp> <solution_cpp> -o <output_bin>
   ```
   - 注意：**不要**把内置/自定义 `testlib.h` 所在目录加入选手侧联编的 `-I`（保持选手代码和 `grader.cpp` 洁净；需要 `testlib.h` 的是 `validator.cpp`、`checker.cpp`、`interactor.cpp` 与 `generators/*.cpp`）。
2. **C++ 标准协商**：
   - 若 `grader` 与 `solution` 各自声明了语言标准（通过 `.17.cpp` / `.20.cpp` / `.23.cpp` 后缀，无后缀默认 `C++20`），联编采用两者中较高的标准 `max(grader_std, solution_std)`，保证单一编译标准与 ABI 一致。
3. **Level 1 编译缓存键**：
   - 缓存哈希纳入：编译器路径与版本、编译参数（含 Sanitizer 标志）、`grader` 源文件内容、`grader/` 下全部头文件（按相对路径排序的「路径 + 内容」）、以及 `solution` 源文件内容。
   - 任意头文件或 `grader.cpp` 改动立即失效对应解法缓存，不发生陈旧二进制复用。
4. **包内容哈希（`compute_package_hash`）**：
   - 纳入 `grader/grader.cpp`、`grader/sample_grader.cpp` 及 `grader/*.{h,hpp}` 的路径与内容，确保修改任一文件后题目状态即时变为 `stale`（未重新检查）。
5. **编译错误归属与诊断**：
   - 沿用 `parse_compiler_diagnostics`，保留相对路径以便 UI / CLI 清晰区分编译错误发生在 `grader/grader.cpp`、`grader/<name>.h` 还是 `solutions/<name>.cpp`。
   - 为便于排查：若 `grader/grader.cpp` 自身存在语法错误导致所有解法联编失败，诊断信息仍保留完整路径；可在状态浮层与诊断中提供「前往」直达对应文件。

### 3.2 单进程模式运行与判定（仅有 `grader/grader.cpp`）

- **运行**：与传统题完全一致，运行器将 `<test.in>` 重定向至联编后可执行文件的 `stdin`，收集 `stdout`、`stderr`、CPU 耗时与峰值内存。
- **标准输出生成**：在生成测试数据时，运行「`grader/grader.cpp` + 主标程 `std`」产出 `<test.ans>`。
- **判定**：交由 `[package].checker`（默认 `wcmp` 或自定义 `checker.cpp`）执行 `checker <test.in> <sol.out> <test.ans>`。
  - **零自定义 checker 的简便写法**：`grader.cpp` 内部完成询问计数与答案校验，正确时向 `stdout` 输出固定成功标记（如 `OK` 或带固定密钥的字符串），错误时输出具体错误原因并退出；此时 `std` 产出 `OK`，默认 `wcmp` 即可准确区分 AC 与 WA。
  - **自定义 checker / 部分分写法**：`grader.cpp` 向 `stdout` 输出校验密钥 + 得分参数/交互结果，由自定义 `checker.cpp` 解析并调用 `quitf(_ok / _wa, ...)` 或 `quitp(ratio, ...)`。
- **多轮通信（`runs >= 2` 且无 `interactor.cpp`）**：沿用现有串联语义，第 $k$ 轮联编程序的 `stdout` 重定向为第 $k+1$ 轮的 `stdin`，累计 CPU 耗时，最后由 `checker` 判定。

### 3.3 双进程分离模式运行与判定（`grader/grader.cpp` + `interactor.cpp`）

- **运行**：选手侧进程为「`grader/grader.cpp` + `solution.cpp`」的联编产物（`grader.cpp` 充当 `stub`），评测侧进程为 `interactor.cpp`（充当 `manager`），通过现有双管道代理连接。
- **能力全量复用**：
  - 精准区分 CPU `TLE` 与死锁 `ILE`（`Idleness Limit Exceeded`）；
  - 有界双向交互日志（`→` 交互器发给解法 / `←` 解法的输出，多轮按轮分组）；
  - `runs >= 2` 多轮函数式通信（例如第 1 轮 `interactor` 通知 `stub` 调用 `encode()`，并将加密消息写入 `tout` 传给第 2 轮 `interactor`，第 2 轮通知 `stub` 调用 `decode()`）；
  - 显式配置 `[package].checker` 或存在 `checker.cpp` 时自动启用两阶段复判。
- **防误输出最佳实践（脚手架内置）**：双进程脚手架中的 `grader/grader.cpp` 示范通过标准输入输出与 `interactor.cpp` 对话并每次交互后 `fflush(stdout)`，并在注释中提示如何用 `dup` 保留协议 fd、将默认 `stdout` 重定向以防选手调试输出污染协议流。

### 3.4 `samples/` 策略

- **凡存在 `grader/grader.cpp`（无论单进程还是双进程），默认不将 `samples/*.in` 自动纳入前序测试点**，与 `interactor.cpp` 策略完全一致。
- 若存在可机器执行的样例输入文件，通过 `[[test]]` 显式声明（如 `file = "samples/01.in"`）。

### 3.5 对拍、内存检查与验题人代码

- **对拍（`xcpc package stress` / MCP `stress_package`）**：存在 `grader/grader.cpp` 时，标程与目标解法自动以「`grader + solution`」联编运行；单进程模式走 `checker` 比对，双进程模式走 `interactor`（+ 可选 `checker`）判定。
- **内存检查（`--sanitize` / 桌面端「检查内存问题」）**：自动以 ASan + UBSan 联编「`grader + solution`」，同步检测 `grader.cpp` 与各预期 AC 解法的越界、UAF 与未定义行为；若存在 `grader/sample_grader.cpp`，暂不额外对其执行运行时 Sanitizer（因无标准运行输入）。
- **验题人代码（`external.rs` / 桌面端「试跑验题人代码…」）**：检测到目标题目存在 `grader/grader.cpp` 时，外部提交的单个 `.cpp` 文件自动与该题的 `grader/grader.cpp` 及 `-I grader/` 联合编译并评测，验题人只需提交函数实现源码，零手动配置。

### 3.6 严格检查门禁（`--strict` / `verify`）

在现有门禁基础上补充两条函数式交互专项规则：

1. **样例交互库编译校验（硬 error，阻断 `verified`）**：
   - 当 `grader/sample_grader.cpp` 存在时，必须使用与正式评测相同的 `-I <problem>/grader` 将 `grader/sample_grader.cpp` 与主标程 `std` 联合编译通过（**仅验证编译链接，不执行**）。
   - 编译失败时生成检查项 `sample_grader_compile`（`status = fail`），明确报告错误诊断并阻断签发 `verified`，防止头文件签名修改后下发给选手的样例交互库无法编译。
2. **既有门禁保持一致**：
   - 仍要求 `validator.cpp` 存在并通过 `valid` / `invalid` 自测；
   - 双进程模式下仍不强制单独的 `tests/interactor/` 自测目录，通过标程 + 错解验证（缺错解报 warning）；
   - 单进程模式下若存在自定义 `checker.cpp`，仍要求 `tests/checker/{ok,wa}-*` 自测通过；
   - `[[subtask]]` 校验、标程 AC 与错解预期断言全部照常生效。

---

## 4. 题面 Lint（`xcpc-lint`）

保持 `statement.md` 单一事实源，补充两条非阻断 warning：

1. **缺实现细节 / 交互说明章节**：
   - 当题目存在 `grader/grader.cpp` 时，检查题面是否包含实现细节或交互说明二级标题（匹配 `实现细节`、`交互方式`、`交互协议`、`函数接口`、`Implementation Details`、`Interaction`、`Interaction Protocol` 等）。
   - 若同时存在 `interactor.cpp` 与 `grader/grader.cpp`，**只发出一条合并后的提示**，不重复告警。
2. **缺少头文件**：
   - 当题目存在 `grader/grader.cpp` 但 `grader/` 下不存在任何 `.h` / `.hpp` 文件时，发出非阻断 warning（提示通常应提供头文件供选手 `#include`）。

---

## 5. 生态数据包导出（`xcpc-packages`）

不新增外部 OJ 格式，在现有 **Hydro** 与 **DOMjudge** 导出中补齐函数式交互题适配：

### 5.1 Hydro ZIP 导出

当题目存在 `grader/grader.cpp` 时：

1. **评测数据目录（`testdata/`）**：
   - 将 `grader/grader.cpp` 复制为 `testdata/grader.cpp`；
   - 将 `grader/*.{h,hpp}` 复制到 `testdata/<filename>`；
   - 在 `testdata/config.yaml` 中写入 `user_extra_files` 列表，包含 `grader.cpp` 及全部 `grader/*.{h,hpp}` 文件名；
   - 若同时存在 `interactor.cpp`，仍按双进程交互写入 `type: interactive` 与 `interactor: interactor.cpp`（并打入 `testdata/interactor.cpp` 与 `testlib.h`）；否则保持 `type: default`（或配合 `checker` 与 `subtasks`）。
2. **选手下载附件（`additional_file/`）**：
   - 将 `grader/*.{h,hpp}` 与可选的 `grader/sample_grader.cpp` 一并写入 `additional_file/`，供选手在 Hydro 题面页面直接下载本地调试。
3. **结构化 Warning**：
   - 发出 `hydro_functional_grader_compile_hint` 提示：Hydro 不同部署对多文件联编 `grader.cpp` 的配置方式不同，已打包 `grader.cpp` 与头文件至 `testdata/`（`user_extra_files`）并将头文件与样例交互库放入 `additional_file/`，请在目标 Hydro 实例确认 C++ 联编参数。

### 5.2 DOMjudge ZIP 导出

- DOMjudge 面向 ICPC 标准，不原生支持 C++ 函数式 `grader.cpp` 联合编译。
- 导出时不阻断测试数据打包，发出结构化 warning `domjudge_functional_grader_unsupported`，明确告知需人工适配（或改写为 stdio 交互题）。

---

## 6. 桌面端 UI、CLI、MCP 与出题 Skill

### 6.1 桌面端「出题」面板（遵循 `authoring-ui-refactor.md`）

严格遵循 [authoring-ui-refactor.md](./authoring-ui-refactor.md) 的统一词表、侧栏显隐规则与克制文案：

1. **统一词表补充**：

   | 概念 | 中文界面 | 英文界面 | 不再出现 |
   | :--- | :--- | :--- | :--- |
   | 选手提交形式维度 | **提交方式**：完整程序 / 函数实现 | **Submission**: Standalone / Function | Grader 模式、ABI 联编 |
   | `grader/` 模块 | **交互库** | **Grader** | stub、implementer |
   | `grader/grader.cpp` | **评测交互库**（文件标签 `grader.cpp`） | **Judge grader** | — |
   | `grader/sample_grader.cpp` | **样例交互库**（文件标签 `sample_grader.cpp`） | **Sample grader** | public grader |
   | `grader/*.h` | **头文件** | **Headers** | — |

2. **侧栏「题型」设置页**：
   - 摘要行扩展：在「传统 / 交互」「N 轮」「子任务 S 分」之外，启用函数实现时追加 `函数实现`（如 `函数实现`、`函数实现　交互`、`函数实现　交互　两轮　子任务 100 分`，以全角空格分隔，不用 `·`）。
   - 新增正交控件 **「提交方式」**（置于「评测方式」之后、「运行轮数」之前）：
     - **完整程序（默认）**：选手编写包含 `main()` 的完整代码；
     - **函数实现**：选手只实现头文件声明的函数，与 `grader/grader.cpp` 联合编译。
   - **切换行为**：
     - 从「完整程序」切换到「函数实现」：若 `grader/grader.cpp` 不存在，自动创建 `grader/grader.cpp` 与 `grader/<slug_ident>.h`（`<slug_ident>` 将 slug 中的 `-` 转为 `_`）；当前已启用 `interactor.cpp` 时生成双进程 stub 脚手架，否则生成单进程脚手架；
     - 从「函数实现」切换回「完整程序」：弹出二次确认对话框，确认后删除整个 `grader/` 目录（避免静默丢代码）。
3. **侧栏对象树按题型显隐**：
   - 未启用函数实现时，**完全不显示**「交互库」相关项（保持传统题与 stdio 交互题界面零负担）。
   - 启用函数实现后，在「评测器 / 交互器」旁展示 **「交互库」** 入口：
     - 点开后以轻量文件标签页管理 `grader/` 内文件：`grader.cpp`（评测交互库）、头文件列表（支持新建 / 重命名 / 删除 `.h` / `.hpp`）、以及可选的 `sample_grader.cpp`（未创建时提供「创建样例交互库」操作，创建后支持编辑与删除）；
     - 代码编辑器默认关闭字体连字（与现有 C++ 源码编辑器一致）。
4. **出错与状态浮层**：
   - Core 为 `sample_grader_compile` 失败、联编失败等提供清晰的白话 `human_message`，点击状态浮层中的「前往」可直达 `grader/grader.cpp`、`grader/sample_grader.cpp`、`grader/<name>.h` 或具体解法文件。

### 6.2 CLI 与 MCP

1. **CLI 脚手架**：
   - `xcpc package init <id> [--grader] [--sample-grader] [--interactive] [--runs N] [--subtasks]`
   - 组合行为：
     - `--grader`：生成单进程函数式猜数字脚手架（`grader/<slug_ident>.h`、`grader/grader.cpp`、函数版 `solutions/std.cpp` 与一个错解 `solutions/wa.cpp`、`validator.cpp`、基础 `[[test]]`）；
     - `--grader --interactive`：生成双进程分离式函数交互脚手架（`grader/<slug_ident>.h`、充当 stub 的 `grader/grader.cpp`、`interactor.cpp`、函数版 `solutions/std.cpp` 与错解）；
     - `--sample-grader`（需配合 `--grader`）：额外生成对应的 `grader/sample_grader.cpp`；
     - `xcpc package inspect <id> --json`、`build --json`、`stress --json` 输出补齐 `grader`、`sample_grader`、`grader_headers` 字段。
2. **MCP 工具扩展**：
   - `init_package`：新增可选布尔参数 `grader`、`sample_grader`；
   - `inspect_package` / `build_package` / `stress_package`：扩展返回 `grader` 路径、`sample_grader` 路径、`grader_headers` 列表与 `sample_grader_compile` 检查项；
   - 题目包源码读写/删除工具（Core `create_package_source` / `read_package_source` / `write_package_source` / `delete_package_source` 及对应 MCP 工具与桌面端 bridge）：支持 `grader/grader.cpp`、`grader/sample_grader.cpp`、`grader/<name>.h`（严守工作区安全路径校验，拒绝路径穿越与非允许扩展名）。
3. **出题 Skill 与对外文档同步**：
   - 更新 `skills/xcpc-problem-creator/`：补充函数式交互题单进程 vs 双进程选型指南、头文件设计规范、`sample_grader.cpp` 同步原则与防误输出技巧；
   - 同步更新中英双语对外文档站 `website/docs/problem-build/interactive-and-oi.md` 与 `website/docs-en/problem-build/interactive-and-oi.md`（及 CLI / MCP 参考页）。

---

## 7. 分步实施计划与验收标准

每步均可独立提交并跑通全量本地门禁：

1. **Core 编译与构建链路（`xcpc-judge`、`xcpc-lint`）**：
   - `package.rs`：`grader/` 发现函数、`compute_package_hash`、`samples/` 跳过逻辑；
   - `toolchain.rs`：多源文件联编缓存（普通 + Sanitizer）与 C++ 标准协商；
   - `build.rs` / `sanitize.rs` / `external.rs` / `ops.rs`：全链路自动联编、`sample_grader.cpp` 编译门禁、脚手架模板与 CRUD；
   - `xcpc-lint`：新增章节与头文件非阻断 warning；
   - 单元测试与端到端测试：覆盖单进程函数式交互（含 `quitp` + 子任务）、双进程函数式交互（含 ILE 与双向日志）、双进程多轮函数式通信（`runs = 2`）、头文件修改触发缓存失效、`sample_grader.cpp` 接口不匹配阻断 `--strict`、对拍、内存检查与外部验题人代码试跑。
2. **生态导出（`xcpc-packages`）**：
   - Hydro 导出写入 `testdata/`（`user_extra_files`）与 `additional_file/` + warning；
   - DOMjudge 导出附带结构化 warning；
   - 补齐打包结构与 warning 断言单测。
3. **CLI、MCP 与 App 外壳（`xcpc-app`、`xcpc-mcp`）**：
   - 透传 `--grader` / `--sample-grader` 参数、源码读写删除接口与 JSON 字段；
   - 补齐 CLI / MCP 集成测试。
4. **桌面端 UI（`apps/desktop`）**：
   - 「题型」页「提交方式」正交控件与摘要、侧栏「交互库」入口与文件标签管理、状态浮层跳转与中英双语 i18n；
   - 补齐 `apps/desktop` 单元/UI 测试并通过 `nsh check && nsh test`。
5. **文档与 Skill 收尾**：
   - 更新 `docs/roadmap.md`、`docs/specs/phase-3c-interactive-communication-subtasks.md`、`skills/xcpc-problem-creator/` 与中英双语 `website/` 文档并校验双语 Zensical 构建。
