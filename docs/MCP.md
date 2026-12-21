# nexus-mcp — Power BI Agent MCP server

`nexus-mcp` is a stdio MCP server bundled with Nexus. It exposes live Power BI semantic-model capabilities to any MCP client, including Claude Desktop, Claude Code and other agents.

`nexus-mcp` 是 Nexus 内置的 stdio MCP 服务器，可把实时 Power BI 语义模型能力开放给 Claude Desktop、Claude Code 以及其他 MCP 客户端。

## Build / 构建

```powershell
cargo build --release --bin nexus-mcp
# target\release\nexus-mcp.exe
```

Self-check (prints version and running Power BI instances, without entering the stdio loop):

```powershell
target\release\nexus-mcp.exe --health
```

## Configure in another agent / 在其他 Agent 中配置

### Claude Desktop

Open `claude_desktop_config.json` and add:

```json
{
  "mcpServers": {
    "nexus": {
      "command": "D:\\path\\to\\nexus-mcp.exe",
      "args": []
    }
  }
}
```

Restart Claude Desktop after saving.

### Claude Code

Register the server with:

```powershell
claude mcp add nexus -- D:\path\to\nexus-mcp.exe
```

Check that it is connected:

```powershell
claude mcp list
```

### Other MCP clients

Use stdio transport and run:

```powershell
D:\path\to\nexus-mcp.exe
```

The process speaks JSON-RPC 2.0 over stdin/stdout. It supports `initialize`, `tools/list`, `tools/call` and `ping`.

## Tools / 工具清单

| Tool | Description |
|---|---|
| `list_running_pbi_instances` | List running Power BI Desktop instances (port, window title, PID) |
| `connect_to_pbi` | Connect to a port; auto-scans when no port is given |
| `execute_dax_query` | Execute a DAX query (`EVALUATE`) and return rows |
| `get_model_overview` | Read model structure: tables, columns and measures |
| `preview_table_data` | Preview the first N rows of a table |
| `get_measure_lineage` | Lineage for one measure (Mermaid plus dependency details) |
| `get_all_measures_lineage` | Mermaid dependency graph for all measures |
| `add_measure` / `update_measure` / `delete_measure` / `batch_delete_measures` | Measure CRUD on the live model |
| `get_local_function_code` / `list_local_dax_library` | Read the local DAX function library |

## Write token / 写操作令牌

Read tools work without any token. Write tools (`add_measure`, `update_measure`, `delete_measure`, `batch_delete_measures`, `install_library_package`, and the local DAX library create/update/patch/delete tools) require `NEXUS_MCP_TOKEN` to be set in the `nexus-mcp` process environment and passed in the tool call (`params.token` or `arguments.token`). When the variable is not set, every write call is rejected.

Open Nexus → Settings → Integrations → MCP server setup to generate the token. It is generated locally, stored in the Nexus config (`mcp_token`), and already embedded in every configuration snippet on that page. Regenerating creates a new token immediately; copy the snippets again and restart the agent so existing clients pick it up.

读工具无需令牌。写工具（新增/更新/删除度量值、批量删除、安装函数库包及本地 DAX 函数库增删改）要求 `nexus-mcp` 进程环境变量中设置 `NEXUS_MCP_TOKEN`，并在工具调用中携带相同的 `token`（`params.token` 或 `arguments.token`）；未设置时所有写操作一律拒绝。

令牌在 Nexus「系统设置 → Integrations → MCP 服务器配置」中生成，保存在本机 Nexus 配置（`mcp_token`），页面上的各客户端配置片段已自动带入。重新生成后旧令牌立即失效，需要重新复制片段并重启 Agent。

## Transport and fallback / 传输与降级

- Connection path: HTTP XMLA (`http://localhost:{port}/xmla`, 3-second probe) first, then PowerShell + ADOMD.NET (MSOLAP TCP).
- Connection state (port/catalog) is cached in `%APPDATA%\Nexus\mcp-session.json`, so later calls do not need to reconnect.
- Model tree reads use the same dual path: `tom_write::model_tree` (HTTP) then `xmla::model_tree_via_adomd` (DMV).

## Session isolation / 会话隔离

`nexus-mcp` is a separate process and does not use the Tauri state of the Nexus desktop app. Both can connect to the same Power BI Desktop instance at the same time. Read-only queries are safe to run concurrently; serialize measure write operations.
