# PadNote 与 DSH 桌面端联调

打开一条 DSH 对话，在 **学习笔记 → 页面操作 → 连接 PadNote** 选择 **为此会话开启**。收到的笔记文字、原题和输出要求会进入这条对话的空草稿。可以修改题目再点 DSH 的发送按钮。如果正在写别的消息，平板任务会排队。关闭弹窗后仍可收任务，切换会话、关闭工作区或点击 **关闭此连接** 会停止接收。设备可以单独撤销。

手机和平板上的扫码、同网 HTTPS 和设备批准由 PadNote 的 Windows 连接助手负责。要在真机上使用，助手需要发现 `dsh` 实例，平板客户端也需要识别这个类型。配对和管理入口按需开启。[双方的合作提案](https://github.com/shiyan688/dsh-note-to-learn/issues/1) · [PadNote 设备端协议](https://github.com/shiyan688/padnote/blob/main/docs/CONNECTION_ASSISTANT_PROTOCOL.md)

## 电脑连接助手如何调用

本仓库提供 Python 标准库适配器 `integrations/padnote/dsh_provider.py`。助手与 DSH 运行在同一台电脑的同一用户下。调用 `DshProvider.discover()` 得到已由用户开启的工作区和会话。默认读取用户目录下的 `.dsh/storages/dsh-note-to-learn/padnote/active`，也支持 `DSH_HOME`。发现文件和其中的本机凭据仅供电脑助手使用。二维码继续使用助手签发的设备端载荷。

| 助手中的动作 | 桌面适配器 |
| --- | --- |
| 检测电脑实例 | 读取 `instance_id`、`workspace`、`session_id`，验证本机端点 |
| 用户在电脑批准平板 | `approve(connection_id, device_name)`，传助手为本次授权生成的连接 ID |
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

任务进入某次 DSH 对话轮次后，插件只读取该轮最终回答，以及本题专属目录中的 `result.png`。完成时保存图片快照，之后用户移动或编辑工作区原图也能取回已交付的版本。缺图、取消或混入另一条人工输入时，助手会得到相应任务状态。关闭工作区会取消待发送和未完成任务。完成的任务在同一工作区和会话重新开启后仍可由原授权读取。

## 两道函数题的验收

平板提交上面的极小值题，再用另一页和新任务 ID 提交 `y = -(x + 1)^2 + 4`。两题分别应收到开口向上、顶点为 `(2, -1)` 的图和开口向下、顶点为 `(-1, 4)` 的图。在电脑发送之前，平板可离开任务页，回来后用原 ID 查看进度。重连后重试提交，两次下载需与各自工作区产物的哈希相同。撤销设备后，原连接应失去读取权限。

仓库的 `test/padnote.test.mjs` 覆盖了第二题先完成、重复提交、跨设备访问、夹入其他对话、关闭工作区和撤销配对。

Windows 实测使用 E 盘 DSH Desktop 和本机助手协议测试端。两张图均从各自任务的下载接口取回，已对照顶点、开口方向和原文件 SHA-256。这组测试覆盖电脑端，平板真机的扫码和插回纸面仍需在 PadNote 接入后联调。[极小值题的回图](../test/fixtures/padnote/minimum.png) · [极大值题的回图](../test/fixtures/padnote/maximum.png)
