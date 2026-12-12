# Frontend-Stage 手工测试清单

## 环境

- 后端：`backend` 下 `SPV__POSTGRES__CONNECT_TIMEOUT_S=10` + `python -m spv.commands serve --port 8080`
- 舞台：`cd Frontend-Stage && npm run dev` → http://127.0.0.1:3001

## 鉴权

```javascript
localStorage.setItem('spv-auth', JSON.stringify({ devRole: 'supervisor' }))
```

`system` 角色会导致 `image_url` 为 `***`，面板显示脱敏说明。

## 用例

| # | 场景 | 操作 | 预期 |
|---|------|------|------|
| 1 | 演示有图 | 点「演示 (D)」，等待 ≤90s | A2 上台，证据窗有 X 光 + 检测框；toast「已加载 X 光」 |
| 2 | 指定任务 | 打开 `/?demoTask=Txxxx` 再演示 | 使用指定 task_id 拉图 |
| 3 | 演示不被冲掉 | 演示后保持页面 30s | 面板不被时间线 finalize 收走（演示模式门控） |
| 4 | 进页不自动播 | F5 刷新首页 | 顶栏有焦点任务；证据窗有图/检测/交互表；Agent **不上台**、队列不跑 |
| 5 | 实时回放 | 点「刷新任务」（先 exit demo） | 播放时间线步骤，含图步骤不被裁掉 |
| 6 | 后端未启动 | 停 8080 再开页面 | 代理错误；无致命白屏 |
| 7 | overview 慢 | 后端冷启动 | 顶栏可不红字 500；Agent 卡片仍可更新 |
| 8 | OBS 代理 | Network 中图像请求走 `/obs-media/...` | 200，图像可见 |
| 9 | 快捷键 | 空格暂停 / → 跳过 | 仅舞台队列受影响 |
| 10 | 接入图像 | 顶栏「接入图像」填白名单内 OBS/HTTPS URL → 提交 | toast 含 task_id；Focus 切换；时间线与 SSE 正常推进 |
| 11 | 接入限流/失败 | 错误 URL 或触发 429 | 弹窗/顶栏错误文案；不白屏 |
| 12 | 清单批次 | 配置 `VITE_MANIFEST_PATH` + 反代，点「清单批次」→ 刷新 → 本批 10 条 | 表格高亮本批；接入后连播；游标递增 |
| 13 | 连播门控 | 批次连播中时间线为 0 的任务 | 仍等待 ≥30s 且 RUNNING/INGEST/A2 后再切条 |

## 生产 OBS 反代

见 [README.md](../README.md) nginx 示例；未配置反代时构建产物可设 `VITE_OBS_HOSTS` 并依赖直连 + `referrerpolicy`.