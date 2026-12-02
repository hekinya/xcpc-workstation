# **XCPC Workstation Phase 3「信息 → 百科」离线算法知识库与 knowledge\_pack 架构调研报告**

面向「单一 Rust Core 驱动 NSH/CLI/只读 MCP、零外部运行时、禁外网 WebView、词条级个人笔记存 \<dataDir\>/info.db 不回写上游」的硬约束，Phase 3「信息 → 百科」模块应确立「本地 Git 目录直挂为一等公民 \+ 纯声明式拆分 knowledge\_pack 为离线分发载体」的双轨架构。在主流开源知识库中，**OI-wiki** 与 **CP-Algorithms** 均采用 MkDocs/Zensical 兼容生态与纯 Markdown 源文档，最适合作为首批深度适配目标1；而 **USACO Guide** 因重度耦合 Next.js/MDX/JSX 组件且受 **CC BY-NC-SA 4.0** 非商业条款约束，只宜提供降级本地挂载而非官方打包分发4。  
在核心引擎层，现有 pulldown-cmark \+ mitex \+ rusqlite (FTS5) 技术栈具备零 Python/Node 依赖落地的工程基础：据 mitex 项目官方公布的非严格压测数据，其原生 Rust x86 版本已在 OI-wiki 全站 32,500 条公式上完成转换验证，耗时仅 0.085 s8；针对 SQLite FTS5 unicode61 中文静默零召回与 trigram 最短 3 字符盲区（FFT、KMP、线段树 可被 trigram 召回，但 DP、AC、树、图、二分 等 1–2 字符高频竞赛词会失效）10，推荐在纯 Rust 静态链接下采用「词条/别名表前缀直达 \+ FTS5 trigram（≥3 字符精确子串）+ Rust 预切分 CJK Bigram/ASCII 词元 unicode61 辅助表」的三层混合检索方案，避免引入词典分词维护成本与 FTS5 C-API 自定义扩展的 FFI 复杂度10。需提前说明的是，公开资料中缺乏去除 .git 后 OI-wiki 与 CP-Algorithms 精确的字节级原始体积、文件总数及 .zip/.tar.zst 实测压缩比，下文将基于已公开的成品锚点（如 OI-wiki 导出 PDF 达 127 MB、第三方构建日志记录 CP-Algorithms 含 166+ 篇词条）14 进行 64 MiB 上限风险推演并给出打包门禁方案。

## **一、主流开源算法知识库解剖、扩展语法边界与版权合规**

### **1.1 三大开源知识库目录结构、配置演进与元数据对比**

三大算法知识库在底层工具链、目录布局和元数据规范上呈现显著分化，直接决定了单一 Rust Core 解析器的适配边界与优先级。一个值得重点关注的生态演进是：由于 MkDocs 核心自 2024 年 8 月起停止维护且 MkDocs 2.0 移除了插件系统，Material for MkDocs 团队已推出以 Rust 重写核心（附带薄 PyO3 层）的兼容继任者 **Zensical**17。CP-Algorithms 已通过 PR \#1747 迁移至 Zensical 构建，但仍沿用 mkdocs.yml 作为配置文件2，这意味着 Rust Core 长期以 mkdocs.yml（及未来可选的 zensical.toml18）为核心声明入口，即可平滑覆盖两大主力仓库。

| 维度 | OI-wiki (OI-wiki/OI-wiki) | CP-Algorithms (cp-algorithms/cp-algorithms) | USACO Guide (cpinitiative/usaco-guide) |
| :---- | :---- | :---- | :---- |
| **构建体系** | MkDocs \+ Material for MkDocs \+ 服务端 MathJax 4.1.01 | 已由 MkDocs 迁移至 Zensical，保留 mkdocs.yml \+ MathJax 32 | Next.js \+ React \+ MDX (@mdx-js/mdx / XDM) \+ KaTeX，MDX 占比 79.3%4 |
| **文档与资源目录** | docs/\<topic\>/\*.md，配图置于各主题子目录 images/，另含供 pymdownx.snippets 引用的外联源码文件1 | src/\<topic\>/\*.md（非 docs/），单测在 test/，独立 C++ 模板库抽离至 cp-algorithms-aux 仓库2 | content/\<level\>/\*.mdx，题解在 solutions/，静态资源统一在 public/ 并使用绝对路径导入5 |
| **导航树机制** | mkdocs.yml 中显式多层嵌套 nav: 映射1 | literate-nav 插件解析 src/navigation.md 中的 Markdown 无序列表树2 | content/ordering.ts（TypeScript 代码按模块 id 编排），无 mkdocs.yml6 |
| **Frontmatter 字段** | 可选轻量 YAML 头部；页面贡献者主要由 Git 提交及代码片段提交自动聚合统计32 | title（覆盖含公式的一级标题）、tags（translated/original/From: X）2 | 强结构化 YAML：id、title、author、contributors、description、prerequisites、frequency (0–4)、redirects、order6 |
| **代码片段机制** | pymdownx.snippets (--8\<--) 外联独立源码文件25 | 内联围栏代码块附加属性 \`\`\`{.cpp file=name} 供 extract\_snippets.py 单测29 | JSX 组件嵌套 \+ 源码注释标记 // BeginCodeSnip{Title} / // EndCodeSnip6 |
| **重定向机制** | docs/ 下的历史 redirects 文件（随多年重构积累较长）35 | 保留原路径存根 .md 文件指向新位置29 | Frontmatter 中声明 redirects: 列表6 |
| **开源许可协议** | **CC BY-SA 4.0 \+ SATA**（部分译文含附加条款）22 | **CC BY-SA 4.0 International**（部分配图单独署名，如 CC BY-SA 3.0）14 | **CC BY-NC-SA 4.0 International**（严禁商用、不可与 CC BY-SA 混编）4 |

解析 mkdocs.yml 时的首个工程坑点是 **Python 专有 YAML 标签**。OI-wiki 与 Material/Zensical 生态的 mkdocs.yml 广泛包含 \!\!python/name:pymdownx.slugs.uslugify、\!\!python/name:material.extensions.emoji.twemoji（迁移至 Zensical 后替换为 \!\!python/name:zensical.extensions.emoji.to\_svg）19，以及插件常用的 \!ENV \[VAR, default\] 和 MkDocs 引入的 \!relative 路径标签14。常规强类型反序列化库（例如已停止维护的 serde\_yaml 或其分支 serde\_yml45）遇到未注册的自定义标签会直接解析失败。纯 Rust 下的稳健解法是：**放弃将整份 mkdocs.yml 强类型反序列化，改为在底层 YAML 事件流/AST 阶段拦截未知标签——将 \!\!python/... 与 \!ENV 降级为占位字符串并丢弃，仅将 \!relative 标记为「相对当前文档目录解析」标志，随后只提取 site\_name、docs\_dir、nav、copyright、repo\_url 及 pymdownx.snippets.base\_path 六项纯声明式字段。** 针对 CP-Algorithms 这类采用 literate-nav 的仓库，当 mkdocs.yml 不含 nav: 键且文档根目录存在 navigation.md（或 SUMMARY.md）时，解析器自动回退至 Markdown 无序列表导航解析器2。

### **1.2 高频 Markdown 扩展语法与边界案例**

OI-wiki 与 CP-Algorithms 深度依赖 Python-Markdown 与 PyMdown Extensions 语法。在彻底脱离 Python 运行时后，四类高频语法的边界行为必须作为核心回归用例固化在 Rust Core 中。  
首先是 **pymdownx.snippets (--8\<--) 的展开时机与路径安全**。该扩展同时支持单行引用 \--8\<-- "path/to/file.cpp"、块级多文件引用（首尾各占一行的 \--8\<--，块内以 ; 开头的行被视为注释）、行号切片（单段 file.cpp:1:5 或多段 file.cpp:1:2,8:9）以及命名区块提取（源文件中以 \# \--8\<-- \[start:name\] 与 \# \--8\<-- \[end:name\] 界定，文档引用 file.cpp:name，起止标记行本身被剔除）34。工程上最易踩坑的是展开顺序：OI-wiki 习惯将 \--8\<-- "docs/tools/images/latex-for-beginners-1.tex:sections" 直接写在围栏代码块 \`\`\`...\`\`\` 内部26，因为原版 pymdownx.snippets 是运行在 Markdown 语法解析之前的文本预处理器；若作者需要演示字面语法，则通过前置分号 ;--8\<-- 转义（解析后去掉首个分号）34。此外，OI-wiki 启用了 check\_paths: true25，默认 base\_path 为仓库根目录 \['.'\]（亦可配置为多目录列表或 \!relative）34，且原版扩展支持 url\_download 从网络拉取片段34。Rust Core 必须**无条件禁用 URL 片段拉取**，并对所有本地目标路径在 canonicalize() 之后校验其严格落在 pack\_root（或显式允许的 base\_path）子树内，杜绝 ../ 与符号链接穿越。  
其次是 **Admonition（\!\!\! / ??? / ???+）与 Content Tabs（===）的缩进与深层嵌套**。OI-wiki 格式手册（MDFM-5、MDFM-6）明确使用 ??? note "标题"（默认折叠）、???+note "标题"（默认展开，需特别兼容 **\+ 与类型词之间无空格**的规范写法）及 \=== "C++" 多语言标签页，标题支持内联 Markdown 与超链接，内部文本与代码块须缩进 4 空格47。结合 pymdownx.superfences，文档存在多层复合嵌套（如 ???+note 折叠例题中嵌套 \=== "C++" / \=== "Python" 标签页，标签页内再嵌套含 \--8\<-- 的代码块，或在有序列表项内嵌套 Admonition）47。虽然第三方站点若混用 mdx\_truly\_sane\_lists 可能在列表下出现 2 空格缩进特例48，但主流竞赛百科的正文容器块均遵循每层 4 空格（或 1 Tab）的逐层去缩进规则49。  
再次是 **内部交叉引用、锚点规范与静态图（SVG/PNG/TikZ）组织**。OI-wiki 格式要求（SAVE-7）规定站内链接去掉域名，采用指向目标 .md 文件的相对路径并支持 \#hash 小节锚点47，且其 mkdocs.yml 配置 pymdownx.slugs.uslugify 以生成保留中文字符的锚点42。静态配图方面，OI-wiki 将配图按专题存放在 docs/\<topic\>/images/ 子目录中1；尽管社区早期讨论过用 LaTeX TikZ/PGF 绘制矢量图50，但实际提交到仓库的配图以遵循 **SVG 1.1 标准** 的静态 .svg 文件及 .png/.jpg 位图为主，偶见作为教程示例引入的 .tex 源码1。CP-Algorithms 允许文章标题内嵌数学公式（其近期提交亦修复了遗留 MathJax 2 \<script\> 标签干扰侧边栏的问题）2。在禁外网 WebView 环境下，所有本地相对配图必须经路径校验后映射至内部本地协议，而类似 Wikimedia 或外部图床的 http(s):// 图片应由解析层主动拦截并替换为离线占位卡。  
最后是 **USACO Guide 的 MDX 降级边界**。USACO Guide 采用 XDM 编译 MDX，支持 JSX 标签内交错缩进 Markdown（4 空格缩进不再表示代码块），要求反斜杠转义 \\\<、\>，并将 HTML 注释映射为 JSX 注释6。在「不内置 Node/JS 运行时」硬约束下，若用户本地直挂 USACO Guide 仓库，Rust Core 仅需解析其高价值 YAML Frontmatter（构建导航、难度频次与 prerequisites 前置图谱）并对常见组件外壳做轻量降级（映射为折叠块/标签页或剥离未知 JSX 标签保留正文），绝不引入完整 JSX 编译栈。

### **1.3 MathJax/KaTeX 与纯 Rust mitex 的宏冲突及工程解法**

OI-wiki 服务端采用 MathJax 4.1.0（此前长期使用 MathJax 3）23，CP-Algorithms 采用 MathJax 3（tex-mml-chtml.js，配置 \$ / \$\$ 定界符）14，USACO Guide 采用 KaTeX5。而在 XCPC Workstation 已选型纯 Rust mitex 的背景下，一个关键实证在于：**mitex 在研发过程中直接以 OI-wiki 全站 32,500 条数学公式作为转换压测集**，据项目官方公布的非严格直观对比数据，原生 x86 Rust 版耗时仅 0.085 s，WASM 版耗时 2.28 s 且体量约 185 KB，而外部程序 texmath 耗时约 109 s 且体积达 17 MB8。  
  
尽管 mitex 已原生支持 \\newcommand、\\color/\\textcolor 及 aligned/matrix/cases/array 等核心数学环境8，但在离线百科实际渲染中仍存在四类真实的宏与语法冲突。第一，mitex-spec 通过静态 CommandSpecRepr（FxHashMap）维护命令规格，动态命令规格注入与完整 TeX 宏包切换尚在演进中8；遇到未收录命令（例如表格合并宏 \\multirow 或非标文本/算法环境）时，解析器会直接返回 Err56。第二，MathJax 与标准 LaTeX 存在历史方言差异58：OI-wiki 早期文档偶见 \\lt/\\gt、独立公式外的 \\\\ 换行、\\rm{\\LaTeX}、array 列对齐声明与 & 数量不匹配及 \\displaystyle 前缀47，其伪代码规范（PCOD-1）也大量依赖 array 嵌套 \\qquad、\\textbf{}、\\textit{}、\\text{} 与 \\gets47。第三，pulldown-cmark 的 ENABLE\_MATH 仅识别 $...$ 与   
$$...$$  
，无法原生捕获 $...$ 与   
$$...$$  
56。  
对应的纯 Rust 工程兜底方案应包含三层设计：在渲染目标链路上，由于 mitex 产出 Typst 代码8，推荐采用 mitex \-\> typst (编译期 include\_bytes\! \+ OnceLock 内嵌精简数学字体) \-\> 内联 SVG 流水线（参考 Rust 社区 Litho 与 zed 的架构讨论）61，做到 WebView 零外网加载、零 JS 数学引擎；在宏兼容层，利用 mitex 原生支持的 \\newcommand 机制8，在每次公式转换前注入一份内置兼容性 Preamble（将 \\lt、\\gt、\\lcm、\\argmax 等高频竞赛别名与宏统一预定义，并清洗冗余前导 \\displaystyle）；在容错隔离层，强制执行**逐公式独立转换**，任意单条公式返回 Err 时仅原地降级为等宽源码块（\<code class="math-fallback"\>）并记录诊断日志，绝不阻断整篇词条渲染。

### **1.4 版权许可（CC BY-SA 4.0 / SATA / CC BY-NC-SA）与 knowledge\_pack 分发合规**

将开源百科封装为独立 knowledge\_pack 分发时，必须严格区分法律意义上的**私人使用（Private Use）、汇编/合集（Collection）与演绎作品（Adaptation）**7。首先，从本地架构隔离看，CC BY-SA 4.0 的相同方式共享（ShareAlike）义务仅在向第三方公开发布或分发演绎作品时触发，个人在本地私密使用与批注不产生公开共享义务7；将个人笔记独立存入 \<dataDir\>/info.db 而不回写上游目录，同时将只读 knowledge\_pack 作为独立数据包与主程序分离（属于多许可并行聚合而非单一衍生二进制），既保证主程序代码不受 CC BY-SA 传染，又需遵守 CC BY-SA 禁止施加技术保护措施（TPM/DRM）的要求7。  
其次，任何公开分发的 OI-wiki 或 CP-Algorithms knowledge\_pack 均须履行 CC BY-SA 4.0 强制署名，推荐遵循 Creative Commons 官方倡导的 **TASL 四要素**41：在包内 pack.toml、完整 LICENSE 原文及 WebView 词条页脚固定展示 **Title（词条标题）**、**Author（上游团队与页面贡献者，保留原版权声明）**、**Source（上游原页 URL）** 与 **License（CC BY-SA 4.0 名称及法律文本链接；若做了格式转换/图片压缩打包须注明「基于原作品改编打包，沿用 CC BY-SA 4.0」）**41，并对 CP-Algorithms 中含单独署名的第三方配图（如 Wikimedia CC BY-SA 3.0 插图）40 完整保留原文署名行。虽然 CC 4.0 提供了发现违规后 30 天内自动纠错恢复授权的缓冲期67，工程上仍应在打包 CI 中强制校验元数据完整度。  
再次，对于 **OI-wiki 附加的 SATA（The Star And Thank Author License）** 与 **USACO Guide 的 CC BY-NC-SA 4.0** 须分别划定红线。SATA 要求使用者为原项目点 Star 并致谢作者，但该协议并非 SPDX/OSI 认证的标准开源协议，且开源社区与 Linux 发行版讨论已明确指出二次分发者无法在法律上强制终端用户执行点 Star 行为68。最稳妥的做法是优先引导用户通过本地 git clone 直挂消费 OI-wiki；若社区或官方分发 OI-wiki knowledge\_pack，则须参照业内合规镜像做法，在包详情页、导入提示和词条页脚显式致谢 OI-wiki 全体作者并附上一键跳转 GitHub Star 的引导入口71。至于 USACO Guide，其 CC BY-NC-SA 4.0 条款严禁任何商业用途，且**在法律上不可与 CC BY-SA 4.0 作品混编为同一演绎包**4；因此严禁将其与 OI-wiki/CP-Algorithms 合包，并应排除官方托管分发，仅保留纯本地目录挂载能力。

## **二、knowledge\_pack 体积评估、分发与本地直挂权衡及增量索引**

### **2.1 体积与 64 MiB 上限风险推演（含数据缺口说明）**

需要明确的是，在现有公开资料中，**未检索到去除 .git 目录后 OI-wiki/docs/ 与 cp-algorithms/src/ 精确的磁盘原始字节数、文件总数以及 .zip / .tar.zst 实测压缩体积**。为避免臆造精确数字，下表仅基于可验证的公开规模锚点与文件构成进行 64 MiB 上限风险评估，并给出 CI 打包门禁方案：

| 知识库 | 可验证的公开规模锚点 | 内容构成特征与 64 MiB 上限风险评估 | 打包分发策略建议 |
| :---- | :---- | :---- | :---- |
| **CP-Algorithms** | 第三方工具 mkdocs-to-pdf 2025 年 7 月构建日志记录转换 **166 篇**词条，2025–2026 年持续新增至约 170+ 篇14；独立模板库位于 cp-algorithms-aux28 | 主体为纯英文 Markdown 文本与少量示意图，无大规模位图与海量外部代码目录；经 .tar.zst 压缩后预计远低于 64 MiB 上限 | **整包单文件 .tar.zst 分发**，开箱即用 |
| **OI-wiki** | 官方 OI-Wiki-export 发布的印刷级 OI-wiki.pdf 达 **127 MB**15；全站含 **32,500 条**数学公式8，包含多专题 .md、外联源码及大量 .svg/.png/.jpg 配图1 | 纯文本与代码在 Zstd 固实压缩下体积很小，但大量位图与复杂 SVG 极易推高整包体量，存在**逼近或突破 64 MiB 上限**的高风险；而 .zip（逐文件 Deflate）对海量小文本的压缩率明显弱于 .tar.zst | **本地 git clone \--depth=1 直挂为一等公民**；分发 knowledge\_pack 时采用 **.tar.zst \+ 64 MiB 门禁自动拆分（核心文本包 \+ 伴生媒体包）** |

在正式发布打包流水线前，应在 CI 中直接对 git clone \--depth=173 剔除 .git 后的真实目录执行 du \-sb 与 .tar.zst 压测，并确立两项硬规范：第一，**放弃 .zip，统一使用 .tar.zst**（利用固实流压缩充分利用海量 Markdown 与 C++ 模板之间的跨文件冗余）；第二，**内置 64 MiB 体积门禁**——一旦单包超出上限，自动将 images/ 中超过阈值的大位图剥离至可选伴生包（如 oi-wiki-media.kpack.tar.zst）或转为高压缩比静态图（保持相对路径映射不变，并在包元数据中注明格式优化变更以满足 CC BY-SA 要求）64。

### **2.2 本地目录直挂 vs. 纯声明式 knowledge\_pack 的定位权衡**

从更新时效、运维成本与合规边界综合权衡，必须将「本地 Markdown / mkdocs.yml 目录直挂」确立为一等公民，将「纯声明式 knowledge\_pack」定位为无网迁移与零配置开箱载体。算法竞赛选手普遍具备 Git 基础，一条 git clone \--depth=1 即可拉取最新 OI-wiki 或 CP-Algorithms29，后续只需 git pull 即可秒级同步上游勘误与新词条，既彻底省去维护方自建镜像 CDN 与高频重打包的开销，又天然兼容选手个人的 Obsidian 笔记库、校队讲义目录75，同时在法务上规避了 OI-wiki SATA 二次分发争议与 USACO Guide 的非商业分发限制4。  
对于需要脱离 Git 环境分发的 knowledge\_pack，实现「免信任弹窗」的核心在于彻底吸取 Legado 等书源阅读器的安全教训——后者因书源规则允许内嵌 JavaScript / Rhino 甚至调用原生宿主能力，引入了严重的任意代码执行与安全审计负担76。XCPC Workstation 的 knowledge\_pack 应被严格限定为纯静态内容归档 \+ 声明式 pack.toml 清单：清单仅声明 pack\_id、name、version、upstream\_repo、license、attribution、layout\_flavor（mkdocs / literate\_nav / flat\_dir）、docs\_dir、snippets\_base\_paths、redirects\_file 与文件 SHA-256 清单，**绝不支持任何脚本、自定义模板覆盖或远端网络拉取指令**。配合 Rust Core 的路径防穿越校验与 WebView 禁外网隔离，导入第三方 knowledge\_pack 在安全模型上等同于读取静态只读文本，无需弹出高危信任确认框。

### **2.3 上游更新时的 SQLite FTS5 秒级无感增量索引策略**

当本地直挂仓库执行 git pull 或导入新版 knowledge\_pack 时，全量重解析与重建倒排索引会造成明显的写入放大与交互卡顿。参考开源项目 knowledgebase-mcp 报告的工程实践（依托外部内容 FTS5 表节省约 50% 存储、结合内容寻址 CAS 缓存使 5,000 文件级仓库的增量同步降至 1–3 秒）79，建议采用以下四步增量更新流水线：

> 1. **外部内容存储与 Rust 显式事务维护**：将切分后的 H2/H3 章节正文存入常规表 wiki\_chunks，FTS5 虚表声明为 content='wiki\_chunks', content\_rowid='id' 以避免文本双份冗余79。需要重点规避的是：开源项目 wyrm-mcp 的变更记录证实，外部内容 FTS5 表若依赖 SQL 触发器执行自更新（self-UPDATE）极易引发索引不同步或查询报错81；因此**禁用隐式触发器**，全部改由 Rust Core 在单个 WAL 模式事务（BEGIN IMMEDIATE）内，先读取旧行向 FTS5 发送 'delete' 命令，再更新 wiki\_chunks 并写入新 FTS5 索引行。  
> 2. **三层变更短路检测（Stat \-\> Hash \-\> Parse）**：后台线程并发遍历目录（自动跳过 .git、node\_modules），比对 (rel\_path, mtime\_ns, byte\_size) 与索引库中 pack\_files 的快照。mtime\_ns 与 byte\_size 未变的文件直接毫秒级跳过；发生变动的文件（包括 git checkout 或重解压导致的 mtime 刷新）进一步计算内容哈希（BLAKE3/SHA-256）79，仅当 content\_hash 真正改变时才进入 Markdown 解析与切片阶段。  
> 3. **\--8\<-- 反向依赖失效追踪**：由于 OI-wiki 大量词条通过 \--8\<-- 外联 .cpp/.py/.tex 源码文件（如 docs/tools/images/latex-for-beginners-1.tex）26，若上游仅更新了外联源码而未修改 .md 本体，单纯监控 .md 文件的 mtime 会导致全文索引与渲染结果永久过期。索引库必须维护反向依赖表 snippet\_deps(pack\_id, target\_rel\_path, consumer\_doc\_path)：一旦任意被引用的源码文件哈希变更，立即将所有关联的 consumer\_doc\_path 标记为脏文档并触发重解析。  
> 4. **内存并发解析与后台温和合并**：受影响文档的解析与章节切块全部在 Rust 内存中并行完成，随后在单次 WAL 事务中原子替换变更文档的 wiki\_chunks、FTS5 记录与 snippet\_deps，并在空闲窗口异步执行 INSERT INTO fts(fts) VALUES('merge', 16\) 维持倒排段紧凑度，确保前台检索全程无锁阻塞。

## **三、纯 Rust 解析流水线与中文全文检索（FTS5）工程方案**

### **3.1 单一 Rust Core 四层拓扑与存储安全边界**

在脱离 Python/MkDocs 与 Node 运行时的约束下，离线百科引擎需要确立清晰的四层信任与数据边界：第一层为**只读知识源层**，统一抽象本地 Git 直挂目录（读取 mkdocs.yml 或 navigation.md）与纯声明式 knowledge\_pack（.tar.zst \+ pack.toml）；第二层为**纯 Rust 五阶段解析与安全沙箱层**，在内存中完成 YAML/Frontmatter 清洗、--8\<-- 安全展开、Admonition/Tabbed 递归缩进状态机、pulldown-cmark \+ mitex 公式渲染，以及路径防穿越与外链图片拦截；第三层为**双层 SQLite 存储隔离层**——将上游解析产物（H2/H3 章节切片、三层 FTS5 倒排索引与重定向表）写入可随时重建的只读包索引库，而将词条级个人笔记与 skill\_nodes 映射严格隔离在用户私有 \<dataDir\>/info.db 中，物理杜绝向上游目录的任何回写；第四层为**三端消费层**，同时向禁外网 WebView（通过内部 xcpc-asset:// 协议提供静态配图）、本地算法库 snippets/（一键存板子草稿并保留署名）与只读 MCP 服务（目录摘要 \+ 按章节切片返回）输出结构化数据。

### **3.2 基于 pulldown-cmark 实现扩展语法的工程实践与边界陷阱**

pulldown-cmark 0.13.x 已内置 ENABLE\_TABLES、ENABLE\_FOOTNOTES、ENABLE\_STRIKETHROUGH、ENABLE\_TASKLISTS、ENABLE\_MATH 以及 GFM 警报块（ENABLE\_GFM 将 \> \[\!NOTE\] 解析为 BlockQuoteKind::Note）83。但标准 CommonMark/GFM 解析器既不认识 \--8\<--，也无法解析 MkDocs 缩进式 \!\!\!/???/???+/=== 容器49。推荐在 pulldown-cmark 外围构建确定性五阶段流水线：

> 1. **Frontmatter 严格剥离**：仅在文件字节偏移 0 处匹配配对的 \--- YAML 头部88，防止误吞正文中的水平分割线 \---；同步抽取 title、tags、redirects 等元数据6。  
> 2. **\--8\<-- 预处理安全展开**：必须在块级容器与围栏代码块解析**之前**执行逐行扫描，以兼容 OI-wiki 将 \--8\<-- 写在 \`\`\`...\`\`\` 内部的普遍写法26；正确识别 ;--8\<-- 字面转义并剥离首个分号34；维护 visited\_stack 与最大递归深度上限（建议 8 层）防止循环包含；所有目标路径经 canonicalize() 断言位于根目录子树内，再按 1-based 闭区间（start:end 或多区间）或 \[start:name\]/\[end:name\] 标记精确切片34。  
> 3. **Admonition 与 Tabbed 递归缩进状态机**：严禁使用正则表达式匹配 \!\!\!/???/???+ 或 \===，因为正则无法应对任意深度嵌套且极易误匹配围栏代码块中的示例代码49。应使用逐行状态机：在非围栏代码块状态下匹配容器头（兼容 ???+note "标题" 中 \+ 后无空格的 OI-wiki 写法47）与 \=== "标签"，收集后续所有空行或至少缩进 4 空格（或 1 Tab）的行，剥离一层缩进后**递归调用自身**；相邻的 \=== 容器自动聚合成单个 \<div class="xcpc-tabs"\> 节点，仅将叶子普通 Markdown 正文交由 pulldown-cmark 解析。

**数学公式定界符归一化与 ENABLE\_MATH 防错**：在非代码块与非行内代码区间，将 $...$ 规范化为 $...$、  
$$...$$  
 规范化为独立成段的   
$$...$$

> 4. 61；启用 Options::ENABLE\_MATH 后，pulldown-cmark 会保护公式内的 \_、\*、\\{、\\\\ 不被 Markdown 语法破坏，直接产出 Event::InlineMath 与 Event::DisplayMath84。边界防护上，需忽略转义的 \\\$ 并防范跨空行的未闭合美元符，避免单处笔误导致整篇文章被吞入同一个数学事件；同时兼容 CP-Algorithms 偶发未在 \$\$ 上下留空行的历史词条29。  
> 5. **事件流重写与禁外网 WebView 沙箱**：消费 pulldown-cmark 事件流时同步完成四项重写：（a）捕获 H1/H2/H3 标题并按兼容 uslugify 规则生成中文锚点，同时产出目录树与 MCP 章节切片42；（b）将站内相对 .md 链接解析为规范化 xcpc-wiki://\<pack\_id\>/\<canonical\_doc\>\#\<anchor\> 并透明跟踪 pack\_redirects35；（c）将本地相对图片经路径防穿越验证后重写为 xcpc-asset://\<pack\_id\>/\<rel\_path\>，**拦截所有 http\://、https\:// 外链图片并替换为离线占位提示卡**；（d）对原始 HTML 事件（Event::Html / Event::InlineHtml）实行严格白名单过滤（仅放行安全表格、\<br\>、\<details\>/\<summary\>、\<sup\>/\<sub\>，剥离 \<script\> 与历史 MathJax 2 标签）51。

### **3.3 纯 Rust 零外部服务下的中文全文检索（FTS5）深坑与最优混合架构**

在静态链接 rusqlite（内置 FTS5）且零外部检索服务的约束下，中文全文检索的核心风险源于 SQLite FTS5 内置分词器的机制局限10。一方面，默认的 unicode61 分词器将所有 CJK 汉字都视为连续词元字符，由于中文没有空格分隔，整句中文乃至夹在汉字之间的英文术语（例如开源项目 hermes-agent 缺陷报告 \#83593 中记录的 id父进程watchdog单层ppid比较）会被合并成单个巨型词元11；在一项针对 10 万篇中文文档的技术博客实测（SQLite 3.45.1、双核 CPU）中，unicode61 对中文关键词查询静默返回 **0 条结果且不抛出任何错误**10。  
另一方面，内置 trigram 分词器按连续 3 字符滑动切分，无需词典即可精准支持纯中文、纯英文及中英混排子串检索——这意味着 FFT、KMP、LCA、SAM、线段树、树状数组 等 ≥3 字符竞赛术语均可被完美召回；但其固有短板是 **1–2 字符查询恒为空集**10，恰恰漏掉了算法竞赛中极高频的短词：DP、AC、SA、树、图、流、桥、二分、数论、割点、弦图。而若直接引入 jieba 词典分词，上述 10 万篇文档博客实测也揭示了其代价：语料切词耗时（21.77 s）比构建索引本身高一个数量级，且扩展自定义词典时会引发「长词吞噬短词」的召回退化（除非在自定义扩展中结合 FTS5\_TOKEN\_COLOCATED 搜索模式同时索引子词）10，面对竞赛圈高频非标术语（主席树、珂朵莉树、吉司机线段树、cdq分治、反悔贪心）还需持续维护词典并增加二进制体积。  
  
一个至关重要的规模前提是：相较于 10 万篇级语料基准，本地算法百科（CP-Algorithms 约 170 篇14，叠加 OI-wiki 与个人笔记后整体仅在数百至千余篇词条量级）的语料体量小了近两个数量级。在此规模下，完全无需通过 unsafe C-FFI 向静态链接的 rusqlite 注册自定义 FTS5 Tokenizer，也无需引入 jieba-rs 词典。纯 Rust 零外部服务的最优方案是**三层混合检索架构**：

> 1. **第一层：词条标题、标签与竞赛别名瞬时路由（\< 1 ms）**：维护常规 B-Tree 标题/标签索引与可扩充的 algo\_aliases 竞赛同义词表（例如 DP → 动态规划 / Dynamic Programming、AC → AC 自动机 / Aho-Corasick、BIT → 树状数组 / Fenwick Tree、SAM → 后缀自动机 / Suffix Automaton、主席树 → 可持久化线段树、树 → 树基础 / 树状数组 / 线段树）。输入任意 1–2 字符缩写或单字时优先命中精确词条并置顶展示，复刻 Zeal/DevDocs 的零延迟直达体验91。  
> 2. **第二层：外部内容 FTS5 trigram 主正文索引（覆盖所有 ≥3 字符精准子串与代码）**：创建 chunks\_fts\_trigram USING fts5(heading, body, code, content='wiki\_chunks', content\_rowid='id', tokenize='trigram')，配合 SQLite 内置 BM25 列权重（如 bm25(chunks\_fts\_trigram, 5.0, 1.0, 0.5)）精准命中 线段树、FFT、KMP、std::lower\_bound 以及无空格中英混排子串11。  
> 3. **第三层：纯 Rust 预切分 CJK Bigram \+ ASCII 词元辅助 FTS5 表（覆盖 1–2 字符全文兜底）**：在 Rust 入库前通过轻量字符扫描器将正文预处理为空格分隔的词元流——切出小写 ASCII 字母数字词元（保留 dp、ac、sa 等 2 字符英文词），对连续汉字滑窗生成 2-gram（二分、数论、割点、图论）以及标题级 1-gram（树、图、流），写入无内容虚表 chunks\_fts\_short USING fts5(tokens, content='', tokenize='unicode61')（零文本重复存储）80。查询长度在 1–2 字符且需全文召回时路由至此表，最终与第一层结果通过加权 RRF（倒数排名融合）合并排序。该方案零词典体积膨胀、零竞赛黑话漏切分、零 FFI 风险，且千级文档库下全量索引体积仅数 MB。

## **四、技能树、算法库与只读 MCP 的三方联动架构**

离线百科之所以能超越普通网页阅读器，关键在于它与工作台另外三大资产（skill\_nodes、snippets/、只读 MCP）共享单一 Rust Core 与统一 SQLite 数据平面。

### **4.1 抗目录重构的 skill\_nodes 映射表与 \<dataDir\>/info.db 笔记隔离**

开源百科的目录调整是长期常态：OI-wiki 的 docs/ 重定向列表随多年演进已非常冗长（甚至导致 GitHub API 无法跨目录移动连续追踪统计）35，CP-Algorithms 与 USACO Guide 也都专门设计了搬迁重定向机制6。如果 skill\_nodes 或个人笔记直接硬编码物理路径（如 docs/ds/seg.md），上游一次目录重构就会造成大面积断链与批注失联。  
工程上必须在用户可写的 \<dataDir\>/info.db 中引入**逻辑词条身份层（Canonical Doc UID）+ 自动重定向追踪 \+ 多维指纹弱修复**，全程不向只读上游目录写入任何文件：

| 数据表 (\<dataDir\>/info.db) | 核心字段 | 抗重构与防丢失机制 |
| :---- | :---- | :---- |
| wiki\_doc\_registry | doc\_uid (TEXT PK), pack\_id, current\_rel\_path, title\_norm, first\_h1, content\_fingerprint, status | 分配独立于物理路径的稳定 doc\_uid；增量同步检测到删除+新增文件时，优先查询 pack\_redirects，再按 title\_norm 与 content\_fingerprint 自动继承原 doc\_uid 并刷新 current\_rel\_path |
| pack\_redirects | pack\_id, old\_rel\_path, new\_rel\_path, source (oiwiki\_file / cp\_stub / frontmatter) | 每次同步自动解析 OI-wiki redirects、CP-Algorithms 存根搬迁页与 USACO Frontmatter 重定向列表6，构建路径传递闭包 |
| skill\_wiki\_links | skill\_node\_id, pack\_id, target\_doc\_uid, fallback\_path, anchor\_hint, link\_kind (primary / reference), origin (builtin / user) | N:M 映射（同一技能节点如 graph.scc 可同时绑定 OI-wiki 强连通分量与 CP-Algorithms SCC/2-SAT）；若 target\_doc\_uid 失效，经 fallback\_path \-\> pack\_redirects 或 algo\_aliases 自动软修复并提示用户确认 |
| wiki\_notes | note\_id, doc\_uid, anchor\_id (可空), body\_md, tags\_json, updated\_at | 词条级或 H2/H3 小节级个人笔记，纯 Markdown 存本地 SQLite 并同步写入本地笔记 FTS5 表；上游搬迁时随 doc\_uid 自动跟随，上游彻底删页时转为 orphaned 状态归档保留，永不丢失 |

### **4.2 算法库 snippets/ 双向联动与合规一键存板子草稿**

阅读百科的最高频终局动作是将参考实现改写为个人比赛模板，因此在百科与 snippets/ 之间应建立低摩擦双向通道。在**百科 → 算法库**方向，解析器在渲染阶段自动标记三类结构化代码源——OI-wiki 经 \--8\<-- 引入的外联源码（自带原始文件名与后缀）26、CP-Algorithms 带单测属性的 \`\`\`{.cpp file=snippet-name} 围栏块29，以及 \=== "C++" 标签页下的代码块47；在 WebView 每个代码块右上角注入原生的「存为板子草稿」操作，由 Rust Core 写入 snippets/drafts/（隔离于已验证的主模板库），并在文件头自动生成注释元信息，包含关联 skill\_node\_id、xcpc-wiki:// 内部回链、上游原页 URL 以及 **CC BY-SA 4.0 署名声明**41，一次完成模板沉淀与开源合规。在算法库 → 百科方向，打开任意 snippets/ 模板时，依据头部 wiki\_ref 或所属 skill\_node\_id 支持快捷键一键在右侧分屏拉起离线百科的理论推导与复杂度证明，并置顶浮现用户此前记录在该词条下的易错点批注。

### **4.3 只读 MCP：面向上下文窗口治理的渐进式切片检索协议**

在本地 Coding Agent 辅助补题与复盘时，直接向模型投喂整篇长达数万字符且包含多语言重复代码的算法词条，会迅速耗尽上下文窗口并稀释注意力。借鉴现代文档型 MCP Server（如 Google Developer Knowledge MCP、Layout-Aware Chunking 与 Parent-Child 渐进摘要实践）95，只读 MCP 必须在索引期严格按 **H2/H3 标题边界** 切分 wiki\_chunks（绝不在代码块或公式块中间截断），同时为每个切片前置祖先标题面包屑（例如 \[OI-wiki \> 图论 \> 强连通分量 \> Tarjan 算法\]）并记录所属词条 H1 引言与符号定义块 parent\_intro\_chunk\_id，避免 Agent 单独读取某小节时无法理解上文变量记号（如 \`dfn\_u\`）导致的语境断裂95。入库时同步预计算各节字符数、估算 Token 数及各语言代码标签页占比，在运行期通过以下 5 个最小完备只读工具实现渐进式披露：

| MCP 工具名 | 核心参数 | 返回粒度与上下文控制策略 |
| :---- | :---- | :---- |
| wiki\_search | query, pack\_id?, skill\_node\_id?, include\_notes?, limit (默认 8\) | 仅返回轻量元数据与匹配摘录：doc\_uid、title、heading\_path、section\_id、snippet (≤180字)、est\_tokens、has\_personal\_note；搜索阶段**严禁返回全文** |
| wiki\_get\_toc | doc\_uid | 返回词条元信息（标题、许可署名、关联 skill\_nodes）、该词条个人笔记摘要及完整 H2/H3 大纲（每节标注 section\_id、est\_tokens、code\_languages），供 Agent 决策按需拉取97 |
| wiki\_get\_section | doc\_uid, section\_id, include\_intro? (默认 true), code\_lang? (如 "cpp" 或 "none"), max\_chars? | 按需返回目标 H2/H3 节正文；支持通过 code\_lang="cpp" 过滤掉 Python/Java/Pascal 等冗余多语言标签页，或 code\_lang="none" 仅拉取数学推导，严格锁定单次调用 Token 上限 |
| wiki\_get\_notes | doc\_uid?, skill\_node\_id?, query? | 专门检索 \<dataDir\>/info.db 中的个人批注与踩坑记录，使 Agent 在复盘指导时优先尊重选手的个人模板习惯与历史易错点 |
| wiki\_resolve\_skill | skill\_node\_id | 从技能树节点出发，一站式返回关联的百科核心章节大纲、个人笔记摘要与本地 snippets/ 模板路径清单，减少 Agent 多轮试探调用 |

## **五、离线文档体验对标、高频刚需验证与低 ROI 功能裁剪**

### **5.1 对标 Zeal / Dash / DevDocs / Obsidian 的体验提炼**

成熟离线文档工具的口碑高度建立在「纯键盘瞬时触达」与「零摩擦上下文切换」之上91。下表总结了四款标杆产品的核心交互基因及 XCPC Workstation Phase 3 的吸收策略：

| 对标标杆 | 核心体验优势（已验证） | XCPC Workstation Phase 3 应吸收的设计 |
| :---- | :---- | :---- |
| **Zeal / Dash** | 原生桌面极速启动、全局快捷键呼出（如 F8/Ctrl+K）、SQLite 瞬时检索、**包前缀过滤语法**（如 cpp:vector、python,django:string）、多标签页（Ctrl+T/Ctrl+W）、页内 / 检索及 Dash 代码片段管理91 | 提供全局 Ctrl+K 快速命令栏 \+ 前缀过滤语法（oi:线段树、cp:dinic、note:模逆元、skill:graph.flow）；支持多标签页与 Ctrl+F// 页内搜索；代码一键转存 snippets/drafts/ |
| **DevDocs** | 极致的纯键盘流与模糊匹配（输入文档缩写加空格即锁定范围），将异构上游文档统一渲染为干净一致的排版样式92 | 统一 OI-wiki、CP-Algorithms 与本地 Markdown 的深浅色排版 CSS 与代码高亮主题，屏蔽上游站点风格割裂与评论区等视觉噪音 |
| **Obsidian** | **纯本地 Markdown 文件夹为唯一真相源**（无私有库锁定）、即时链接与个人知识沉淀75 | 本地目录直挂零拷贝、零文件侵入，将外部权威百科与选手自有笔记目录统一纳入同一套检索与技能树图谱 |

### **5.2 离线百科相对在线浏览器的不可替代高频场景**

相比直接在浏览器中打开 oi-wiki.org 或 cp-algorithms.com，XCPC Workstation 内置离线百科的价值并非简单的「网页离线缓存」，而是在四个高频场景下形成浏览器无法替代的工作流闭环。  
第一是**无网、弱网与受限集训环境的确定性可用**。在高铁/航班差旅复盘、封闭集训机房、校园网波动或跨境访问 cp-algorithms.com 缓慢的场景下，原生 Rust 解析加本地内置数学字体实现毫秒级首屏渲染，彻底摆脱 MathJax CDN 阻塞（与 Zeal 解决开发者弱网/离线查文档的核心刚需高度一致）100。第二是「题目 — 技能树 — 百科 — 个人笔记 — 板子库」单屏闭环。浏览器无法把某篇 OI-wiki 词条与工作台内的 skill\_nodes 掌握状态、\<dataDir\>/info.db 中的个人踩坑批注以及本地 snippets/ 模板关联起来；在补题卡壳时，通过 Ctrl+K 在一秒内同时调出权威证明、历史易错点与个人模板，大幅降低窗口切换的心智损耗。第三是**跨源统一检索与竞赛缩写路由**。在线检索往往需要在中英文站点与个人博客之间反复切换试探；内置别名表后，键入 SAM 或 AC 一次即可并列召回 OI-wiki 中文词条、CP-Algorithms 英文原文与本地个人笔记。第四是**本地 AI Coding Agent 的确定性知识底座**。通过只读 MCP 为终端 Agent 或 IDE 助手提供按章节切片的权威算法定义与选手私有批注，既避免了离线大模型凭记忆编造转移方程，又免去了在线抓取整页网页带来的巨大 Token 浪费95。

### **5.3 低 ROI 应果断砍掉的功能清单**

为守住单一 Rust Core 的精简边界并保障 Phase 3 交付节奏，以下六类工程成本高、与核心竞赛工作流弱相关的功能应在架构评审期直接列入 Non-Goals：

| 建议砍掉的功能 | 工程成本与架构冲突 | 裁减理由与轻量替代方案 |
| :---- | :---- | :---- |
| **内置完整 MDX / React / JSX 渲染器** | 需引入 Node/JS 运行时或重写重型前端编译器，违背「零 Node 运行时」硬约束4 | USACO Guide 受 CC BY-NC-SA 限制无法自由混编分发4；仅对本地直挂目录提供 Frontmatter 提取与纯文本降级可读即可 |
| **本地动态编译 TikZ / LaTeX / Graphviz / PlantUML** | 依赖 TeXLive、ImageMagick、librsvg 等数 GB 外部工具链104 | OI-wiki 绝大多数图示已预渲染为 SVG 1.1 / PNG 提交在 images/ 下1；极少数 .tex 源码直接以代码块展示即可 |
| **内置向量数据库与本地 Embedding 语义检索** | 引入数百 MB 本地神经网络权重与推理开销，显著拖慢冷启动与索引速度105 | 数百至千余篇高结构化算法词条配合「竞赛别名表 \+ FTS5 trigram \+ CJK Bigram \+ 技能树图谱」已具备高精准度，向量检索在此体量下过度设计 |
| **所见即所得上游百科编辑器 / 内置 Git PR 工作流** | 破坏「绝不回写上游目录」的安全与存储隔离原则，引入合并冲突管理复杂度 | 个人批注统一留在 \<dataDir\>/info.db 独立维护；确需向上游贡献 PR 直接交由外部编辑器与 Git CLI |
| **全书 PDF 排版导出引擎** | 维护整书目录、分页、交叉引用与中英字体排版的长期成本极高15 | OI-wiki/OI-Wiki-export 已由上游 CI 持续发布印刷级 OI-wiki.pdf15，无需在桌面工作台重复造轮子 |
| **在线评论区（Giscus）同步与官方中心化包市场服务器** | 引入外网依赖、鉴权及长期服务端运维成本，违背禁外网与纯本地定位107 | 采用去中心化声明式 knowledge\_pack（导入本地 .tar.zst 或本地 Git 目录直挂），零服务端负担 |

## **六、Phase 3 分阶段实施建议（MVP 路线）**

为将解析兼容性与增量索引风险前置收敛，建议将 Phase 3「信息 → 百科」拆分为三个可独立验证的里程碑：

> 1. **M1（解析器内核与本地直挂闭环）**：完成容错 YAML/mkdocs.yml \+ literate-nav 解析、五阶段纯 Rust Markdown 管线（--8\<-- 安全展开、嵌套 \!\!\!/???/???+/=== 缩进状态机、mitex 兼容 Preamble 与逐公式降级兜底、路径防穿越与外链图拦截），并在本地 git clone \--depth=1 的 OI-wiki 与 CP-Algorithms 全量仓库上通过零 Panic 渲染回归测试。  
> 2. **M2（三层 FTS5 增量检索与 info.db 联动）**：落地外部内容 FTS5 trigram \+ 预切分 CJK Bigram/ASCII 辅助表 \+ 内置 XCPC 别名表，完成 stat \-\> hash \-\> snippet\_deps 增量同步管线，打通 \<dataDir\>/info.db 词条笔记、pack\_redirects 抗重构映射以及 snippets/drafts/ 带署名一键存板子草稿。  
> 3. **M3（只读 MCP 切片服务与 .tar.zst 声明式打包器）**：上线 5 个渐进式只读 MCP 工具与 Token 预算控制，并配套发布纯声明式 kpack 打包/校验 CLI（实测去除 .git 后的精确体积、强制执行 64 MiB 门禁与媒体拆分策略，并自动校验 CC BY-SA 4.0 \+ SATA TASL 署名合规字段）。

#### **Works cited**

> 1. OI-wiki/CLAUDE.md at master · OI-wiki/OI-wiki · GitHub, [https\://github.com/OI-wiki/OI-wiki/blob/master/CLAUDE.md](https://github.com/OI-wiki/OI-wiki/blob/master/CLAUDE.md)  
> 2. Algorithm and data structure articles for https\://cp-algorithms.com, [https\://github.com/cp-algorithms/cp-algorithms](https://github.com/cp-algorithms/cp-algorithms)  
> 3. MkDocs \- Zensical, [https\://zensical.org/docs/compatibility/mkdocs/](https://zensical.org/docs/compatibility/mkdocs/)  
> 4. GitHub \- cpinitiative/usaco-guide: A free collection of curated, high, [https\://github.com/cpinitiative/usaco-guide](https://github.com/cpinitiative/usaco-guide)  
> 5. usaco-guide/content/1\_General/Contributing.mdx at master \- GitHub, [https\://github.com/cpinitiative/usaco-guide/blob/master/content/1\_General/Contributing.mdx](https://github.com/cpinitiative/usaco-guide/blob/master/content/1_General/Contributing.mdx)  
> 6. Working With MDX \- USACO Guide, [https\://usaco.guide/general/working-mdx](https://usaco.guide/general/working-mdx)  
> 7. Open Content \- A Practical Guide to Using Creative Commons, [https\://meta.wikimedia.org/wiki/Open\_Content\_-\_A\_Practical\_Guide\_to\_Using\_Creative\_Commons\_Licences/The\_Creative\_Commons\_licencing\_scheme](https://meta.wikimedia.org/wiki/Open_Content_-_A_Practical_Guide_to_Using_Creative_Commons_Licences/The_Creative_Commons_licencing_scheme)  
> 8. mitex-rs/mitex: LaTeX support for Typst, powered by Rust ... \- GitHub, [https\://github.com/mitex-rs/mitex](https://github.com/mitex-rs/mitex)  
> 9. mitex – Typst Universe, [https\://typst.app/universe/package/mitex/](https://typst.app/universe/package/mitex/)  
> 10. SQLite FTS5: unicode61 fails on Chinese, trigram starts at 3 chars, [https\://menglune.com/en/news/sqlite-fts5-chinese-search](https://menglune.com/en/news/sqlite-fts5-chinese-search)  
> 11. Holographic memory: FTS5 unicode61 tokenizer makes Chinese, [https\://github.com/NousResearch/hermes-agent/issues/83593](https://github.com/NousResearch/hermes-agent/issues/83593)  
> 12. sqlite3\_jieba \| Dart package \- pub.dev, [https\://pub.dev/packages/sqlite3\_jieba](https://pub.dev/packages/sqlite3_jieba)  
> 13. lyr1cs/rein: Multi-source cross-validated memory MCP server for AI, [https\://github.com/lyr1cs/rein](https://github.com/lyr1cs/rein)  
> 14. Inline math expressions with mathjax do not render \#85 \- GitHub, [https\://github.com/domWalters/mkdocs-to-pdf/issues/85](https://github.com/domWalters/mkdocs-to-pdf/issues/85)  
> 15. Releases · OI-wiki/OI-Wiki-export \- GitHub, [https\://github.com/OI-wiki/OI-Wiki-export/releases](https://github.com/OI-wiki/OI-Wiki-export/releases)  
> 16. Algorithms for Competitive Programming: Main Page, [https\://cp-algorithms.com/](https://cp-algorithms.com/)  
> 17. Zensical \- A modern static site generator \- Material for MkDocs, [https\://squidfunk.github.io/mkdocs-material/blog/2025/11/05/zensical/](https://squidfunk.github.io/mkdocs-material/blog/2025/11/05/zensical/)  
> 18. Migrating to Zensical, the Successor to MkDocs \- Medium, [https\://medium.com/@fumiaki.kobayashi/migrating-to-zensical-the-successor-to-mkdocs-864df7b17819](https://medium.com/@fumiaki.kobayashi/migrating-to-zensical-the-successor-to-mkdocs-864df7b17819)  
> 19. Migrating from Material for MkDocs to Zensical \- Faith Wachukwu, [https\://faithwachukwu.com/blog/migrating-from-material-for-mkdocs-to-zensical/](https://faithwachukwu.com/blog/migrating-from-material-for-mkdocs-to-zensical/)  
> 20. Migrating to Zensical \- straysheep.dev, [https\://straysheep.dev/notes/migrating-to-zensical/](https://straysheep.dev/notes/migrating-to-zensical/)  
> 21. Migrate from MkDocs \- Zensical, [https\://zensical.org/docs/compatibility/mkdocs/migration/](https://zensical.org/docs/compatibility/mkdocs/migration/)  
> 22. OI-wiki/README.md at master \- GitHub, [https\://github.com/OI-wiki/OI-wiki/blob/master/README.md](https://github.com/OI-wiki/OI-wiki/blob/master/README.md)  
> 23. OI-wiki/package.json at master \- GitHub, [https\://github.com/OI-wiki/OI-wiki/blob/master/package.json](https://github.com/OI-wiki/OI-wiki/blob/master/package.json)  
> 24. Commits \- OI-wiki \- GitHub, [https\://github.com/OI-wiki/OI-wiki/commits?after=1cf75ce76e4ab93eadd0b0544418c73e22eaf994+34](https://github.com/OI-wiki/OI-wiki/commits?after=1cf75ce76e4ab93eadd0b0544418c73e22eaf994+34)  
> 25. OI-wiki/mkdocs.yml at master \- GitHub, [https\://github.com/OI-wiki/OI-wiki/blob/master/mkdocs.yml](https://github.com/OI-wiki/OI-wiki/blob/master/mkdocs.yml)  
> 26. OI-wiki/docs/tools/latex.md at master \- GitHub, [https\://github.com/OI-wiki/OI-wiki/blob/master/docs/tools/latex.md?plain=1](https://github.com/OI-wiki/OI-wiki/blob/master/docs/tools/latex.md?plain=1)  
> 27. 终极OI Wiki图片资源库：算法流程图与数据结构图快速查找完整指南, [https\://blog.csdn.net/gitblog\_00895/article/details/152058241](https://blog.csdn.net/gitblog_00895/article/details/152058241)  
> 28. cp-algorithms/cp-algorithms-aux: Auxiliary stuff for article sources, [https\://github.com/cp-algorithms/cp-algorithms-aux](https://github.com/cp-algorithms/cp-algorithms-aux)  
> 29. How to Contribute \- Algorithms for Competitive Programming, [https\://cp-algorithms.com/contrib.html](https://cp-algorithms.com/contrib.html)  
> 30. CP-Algorithms Library \| This documentation is automatically, [http\://lib.cp-algorithms.com/](http://lib.cp-algorithms.com/)  
> 31. cp-algorithms/src/navigation.md at main \- GitHub, [https\://github.com/cp-algorithms/cp-algorithms/blob/main/src/navigation.md](https://github.com/cp-algorithms/cp-algorithms/blob/main/src/navigation.md)  
> 32. feat(commits-info/task-handler.ts): add authors from code snippets, [https\://github.com/OI-wiki/OI-wiki/actions/runs/22414611398](https://github.com/OI-wiki/OI-wiki/actions/runs/22414611398)  
> 33. 比赛相关简介 \- OI Wiki, [https\://oi-wiki.org/contest/](https://oi-wiki.org/contest/)  
> 34. Snippets \- PyMdown Extensions Documentation \- GitHub Pages, [https\://facelessuser.github.io/pymdown-extensions/extensions/snippets/](https://facelessuser.github.io/pymdown-extensions/extensions/snippets/)  
> 35. 在doc目录下的重定向redirects文件很长· Issue \#4089 · OI-wiki/OI-wiki, [https\://github.com/OI-wiki/OI-wiki/issues/4089](https://github.com/OI-wiki/OI-wiki/issues/4089)  
> 36. CLion \- OI Wiki, [https\://oi-wiki.org/tools/editor/clion/](https://oi-wiki.org/tools/editor/clion/)  
> 37. Python Quick Guide \- OI Wiki, [https\://en.oi-wiki.org/lang/python/](https://en.oi-wiki.org/lang/python/)  
> 38. Stern-Brocot Tree & Farey Sequence \- OI Wiki, [https\://en.oi-wiki.org/math/stern-brocot/](https://en.oi-wiki.org/math/stern-brocot/)  
> 39. cp-algorithms/LICENSE at main \- GitHub, [https\://github.com/cp-algorithms/cp-algorithms/blob/main/LICENSE](https://github.com/cp-algorithms/cp-algorithms/blob/main/LICENSE)  
> 40. cp-algorithms/src/string/aho\_corasick.md at main \- GitHub, [https\://github.com/cp-algorithms/cp-algorithms/blob/master/src/string/aho\_corasick.md](https://github.com/cp-algorithms/cp-algorithms/blob/master/src/string/aho_corasick.md)  
> 41. Use, collect & adapt freely under Creative Commons license, [https\://grouan.fr/en/2023/11/12/creative-commons-certification-unit4-utilisez-collectez-adaptez-librement-sous-licence-cc/](https://grouan.fr/en/2023/11/12/creative-commons-certification-unit4-utilisez-collectez-adaptez-librement-sous-licence-cc/)  
> 42. OI-wiki-Alter/mkdocs.yml at master \- GitHub, [https\://github.com/Team-MEOW-Let-s-Do-Bad-Things-Together/OI-wiki-Alter/blob/master/mkdocs.yml](https://github.com/Team-MEOW-Let-s-Do-Bad-Things-Together/OI-wiki-Alter/blob/master/mkdocs.yml)  
> 43. Index \- 知识库, [https\://geodoer.github.io/Z-%E5%B7%A5%E5%85%B7/%E5%8D%9A%E5%AE%A2%E7%9B%B8%E5%85%B3%E5%B7%A5%E5%85%B7/mkdocs/mkdocs-material/](https://geodoer.github.io/Z-%E5%B7%A5%E5%85%B7/%E5%8D%9A%E5%AE%A2%E7%9B%B8%E5%85%B3%E5%B7%A5%E5%85%B7/mkdocs/mkdocs-material/)  
> 44. Release Notes \- MkDocs, [https\://www\.mkdocs.org/about/release-notes/](https://www.mkdocs.org/about/release-notes/)  
> 45. rumdl/CHANGELOG.md at main \- GitHub, [https\://github.com/rvben/rumdl/blob/main/CHANGELOG.md](https://github.com/rvben/rumdl/blob/main/CHANGELOG.md)  
> 46. jakob1379/pymdown-symbolic-snippets \- GitHub, [https\://github.com/jakob1379/pymdown-symbolic-snippets](https://github.com/jakob1379/pymdown-symbolic-snippets)  
> 47. 格式手册 \- OI Wiki, [https\://oi-wiki.org/intro/format/](https://oi-wiki.org/intro/format/)  
> 48. How to add admonitions to an ordered list? \#3763 \- GitHub, [https\://github.com/squidfunk/mkdocs-material/discussions/3763](https://github.com/squidfunk/mkdocs-material/discussions/3763)  
> 49. 0\. Documentation \- Camille Barot \- Fabricademy Class Archive, [https\://class.textile-academy.org/2023/camille-barot/assignments/week00/](https://class.textile-academy.org/2023/camille-barot/assignments/week00/)  
> 50. refine images · Issue \#39 \- OI-wiki \- GitHub, [https\://github.com/OI-wiki/OI-wiki/issues/39](https://github.com/OI-wiki/OI-wiki/issues/39)  
> 51. Fix sidebar labels that use MathJax 2 script tags \#2686 \- GitHub, [https\://github.com/cp-algorithms/cp-algorithms/actions/runs/43024489366](https://github.com/cp-algorithms/cp-algorithms/actions/runs/43024489366)  
> 52. \[BUG\] 公式渲染被削顶或者削底的问题· Issue \#5288 \- OI-wiki \- GitHub, [https\://github.com/OI-wiki/OI-wiki/issues/5288](https://github.com/OI-wiki/OI-wiki/issues/5288)  
> 53. mkdocs.yml \- ameya-dubey/e-maxx-eng · GitHub, [https\://github.com/ameya-dubey/e-maxx-eng/blob/master/mkdocs.yml](https://github.com/ameya-dubey/e-maxx-eng/blob/master/mkdocs.yml)  
> 54. MiTeX 解析器原理：基于rowan 的GreenNode 构建LaTeX 抽象语法, [https\://blog.csdn.net/gitblog\_00172/article/details/156015716](https://blog.csdn.net/gitblog_00172/article/details/156015716)  
> 55. MiTeX CommandSpec 设计详解：rkyv 二进制序列化如何加速命令, [https\://blog.csdn.net/gitblog\_00355/article/details/157336772](https://blog.csdn.net/gitblog_00355/article/details/157336772)  
> 56. math\_to\_speech \- Rust \- Docs.rs, [https\://docs.rs/math-to-speech/latest/math\_to\_speech/](https://docs.rs/math-to-speech/latest/math_to_speech/)  
> 57. Support for multirow · Issue \#196 · mitex-rs/mitex \- GitHub, [https\://github.com/mitex-rs/mitex/issues/196](https://github.com/mitex-rs/mitex/issues/196)  
> 58. \[not a bug, long term\] Export PDF with LaTeX \#671 \- GitHub, [https\://github.com/OI-wiki/OI-wiki/issues/671](https://github.com/OI-wiki/OI-wiki/issues/671)  
> 59. 如何处理数学公式中的多字母变量？ \#4525 \- GitHub, [https\://github.com/OI-wiki/OI-wiki/issues/4525](https://github.com/OI-wiki/OI-wiki/issues/4525)  
> 60. TexCopyer \- Source code \- Greasy Fork, [https\://greasyfork.org/en/scripts/499346-texcopyer/code](https://greasyfork.org/en/scripts/499346-texcopyer/code)  
> 61. Converting Markdown to PDF Inside a Binary \- Blog \- Asteromorph, [https\://blog.asteromorph.com/litho/](https://blog.asteromorph.com/litho/)  
> 62. Markdown math support (Latex) \#24224 \- zed-industries zed \- GitHub, [https\://github.com/zed-industries/zed/discussions/24224](https://github.com/zed-industries/zed/discussions/24224)  
> 63. mitex/packages/mitex/examples/example.typ at main · mitex-rs/mitex, [https\://github.com/mitex-rs/mitex/blob/main/packages/mitex/examples/example.typ](https://github.com/mitex-rs/mitex/blob/main/packages/mitex/examples/example.typ)  
> 64. Creative Commons FAQ • IBCS, [https\://www\.ibcs.com/creative-commons-faq/](https://www.ibcs.com/creative-commons-faq/)  
> 65. What do I need to share if I include CC-BY-SA artwork in my software?, [https\://opensource.stackexchange.com/questions/173/what-do-i-need-to-share-if-i-include-cc-by-sa-artwork-in-my-software](https://opensource.stackexchange.com/questions/173/what-do-i-need-to-share-if-i-include-cc-by-sa-artwork-in-my-software)  
> 66. \[RFC\] 对CSDN 抄袭OI-wiki 文章的作者的指控· Issue \#6853 \- GitHub, [https\://github.com/OI-wiki/OI-wiki/issues/6853](https://github.com/OI-wiki/OI-wiki/issues/6853)  
> 67. Creative Commons for Educators and Librarians/Chapter 3, [https\://en.wikisource.org/wiki/Creative\_Commons\_for\_Educators\_and\_Librarians/Chapter\_3](https://en.wikisource.org/wiki/Creative_Commons_for_Educators_and_Librarians/Chapter_3)  
> 68. sata-license vs pyliftover \- compare differences and reviews? \- LibHunt, [https\://www\.libhunt.com/compare-sata-license-vs-pyliftover](https://www.libhunt.com/compare-sata-license-vs-pyliftover)  
> 69. GitHub \- zTrix/webpage2html: save/convert web pages to a, [https\://github.com/zTrix/webpage2html](https://github.com/zTrix/webpage2html)  
> 70. Messages \- Spdx-legal@lists.spdx.org, [https\://lists.spdx.org/g/Spdx-legal/messages?page=70\&after=1540148787342619145](https://lists.spdx.org/g/Spdx-legal/messages?page=70&after=1540148787342619145)  
> 71. GitHub \- AI-PM-Wiki/AIPM: AI 产品经理知识wiki / AI Product Manager, [https\://github.com/AI-PM-Wiki/AIPM](https://github.com/AI-PM-Wiki/AIPM)  
> 72. Introduction to Offline Algorithms · Codemao OI, [https\://ai-oj.codemao.cn/en/knowledge-pages/misc-offline](https://ai-oj.codemao.cn/en/knowledge-pages/misc-offline)  
> 73. OI-wiki/about \- GitHub, [https\://github.com/OI-wiki/about](https://github.com/OI-wiki/about)  
> 74. OI Wiki 全指南：面向OI/ICPC 竞赛的免费知识整合站点与学习路径原创, [https\://blog.csdn.net/gitblog\_00503/article/details/165122506](https://blog.csdn.net/gitblog_00503/article/details/165122506)  
> 75. Adding caption to images \- Page 2 \- Obsidian Forum, [https\://forum.obsidian.md/t/adding-caption-to-images/16431?page=2](https://forum.obsidian.md/t/adding-caption-to-images/16431?page=2)  
> 76. Gitingest, [https\://gitingest.com/zbezj/reader](https://gitingest.com/zbezj/reader)  
> 77. reader: 阅读3服务器版，桌面端 \- Gitee, [https\://gitee.com/OneMuYou/reader?skip\_mobile=true](https://gitee.com/OneMuYou/reader?skip_mobile=true)  
> 78. Releases · nexhub-app/NexHub \- GitHub, [https\://github.com/nexhub-app/Nexhub/releases](https://github.com/nexhub-app/Nexhub/releases)  
> 79. PaulTheSecond/knowledgebase-mcp: A high-precision ... \- GitHub, [https\://github.com/PaulTheSecond/knowledgebase-mcp](https://github.com/PaulTheSecond/knowledgebase-mcp)  
> 80. SQLite FTS5 Extension, [https\://sqlite.org/fts5.html](https://sqlite.org/fts5.html)  
> 81. wyrm-mcp/CHANGELOG.md at main \- GitHub, [https\://github.com/Ghosts-Protocol-Pvt-Ltd/wyrm-mcp/blob/main/CHANGELOG.md](https://github.com/Ghosts-Protocol-Pvt-Ltd/wyrm-mcp/blob/main/CHANGELOG.md)  
> 82. babarot/oksskolten: 🏔️ The AI-native RSS reader \- GitHub, [https\://github.com/babarot/oksskolten](https://github.com/babarot/oksskolten)  
> 83. Options in pulldown\_cmark \- Rust \- Docs.rs, [https\://docs.rs/pulldown-cmark/latest/pulldown\_cmark/struct.Options.html](https://docs.rs/pulldown-cmark/latest/pulldown_cmark/struct.Options.html)  
> 84. Event in pulldown\_cmark \- Rust \- Docs.rs, [https\://docs.rs/pulldown-cmark/latest/pulldown\_cmark/enum.Event.html](https://docs.rs/pulldown-cmark/latest/pulldown_cmark/enum.Event.html)  
> 85. blockquotes that are... not really blockquotes · Issue \#1068 ... \- GitHub, [https\://github.com/pulldown-cmark/pulldown-cmark/issues/1068](https://github.com/pulldown-cmark/pulldown-cmark/issues/1068)  
> 86. ntropy/docs/design/typst-engine.md at main \- GitHub, [https\://github.com/jakobwesthoff/ntropy/blob/main/docs/design/typst-engine.md](https://github.com/jakobwesthoff/ntropy/blob/main/docs/design/typst-engine.md)  
> 87. Add opt-in TeX math parsing for Markdown \- Feature requests \- Zola, [https\://zola.discourse.group/t/add-opt-in-tex-math-parsing-for-markdown/2964](https://zola.discourse.group/t/add-opt-in-tex-math-parsing-for-markdown/2964)  
> 88. cmarker – Typst Universe, [https\://typst.app/universe/package/cmarker/](https://typst.app/universe/package/cmarker/)  
> 89. cp-algorithms/CONTRIBUTING.md at main \- GitHub, [https\://github.com/cp-algorithms/cp-algorithms/blob/main/CONTRIBUTING.md](https://github.com/cp-algorithms/cp-algorithms/blob/main/CONTRIBUTING.md)  
> 90. SQLite FTS5 Tokenizers: \`unicode61\` and \`ascii\`, [https\://audrey.feldroy.com/articles/2025-01-13-SQLite-FTS5-Tokenizers-unicode61-and-ascii](https://audrey.feldroy.com/articles/2025-01-13-SQLite-FTS5-Tokenizers-unicode61-and-ascii)  
> 91. GitHub \- zealdocs/zeal: Offline documentation browser. Your, [https\://github.com/zealdocs/zeal](https://github.com/zealdocs/zeal)  
> 92. DevDocs API Documentation, [https\://devdocs.io/](https://devdocs.io/)  
> 93. fsqlite\_ext\_fts5 \- Rust \- Docs.rs, [https\://docs.rs/fsqlite-ext-fts5](https://docs.rs/fsqlite-ext-fts5)  
> 94. F.A.Q., [https\://en.oi-wiki.org/intro/faq/](https://en.oi-wiki.org/intro/faq/)  
> 95. Chunking your content for agent readability \| I'd Rather Be Writing, [https\://idratherbewriting.com/blog/chunking-content-for-mcp-ingestion-agent-readability](https://idratherbewriting.com/blog/chunking-content-for-mcp-ingestion-agent-readability)  
> 96. I built an MCP documentation server that runs fully offline, use it as a, [https\://www\.reddit.com/r/mcp/comments/1ugjhca/i\_built\_an\_mcp\_documentation\_server\_that\_runs/](https://www.reddit.com/r/mcp/comments/1ugjhca/i_built_an_mcp_documentation_server_that_runs/)  
> 97. Claude Chunks MCP Server: Tools, Setup & Config, [https\://mcp.so/servers/claude-chunks](https://mcp.so/servers/claude-chunks)  
> 98. A Practical Guide on How to Optimize Your Docs for Agents, [https\://promptless.ai/blog/technical/agent-docs/](https://promptless.ai/blog/technical/agent-docs/)  
> 99. Offline developer docs: Dash docsets via Zeal \- Jiby's toolbox, [https\://jiby.tech/post/offline-dev-docs-zeal-dash-docsets/](https://jiby.tech/post/offline-dev-docs-zeal-dash-docsets/)  
> 100. Zeal reviews. Is Zeal good? \- SaaSHub, [https\://www\.saashub.com/zeal](https://www.saashub.com/zeal)  
> 101. Dash, Zeal and DevDocs: a way to organize your API repository, [https\://www\.bbvaapimarket.com/en/api-world/dash-zeal-and-devdocs-way-organize-your-api-repository/](https://www.bbvaapimarket.com/en/api-world/dash-zeal-and-devdocs-way-organize-your-api-repository/)  
> 102. awesome-developer-essentials \- dailydotdev \- GitHub, [https\://github.com/dailydotdev/awesome-developer-essentials](https://github.com/dailydotdev/awesome-developer-essentials)  
> 103. homebrew-cask, [https\://formulae.brew.sh/cask/](https://formulae.brew.sh/cask/)  
> 104. auto-release.yml \- OI-Wiki-export \- GitHub, [https\://github.com/OI-wiki/OI-Wiki-export/blob/master/.github/workflows/auto-release.yml](https://github.com/OI-wiki/OI-Wiki-export/blob/master/.github/workflows/auto-release.yml)  
> 105. mcp-documentation-server \- PyPI, [https\://pypi.org/project/mcp-documentation-server/](https://pypi.org/project/mcp-documentation-server/)  
> 106. MCP Doc Server \- Felipe Min, [https\://www\.felipemin.dev/projects/mcp-doc-server](https://www.felipemin.dev/projects/mcp-doc-server)  
> 107. hexo+next搭建博客- 洛谷专栏, [https\://www\.luogu.com.cn/article/j7j5m2a3](https://www.luogu.com.cn/article/j7j5m2a3)  
> 108. 左偏树 \- OI Wiki, [https\://next.oi-wiki.org/ds/leftist-tree/](https://next.oi-wiki.org/ds/leftist-tree/)
