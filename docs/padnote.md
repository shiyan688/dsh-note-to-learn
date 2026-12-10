# PadNote 与 DSH 学习笔记

Windows x64 用户可以从 [PadNote 测试版](https://github.com/shiyan688/padnote/releases/tag/v0.18.0-beta.47) 安装带平板连接功能的插件包。打开目标会话的「学习笔记 → 页面操作 → 连接 PadNote」，开启会话并生成配对码。平板扫码后，在 DSH 为这台设备选择草稿或直接发起实验。需要同时连接其他 Agent 的用户也可使用 Windows 连接助手。 [平板操作与示例](https://github.com/shiyan688/padnote/blob/codex/paper-experiment-dispatch/docs/DSH_TABLET.md)

## 电脑连接助手如何调用

本仓库提供 Python 标准库适配器 `integrations/padnote/dsh_provider.py`。助手与 DSH 运行在同一台电脑的同一用户下。调用 `DshProvider.discover()` 得到已由用户开启的工作区和会话。默认读取用户目录下的 `.dsh/storages/dsh-note-to-learn/padnote/active`，也支持 `DSH_HOME`。发现文件和其中的本机凭据仅供电脑助手使用。二维码继续使用助手签发的设备端载荷。

| 助手中的动作 | 桌面适配器 |
| --- | --- |
| 检测电脑实例 | 读取 `instance_id`、`workspace`、`session_id`，验证本机端点 |
| 检测自动派发支持 | 查看 `capabilities.auto_dispatch`；仅为 `true` 时显示配对 checkbox |
| 用户在电脑批准平板 | `approve(connection_id, device_name, auto_dispatch=False)`，助手为本次授权生成新连接 ID；省略或 `False` 保持草稿，`True` 由 DSH 响应确认 |
| 平板提交或重试 | `submit(connection_id, body)`，持久保存返回的 `task_id` |
| 平板查看进度 | `status(connection_id, task_id)` |
| 下载已完成的图片 | `image(connection_id, task_id, artifact)`，核对字节数和 SHA-256 后提供预览 |
| 电脑撤销配对 | `revoke(connection_id)`，原授权立即失效，再次配对使用新 ID |

助手先按现有协议验证平板资料包，把选区文字或 Markdown 传入 `material`。以下是传给桌面适配器的单题样例。

```json
{
  "client_task_id": "demo-minimum-1",
  "source": {"note_id": "page-algebra-A", "note_revision": 1},
  "title": "求极小值",
  "input": "画出这道题的函数图，并标出极值点。",
  "material": "y = (x - 2)^2 - 1",
  "expected_outputs": ["image"]
}
```

首版支持文字回答和一张 PNG。纯文字任务可省略 `expected_outputs`。同一授权下，重复提交相同的任务 ID 和材料会得到原任务。用相同 ID 更改材料会返回 HTTP 409。助手负责将设备端任务 ID 映射到桌面任务，设备重连时继续查询原 ID。

自动派发只在该 Agent 空闲且原生待办队列为空时取最早的一题；同一时间最多一个 PadNote 任务处于派发或执行中。其余题目留在本机会话队列，前一轮结束并回到空闲后再派发。已经送入 DSH 队列的任务会先持久标记，桌面重启不会再次发送；未送出的排队任务会被取消以避免重启后重复执行。原有人工草稿不会被替换或清空。

任务进入某次 DSH 对话轮次后，插件只读取该轮最终回答，以及本题专属目录中的 `result.png`。完成时保存图片快照，之后用户移动或编辑工作区原图也能取回已交付的版本。缺图、取消或混入另一条人工输入时，助手会得到相应任务状态。关闭工作区会取消待发送和未完成任务。完成的任务在同一工作区和会话重新开启后仍可由原授权读取。

## 两道函数题的验收

平板提交上面的极小值题，再用另一页和新任务 ID 提交 `y = -(x + 1)^2 + 4`。两题分别应收到开口向上、顶点为 `(2, -1)` 的图和开口向下、顶点为 `(-1, 4)` 的图。在电脑发送之前，平板可离开任务页，回来后用原 ID 查看进度。重连后重试提交，两次下载需与各自工作区产物的哈希相同。撤销设备后，原连接应失去读取权限。

仓库的 `test/padnote.test.mjs` 覆盖手动草稿流程；`test/padnote-auto-dispatch.test.mjs` 覆盖单连接 opt-in、FIFO、空闲队列门槛、幂等重试、手动设备回退和撤销。

Windows 实测使用 E 盘 DSH Desktop 和本机助手协议测试端。两张图均从各自任务的下载接口取回，已对照顶点、开口方向和原文件 SHA-256。这组测试覆盖电脑端，平板真机的扫码和插回纸面仍需在 PadNote 接入后联调。[极小值题的回图](../test/fixtures/padnote/minimum.png) · [极大值题的回图](../test/fixtures/padnote/maximum.png)
