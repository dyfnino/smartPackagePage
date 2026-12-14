# Frontend-Stage2 · 多智能体编排调度中心

独立 Vite 应用（Vue 3）。顶部居中**主 Agent（CEO）**，下方 6 列**子 Agent（A1/A2/A4/A5/A6/A7）**，
每个子 Agent 下方带一个**工作展示区**，内容与其工作一致：

- **A2 审图**（左侧在上）：任务ID + 接入的 **X 光原图**
- **A1 申报核对**：任务ID + **带标注框的 X 光**（原图 + 检测框）
- **A4 / A5 / A6 / A7**：任务ID + 具体工作日志，滚动输出（可上翻，贴底自动跟随）

对接 SPV BFF `:8080`。

## 运行

```bash
cd Frontend-Stage2
npm install
npm run dev
```

浏览器打开 http://127.0.0.1:3001 。需本机 **backend** `python -m spv.commands serve --port 8080` 已启动。

鉴权与 OBS 图像代理同前：`auth.enabled=false` 时自动带 `X-Dev-Role: supervisor`
（勿用 `system`，否则图像 URL 脱敏为 `***`）；OBS 图像经 `/obs-media` 同源代理。

## 交互

顶栏只保留三个按钮：

| 按钮 | 作用 |
|------|------|
| **开始运行 / 停止接入** | 按清单（`src/assets/demo-ingest-manifest.jsonl`，`public/` 下有同步副本，可用 `VITE_MANIFEST_PATH` 覆盖）游标一轮接一轮提交 `POST /api/v1/ingest`（每批 4 条、批间隔 8s，可在 `flow/feeder.js` 顶部调 `BATCH_SIZE`/`GAP_MS`），后台开始源源不断地处理任务；停止后不再提交新批次，已提交的任务继续处理 |

> 后端按 `(source_tag, barcode, image_sha256)` 做 24h 去重。**默认** feeder 使用清单**原始 barcode**（不绕过去重），同一轮清单重复接入多为 DEDUP，避免批量刷僵尸 `RUNNING`；每条仍带 `parcel_id`（原始包裹码）。若要演示「源源不断建新任务」，在 `.env` 设 `VITE_FEEDER_MUTATE_BARCODE=1`（改写末 6 位，务必保留 `parcel_id`）。**每轮清单循环前**可在 `backend` 执行 `python scripts/reset_demo_manifest_cycle.py --execute`（非终态任务 FAIL + 删除对应 `tc_task_idem`），再点「开始运行」即可重新接入；加 `--expire-idem` 仅过期幂等行。若 Agent 队列仍指向已 FAIL 的旧票，执行 `python scripts/reconcile_orphan_subtasks.py --execute` 收口 `subtask` 表里的 RUNNING 留痕。清单 OBS 图像需仍存在，换清单建议先 HEAD 验证。
| **暂停展示 / 继续展示**（空格） | 只冻结前端展示推进：后台继续处理，新步骤进入缓冲（顶栏显示"缓冲 N 任务 / M 行"）；继续后从缓冲接着播放 |
| **清空缓冲** | 丢弃积压：图像通道跳到最新任务，日志通道立即补完全部未显示行 |

## 运维大屏模式（默认）

各子 Agent **以 `/agents/{id}/queue` 队首为焦点**（约 3s 刷新），只展示该列焦点任务的产出；
**队首若已是 PASS/FAIL 等终态会自动跳过**，避免大屏钉死在僵尸子任务上。有更新即上屏（无图像 dwell、无日志打字机）。队列为空时该列显示「队列暂无在跑任务」；**六列皆无队首且主 Agent 尚无派单文案时**，会从最新 prod 任务 timeline **仅回放 CEO 动态**（不占各 Agent 列焦点）。
**六列可同时展示不同 `task_id`**。

开关与轮询间隔：`src/flow/opsDisplay.js`（`OPS_DISPLAY`）。

## 数据流（网络数据 → 展示）

```
任务列表轮询(12s) ┐
Agent 队列轮询(15s) ┤  ← 补充发现列表窗口外的任务（如 A7 的 RPT 日报任务）
SSE notify/command ─→ 800ms 防抖立即拉 timeline ─┐
在途任务轮询(5s)  ──────────────────────────────┤
                                                ▼
                       buildRunFromTimeline（domain/normalize.js）
                                                │ 按 stepId 差分（幂等）
                                                ▼
                            展示引擎（flow/displayEngine.js）
              ┌────────────────────────────┼────────────────────────────┐
              ▼                            ▼                            ▼
     A1/A2 图像通道：任务依次上台      A4-A7 日志通道：任务块逐行       CEO 派单动态
     dwell 后切换，积压自适应加速      reveal，同一任务持续补行
```

- **timeline 为唯一真相源**；`/api/v1/overview`、`/agents/{id}`、`/agents/{id}/queue` 每 20s
  轮询一次，仅用于卡片上的状态灯与计数。
- 每个 (taskId, agentId) 合并为一个展示单元：A1/A2 的图像/检测框可被媒体刷新补丁。
  审图完成后检测框才生成，因此**展示中的单元实时回填**；已展示过的单元首次补到图片/检测框时
  会**重新排队展示一次**（只一次，避免重复刷屏）。
- **工作区 panel 与流水线 agent 可分离**：timeline 仍按业务环节（申报 A1、审图 A2）建模；大屏列类型见 `constants/agents.js`（A2 列原图、A1 列带框）。双列同步逻辑集中在 `flow/imageAgentFeed.js`。
- **A1/A2 图片停留**：默认 6.5s，积压时每个待展示任务缩短 0.3s，但不低于 2.5s（不一闪而过）；
  队列为空时**保持最后一幅图继续展示**，不闪回"等待任务"。
- 任务发现有三条路：任务列表（最新 prod 任务）、**Agent 队列**（覆盖列表窗口外的任务，如 A7 的
  `RPT*` 日报任务）、SSE 事件。已跟踪过的任务不会被重复拉取（避免日志重复）。
- 后端该 Agent 队列完全空闲时，日志展示区显示"今日暂无工作"而非"等待工作日志…"。
- 展示区积压越多，日志 reveal 与图像切换越快（自适应加速），保证实时性。
- 页面不可见时浏览器节流 tick，回前台立即补一拍，缓冲不丢。
- **RPT 日报**（`RPT*`）只进 A7 日志通道，**不会**占用 A1/A2 图像列。
- **优先展示 + 流式日志**：A1/A2 先上台（任务 ID +「图像加载中」）；A4–A7 **有 timeline 步骤后才出现任务块**，行级打字机 reveal，不显示「同步中」占位。详情接口在后台补齐后追加行。
- 不存在的 `task_id`（SSE 残留等）仅 toast 一次，不再全屏红条。

## 工作区空白排查

| 现象 | 常见原因 |
|------|----------|
| A1/A2 长期「等待任务」 | 未点「开始运行」且列表里没有带 X 光的 prod 票；或 OBS 图 404 |
| A2 有任务 ID 但长期「图像加载中」 | 无 image_url 或 OBS 404；A2 列仅有图即可上台 |
| A1 有图但无标注框 | 审图/xray-findings 未就绪，会显示「AI 标注框生成中…」 |
| A4/A6「今日暂无工作」 | 后端队列空闲且尚无 timeline 同步到本 Agent 的步骤 |
| A4/A6「暂无已同步日志…」 | 已发现其它任务，但该列队列任务尚未跑到对应环节 |
| A5「等待工作日志」但卡片 BLOCKED | 阻塞与 timeline 中「进入⑤」事件不同步，等几秒或看队列首条 task |
| 顶栏缓冲涨、面板不动 | 点了「暂停展示」，按空格或点「继续展示」 |

## 目录

```
src/
├─ api/        client / sseToken / taskMedia / ingest / manifest / imageSrc
├─ domain/     model.js · normalize.js（timeline → WorkflowRun/Step）
├─ flow/       displayEngine.js（每 Agent 通道 + 暂停/缓冲）
│              taskTracker.js（发现任务 + timeline 差分 + 喂引擎 + SSE）
│              imageAgentFeed.js（A1/A2 双列 push 与镜像 · panel 与流水线解耦）
│              mediaGate.js（图像可展示判定 · RPT 隔离）
│              feeder.js（清单轮批持续接入）
├─ components/
│   ├─ board/  CeoCard / AgentColumn / ImageWorkPanel / LogWorkPanel
│   └─ renderers/ XrayViewer / DetectionOverlay（A1/A2 图像呈现）
├─ constants/  agents.js（含每 Agent 的展示区类型）· pipeline.js（职责提示）
└─ views/WorkflowStageView.vue
```

## 构建

```bash
npm run build
```

`dist/` 可静态部署；生产建议与 BFF 同域反代 `/api` 与 `/obs-media`（见 vite.config.js 代理）。
