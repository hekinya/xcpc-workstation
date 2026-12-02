# **XCPC Workstation「信息」模块独立生态调研与架构决策报告**

针对 XCPC Workstation 在「零硬编码、零打扰、强沙箱、做减法」硬约束下规划「信息（Info）」模块的需求，本报告基于截至 2026 年底 XCPC 社区一线开源仓库与在线服务的实测分析，给出四项核心架构判断。第一，在资讯与导航生态中，**acmer.info** 与 **xcpc.link** 均采用 Git 托管静态 JSON 与自动化 Issue/PR 审核流，极适合作为官方纯声明式导航包的参照范式；而全栈动态社区 **algowiki.cn** 与强人工治理的赛前前瞻站 **xcpc-sight**，应严格止步于导航外链，避免与现有本地算法库重复建设或背负持续人工清洗债1。第二，中文算法圈原生 RSS 仅覆盖少数站点，但不应照搬 Legado「JSON 嵌任意 JS」的高危规则源模式；建议在原生订阅源与 QuickJS 沙箱插件之间增设一层**无图灵完备能力的「纯声明式选择器/JSON 映射」**，在免信任弹窗前提下覆盖低频刚需的官方公告页5。第三，Phase 2 统一榜单核心应原生支持 **RankLand（.srk.json v0.3.14）、XCPCIO 静态协议与 CLICS Contest API** 三套开放标准，并将 rank.iccpc.cn（CSGOJ）、QOJ、牛客及 Codeforces Gym 隔离在 QuickJS info\_source 插件层8；同时需注意 XCPCIO 缺乏正式字段文档，编码前必须直接审计其校验脚本与跨年份历史数据方言12。第四，现有两期切分在工程演进上合理，但在产品价值上存在「轻重倒挂」风险——真正能在桌面端相对网页工具形成显著结构性增量的核心场景，是 **Phase 2 的离线防剧透本地 VP \+ 多 oj\_source 自动同步 \+ training/logs.jsonl 复盘闭环**，而非 Phase 1 的资讯阅读器；建议将 Phase 1 主动收敛为 **Phase 1-Lite**，并以「1 个纯声明式启航包 \+ 1 个窄白名单 QuickJS 核心动态插件」完成冷启动。

## **一、XCPC 资讯、导航与知识类站点生态与数据源深挖**

### **1.1 三大核心参考站点深度拆解**

国内 XCPC 社区在信息聚合领域已自然分化出三种截然不同的产品形态与工程模式：以群组索引为核心的 acmer.info、以角色导向导航与赛程为核心的 xcpc.link，以及以全栈知识协作社区为核心的 algowiki.cn2。三者在底层数据组织、维护成本与社区投稿机制上的差异，直接决定了它们在 XCPC Workstation 中的合理复用方式。

| 维度 | acmer.info (acmerindex/acmer-info) | xcpc.link (coolarec/xcpc.link) | algowiki.cn (NullResot/AlgoWiki) |
| :---- | :---- | :---- | :---- |
| **核心定位与受众** | ACMer 群组索引站，兼收博客与比赛平台（约 104 Stars / 55–57 Forks，CC BY-NC-SA 4.0）1 | 面向选手、学生教练、出题人及退役选手的 XCPC 综合导航与赛程资讯站（19 Stars / 3 Forks）2 | 面向算法竞赛与知识协作的全栈社区平台（152 Stars，MIT 协议，343 Commits）4 |
| **实际栏目结构** | 赛站/区域赛交流群、技术博客、比赛平台等分页面索引14 | 四类角色资源导航、站内搜索、全站 7 日热门/最近访问榜、赛季日程/出题方/名额规则、竞赛新闻2 | 结构化 Wiki 知识库、竞赛专区、社区动态与评论、问答模块（默认关闭）、内容风控与审核台4 |
| **底层技术与数据格式** | Next.js \+ TS \+ Bun；数据集中在 data/\*.json（每页对应独立 JSON 文件）1 | Vue 3 \+ TS \+ EdgeOne 边缘函数/Blob；导航 home-galleries/\*.json、资讯 home-news.json、赛程 seasonSchedule.ts2 | Django \+ DRF \+ Vue 3 \+ MySQL/SQLite；数据存储于关系型数据库，主仓库未公开静态 JSON 或标准 Feed API4 |
| **更新频率与维护模式** | 保持周级/日级活跃提交，由 @qwedc001 等核心维护者配合 GitHub Actions 机器人自动更新近期群组1 | 保持日级/周级活跃迭代，个人核心作者维护，点击榜单通过匿名边缘 Blob 缓存 30 秒聚合2 | 需完整服务器与 Docker/Nginx 运维体系，配套手机验证、验证码及 AI/人工图片内容审核4 |
| **社区投稿工作流** | 双轨制：直接 PR 修改 data/xx.json；或提交带 data:group 标签的 Issue 模板自动生成 PR（邀请制群可隐去群号）1 | 高度自动化：Issue Form 提交网站并打标 data:site → Actions 校验并自动建 PR → Vercel 预览链接自动回写原 Issue2 | 站内注册用户通过 Web 表单提交 Wiki 修订建议或发布动态，经站内风控与审核台放行4 |
| **对 XCPC Workstation 的借鉴价值** | 静态 JSON Schema 与按赛季滚动的群组维护模式极佳，但 CC BY-NC-SA 协议与时效性群号不适合硬编码进 Core1 | home-galleries/\*.json 与 home-news.json 是极佳的声明式清单设计范本；其 Issue→PR→预览流可直接复用于官方导航包仓库2 | 与本地已有算法库高度重叠，且强依赖服务端审核与关系型数据库，仅适合作为导航外链条目4 |

从选手真实使用行为看，这三类站点解决的刚需与信息衰变周期存在显著错配。**acmer.info** 解决的是 XCPC 备赛中高度碎片化但不可替代的「找组织」刚需——每逢秋季区域赛，各承办高校常在独立 QQ 群发布热身赛变更、考场须知与交通通知（例如高校赛事通知直接要求参赛队加入指定 QQ 群接收赛务公告）22，且每届区域赛和专场（如 2026 CCPC 高职专场、第 51 届 ICPC 香港赛站）都会生成全新群号16。因此，**群组与单赛季赛站链接是衰变最快、最易失效的信息**，必须依赖高频社区协同与自动化脚本维系1。相对地，**xcpc.link** 解决的是「多工具切换」与「赛季全景查表」刚需：其按不同阶段选手分层的 OJ、榜单站、可视化工具、模板站和获奖查询入口生命周期更长、复访率更高；其引入的 EdgeOne 匿名点击统计（仅在 Blob 中保存 linkId 与时间戳，不记录用户 ID、IP 或 Cookie）进一步通过社区真实点击反哺排序，有效提升了高频入口的发现效率2。而 **algowiki.cn** 代表的是强交互知识协作社区，高度依赖服务端账号鉴权与反垃圾审核，在本地优先、禁外网 WebView 的桌面工作站中并无移植必要4。

### **1.2 XCPC 高频外部信息源稳定性与协议盘点**

除上述聚合导航站外，XCPC 选手在赛季与日常训练中真正关心的一手信息源高度分散在赛事官网、主流 OJ 公告区与算法知识库中。从现有公开接口与社区抓取路由的实况来看，这些站点在「标准 RSS 支持度」与「反爬友好度」上呈现出显著的两极分化。  
在最稳健的**原生标准 RSS/Atom 层**，仅少数站点提供开箱即用的规范源：**CP-Algorithms** 已于 2023 年 6 月上线针对新文章与文章更新的自动 RSS Feed7；**RankLand（rl.algoux.org）** 原生提供「榜单更新订阅：RSS」，非常适合作为 Phase 2 榜单归档更新的轻量通知源23。需要特别指出的是，**CCPC 官网（ccpc.io）** 虽然是全国赛及网络赛的核心公告来源（如 2026 CCPC 网络赛通知），且网上存在指向 https\://ccpc.io/?feed=rss2 的 WordPress 风格链接，但该路径实际返回的内容呈现为常规网页导航 HTML 而非经确认的标准 RSS XML24；因此接入 CCPC 官网前务必先做在线 XML 验证，工程上更稳妥的做法是将其归入静态 HTML 公告提取源。  
在**官方开放 JSON API 与规整静态 HTML 层**，**Codeforces** 提供了行业标杆级的公开 JSON API，除 user.friends 外均免鉴权，其中 recentActions、blogEntry.view 与 user.blogEntries 可稳定拉取高质量博客与题解动态26；鉴于 Codeforces 对直接抓取网页（尤其是 CF Gym）部署了较严的反脚本策略9，客户端必须坚持「API 优先、绝不爬网页」原则。而在静态页面侧，**AtCoder Announcements**（RSSHub 的 /atcoder/post/:language?/:keyword? 路由直接以 cheerio 解析静态 HTML，结构规整）27、**QOJ 首页公告栏**（以简洁 HTML 表格发布 Universal Cup 征题、评测环境更新与平台变更日志等高含金量通知）29、以及 **ICPC 亚洲东区官网（icpc.pku.edu.cn）** 的「通知公告」栏目与 PDF 附件通知30，均适合以声明式选择器或窄白名单 QuickJS 插件稳定拉取；**ICPC 全球官网（icpc.global）** 虽在其官方移动端 App 中提供 News Feed，但网页端缺乏公开标准 RSS，主要作为注册与赛站检索入口存在22。  
相对地，强反爬或高噪音社区源切忌内置为默认官方源。**洛谷（Luogu）** 虽有社区整理的非官方 API 文档及 RSSHub 路由（覆盖 /luogu/contest 与指定 forumId 讨论区）34，但平台具备 JS 动态渲染与高频自动访问反爬风控37，且站内内容高度偏重 OI 普及/提高阶段与单题题解（官方在专栏搜索中专门新增了「不搜索题解」选项以便筛选常规文章）39。同时，**RSSHub 公共实例（rsshub.app）** 长期面临路由失效与实例波动问题，开源阅读器前端（如 ReactFlux）甚至需要专门提供「批量替换 RSSHub Host」功能来应对实例不稳定42。至于 **OI Wiki**，其本质是 GitHub 驱动的静态知识库，更适合作为导航入口而非时间线动态流44。  


## **二、订阅源生态、开源阅读器范式与扩展机制对比**

### **2.1 主流开源阅读器范式提炼与中文算法圈 RSS 现实**

对比当前主流的五款开源或泛 RSS 阅读生态（NetNewsWire、Miniflux、FreshRSS、Folo 与 Legado），可以清晰看到现代信息聚合器在「架构哲学」与「非标准源适配」上的路线分化。**NetNewsWire**（MIT 协议，Apple 生态原生客户端）以零账号本地优先体验、极速键盘流、OPML 双向迁移以及应对摘要源的内置「阅读器模式」见长45。**Miniflux**（Apache 2.0，Go 静态单二进制自托管服务，亦提供每年 15 美元的官方托管版）是最契合 XCPC Workstation 安全隐私理念的参照：它自动剥离像素追踪器与 URL 追踪参数、提供媒体代理并禁止向源站转发 Referer、零遥测，且支持针对摘要源抓取原文正文45。**FreshRSS**（AGPL-3，PHP 自托管）则内置了将无 RSS 网站通过网页抓取转为订阅源的能力，并开放 Google Reader 与 Fever API 供外部客户端消费45。**Folo**（原 Follow，Natural Selection Labs 推出的商业化 AI RSS 阅读器，订阅档位涵盖每月 4.99 美元至 99.99 美元）主打依托 RSSHub 生态将小红书、B 站、X、洛谷等平台统一收口进信息流，并提供 AI 摘要与「从时间线隐藏」以缓解信息过载50。此外，新一代自托管聚合实践（如 Oksskolten 与 ReactFlux）进一步提炼出成熟的三层增量抓取与容错标准：**HTTP 304 条件请求（ETag / Last-Modified）→ SHA-256 内容哈希比对 → 全量 XML 解析**，辅以指数退避、死源自动禁用与多策略去重42。  
关于标准订阅源（RSS 2.0 / Atom 1.0 / JSON Feed 1.1 \+ OPML 2.0）在中文技术与算法圈的**实际覆盖率**，现有公开资料中并无针对该细分群体的独立量化统计调研；但结合第一节对核心 XCPC 站点的逐一核验与平台趋势（例如 Reddit 亦于 2026 年 11 月关闭了 RSS Feed46），可明确观察到「个人静态博客覆盖度高、核心赛事与 OJ 平台覆盖度低」的结构性断层。Rust Core 在构建标准解析与阅读器引擎时，需要重点规避以下五类订阅源常见工程坑：

> 1. **只吐摘要（Summary-Only Feeds）**：大量中文博客与资讯源仅输出标题或简短摘要42。参照 Miniflux 与 NetNewsWire 的设计，Core 宜提供「用户显式点击后按需拉取原文并本地 Readability 清洗」的交互，而非后台静默全量爬取，兼顾阅读体验与源站友好度47。  
> 2. **缺失或漂移的 guid**：部分静态博客或自建源缺乏稳定 \<guid\>，易导致重复条目入库。应参照 Miniflux 与 ReactFlux 的实践，建立「guid → 规范化 link（剥离追踪参数）→ 标题/内容哈希」的三级兜底去重键42。  
> 3. **防盗链与追踪像素**：外部图片常伴随 Referer 防盗链或追踪像素泄露风险48。XCPC Workstation 既定的「阅读器不自动拉取远程图片，降级为外链占位块」硬约束天然规避了此类风险；在抓取 Feed 本身时，亦应参照 Miniflux 剥离追踪参数且不发送 Referer48。  
> 4. **相对路径链接与图片**：虽然公开资料中未见针对中文算法圈 Feed 相对路径报错率的专门统计，但这是通用 RSS 解析器的经典故障点。HTML 清洗器在转为 Markdown 前，必须以条目 \<link\> 或频道 \<link\> 为 Base URL 完成相对路径绝对化解析，再执行严格的 http/https 协议白名单校验。  
> 5. **非 UTF-8 编码与畸形 XML**：同样缺乏专门量化统计，但老旧国内高校站与早期博客常存在 GBK/GB18030 编码声明不一致或未转义特殊字符问题。Rust 解析层应前置编码探测与宽容 XML 解析，确保单条畸形字符不会拖垮整个订阅源刷新。

### **2.2 Legado JSON 规则源 vs QuickJS 沙箱插件：安全、门槛与折中方案**

在中文开源阅读生态中，**Legado（开源阅读）**（社区博客统计其 GitHub 星标曾达 3.6 万至 4.5 万余54）凭借「可分享 JSON 书源/订阅源」展现了极强的社区分发效率。其核心架构是将内容提取与 UI 渲染解耦，通过 bookSourceUrl、ruleSearch、ruleContent 等 JSON 字段组合 CSS 选择器、正则与内嵌 JS，实现「一次编写、一键导入」的低门槛复用56。然而，深入审视 Legado 生态的真实运转代价，会发现该模式与 XCPC Workstation 的安全架构底线存在本质冲突：

| 对比维度 | Legado JSON 规则源（含内嵌 JS） | XCPC Workstation QuickJS info\_source | 推荐折中层：纯声明式抓取描述符（TOML/JSON） |
| :---- | :---- | :---- | :---- |
| **创作者编写与分享门槛** | 极低：无需构建工具，单份 JSON 粘贴或链接导入即可分享56 | 中等：需编写标准 JS 模块、声明权限清单并通过插件仓库或目录分发 | 低：单文件 TOML/JSON，仅需填写 HTTPS URL 与 CSS/JSONPath 映射，无需写 JS |
| **运行安全与沙箱边界** | **高风险**：规则内嵌 JS 常直接调用宿主 java.\* 方法甚至无头 java.webView 取数，用户长期面临「如何安全导入可信源」的信任难题5 | **高安全**：QuickJS 强沙箱隔离，仅暴露 host.http.fetch/host.html.select/host.kv，强制 \[permissions\].domains 域名白名单与 pending\_trust 信任门 | **最高安全（免信任弹窗）**：非图灵完备、零代码执行，仅允许宿主 Rust 引擎向声明的 HTTPS 单域发起只读 GET 并做受限字段提取 |
| **跨端兼容与维护成本** | **高隐性维护债**：一旦依赖宿主特有 JS（如 java.\*、Cookie/Cache 技巧），在 Web 端或鸿蒙移植版中极易报错5；排查失效源成为用户核心日常痛点61 | 可控：依托标准化 host.\* 契约跨平台一致运行，但源站反爬升级时需维护者发版更新插件 | 极低：适合结构稳定的官方公告页或静态 JSON 清单（如 home-news.json），字段微调只需改一行配置 |
| **适用能力上限与合规性** | 可借助无头 WebView 绕过动态渲染，但过度抓取亦易放大合规与版权争议（据技术博客报道其生态曾引发开发者法律风波）6 | 可处理分页、签名与多接口拼装（如 Codeforces API、非标准外榜适配） | 仅适用于单请求静态 HTML 列表或公开 JSON 数组，无法处理动态 JS 渲染与多步鉴权 |

由此可得出明确架构判断：**不应引入 Legado 式的「JSON 内嵌任意 JS」机制**，以免击穿「纯声明式包免信任弹窗、脚本插件过 pending\_trust」的安全边界并背负跨平台兼容债。但**极有必要在原生 RSS 与 QuickJS 插件之间增设一个「极简声明式提取层（Tier-2）」**。原因在于，XCPC 圈大量高价值官方源（如 icpc.pku.edu.cn 通知页、ccpc.io 公告页、qoj.ac 首页公告表、xcpc.link 的 home-news.json）本质上仅需「一次 HTTPS GET \+ 极简 CSS 选择器或 JSON 路径映射」。通过定义非图灵完备的 TOML/JSON 描述符（限制仅支持单次 https 只读请求、mode \= "html" \| "json" 以及受限字段路径提取，禁止任意脚本与复杂正则回溯），社区创作者无需学习 JS SDK 即可贡献**免信任弹窗、绝对安全**的新源，而 QuickJS 沙箱则专注承接真正需要编程逻辑的 API 聚合与复杂外榜适配。

## **三、看榜与 VP 生态协议深挖及接入边界**

### **3.1 XCPCIO、RankLand（.srk.json）与 CLICS 协议细节及方言差异**

Phase 2 的长期生命力取决于 Rust Core 能否以一套统一的内部领域模型，无损承接国内外最核心的开放榜单协议。对比 board.xcpcio.com、RankLand（.srk.json）与 DOMjudge（CLICS Contest API），三者在「规范完备度」与「时间轴颗粒度」上高度互补。  
**board.xcpcio.com（XCPCIO）静态 JSON 协议与方言风险**是国内历史覆盖面最广的榜单体系之一，仅 2024 年便为超过 45 场赛事提供公开外榜，其数据仓库 xcpcio/board-data 至今仍在持续发布版本（如 v2026.09.19.2226）13。该协议由全局索引 https\://board.xcpcio.com/data/index/contest\_list.json（通过仓库内 python/gen\_contest\_list.py 生成）与单场三件套 config.json、team.json、run.json 构成，配套 format\_data.py 与 validate\_data.py 保障数据格式一致性13。需要向研发团队重点提示的是：**XCPCIO 缺乏官方公开的详细字段 Schema 文档**——社区自托管者在官方 Issue（xcpcio/xcpcio\#468）中明确反映，部署与编写 config.json 必须直接阅读源码摸索12；本次调研也未能直接获取到 board-data 不同年份全量原始 JSON 文件，因此各年份在时间戳单位（秒/毫秒）、打星/女队 group 键名及奖牌比例具体写法上的全部细粒度枚举值，**尚无法仅凭外部资料穷举**。已证实的历史方言与坑点包括：赛场内网榜常将 Wrong Answer、Time Limit Exceeded 等细粒度判定统一折叠为 Rejected，而公开外榜则可能保留明细状态65；历史提交记录存在同时间戳多提交边界（如 PR \#92 fix: same timestamp runs）13；主仓库曾多次修复解封时间字段类型差异（Fix: thaw time of python types）67，下游聚合项目（如 ChaceQC/Ranking-Aggregation）也专门打过针对 XCPCIO 封榜状态的兼容补丁68；奖牌分割线与 Group Filter 则用于区分金银铜铁及不同队伍分组67。因此，工程落地前必须将**直接审计 xcpcio/board-data/python/validate\_data.py 与 2020–2026 跨年份真实样例**作为前置门槛，并在 Rust 解析层采用宽松容错反序列化（启发式时间戳归一化、状态多别名映射、serde(untagged) 兼容多形态奖牌与封榜字段）。XCPCIO 的核心优势在于 run.json 保存了逐条提交记录，天然支持精确的「时光倒流」与封榜重演65。  
**RankLand / .srk.json（Standard Ranklist JSON）** 则是目前中文算竞圈工程规范化程度最高的标准格式，截至 2026 年 10 月已更新至 **v0.3.14**（规范、类型定义、渲染组件与工具库均为 MIT 协议）8。它提供完整的 specs/ 规范、TypeScript 类型、schema.json 官方 JSON Schema，以及基于共享契约样例（contract-fixtures.json）跨 JS/Python/Go 三语言行为对齐的 standard-ranklist-utils 与 CLI（支持校验、语义诊断、srk-patch 打补丁及转换至 Excel/VJudge/CF Gym Ghost）8。其顶层结构清晰：type、version、contest（含 title、startAt、duration: \[5, "h"\]）、problems、series（定义排名列与如 \[1, 1, 1\] 的奖牌分段）、rows（各行 statuses 数组长度严格与 problems 等长，未提交为 null）、markers 与 sorter，且允许对象内出现未知扩展字段以保持向前兼容76。在归档可用性上，algoux/srk-collection 保持高频更新（近期达小时级）73，下游工具（如 xcpc-sight 与 ccpc-neo-vp-worker）均直连公开 CDN https\://cdn.algoux.cn/rankland/file/{file ID}/{contest ID}.srk.json 与 https\://cdn.algoux.cn/srk-storage（及 rl.algoux.org / rl.algoux.cn 站点）76。需特别留意两项约束：第一，srk-collection 数据仓库采用 **AGPL-3.0 协议**73，因此严禁将其数据打包进软件本体，而应通过官方索引插件按需在线拉取公开 CDN 文件；第二，SRK 的主体 rows\[\].statuses 记录的是每队每题的终榜摘要态（尽管 srk-patch 目标中也定义了 solution）75，因此在本地 VP 回放中能高度还原 AC 节奏与奖牌线，但在还原赛中未通过题目的逐次错误提交抖动上，其细腻度不及保留全量 run.json 的 XCPCIO 与 CLICS。  
**DOMjudge / CLICS Contest API** 是 ICPC 全球官方赛事系统联盟标准，原生被 DOMjudge（/api/v4）、Kattis、PC² 与 ICPC Tools CDS 实现10。该协议通过全 HTTPS REST JSON 提供 /contests/{id}、problems、groups、organizations、teams、submissions、judgements、runs、scoreboard、awards 以及 NDJSON 增量 /event-feed，并兼容读取本地 CLICS Contest Package 目录10。公开赛场通常开放只读访问且无网页反爬机制（受限赛场则遵循标准 HTTPS 鉴权与 access 端点权限控制）10，非常适合作为 Rust Core 原生支持的第三套开放协议，以同时覆盖高校校赛、海外赛事及标准化离线归档包。

### **3.2 vp.xcpc.link 交互拆解与其余主流外榜接入评估**

作为近期社区代表性的在线 VP 工具，**vp.xcpc.link**（其后端开源仓库为 Cloudflare Workers 项目 pwkazn/ccpc-neo-vp-worker）直接消费 RankLand 的 .srk.json（v0.3.13+）数据，精准覆盖了当前选手的几项高频 VP 配置需求81。已验证的核心交互包括：逐列级联选择历史比赛、支持切换**三种赛制规则（「跟随原比赛」「ICPC / 传统 CCPC」「CCPC 2026」）**、支持切换 **RankLand 与 DOMjudge 两套榜单样式**、支持自定义**回放倍速**，并针对任意比赛提供**可选 1 小时封榜模式（usesFreeze）**——开启后在最后 1 小时保持题号可见，并将未出结果提交渲染为经典封榜态81。需要说明的是，受限于纯前端交互形态，非交互静态资料未能涵盖其赛中滚榜动画与自定义队伍/罚时弹窗的完整操作细节84。但从产品边界来看，任何纯网页 VP 工具都存在难以跨越的结构性短板：既无法安全直连选手在多个 OJ 的已有账号实现三人提交自动合并，也无法离线缓存并将赛后复盘直接沉淀至本地长期训练日志（training/logs.jsonl）。这正是 XCPC Workstation Phase 2 能够建立绝对优势的发力点。  
对于其余四大常见外榜平台，协议开放度与反爬现状决定了它们**均不适合进入 Rust Core 原生协议，应统一归口为 QuickJS info\_source 插件适配**。**rank.iccpc.cn（CSGOJ / CSGrandeur 外榜）** 托管了 2026 赛季大量 CCPC 国赛与省赛外榜（首页收录 53 场，含国赛 30 场、国邀 6 场、省赛 17 场；按赛制分正式赛 28 场、热身赛 25 场，覆盖荆州、乐山、女生专场、高职专场等），提供队伍/学校双榜、/roll 滚榜、/live 导播多机位 HUD 与 /screen/stats 统计页11。虽然底层系统 CSGOJ / CCPCOJ-2 开源92，但 rank.iccpc.cn 采用 UUID 路径且未发布稳定公开 JSON API 规范；好在赛后数据通常会被迅速归档至 RankLand .srk.json（注明 CSGOJ 贡献）23，因此历史看榜与 VP 复用原生 SRK 即可，仅直播直连走插件。**Codeforces / CF Gym** 虽有免鉴权的 contest.standings（含 showUnofficial 参数）与 contest.status 官方 JSON API26，但数据结构属平台私有且网页端存在反爬限制9，宜走插件或复用现有 oj\_source 适配层。**QOJ（qoj.ac，4.5.50 版，基于 UOJ）** 的榜单常以页面内嵌 QOJ::Scoreboard 或跳转第三方 External Standings 形式存在（社区前端 Qomjudge-Frontend-QOJ 需专门处理外榜跟随与上游一血标记）94，无统一公开 JSON 规范，适合插件适配。**牛客（ac.nowcoder.com）** 的多校与省赛榜单接口为私有格式且存在反爬策略9，属于典型易变数据源，必须隔离在可独立热更的插件层。  


### **3.3 xcpc-sight 定位评估：为何应止步于「导航入口」**

**junjiecharles.github.io/xcpc-sight**（JunjieCharles/xcpc-sight）在 2025–2027 两个赛季中迅速填补了中文 XCPC 圈在「赛前情报告知」与「出线名额推演」上的需求空白3。该项目基于 Python 3.11 离线脚本拉取 RankLand、牛客、HDU、XCPC Rating、XCPC Elo 与 CPC Finder 数据，输出零 npm 构建依赖的静态 JSON 与前端 ES Modules 页面3。它精准满足了三类强赛季策略场景：一是**区域赛赛前前瞻**（对成都 328 队、长春 336 队、沈阳 415 队、厦门 326 队、乐山 348 队生成赛前静态快照，整合四维战力、NOI/IOI 标记与两季奖牌，并采用归一化 LSE 公式  聚合队伍战力）3；二是**赛后预测复盘**（下载经 SHA-256 校验的首场 SRK 验证五项赛前指标的金银铜同档命中率）3；三是**赛季中后期 WF / ECF / CCPCF 名额盘点**（按同校重叠成员去重，以绿/黄/橙颜色标注待定队伍占位压力，追踪 16 个 WF 名额与 100+20 个 CCPCF 学校名额，并在页面显著注明「民间数据，仅供参考，不代表官方结果」）3。  
然而，从软件工程与维护成本审视，**XCPC Workstation 现阶段不应自研或内置 xcpc-sight 同类功能，将其保留在 Phase 1「导航」精选入口最为合理**。首先，该站点的真正壁垒并非前端展示，而是繁重的非标人工数据治理——包括逐站解析仅以 PDF 手册公布的参赛名单（如沈阳站）、持续维护 config/school-aliases.json 处理高校更名别名、配置 HDU 登录态会话、手工映射官方取消成绩队伍，以及跟进每赛季微调的出线去重口径3。这类强人工清洗管道与本地桌面软件「低维护债」定位背道而驰。其次，前瞻与名额盘点高度集中在每年 10–11 月的区域赛脉冲窗口，在其余 9–10 个月的日常刷题与加训中打开频次极低。最后，原站本身已是零登录、宽屏适配的静态网页，且支持精确到单赛站的 URL 深链（如 ?series=2026-2027\&view=preview\&previewContest=icpc-2026-shenyang）3。若未来（Phase 3+）确有社区诉求，由于该站暴露了规范的静态索引 static/data/index.json 与复盘 JSON3，届时仅需由社区编写轻量只读插件做卡片摘要即可，无需任何本地重算。

## **四、XCPC 选手真实需求优先级验证与分期路线修正**

### **4.1 五大子场景的「频次 × 替代成本 × 桌面端增量」评估**

鉴于目前缺乏针对 XCPC 选手各类工具使用频次的独立量化抽样调研，以下优先级验证基于各参考站点与工具的更新模式、功能替代成本以及本地桌面端与网页端的结构性差异进行定性推演。在「做减法」硬约束下，决定一个功能是否值得投入 Rust Core 研发预算的核心标尺，是它能否在本地桌面端产生**显著超越浏览器标签页的不可替代体验**：

| 子场景 | 备赛真实使用频次 | 网页端现有替代方案 | 桌面端相对网页端的核心增量 | 研发与长期维护成本 | 真实优先级结论 |
| :---- | :---- | :---- | :---- | :---- | :---- |
| **本地 VP 模拟赛** | **高**（活跃队常规高频 5h 模拟训练） | vp.xcpc.link / CF Gym Virtual / VJudge Replay | **极高（核心护城河）**：完全离线防剧透；绑定 1–3 个已有 oj\_source 账号自动合并三人提交；支持 CCPC 2026/传统规则与可选封榜；**一键复盘并沉淀进本地 training/logs.jsonl** | 中高（核心状态机集中在 Rust，三大开放协议稳定） | **P0（产品杀手锏，应尽早抵达）** |
| **统一离线看榜** | **中高**（赛季周末看榜 \+ 平时选 VP 题集查过题率） | board.xcpcio.com、rl.algoux.org、rank.iccpc.cn 分散多站 | **中高**：多源统一展示、离线秒搜学校与队伍、与本地 VP 引擎共享同一套数据模型（一次建设两处受益） | 中（原生支持 SRK/XCPCIO/CLICS） | **P1（与本地 VP 同构，顺水推舟）** |
| **本地极速导航** | **中**（新手与新赛季高频，老手查工具/群组中频） | 浏览器书签、xcpc.link、acmer.info | **中等（性价比极高）**：零构建声明式清单、本地高频置顶与键盘秒搜、作为不重造轮子站点（xcpc-sight/OI Wiki/报名站）的统一出口 | **极低**（纯 TOML/JSON 渲染，无复杂状态） | **P1（低成本高感知，极佳冷启动载体）** |
| **纯净资讯流** | **低至中**（XCPC 非高频新闻赛道，核心公告周级/月级更新） | Miniflux、NetNewsWire、Folo、各 OJ 首页 | **偏低**：专注零打扰、离线缓存 \+ 原生数学公式/代码块渲染 \+ 屏蔽追踪图；但不应与专业 RSS 阅读器拼功能广度 | **易失控**（若深挖全网抓取与阅读器体验，成本陡增） | **P2（必须克制做减法，守住轻量化底线）** |
| **赛前前瞻与名额盘点** | **极低**（高度集中在 10–11 月区域赛脉冲期） | junjiecharles.github.io/xcpc-sight | **极低**：网页端已足够好用，本地无法替代高人工成本的 PDF 名单与学校别名治理 | **极高**（持续人工数据清洗） | **P3（仅保留导航入口，不重做）** |



### **4.2 Phase 1 / Phase 2 切分审计与首批官方冷启动插件方案**

从纯工程演进视角看，先推进 Phase 1（动态 \| 导航） 再推进 Phase 2（榜单 \+ 本地 VP） 是稳健合理的：Phase 1 能够以较低的领域模型复杂度，率先打通「信息」新槽位、SQLite 缓存层、纯声明式包加载、QuickJS info\_source 协议、域名白名单与 pending\_trust 信任门，以及「零未读红点」静默交互范式。但从产品投入产出比看，原规划存在明显风险——**容易在 Phase 1 将资讯阅读器做得过重**（例如纠结复杂全文抽取、多级同步或强反爬站点适配），从而拖慢团队抵达真正具备桌面端壁垒的 Phase 2 的进度。  
因此，建议将 Phase 1 明确收口为 **Phase 1-Lite**，严守轻量化边界：原生仅实现标准 RSS 2.0 / Atom 1.0 / JSON Feed 1.1 \+ OPML 2.0 导入导出、HTTP ETag/Last-Modified 与哈希增量抓取、三级去重键、安全 HTML→Markdown 阅读器（外链占位图 \+ 数学公式/代码块）以及 Tier-2 极简声明式提取器；不做后台高频轮询、不做云同步、不加红点提示、不主动适配强反爬社区。通过压缩 Phase 1 周期，团队即可快速进入 **Phase 2a（SRK v0.3.14 \+ XCPCIO \+ CLICS 离线看榜与手动记分防剧透 VP）** 与 **Phase 2b（1–3 个 oj\_source 账号自动合并提交 \+ 赛后一键同步 training/logs.jsonl）**。  
在主程序「零硬编码第三方内容」约束下，解决新用户空白冷启动无需堆砌大量默认插件。首批只需聚焦 **2 个 Phase 1 官方插件**，并在 Phase 2 配套 **1 个衔接索引插件**，即可同时兼顾零弹窗开箱体验、高信噪比与极低维护债：

> 1. **首批官方插件 \#1（Phase 1，纯声明式包，免信任弹窗）：official-xcpc-starter-pack（XCPC 精选导航与标准源启航包）**。以纯 TOML/JSON 形态提供，不含 JS 代码，安装或内置启用时完全免信任弹窗，并支持通过官方插件仓库热更消除死链。内容上参照 xcpc.link 的角色场景分类法2，预置 30–50 个高稳定度核心导航入口（主流 OJ、board.xcpcio.com、rl.algoux.org、rank.iccpc.cn、acmer.info、xcpc.link、xcpc-sight、OI Wiki、CP-Algorithms、ICPC/CCPC 官网及常用可视化/模板工具），同时附带标准原生 RSS 与 Tier-2 声明式官方公告源（CP-Algorithms RSS7、RankLand 更新 RSS23、CCPC 官网公告24、xcpc.link 的 home-news.json2），让用户首次打开即拥有可用工作台。  
> 2. **首批官方插件 \#2（Phase 1，QuickJS 沙箱插件）：official-xcpc-core-feeds（核心算法平台官方动态源）**。采用官方签名 QuickJS info\_source 插件形态，声明极窄域名白名单 \[permissions\].domains \= \["codeforces.com", "atcoder.jp", "qoj.ac", "icpc.pku.edu.cn"\]，按需启用。专注 4 个接口规整、信噪比最高的硬核源——Codeforces recentActions API（支持按最小评分过滤噪音）26、AtCoder 官方 Announcements28、QOJ 首页赛事与评测公告29、以及 ICPC 亚洲东区官网通知公告30，在 v1 主动排除洛谷与牛客讨论区以避免反爬失效与高噪音干扰9。  
> 3. **Phase 2 衔接官方插件：official-rankland-xcpcio-index（开放榜单目录索引插件）**。延续「Core 不写死第三方 CDN 域名」原则——Rust Core 原生内置 .srk.json、XCPCIO 与 CLICS 的解析与 VP 引擎，而具体向 cdn.algoux.cn 获取 RankLand 赛事目录或向 board.xcpcio.com/data/index/contest\_list.json 拉取榜单列表的发现逻辑66，交由该官方索引插件提供。即便未来社区镜像域名迁移或新增国内节点，仅需推送轻量插件更新即可无缝恢复全部看榜与离线 VP 能力，主程序无需重新发版。

#### **Works cited**

> 1. GitHub \- acmerindex/acmer-info, [https\://github.com/acmerindex/acmer-info](https://github.com/acmerindex/acmer-info)  
> 2. coolarec/xcpc.link: 面向算法竞赛选手、学生教练和出题人的 ... \- GitHub, [https\://github.com/coolarec/xcpc.link](https://github.com/coolarec/xcpc.link)  
> 3. JunjieCharles/xcpc-sight \- GitHub, [https\://github.com/JunjieCharles/xcpc-sight](https://github.com/JunjieCharles/xcpc-sight)  
> 4. AlgoWiki \- NullResot \- GitHub, [https\://github.com/NullResot/AlgoWiki](https://github.com/NullResot/AlgoWiki)  
> 5. Gitingest, [https\://gitingest.com/zbezj/reader](https://gitingest.com/zbezj/reader)  
> 6. Releases · nexhub-app/NexHub \- GitHub, [https\://github.com/nexhub-app/Nexhub/releases](https://github.com/nexhub-app/Nexhub/releases)  
> 7. Algorithms for Competitive Programming: Main Page, [https\://cp-algorithms.com/](https://cp-algorithms.com/)  
> 8. algoux/standard-ranklist: A general ICPC/OI ranklist format \- GitHub, [https\://github.com/algoux/standard-ranklist](https://github.com/algoux/standard-ranklist)  
> 9. Algorithm Training Tool（算法训练） \- Visual Studio Marketplace, [https\://marketplace.visualstudio.com/items?itemName=waityyy.algorithm-training-tool](https://marketplace.visualstudio.com/items?itemName=waityyy.algorithm-training-tool)  
> 10. Contest API \- CCS Specifications, [https\://ccs-specs.icpc.io/draft/contest\_api](https://ccs-specs.icpc.io/draft/contest_api)  
> 11. CCPC 外榜, [https\://rank.iccpc.cn/](https://rank.iccpc.cn/)  
> 12. Doc: 想问问官方有没有添加xcpcio board 更详细的部署文档的打算\#468, [https\://github.com/xcpcio/xcpcio/issues/468](https://github.com/xcpcio/xcpcio/issues/468)  
> 13. xcpcio/board-data: The ICPC Series Competition Leaderboard Data, [https\://github.com/xcpcio/board-data](https://github.com/xcpcio/board-data)  
> 14. 欢迎访问ACMer.info, [https\://acmer.info/](https://acmer.info/)  
> 15. ComputerScienceHouse/constitution — GitHub trending stats, [https\://trendshift.io/repositories/180381](https://trendshift.io/repositories/180381)  
> 16. Activity · acmerindex/acmer-info \- GitHub, [https\://github.com/acmerindex/acmer-info/activity?ref=master](https://github.com/acmerindex/acmer-info/activity?ref=master)  
> 17. acmerindex \- GitHub, [https\://github.com/acmerindex](https://github.com/acmerindex)  
> 18. 2026ICPC深圳邀请赛· Issue \#260 · acmerindex/acmer-info \- GitHub, [https\://github.com/acmerindex/acmer-info/issues/260](https://github.com/acmerindex/acmer-info/issues/260)  
> 19. ccpc · GitHub Topics, [https\://github.com/topics/ccpc](https://github.com/topics/ccpc)  
> 20. AlgoWiki/docs/发布与更新操作手册.md at main \- GitHub, [https\://github.com/NullResot/AlgoWiki/blob/main/docs/%E5%8F%91%E5%B8%83%E4%B8%8E%E6%9B%B4%E6%96%B0%E6%93%8D%E4%BD%9C%E6%89%8B%E5%86%8C.md](https://github.com/NullResot/AlgoWiki/blob/main/docs/%E5%8F%91%E5%B8%83%E4%B8%8E%E6%9B%B4%E6%96%B0%E6%93%8D%E4%BD%9C%E6%89%8B%E5%86%8C.md)  
> 21. XCPC一战成硕（考研大本营） · Issue \#346 · acmerindex/acmer-info, [https\://github.com/acmerindex/acmer-info/issues/346](https://github.com/acmerindex/acmer-info/issues/346)  
> 22. 赛事报名\| 2026年ICPC国际大学生程序设计竞赛全国邀请赛（深圳, [https\://sds.cuhk.edu.cn/event/2358](https://sds.cuhk.edu.cn/event/2358)  
> 23. 第10 届CCPC 中国大学生程序设计竞赛济南站- 榜单合集\| RankLand, [https\://rl.algoux.org/collection/official?rankId=ccpc2024jinan](https://rl.algoux.org/collection/official?rankId=ccpc2024jinan)  
> 24. 中国大学生程序设计竞赛(CCPC)-官网, [https\://ccpc.io/](https://ccpc.io/)  
> 25. 中国大学生程序设计竞赛(CCPC)-官网, [https\://ccpc.io/?feed=rss2](https://ccpc.io/?feed=rss2)  
> 26. kerolloz/codeforces-api-ts \- GitHub, [https\://github.com/kerolloz/codeforces-api-ts](https://github.com/kerolloz/codeforces-api-ts)  
> 27. RSSHub/lib/routes/atcoder/post.ts at master \- GitHub, [https\://github.com/DIYgod/RSSHub/blob/master/lib/routes/atcoder/post.ts](https://github.com/DIYgod/RSSHub/blob/master/lib/routes/atcoder/post.ts)  
> 28. programming \| RSSHub, [https\://rsshub.netlify.app/routes/programming](https://rsshub.netlify.app/routes/programming)  
> 29. QOJ \- QOJ.ac, [https\://qoj.ac/](https://qoj.ac/)  
> 30. 2026 年ACM-ICPC 国际大学生程序设计竞赛 \- 赛氪, [https\://www\.saikr.com/vse/58124](https://www.saikr.com/vse/58124)  
> 31. “华为杯”第51届ICPC 国际大学生程序设计竞赛, [https\://icpc.pku.edu.cn/docs/2026-09/8bb3449cf16246568dbccbaa631cc242.pdf](https://icpc.pku.edu.cn/docs/2026-09/8bb3449cf16246568dbccbaa631cc242.pdf)  
> 32. ICPC \- App Store, [https\://apps.apple.com/dk/app/icpc/id6502598258?platform=vision](https://apps.apple.com/dk/app/icpc/id6502598258?platform=vision)  
> 33. The 2025 ICPC China Beijing Provincial Programming Contest, [https\://icpc.global/regionals/finder/ChinaBeijingProvincial-2026](https://icpc.global/regionals/finder/ChinaBeijingProvincial-2026)  
> 34. rsshub.json \- GitHub Gist, [https\://gist.github.com/maguowei/62805c651df9c21c3b6366c734982a55](https://gist.github.com/maguowei/62805c651df9c21c3b6366c734982a55)  
> 35. 洛谷API 文档\| luogu-api-docs, [https\://0f-0b.github.io/luogu-api-docs/](https://0f-0b.github.io/luogu-api-docs/)  
> 36. 编程, [https\://rsshub-doc.pages.dev/programming](https://rsshub-doc.pages.dev/programming)  
> 37. 简单上手python爬虫- 洛谷专栏, [https\://www\.luogu.com.cn/article/wubltxkl](https://www.luogu.com.cn/article/wubltxkl)  
> 38. 洛谷自动打卡机C++代码实现, [https\://www\.luogu.com/article/6pyqoooi](https://www.luogu.com/article/6pyqoooi)  
> 39. 洛谷更新日志, [https\://help.luogu.com.cn/release-note](https://help.luogu.com.cn/release-note)  
> 40. CSP-J 2026 按位与luogu-P17829 \- 题解- CSP-J · GESP五级/六级, [https\://www\.coderli.com/csp-j-2026-p17829/](https://www.coderli.com/csp-j-2026-p17829/)  
> 41. 资源导航 \- 孔乙己大叔, [https\://www\.rebootvip.com/nav/](https://www.rebootvip.com/nav/)  
> 42. Third-Party Applications \- Miniflux, [https\://miniflux.app/docs/apps.html](https://miniflux.app/docs/apps.html)  
> 43. rsshub-analytics.json \- GitHub, [https\://github.com/RSSNext/rsshub-docs/blob/main/rsshub-analytics.json](https://github.com/RSSNext/rsshub-docs/blob/main/rsshub-analytics.json)  
> 44. F.A.Q., [https\://en.oi-wiki.org/intro/faq/](https://en.oi-wiki.org/intro/faq/)  
> 45. 10 Best RSS Reader Apps in 2026 (Tested) \| Flozic, [https\://www\.flozic.ai/blog/best-rss-reader-apps](https://www.flozic.ai/blog/best-rss-reader-apps)  
> 46. Feedly alternatives: 8 free, open-source and paid readers \- Feeder, [https\://feeder.co/knowledge-base/rss-basics/feedly-alternatives/](https://feeder.co/knowledge-base/rss-basics/feedly-alternatives/)  
> 47. RSS上手教程：聚合自己的信息收集渠道，RSSHub、FreshRSS, [https\://blog.zhheo.com/p/9158a43c.html](https://blog.zhheo.com/p/9158a43c.html)  
> 48. Miniflux \- Minimalist and Opinionated Feed Reader, [https\://miniflux.app/](https://miniflux.app/)  
> 49. 逃离算法推荐，自托管RSS阅读器Miniflux部署与实践 \- 社区, [https\://bbs.csdn.net/weixin\_29574585/article/details/100345272](https://bbs.csdn.net/weixin_29574585/article/details/100345272)  
> 50. Folo \- AI RSS Reader \- App Store \- Apple, [https\://apps.apple.com/us/app/folo-ai-rss-reader/id6739802604](https://apps.apple.com/us/app/folo-ai-rss-reader/id6739802604)  
> 51. Folo 是你的AI RSS Reader, [https\://folo.is/zh](https://folo.is/zh)  
> 52. Folo RSS 阅读器：AI 信息流订阅、认证码与当前使用说明 \- 1VPS, [https\://1vps.top/archives/follow-rssbu-rong-cuo-guo](https://1vps.top/archives/follow-rssbu-rong-cuo-guo)  
> 53. babarot/oksskolten: 🏔️ The AI-native RSS reader \- GitHub, [https\://github.com/babarot/oksskolten](https://github.com/babarot/oksskolten)  
> 54. 开源阅读器Legado侵权案解析与技术合规启示 \- CSDN博客, [https\://blog.csdn.net/weixin\_29003437/article/details/169577908](https://blog.csdn.net/weixin_29003437/article/details/169577908)  
> 55. GitHub 趋势日报(2025年05月25日) \- 稀土掘金, [https\://juejin.cn/post/7507986067591397387](https://juejin.cn/post/7507986067591397387)  
> 56. 开源阅读鸿蒙版：如何通过自定义书源引擎重构数字阅读技术栈, [https\://blog.csdn.net/gitblog\_00769/article/details/161410408](https://blog.csdn.net/gitblog_00769/article/details/161410408)  
> 57. 2026年开源阅读最新版3000+书源下载阅读书源下载免费无广告, [https\://blog.csdn.net/m0\_72947794/article/details/163356644](https://blog.csdn.net/m0_72947794/article/details/163356644)  
> 58. 开源阅读器Legado书源与替换净化规则指南：打造无广告小说阅读环境, [https\://blog.csdn.net/weixin\_34098209/article/details/166098111](https://blog.csdn.net/weixin_34098209/article/details/166098111)  
> 59. 开源阅读鸿蒙版技术架构解析：构建去中心化数字阅读生态的实践方案, [https\://blog.csdn.net/gitblog\_00762/article/details/161180538](https://blog.csdn.net/gitblog_00762/article/details/161180538)  
> 60. 开源阅读3.0 原版/去除书源限制/内置书源版v3.25\_15604 【附, [https\://iwmob.com/archives/Legado.html](https://iwmob.com/archives/Legado.html)  
> 61. 开源阅读器Legado 的书源管理与版本更新排查指南原创 \- CSDN博客, [https\://blog.csdn.net/weixin\_42531128/article/details/164528030](https://blog.csdn.net/weixin_42531128/article/details/164528030)  
> 62. reader: 阅读3服务器版，桌面端 \- Gitee, [https\://gitee.com/OneMuYou/reader?skip\_mobile=true](https://gitee.com/OneMuYou/reader?skip_mobile=true)  
> 63. 【好玩儿的Docker项目】10分钟搭建一个自己的网文阅读器安卓的, [https\://blog.laoda.de/archives/docker-compose-install-reader](https://blog.laoda.de/archives/docker-compose-install-reader)  
> 64. Members \- Universal Cup, [https\://ucup.ac/about/members/](https://ucup.ac/about/members/)  
> 65. GitHub \- SkySummer/ccpc-tools: 为CCPCOJ 打造的一套自动化工具, [https\://github.com/SkySummer/ccpc-tools](https://github.com/SkySummer/ccpc-tools)  
> 66. README.md \- ChaceQC/Ranking-Aggregation \- GitHub, [https\://github.com/ChaceQC/Ranking-Aggregation/blob/main/README.md](https://github.com/ChaceQC/Ranking-Aggregation/blob/main/README.md)  
> 67. Issues · xcpcio/xcpcio \- GitHub, [https\://github.com/xcpcio/xcpcio/issues](https://github.com/xcpcio/xcpcio/issues)  
> 68. Activity · ChaceQC/Ranking-Aggregation · GitHub, [https\://github.com/ChaceQC/Ranking-Aggregation/activity](https://github.com/ChaceQC/Ranking-Aggregation/activity)  
> 69. XCPC 校赛技术筹备指南 \- Rosemoe的小博客, [https\://blog.rosemoe.cyou/2025/06/08/xcpc-campus-contest-technically/index.html](https://blog.rosemoe.cyou/2025/06/08/xcpc-campus-contest-technically/index.html)  
> 70. 关于OIerDB部署与迁移到ACM的一些笔记 \- 51CTO博客, [https\://blog.51cto.com/gwj1314/6225709](https://blog.51cto.com/gwj1314/6225709)  
> 71. ICPC 国际大学生程序设计竞赛简介 \- GitHub, [https\://raw.githubusercontent.com/XCPCIO/XCPCIO-upload-file/main/upload-file/icpc/2020/%E7%AC%AC45%E5%B1%8AICPC%E4%BA%9A%E6%B4%B2%E5%8C%BA%E5%9F%9F%E8%B5%9B%EF%BC%88%E5%8D%97%E4%BA%AC%EF%BC%89%E5%8F%82%E8%B5%9B%E6%89%8B%E5%86%8C.pdf](https://raw.githubusercontent.com/XCPCIO/XCPCIO-upload-file/main/upload-file/icpc/2020/%E7%AC%AC45%E5%B1%8AICPC%E4%BA%9A%E6%B4%B2%E5%8C%BA%E5%9F%9F%E8%B5%9B%EF%BC%88%E5%8D%97%E4%BA%AC%EF%BC%89%E5%8F%82%E8%B5%9B%E6%89%8B%E5%86%8C.pdf)  
> 72. Optimize: 切换group 时减少计算量\#91 \- GitHub, [https\://github.com/xcpcio/xcpcio/issues/91](https://github.com/xcpcio/xcpcio/issues/91)  
> 73. algoUX \- GitHub, [https\://github.com/algoux](https://github.com/algoux)  
> 74. Standard Ranklist Convert-to \- algoux \- GitHub, [https\://github.com/algoux/standard-ranklist-convert-to](https://github.com/algoux/standard-ranklist-convert-to)  
> 75. algoux/standard-ranklist-utils: srk utilities \- GitHub, [https\://github.com/algoux/standard-ranklist-utils](https://github.com/algoux/standard-ranklist-utils)  
> 76. algoux/standard-ranklist-cli: the srk CLI tool \- GitHub, [https\://github.com/algoux/standard-ranklist-cli](https://github.com/algoux/standard-ranklist-cli)  
> 77. Getting Started \| Standard Ranklist \- algoUX, [https\://srk.algoux.org/en/guide/getting-started](https://srk.algoux.org/en/guide/getting-started)  
> 78. Core Concepts \| Standard Ranklist \- algoUX, [https\://srk.algoux.org/en/introduction/core-concepts](https://srk.algoux.org/en/introduction/core-concepts)  
> 79. rankland-web \- algoux \- GitHub, [https\://github.com/algoux/rankland-web](https://github.com/algoux/rankland-web)  
> 80. 2026–2027 赛季与前瞻 \- GitHub, [https\://github.com/JunjieCharles/xcpc-sight/blob/main/doc/season-2026-2027-preview.md](https://github.com/JunjieCharles/xcpc-sight/blob/main/doc/season-2026-2027-preview.md)  
> 81. CCPC Neo VP migrated to Cloudflare Workers \- GitHub, [https\://github.com/pwkazn/ccpc-neo-vp-worker](https://github.com/pwkazn/ccpc-neo-vp-worker)  
> 82. Implement multi-contest API · Issue \#315 · DOMjudge ... \- GitHub, [https\://github.com/DOMjudge/domjudge/issues/315](https://github.com/DOMjudge/domjudge/issues/315)  
> 83. Appendix: Running DOMjudge as a shadow system, [https\://www\.domjudge.org/docs/manual/main/shadow.html](https://www.domjudge.org/docs/manual/main/shadow.html)  
> 84. 选择比赛· VP, [https\://vp.xcpc.link/](https://vp.xcpc.link/)  
> 85. CCPC 新榜单模式—— 规则形式化与实现对照, [https\://github.com/pwkazn/ccpc-neo-vp-worker/blob/main/docs/rules.md](https://github.com/pwkazn/ccpc-neo-vp-worker/blob/main/docs/rules.md)  
> 86. 第十二届中国大学生程序设计竞赛（女生专场） · 直播控制台, [https\://rank.iccpc.cn/r/e5697b3a-8326-4818-84ca-e2ce1688af23/live](https://rank.iccpc.cn/r/e5697b3a-8326-4818-84ca-e2ce1688af23/live)  
> 87. 第十二届中国大学生程序设计竞赛（荆州） \- CCPC 外榜, [https\://rank.iccpc.cn/r/a2a73311-951a-498c-b5f1-2e6bcc81de36](https://rank.iccpc.cn/r/a2a73311-951a-498c-b5f1-2e6bcc81de36)  
> 88. 第十二届中国大学生程序设计竞赛（女生专场） \- CCPC 外榜, [https\://rank.iccpc.cn/r/e5697b3a-8326-4818-84ca-e2ce1688af23](https://rank.iccpc.cn/r/e5697b3a-8326-4818-84ca-e2ce1688af23)  
> 89. 第十二届中国大学生程序设计竞赛（乐山） \- CCPC 外榜, [https\://rank.iccpc.cn/r/6503f86d-8281-4d33-9da0-b41e6fff4726/roll](https://rank.iccpc.cn/r/6503f86d-8281-4d33-9da0-b41e6fff4726/roll)  
> 90. 第十二届中国大学生程序设计竞赛（荆州） \- CCPC 外榜, [https\://rank.iccpc.cn/r/a2a73311-951a-498c-b5f1-2e6bcc81de36/live](https://rank.iccpc.cn/r/a2a73311-951a-498c-b5f1-2e6bcc81de36/live)  
> 91. 第十二届中国大学生程序设计竞赛（女生专场） · 各题统计, [https\://rank.iccpc.cn/r/e5697b3a-8326-4818-84ca-e2ce1688af23/screen/stats](https://rank.iccpc.cn/r/e5697b3a-8326-4818-84ca-e2ce1688af23/screen/stats)  
> 92. 简介 \- SASTOJ, [https\://ojdocs.sast.fun/dev-guide/](https://ojdocs.sast.fun/dev-guide/)  
> 93. GitHub \- CSGrandeur/CCPCOJ: 一站式XCPC比赛系统, [https\://github.com/CSGrandeur/CCPCOJ](https://github.com/CSGrandeur/CCPCOJ)  
> 94. Minstdfx/Qomjudge-Frontend-QOJ \- GitHub, [https\://github.com/Minstdfx/Qomjudge-Frontend-QOJ](https://github.com/Minstdfx/Qomjudge-Frontend-QOJ)  
> 95. Upsolving Ranklist \- Public Judge \- pjudge, [https\://pjudge.ac/upsolving](https://pjudge.ac/upsolving)  
> 96. Top Rated \- Accepted \- QOJ.ac, [https\://qoj.ac/ranklist?cond=rated\_only\&type=ac\&page=145](https://qoj.ac/ranklist?cond=rated_only&type=ac&page=145)  
> 97. 从零构建刷题追踪系统：牛客数据自动采集与可视化分析 \- CSDN博客, [https\://blog.csdn.net/weixin\_42530793/article/details/165319053](https://blog.csdn.net/weixin_42530793/article/details/165319053)
