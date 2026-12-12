# dsh-tool-session-ops

为 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness)（DSH）提供**面向 agent 的会话管理工具**。注册两个工具，供 profile 内任意 agent 通过官方宿主服务管理其他会话——不直接改文件、不做危险的存储写入。

| 工具 | 功能 |
|---|---|
| `session_rename(session_id, title)` | 将会话重命名为新标题（`ctx.sessionController.rename`） |
| `session_archive(session_id, archived, stop_activity?)` | 归档或恢复会话（`ctx.workspaceRegistry.archiveSession` / `unarchiveSession`） |

> 名称与能力均来自 DSH 自身的宿主 API。其他工作区的会话也可访问，具体以控制器接受的为准。

## 安装

将它作为一个 bundle 装进某个 DSH profile（Web/Desktop）。推荐使用 profile 的**插件管理器**，它会同时安装包并挂载工具行：

- **Web 界面：**「插件」页 →「添加插件」→ 输入已发布的包名 `dsh-tool-session-ops`。
- **程序化：** `plugin_manager`，`action: install_bundle`，`target: dsh-tool-session-ops`。

手动安装时，把发布的包加入 profile，并在 `cordis.patch.yml` 挂载它的行：

```yaml
- insert:
    - id: tool-session-ops
      name: 'dsh-tool-session-ops'
```

安装后请**新开会话**——每个会话的工具集在创建时固定，新工具会出现在新会话中。

## 使用

安装后 agent 自动获得这些工具。典型调用：

```
session_rename({ session_id: "session-abc", title: "Recap of Sept" })
session_archive({ session_id: "session-abc", archived: true })
session_archive({ session_id: "session-abc", archived: false })
```

- `session_rename` 需要非空白 `title`。
- `session_archive` 的 `archived: true` 表示归档，`false` 表示恢复。
- `stop_activity: true` 在归档活动会话时同时停止其运行中的工作，而非拒绝。
- 给已归档会话改名会以 `SESSION_OPS_ARCHIVED` 失败。

## 实现说明

- 仅使用注入插件的官方宿主服务（`ctx.sessionController`、`ctx.workspaceRegistry`），从不直接读改 `$DSH_HOME/sessions`。
- 纯 ESM JavaScript 编写，无需构建。
- 要求 profile 已挂载 `@deepseek-ai/dsh-api-session-controller` 与 `@deepseek-ai/dsh-workspace`（标准的 `dsh-web-app` bundle 已提供两者）。

## 开发

```bash
# 校验入口语法与 locale JSON
npm run prepublishOnly
```

关于 bundle 的安装方式，可参考 DeepSeek Harness 的 `official-plugins` 技能或 `docs/plugin-development.md`。

## 许可证

MIT
