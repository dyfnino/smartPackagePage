# smartpkg-front —— 智能包裹核验监控台前端

前后分离工程（Vue 3 + Vite + vue-router），复刻根目录 `智能包裹核验.html` 的深色大屏风格，对接 `smartpkg-bff`（:8080）全部监控台接口。

## 快速开始

```bash
cd front
npm install
npm run dev          # http://localhost:5173 ，/api 已代理到 http://127.0.0.1:8080（bff）
npm run build        # 产物 dist/ ，任意静态服务器可部署
```

启动后端（同仓库）：

```bash
python -m spv.commands serve --role bff --config config/settings.yaml
```

## 页面与后端接口对应

| 页面 | 路由 | 后端接口（/api/v1） |
|---|---|---|
| 总览大屏 | `/overview` | `GET /overview` `/patrol/latest` `/kb/health` `/metrics`（15s 轮询） |
| Agent 详情 | `/agents/:agent` | `GET /agents/{a}` `/agents/{a}/queue` `/agents/{a}/failures` `/accuracy` |
| 任务中心 | `/tasks` | `GET /tasks`（barcode/status/decision/date 筛选，keyset 游标分页） |
| 任务详情 | `/tasks/:id` | `GET /tasks/{id}` `/timeline` `/subtasks/{agent}` `/evidence`；写 `POST /human-review` `/replay` |
| 人工复核 | `/review` | `GET /xray-findings`；写 `POST /xray-findings/{id}/review`；`GET /work-orders` |
| 指令中心 | `/commands` | `GET /commands/types` `/commands`；写 `POST /commands` + `approve/reject/dispatch/rollback` |
| 知识库 | `/kb` | `GET /kb/search` `/kb/stats`；写 `POST /kb/reindex` |
| 报表中心 | `/reports` | `GET /stats` `/inspections` `/risk-ledger`；导出 `/reports/{period}/{day}/export` |
| 登录 | `/login` | 无接口：联调写 `X-Dev-Role`，生产粘贴 JWT |

## 鉴权与安全约定（对应 src/spv/api/http.py）

- **响应信封**：`{code, message, data, trace_id}`，`client.js` 统一解析，非 OK 抛错并透出 `trace_id` 便于跨端排障
- **鉴权**：联调（`auth.enabled=false`）用 `X-Dev-Role` 头扮演角色；生产用 `Authorization: Bearer <jwt>`
- **幂等键**：所有写接口自动带 `Idempotency-Key`（UUID），后端幂等裁判消费
- **限流**：429 响应读取 `Retry-After` 提示
- **分页**：列表全部走 keyset 游标（`items + next_cursor`），不使用裸 offset

## 部署

1. `npm run build` → `dist/`
2. nginx 反向代理（推荐，免 CORS）：

```nginx
location /api/ { proxy_pass http://127.0.0.1:8080; }
location / { root /opt/smartpkg/front/dist; try_files $uri /index.html; }
```

   或跨域直连：`VITE_API_BASE=http://<bff-host>:8080 npm run build`，并在后端 `config/settings.yaml` 配 `auth.cors_origins: ["http://<front-host>"]`（后端按该配置启用 CORS）。

## 与 PRD 的对应

- 监控台 6 Tab（总览/审图/信息提取/综合查验/日报/知识库）在总览大屏与 Agent 详情中呈现，Agent 卡片红绿灯口径同巡检（OK/WARN/STALE/DEGRADED/ERROR）
- 角色权限（PRD 190 行权限表）：管理层登录后仅可访问汇总（后端 `scope_of(p).kpi_only` 强制 403）；人工复核/指令审批按角色放行
- 人工复核窗口（A2-11）、两段式指令（异常指令 supervisor 审批）、外锚定台账（14.3）、KB-12 无效引用不采信（检索结果标注 score）均有对应页面呈现
