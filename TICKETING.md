# 停映替代资格与无记名补看凭条（本馆票务）

> 对应任务：**片厅停映后，观众能用原场号领到哪种无记名补看凭条？**
>
> 答案：观众凭**原场号 `SCR-B-HB`**（西潮二厅《雾港回声》12-12 19:00，WO-HB-1212 撞期暂停那场，已售 63 张）与**原票号 `T-B-HB-####`**，先核验出一张可核查的**替代资格 `AQ-*`**，再在两馆联合补看处领取**《无记名替代补看凭条》`BV-*`**；凭条本身不记名、不挂任何身份信息，但**可在补看场签到时真实核销为回执 `HX-*` 并占用真实座位**。替代权益的实际核销与原票可用份额按票号双轨并账追查。

零第三方依赖，Node.js ≥ 20。核心代码：

- `src/ticketing.js` — 票务台账、替代资格、互换条款、真实座位、凭条签发/核销/作废、分配、日常入口、按号追查、对账、隐私投影。
- `src/ticketing-scenario.js` — 十条阶段的完整叙事场景（内含断言），自检与 HTTP 演示共用。
- `scripts/daily-entry.mjs` — **日常入口 CLI**：同一 `dailyEntry()` 在“先仅改场次状态”与“再单改剩余位”后产出两种不同处理，并写 `exports/ticketing/daily-two-treatments.json`。
- `scripts/ticketing-selftest.js` — 票务断言 + 生成 `exports/ticketing/*.json`。
- `baseline_checks/ticketing.mjs` — 与 `cut.mjs/window.mjs` 同风格的独立回归。

## 1. 与既有权利链、Git 起点检出的关系

主仓库 `/workspace` 初始只有一个浅提交 `fd072b4 Initial task materials 2455`（ detached HEAD）。已用 Git 另挂一个**起点检出**：

```bash
git worktree add --detach /workspace/.worktrees/start fd072b4
git worktree list
# /workspace                  fd072b4 (detached)
# /workspace/.worktrees/start fd072b4 (detached)
```

`scripts/git-start-check.mjs`（已并入 `npm test`）会核验该 worktree 存在、钉在初始提交、在起点内独立跑通两条基线、且起点不含本次新增票务模块；证据写 `exports/git-start-checkout.json`。若起点目录丢失，该脚本会按主仓库 HEAD 自动 `git worktree add` 挂回。

两条窗口回归用**脚本本身的真实分工**区分两条变更路径（注意文件名与含义的对应，已由 `git show HEAD:baseline_checks/<file>` 与直接执行核实）：

| 脚本 | 路径 | 机制 | 预期结论 |
|---|---|---|---|
| `baseline_checks/cut.mjs` | **复办原案** `REPLAY_ORIGINAL_CASE`（“cut”=版次剪辑版订正） | `CR-2026-011` 把乙馆旧别名回执订正为导演剪辑版封签 `LOCK-HB-DIRECTORS-CUT` → 两馆重开一次性会话、新回执无同版见证 → 撤回 `REL-HB` → 在**原工单 `WO-HB-1212`** 上追加复办轮次 | 工单仍为 `WO-HB-1212`，状态 `PAUSED → LIFTED_DIFFERENT_CUT`，`reasonCode=DIFFERENT_CUT`，`targetScreeningIds=[]`，`SCR-B-HB` 解除暂停（输出 “Edition correction releases the one blocked screening…”） |
| `baseline_checks/window.mjs` | **只取消一晚限制** `ONLY_ONE_NIGHT_RESTRICTION_CUT`（“window”=独占窗口） | 保持 SP 同版，仅 `AMEND-LIC-A-SP-01` 把甲馆 `LIC-A-SP` 独占截止从 `2026-12-19T22:30` 缩短到 `18:00`（晚场 19:30 前），普通放映权仍到 12-31 → 在**原工单 `WO-SP-1219`** 复办 | 下午场 `SCR-A-SP-PM`（14:30）仍 `PAUSE`；晚场 `SCR-A-SP-EVE`（19:30）变为 `PLAYABLE`（输出 “The noon hold survives the shorter window…”） |

统一 runner：

```bash
node baseline_checks/run-window-regression.mjs            # 主工作区
node baseline_checks/run-window-regression.mjs \
  --root /workspace/.worktrees/start \
  --out /workspace/exports/window-regression-start-checkout.json
```

它既以子进程跑两个脚本（校验输出短语），又动态导入对应 `src/system.js` 做结构化复算，并断言两条路径在**脚本、工单（HB vs SP）、机制（版次订正 vs 窗口缩短）、结论**上可区分。报告在 `exports/window-regression.json` 与 `exports/window-regression-start-checkout.json`。

票务子系统锚定的停映原场是 **HB 的 `SCR-B-HB`**（复办原案那条链）；`ticketing.resumeOriginalViaCoreReplay()` 会真实调用 `system.runCorrectionAndReplayHb()`（即 `cut.mjs` 路径）把核心工单复办为 `LIFTED_DIFFERENT_CUT`，再把票务原场状态同步为 `RESUMED`，变更链引用 `WO-HB-1212#round-2-DIFFERENT_CUT`（见 `exports/ticketing/core-replay-resume.json`）。SP 的窗口订正（`window.mjs`）是另一条工单链，不改变票务原场号（见 `exports/ticketing/cut-path-distinction.json`）。

## 2. 替代资格可核查的三件事

`createQualification({ ticketNo })` 对每张原票生成 `AQ-*`，其 `verify` 包同时给出：

1. **本场已售类别** —— 来自逐票号台账（不是转述 `sold` 计数）：`SCR-B-HB` 共 63 张 = **51 张普通场票 `REGULAR` + 12 张陪看场票 `COMPANION`**，且 `ledgerTotal === 放映单 sold(63)`（`LEDGER_COUNT_EQUALS_SHEET_SOLD`）。
2. **真实兑票** —— 3 张在停映前已在检票口真实兑换原服务：`T-B-HB-0002 / T-B-HB-0010 / T-B-HB-0025`（`originalRedemption` 含时间与闸口）。这些票的正片段为 `REDEEMED_ORIGINAL`，**资格核验直接拒绝**（`ORIGINAL_SERVICE_ALREADY_REDEEMED`，HTTP 409）——权利暂停随后即使解除，已兑换原服务的票也不能再兑陪看/替代。
3. **有效变更链** —— `buildChangeChain()` 合并核心排映台真实工单轮次（实时 `roleExport('desk')`）与票务侧停映/通知/状态/签发/核销/分配事件，按时间排序；资格与 `sessionLedger` 都返回全链。

## 3. 补看处的三项同时具备的能力

- **独立的陪看接待能力**：`MK-CMP-1213`（次日 15:00 陪看接待厅，容量 16，直售 6）带 `companionReception.independent=true`、独立接待台与两名陪看岗；陪看段只能在此类会话核销，签发时强制校验该能力。
- **票类互换条款**（`src/ticketing.js` 的 `seedInterchangeTerms`，版本 `v2026.12`）：
  - `IT-SAME-KIND-REBOOK`：同类别改补看（普通→普通；陪看票正片段→普通；陪看段→陪看）；
  - `IT-REG-TO-COMPANION`：普通票正片段互换为陪看场权益（须陪看独立接待 + 真实陪看位）；
  - `IT-CMP-SCREEN-TO-REG`：陪看合同的**正片放映段**单独改普通补看；
  - `IT-COMPANION-ONCE`：**陪看段在本合同只对应一段，兑出即履行，原场恢复不补**。
  每张凭条记录 `termsId + termsVersion` 与 `explicitScope`（场/厅/时间/段/1 座份额），条款不匹配返回 `TERM_SCOPE_MISMATCH`。
- **真实空位**：每个补看场维护 `capacity / directSold / remainingSeats / reservedVouchers / occupiedVouchers` 与逐笔 `seatLedger`、座位分配表。**签发凭条即预留**（`remainingSeats-1`、`reserved+1`），**核销把预留转占用**（`reserved-1, occupied+1`、登记座位与 HX），**作废释放**（回补余位、解冻段）。任何一步都校验余位与座位唯一，不超卖；`reconcile()` 的 `SEAT_LEDGER_AND_REAL_OCCUPANCY` 核对台账增量、非负、座位唯一、占用计数一致。

三个补看场：`MK-IMM-1212`（停映当晚 21:40 **紧接着开放的新场**，容量 40/直售 30，种子合法票核销后余 9）、`MK-REG-1213`（次日普通场，60/20，余 40）、`MK-CMP-1213`（独立陪看场，16/6，余 10）。

## 4. 无记名凭条与按号双轨追查

- 凭条 `BV-*` 是**无记名 bearer 工具**：记录里 `bearer:true`、`holderIdentity:null`，全模块不保存姓名/手机号/证件号；与原票的关联只存在于审计台账（`originalTicketNo`），这正是“按号追查”的键。
- 核销 `redeemVoucher(BV, {seatNo,at,clerk})` 生成回执 `HX-*`（含核销时间、岗位、闸口、座位、`verifiable:true`）；重复核销返回 `VOUCHER_ALREADY_REDEEMED`（409，并带回原回执）；已核销凭条不可作废。
- 原票合同按“段 + 份额”记账，段状态机：
  `AVAILABLE →(签发) FROZEN →(核销) CONVERTED`；
  或 `AVAILABLE →(原场检票) REDEEMED_ORIGINAL`；作废则 `FROZEN → AVAILABLE`。
- `trace(number)` 支持 `T-B-HB-####`（原票份额账 + 资格 + 凭条 + 变更链 + 段-凭条对账）、`AQ-*`、`BV-*`（凭条+可核销性+回执+座位）、`HX-*`（回执）、`LC-*`（后到请求）。
- `reconcile()` 8 项不变量全部通过：台账=放映单、类别和=总数、**每张票份额守恒且段状态与凭条状态互链**、座位台账/真实占用、陪看段至多核销一次、停映前已兑原服务票无替代凭条、种子合法补看票保留、无个人身份字段。

种子固定保留**一张合法补看的票**：`T-B-HB-0001`（普通，座位 B2-R01-S01）→ `AQ-0001` → `BV-0001`（`IT-SAME-KIND-REBOOK`，范围 `MK-IMM-1212` 正片段）→ `HX-0001`（2026-12-12 21:28，补看一号厅 `MK1-R01-S03`，核销岗 M-01）。任何 `createTicketing()`/`/api/ticketing/reset` 都会重建这条链，`CANONICAL_LEGAL_MAKEUP_TICKET_PRESERVED` 持续断言。

## 5. 两条当事人选择路径（均已被场景断言验证）

场景脚本 `runNarrativeScenario()`（10 个时间线阶段，报告 `exports/ticketing/narrative-scenario.json`）：

- **路径 A · 早先承兑一部分并冻结原票相应权益**：陪看票 `T-B-HB-0004`（合同含正片段 + 唯一陪看段）在 12-12 18:50 经 `acceptEarlyPartial` 用 `IT-COMPANION-ONCE` 对 `MK-CMP-1213` 签发 `BV-0002`，陪看段立即 `FROZEN`（`frozenShares=1`，正片段仍 `AVAILABLE`）；12-13 14:52 在独立陪看台核销为 `HX-0002`、座位 `CMP-R1-S02`，该段转 `CONVERTED`。
  - 12-13 10:00 原场恢复（**晚于紧接新场 12-12 晚的出票**），`setSessionStatus('SCR-B-HB','RESUMED')` 只改状态；`admitOriginalTicket('T-B-HB-0004')` 把**未转化的正片段**在恢复原场兑为 `REDEEMED_ORIGINAL`（重复检票幂等）。
  - 此后再次申领该票陪看段被 `SEGMENT_ALREADY_CONVERTED` 拒绝——**已经兑出的那段不能在原场恢复时再领**。
- **路径 B · 到替代场签到前才确定兑现**：普通票 `T-B-HB-0006` 一直保持 `ELIGIBLE`/全份额可用，直到 12-13 18:58（`MK-REG-1213` 截止 19:05 前）调用 `commitAtCheckin` 一次性完成 资格→签发 `BV-0003`→核销 `HX-0003`（座位 `REG-R2-S07`）；超过签到截止的决策返回 `CHECKIN_CLOSED`。

任选一路，`reconcile().ok` 与 `dailyEntry()` 的恢复处理都可验证“场次恢复 + 两类票实际用票效果”。

## 6. 已通知者与后到者如何分配

- 停映通知 `NTF-HB-20261212-1835` 按原场号批次覆盖全部 63 张票（台账只记票号/座位/类别/通知时间，不记姓名或联系方式）。
- 分配算法 `allocateSession(sessionId)`：候选为原场中仍有 `AVAILABLE` 段且无 `FROZEN` 段的票；排序为
  **① 已早先承兑/已核销者（席位与份额已锁定，不参与再分配）→ ② 已通知未决者 `NOTIFIED_PENDING`（按原票号升序）→ ③ 后到者 `LATE_ARRIVAL`（按到场时间 FIFO，再按请求号）**；逐票按真实余位签发凭条（预留座位），余位耗尽即跳过并记 `NO_REAL_SEAT`，绝不超额。
- 场景实证：把 `MK-REG-1213` 余位单改为 3 后分配，3 个位按票号给了已通知的 `T-B-HB-0003 / T-B-HB-0005 / T-B-HB-0007`；两条种子后到请求 `LC-20261212-01`（21:05，持 `T-B-HB-0017` 普通票）、`LC-20261212-02`（21:20，持 `T-B-HB-0036` 陪看票）仍 WAITING。再单加 2 个余位后 `allocateLatecomers` 按 FIFO 分给 LC-01→`BV-0007`、LC-02→`BV-0008`（后者走陪看票正片段→普通补看条款 `IT-CMP-SCREEN-TO-REG`），首张已核销 `HX`。
- 无原票号的现场散客不生成资格/凭条，只进下一场或原场召回等候（`TICKETLESS_WALK_IN_NEXT_SESSION`）。
- 原场恢复晚于新场出票时的分配/效力规则写在 `ALLOCATION_POLICY.rules` 与日常入口动作中：**已合法核销的替代凭条继续有效、份额不回滚；未转化份额回恢复原场按号使用；已兑陪看段不重复发放；后到者进入后续余位/召回队列。**

## 7. “先仅改场次状态，再单改剩余位”→ 日常入口两种处理

`dailyEntry()`（CLI 与 `GET /api/ticketing/daily` 同一投影）只读取两个相互独立的字段：原场 `status` 与各补看场 `remainingSeats`。`runTwoTreatmentDemo()`（CLI 与 `POST /api/ticketing/demo/two-treatments`）用两个互不影响的新实例：

- **处理一（状态-only）**：种子合法票保留不动 → `setSessionStatus('SCR-B-HB','RESUMED')`，响应/报告证明 `changedFields=['status']`、`MK-IMM-1212.remainingSeats` 仍为 9 → 日常入口 headline = **`ORIGINAL_RESUME_RECALL`**：按原票号召回已通知者（59 张仍有正片份额）、处理冻结份额、保留已结清补看、扣下已兑陪看段、路由后到者。
- **处理二（余位-only）**：干净实例 → `setRemainingSeats('MK-IMM-1212', 0)`（9→0，封座/余位订正），证明原场仍 `STOPPED`、新场状态仍 `OPEN` → 紧接新场处理码 = **`IMMEDIATE_SESSION_FULL_LATE_WAITLIST`**（headline 为 `ALTERNATIVE_OFFER_ALLOCATE`，因为次日两场仍有余位）。

`distinction.verified` 断言两条 headline/处理码不同且字段隔离成立；报告见 `exports/ticketing/daily-two-treatments.json`，终端运行 `npm run daily` 可直接看到中文结论。

## 8. 隐私边界

- 全票务状态不出现姓名、手机号、证件号、邮箱等字段；`reconcile` 的 `NO_PERSONAL_IDENTITY_RECORDS` 扫描票/后到/凭条记录。
- **场次之外不输出个人记录**：`deskView()`（`GET /api/ticketing/desk`、`GET /api/ticketing/export`）只给类别计数、场次余位、条款、政策、无记名凭条/回执/分配运行与后到队列（号段），**不含 63 行逐票台账**（断言 `!('tickets' in desk)`）。
- 逐票核查只在场次级 `sessionLedger('SCR-B-HB')`（`GET /api/ticketing/sessions/SCR-B-HB/ledger`）与按号 `trace(number)` 中按票号返回；这与既有四岗导出边界（排映台不见全合同、各馆不见对馆原册）是同一套“最小必要 + 按场/按号”原则。

## 9. HTTP 接口（`npm start` 后默认 http://127.0.0.1:4318）

```text
GET  /api/ticketing/answer                 开场问题的标准答案
GET  /api/ticketing/desk                   补看处总览（场次外安全投影）
GET  /api/ticketing/daily                  日常入口处理投影
GET  /api/ticketing/reconcile              八项对账
GET  /api/ticketing/export                 同 desk，带下载文件名
GET  /api/ticketing/sessions/SCR-B-HB/ledger  原场场次级票台账+变更链
GET  /api/ticketing/trace/:number          按号追查 T-/AQ-/BV-/HX-/LC-
GET  /api/ticketing/qualifications/:id      资格核验包
GET  /api/ticketing/vouchers/:no           凭条视图
POST /api/ticketing/reset                   重建种子（含合法补看票）
POST /api/ticketing/qualifications         {ticketNo}
POST /api/ticketing/vouchers/issue         {ticketNo|qualificationId, sessionId, segmentKind, termsId}
POST /api/ticketing/vouchers/:no/redeem    {seatNo,at,clerk}
POST /api/ticketing/vouchers/:no/void      {reason}
POST /api/ticketing/partial-accept         路径 A：早先承兑+冻结
POST /api/ticketing/checkin-commit         路径 B：签到前一次兑现
POST /api/ticketing/latecomers             登记后到者
POST /api/ticketing/allocate               {sessionId,limit} 通知优先+后到 FIFO
POST /api/ticketing/allocate-latecomers    {sessionId}
POST /api/ticketing/sessions/:id/status     {status,reason}  仅改状态
POST /api/ticketing/sessions/:id/remaining-seats {remainingSeats,reason} 仅改余位
POST /api/ticketing/original/resume-replay  走 cut.mjs 复办原案链并同步恢复
POST /api/ticketing/original/admit         {ticketNo} 恢复原场按号兑票
POST /api/ticketing/demo/two-treatments    两种日常处理隔离演示
POST /api/ticketing/demo/narrative          完整叙事场景（10 阶段断言）
```

业务冲突返回 409 与 `{code,error,details}`（如 `NO_REAL_SEAT`、`SEGMENT_ALREADY_CONVERTED`、`VOUCHER_ALREADY_REDEEMED`、`ORIGINAL_SERVICE_ALREADY_REDEEMED`、`CHECKIN_CLOSED`），未知号返回 404/400。控制台新增“补看票务/无记名凭条”标签页，可点击运行两类演示、两个单点变更、按号追查。

## 10. 一键核验

```bash
npm test          # 原四岗自检+导出 → 日常入口两种处理 → 票务自检+导出
                  # → baseline_checks/ticketing.mjs → 窗口回归(cut/window) → Git 起点核验
npm run daily     # 只跑日常入口两种处理并写 exports/ticketing/daily-two-treatments.json
npm run test:ticketing
npm run regress:window
npm run check:git-start
npm run check:baseline
npm start         # HTTP 服务 + 控制台“补看票务”页
```

产物：`exports/ticketing/{desk,session-SCR-B-HB-ledger,trace-T-B-HB-0001,reconcile,narrative-scenario,daily-two-treatments,core-replay-resume,cut-path-distinction,summary}.json`、`exports/window-regression*.json`、`exports/git-start-checkout.json`。
