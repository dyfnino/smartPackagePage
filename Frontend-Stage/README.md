# Frontend-Stage · 多智能体编排调度中心

独立 Vite 应用：右侧候场、中心舞台、证据窗与引线动画（Vue 3 + GSAP）。对接 SPV BFF `:8080`。

## 开发

```bash
cd Frontend-Stage
npm install
npm run dev
```

浏览器打开 http://127.0.0.1:3001 。需本机 **backend** `python -m spv.commands serve --port 8080` 已启动（建议 `SPV__POSTGRES__CONNECT_TIMEOUT_S=10`）。

### 鉴权

与监控台相同：`auth.enabled=false` 时自动带 `X-Dev-Role: supervisor`（内存默认，可写入 localStorage）：

```javascript
localStorage.setItem('spv-auth', JSON.stringify({ devRole: 'supervisor' }))
```

勿使用 `system` 角色，否则 `image_url` 脱敏为 `***` 无法展示图像。

### X 光图像与 OBS 代理

- 列表/详情返回的 OBS HTTPS 地址会通过 **`/obs-media`** 同源代理（见 `vite.config.js`），减轻防盗链问题；`<img referrerpolicy="no-referrer">`。
- 环境变量：
  - `VITE_OBS_PROXY_TARGET`：开发代理目标桶主机（默认 backup0527 OBS）。
  - `VITE_OBS_HOSTS`：额外识别的 OBS 域名后缀，逗号分隔。

生产 `dist/` 部署时，请在同域 nginx 增加与 dev 等价的反代：

```nginx
location /obs-media/ {
  proxy_pass https://backup0527.obs.cn-east-3.myhuaweicloud.com/;
  proxy_set_header Host backup0527.obs.cn-east-3.myhuaweicloud.com;
}
location /manifest-remote/ {
  proxy_pass https://<清单上游>/;   # 与运维 ingest.pull_url 同源
}
```

无法反代时图像将尝试直连 OBS，可能受桶 Referer 策略限制。

### 演示与实时回放

- **演示 (D)**：先 `loadTaskMedia` 再播一条 A2 检测 Cue；演示模式下时间线 Cue **不会**入队打断。
- **接入图像**：弹窗提交远程 X 光 URL → `POST /api/v1/ingest` → 轮询 `GET /api/v1/ingest/{id}` 直至建出 `task_id`，随后自动 Focus + 时间线回放（URL 须在接入 SSRF 白名单内）。
- **清单批次**：默认 `GET /demo-ingest-manifest.jsonl`（`public/` 内演示数据）；远程清单用 `/manifest-remote/...` + `VITE_MANIFEST_PROXY_TARGET`；也可弹窗内选本地 JSONL/CSV。每批默认 10 条 `POST /api/v1/ingest` 后连播（清单批次启用 30s + RUNNING/INGEST/A2 门控）。`VITE_MANIFEST_PATH` 可覆盖默认路径。
- **进页 / F5**：仅拉任务列表、静默同步时间线并加载证据窗媒体，**不自动播**；SSE/轮询只推送**新进**步骤。
- **刷新任务**：退出演示模式并 **重放** 当前 focus 任务时间线（清空该任务已播 step）。
- 可选查询参数：`?demoTask=T20261210-000006` 指定演示任务。
- **连播 (P)**：无 URL 时默认连播任务列表前 **3** 条（`prod`）；也可用 `?playlist=T1,T2,T3` 或 `?playlist=auto&playlistLimit=5`。当前任务动画播完后自动下一条；`&autoplay=1` 进页即连播。

任务列表接口可能较慢（数十秒），属后端/PG 性能；顶栏会显示媒体/队列状态。

## 数据

- 轮询：`GET /api/v1/overview`（12s 软超时）、`/agents/{id}`（约 25s 兜底）
- SSE：`POST /api/v1/stream-token` → `GET /api/v1/stream`；`notify` / `command` 触发拉取 timeline（演示模式下忽略）
- 媒体：`loadTaskMedia` 统一供演示与时间线使用
- 动画只消费领域层 **Cue**

## 快捷键

| 键 | 作用 |
|----|------|
| 空格 | 暂停 / 继续当前舞台 Cue 时间线 |
| → | 跳过当前 Cue |
| D | 演示 |

## 构建

```bash
npm run build
```

`dist/` 可静态部署；生产建议与 BFF 同域反代 `/api` 与 `/obs-media`。

## 测试

见 [docs/TEST.md](docs/TEST.md)。