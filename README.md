# 两馆数字展权比对与联合排映台（本地模拟）

零第三方依赖的 Node.js 20 应用。它模拟：

1. 东屿资料馆（甲馆）、西潮影像馆（乙馆）**各自导入并持有本地原册**；
2. 本地卖方回执/相等性接口只在两份当前回执的内部版次封签相等时，于两馆分别确认后签发“同版见证”；
3. 一次性比对会话散会即删除 session、一次性句柄和目录行映射；
4. 联合排映台只接收双方确认同版的发布包、准许公开的合同片段，以及排映所必需的最小放映字段；
5. 改名/版次订正后，按方案 B 由两馆再次配合召开新会话，并在**原工单**上追加复办轮次；
6. 可分别导出四个岗位的资料，并用断言检查越界字段没有进入排映台或对馆导出；
7. **馆外承包商维修单子系统**：把两种复办变化（HB 整单解除、SP 部分时窗解除）转成可用于夜间检修排期的最小信号，按“公开看板 / 承包商字段许可 / 内勤”三个入口做字段与动作边界，并真正创建值班行程、撤销失实提醒、锁定内部隐私复查事项。

## 运行

```bash
npm start
# 打开 http://127.0.0.1:4318
# 馆外维修单三入口工作台：http://127.0.0.1:4318/repair.html
```

另开终端运行无浏览器自检，并重新生成 `exports/`：

```bash
npm test
# = node scripts/selftest.js（版权比对全链路 + 岗位边界 + 导出）
#   && node scripts/repair-check.mjs（维修子系统 49 组断言 + HTTP 端到端 + 维修导出）
npm run test:baseline   # 只跑项目附的两棵小测 baseline_checks/cut.mjs、window.mjs
bash scripts/verify-reference-worktree.sh
# 用一棵停在初始提交 9f4dbab 的 Git 参考工作树运行附小测，
# 确认 HB 整单解除与 SP 部分时窗解除都能从旧案（同一 WO、追加轮次）追到。
```

`repair-check` 会额外生成：

- `exports/repair-desk.json`：维修联合台内勤全量投影（工单、信号签署链、批次闸门、许可、工人授权、行程、提醒、隐私复核、配额）；
- `exports/repair-public-board.json`：匿名公开看板投影（白名单字段、不透明公开段号）；
- `exports/repair-contractor-view.json`：承包商 W-02 在默认字段许可下的投影；
- `exports/repair-summary.json` 与 `exports/repair-public-granularity.md`：粒度结论与入口矩阵。

`selftest.js` 仍会生成原有导出：

- `exports/archive-a.json`、`exports/archive-b.json`：两馆最终单独导出；
- `exports/trust.json`：回执/会话岗导出；
- `exports/desk.json`：联合排映台导出；
- `exports/governance.json`：架构与导出矩阵；
- `exports/screening-sheets/*.csv`：几张本地电子放映单；
- `exports/snapshots/01-initial-desk.json` 等：初始撞期、改名订正后、独占期缩短后的排映台快照；
- `exports/export-matrix.md`：各岗位可单独导出/不能还原的资料。

也可以单独导入两馆目录样例：

```bash
curl -X POST http://127.0.0.1:4318/api/archives/a/import-sample
curl -X POST http://127.0.0.1:4318/api/archives/b/import-sample
```

或在甲馆/乙馆页面选择 `imports/archive-a-catalog.json` / `imports/archive-b-catalog.json`。

## 选择的路径：方案 B

本样例选择题目中的第二种：

> 各馆只持本地原册，用一次性会话比对并分别确认命中项，散会即删除跨轮标识。

因此：

- **没有**一个保管室岗位长期保存两本完整原册或跨轮映射；
- 回执持执文本不暴露内部 `lock`，只读两张回执不能自行判断是否同版；
- 只有受托相等性接口比较内部封签，相等且两馆分别确认后才给见证；
- 散会后 `activeOneTimeSessions` 为空，一次性 `H-A-*` / `H-B-*` 句柄和 session 均删除；
- 日后旧别名更正时，**不能仅凭案号重新计算是否误配**。`POST /api/work-orders/WO-HB-1212/recheck-alone` 会返回 `409 NEEDS_BOTH_PARTIES`；但仍可凭案号读取旧工单和已公开卷。两馆须再开一次会话。

业务工单号 `WO-HB-1212`、见证号 `WIT-*` 是有意留给排映台的审计号；被删除的是能跨会话反查两馆原目录行的临时 session/句柄映射。

## 三个虚构节目与预期结果

| 候选 | 名称相似度 | 回执/见证 | 许可与场次 | 最终处理 |
|---|---:|---|---|---|
| HB | 《雾港回声》 vs 《夜航雾港》 | 初始封签相同，有 `WIT-0001`；订正 `CR-2026-011` 后乙馆旧别名改为导演剪辑版封签 `LOCK-HB-DIRECTORS-CUT` | 澜州都会圈；两份独占期重叠；甲馆先授予，乙馆后授予。乙馆 `SCR-B-HB`，2026-12-12 19:00–21:05，已售 63 张，落入交集 | 初始 `WO-HB-1212` 暂停 `SCR-B-HB`；甲馆 19:30 场按种子规则 `FIRST_IN_TIME_PROCEED`。改名订正并复办原工单后，状态变为 `LIFTED_DIFFERENT_CUT`，乙馆场次解除暂停 |
| LT | 《午夜信笺》 vs 《午夜信札》 | 相似度 0.75，但封签 `LOCK-LT-PAPER` ≠ `LOCK-LT-MAIL`，无同版见证 | 即使两边都有同地域独占和相近晚场，也不进入排映台 | 不生成 `REL-LT` / 工单 / 暂停；本地放映单保留 `AWAIT_SAME_EDITION_WITNESS` |
| SP | 《春分特快》 vs 《春分列车》 | 封签相同，有同版见证；之后保持同版 | 澜州都会圈，两份独占。甲馆有 12/19 14:30 下午场（已售 41）和 19:30 晚场（已售 77）。`AMEND-LIC-A-SP-01` 把甲馆独占截止从 22:30 缩短到 18:00，普通放映权仍到 12/31 | 复办 `WO-SP-1219`：下午场 `SCR-A-SP-PM` 仍在双重独占交集内，暂停；晚场 `SCR-A-SP-EVE` 在交集外，`PLAYABLE` |

### 关于“先授予优先”

联合排映台种子规则写在 `state.desk.protocol.priorityRule`：双重独占交集内，比较两份公开片段中的 `grantedAt`，后授予方的已售场次标记 `PAUSE`，先授予方标记 `PROCEED_FIRST_GRANT`。

这是两馆可自行替换的本地受案约定，不是法律意见。若两馆没有承认先授予优先，保守做法是把交集内所有已售场次都置为 `PAUSE_PENDING_RIGHTS_CURE`；本样例为了把追溯结果落到明确的“那一场”，采用了先授予优先规则。SP 下午/晚场的区分不依赖该优先级：下午场无论采用哪种规则都在交集内。

## 岗位导出边界

- **东屿/西潮馆**：本馆原目录、自己的回执持执文本、完整许可（含 `feePrivate`、`internalNote`）、本馆放映单和确认记录；不能导出对馆目录、合同或散会句柄。
- **回执/会话岗**：回执号、别名、内部版次封签、订正台账、见证状态、活动会话；最终活动会话为空。它不持有价格、完整合同、放映单或售票数。
- **联合排映台**：确认同版后的 `confirmedReleases`、公开合同片段、最小放映字段（场次号、放映单号、起止时间、已售数）、工单与复办轮次。自检断言其 JSON 不含 `feePrivate`、`internalNote`、LT 近似名标题或 `RCPT-A-LT`。
- **治理导出**：架构选择和完整导出矩阵。

## 主要 HTTP 接口

```text
POST /api/demo/reset-and-prepare
POST /api/demo/correct-cut-and-replay      # CR-2026-011 + 新会话 + WO-HB-1212 复办
POST /api/demo/shorten-sp-and-replay       # AMEND-LIC-A-SP-01 + WO-SP-1219 复办
POST /api/work-orders/:id/recheck-alone    # 方案 B 下返回 409
GET  /api/role/:post                       # archive-a | archive-b | trust | desk | governance
GET  /api/export/:post                     # 同数据并带下载文件名
POST /api/archives/:side/import-catalog    # body 为目录数组或 { catalog: [...] }
```

细粒度会话接口也已保留：`/api/sessions/open`、`/api/sessions/:id/submit`、`/api/sessions/:id/confirm`、`/api/sessions/:id/acknowledge`、`/api/sessions/:id/close`。

## 馆外维修单：场次暂停更新后公开到什么粒度

**结论：公开到“已批准公告版本内的维修时窗段”粒度**——公开号（`PUB-MNT-*`）+ 看板栏目 + 日期与起止时段 + 区域公开概称 + 公告版本；段号使用不内嵌排映案号的 `PUB-SEG-…`。若一次更新只解除部分时窗（SP：晚场解除、下午场仍暂停），公开侧必须逐段增改，不能把整单合并成一个粗窗口。经办人、细工单条款、工人姓名/电话、维护区授权名单、隐私复核范围、签署人真名、排映工单号/场次号、未批草稿段一律不进匿名公开投影。

### 两种变化与两份旧案

| 维修单（公开号） | 联动旧案 | 变化类型 | 信号窗口（固定场景时钟 2026-12-07） | 信号/签署 |
|---|---|---|---|---|
| `MRO-HB-1212` / `PUB-MNT-0001`（西潮二厅，区 `Z-B-H2`） | `WO-HB-1212` + `SCR-B-HB`，订正 `CR-2026-011` | `FULL_LIFT`：暂停→可播 | 旧 v1 粗后台块 12/12 18:00–23:00（工人 W-02 已接受）作废为前提；新细段按“散场 21:05 + 15 分钟清场 + 150 分钟检修块”= **21:20–23:50** | `MNT-SIG-HB-02`，西潮/东屿馆务 + 台值班长三方签署，签名指纹入链 |
| `MRO-SP-1219` / `PUB-MNT-0002`（东屿一号厅，区 `Z-A-H1`） | `WO-SP-1219`，修订 `AMEND-LIC-A-SP-01` | `PARTIAL_LIFT`：仅一部分时窗解除 | 下午 `SCR-A-SP-PM` 暂停段 **14:30–16:20 保留**；晚场 `SCR-A-SP-EVE` 转为散场后段 **21:35–次日 00:05** | `MNT-SIG-SP-02`，甲馆馆务 + 台值班长签署 |

两个信号都带 `traceFromCase`（原工单 ID、上一轮次、`sameWorkOrderPreserved`、附小测路径），与 `baseline_checks/cut.mjs`、`window.mjs` 断言的事实同源；参考工作树脚本会在初始提交的干净树上复跑这两个小测。

### 选定路线：B（两馆批次核齐后发可直接出工的细时段）

题目给了两条路线，本样例明确选择 **B**，并把路线 A 的机制保留为可测原语：

- 白天对外看板每上海日只允许 **1 次重排**（`DAYTIME_RESCHEDULE_LIMIT_ONE`，HTTP 409）。该配额留给 HB、SP 两个批次都 `reconciledAt` 且信号签署后，由 `POST /api/repair/demo/publish-fine` 一次协调发布：两单同出 `v2`（事件 `BR-0001`），v1 置 `SUPERSEDED` 但仍可按公开号 + `?version=v1` 回查。
- 批次未齐时发布返回 `409 REPAIR_BATCHES_NOT_RECONCILED`；在此之前公开当前版本保持 v1，新信号只到承包商受权入口。
- 路线 A（`POST /api/repair/demo/coarse-promise` → 粗块 v2 + 独立可撤提醒 `REM-*`）同样受日配额约束；粗承诺不产生值班行程。自检 [5] 验证其发布、配额与撤销。

### 信号驱动的三个真实动作

1. **创建值班行程**：协调发布按每个细段生成 `DUTY-*` 行程（时间=段时间，来源信号 ID），指派前校验工人 `authorizedZoneIds`；未授权派单返回 `403 WORKER_ZONE_NOT_AUTHORIZED` 并给出可接名单。HB 段明确指派刚接受 v1 旧安排且授权 `Z-B-H2` 的 **W-02 林岚**（W-03 陈炬同为该区授权备员）；SP 两段指派授权 `Z-A-H1` 的 **W-01 高岩**。
2. **撤销已失实提醒**：HB 传导后，依赖“`SCR-B-HB` 暂停”前提的独立提醒 `REM-0001` 被置 `REVOKED_STALE`，撤销原因引用新信号；提醒是独立实体，撤销不删公告版本、不影响接受记录。
3. **锁定内部待复查事项**：细时段涉及二厅设备位/工人指派/入场点，隐私事项 `PRV-0001` 被置 `LOCKED_PENDING_REVIEW`；锁定期间这些字段只存在于内勤投影，公开投影与（默认许可下的）承包商投影均剥离。

### 三个入口与“两个只改”实验

- **公开入口（匿名）**：`GET /api/public/repair-board`、`GET /api/public/repair-orders/:publicNo[?version=v1]`（别名 `/api/public/repairs/:publicNo`）。只读；白名单投影；无任何写路由。
- **承包商入口**：`GET /api/contractor/repair-board?workerId=W-02`（也支持 `x-worker-id` 头）。投影受 `GRANT-LZ-01` 字段许可逐字段控制：关掉 `exactWindowTime` 后细时段降级为日期粒度；关掉 `zoneCode` 剥离区域代码；`signerIdentity` 默认 false 时签署链只给角色/签名指纹；`sourceCaseRefs` 控制排映案号追溯。工人视图另给授权区与本人行程。
- **内勤入口**：`GET /api/repair/backoffice`、`GET /api/repair/overview`；动作接口见下。

两个受控变化轴在 `scripts/repair-check.mjs` 中各有独立系统验证：

- **只改复办有效范围**（跑 HB/SP 传导）：信号窗口与签署链变化，内勤/承包商入口即时可见；匿名公开在核齐发布前保持已批准 v1，发布后逐段换 v2。
- **只换承包商公开字段许可**（`POST /api/repair/grants/GRANT-LZ-01`）：承包商投影逐字段变化，匿名公开看板 JSON 与内勤业务数据保持不变。
- **不变量**：公告窗与公开号不变，仅 `POST /api/repair/orders/PUB-MNT-0001/internal` 改内勤经办人/细条款后，公开列表与按号回查的 JSON 与改前**深相等**（自检 [1] 与 HTTP 段均断言）；内勤修订台账记录 `INTERNAL_ONLY_AMENDMENT`。

### 维修子系统 HTTP 接口

```text
GET  /api/public/repair-board                         # 匿名公开看板（栏目+投影+能力）
GET  /api/public/repair-orders/:publicNo[?version=v1] # 按公开号回查（含历史版本）
GET  /api/public/repairs/:publicNo                    # 同上别名
GET  /api/contractor/repair-board?workerId=W-02       # 承包商字段许可+授权区视图
GET  /api/repair/backoffice                           # 内勤全量投影+能力矩阵
GET  /api/repair/overview                             # 计数
POST /api/repair/demo/prepare                         # 接维修旧案（幂等）
POST /api/repair/demo/propagate-hb                    # CR-2026-011 批次传导（FULL_LIFT）
POST /api/repair/demo/propagate-sp                    # AMEND-LIC-A-SP-01 批次传导（PARTIAL_LIFT）
POST /api/repair/demo/publish-fine                    # 方案 B：闸门+日配额+发 v2+建行程
POST /api/repair/demo/coarse-promise                  # 路线 A 原语：粗承诺+独立提醒
POST /api/repair/orders/:publicNo/internal            # 仅改内勤经办人/细条款（公开不变）
POST /api/repair/grants/:grantId                      # 改承包商公开字段许可
POST /api/repair/orders/:publicNo/accept              # 工人接受某版本安排
POST /api/repair/reminders/:id/revoke                 # 撤销独立失实提醒
POST /api/repair/reviews/:id/lock                     # 锁定内部隐私待复查事项
POST /api/repair/duty-trips                           # 按段派值班行程（校验授权）
```

错误码：`REPAIR_ORDER_NOT_FOUND`/`REPAIR_ANNOUNCEMENT_VERSION_NOT_FOUND` → 404；`WORKER_ZONE_NOT_AUTHORIZED`、承包商不匹配 → 403；`REPAIR_BATCHES_NOT_RECONCILED`、`DAYTIME_RESCHEDULE_LIMIT_ONE`、`REPAIR_SCENARIO_NOT_PREPARED` → 409；其余参数错误 → 400。

## 文件结构

```text
server.js                  零依赖 HTTP 服务/静态页面（含维修三入口路由）
src/system.js              状态、比对、边界投影、工单复办、场景规则、维修子系统装配
src/repair.js              馆外维修单域：种子、信号推导、签署链、公开/承包商/内勤投影、动作与规则
public/                    本地控制台页面（index.html 排映台；repair.html 维修三入口工作台）
imports/                   两馆分别导入的目录 JSON 样例
baseline_checks/           项目附的小测：cut.mjs（HB 整单解除）、window.mjs（SP 部分解除）
scripts/selftest.js        版权链路断言 + 生成 exports/
scripts/repair-check.mjs   维修子系统 49 组断言 + HTTP 端到端 + 维修导出
scripts/verify-reference-worktree.sh  在 Git 参考工作树（初始提交）跑附小测
exports/                   最近一次自检生成的岗位导出、快照与维修导出
```

这是逻辑边界清晰的单机模拟：所有状态在同一个 Node 进程中，便于审计和测试。真实部署若要满足更强的岗位隔离，应把两馆原册、受托回执服务和排映台拆成独立进程/存储，并把这里的不透明封签替换成双方认可的密码学 PSI/签名见证或保管室方案。
