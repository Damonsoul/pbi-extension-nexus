//! Nexus · Rust 版应用入口库
//! 前端为 Python 原版 GUI（Bootstrap 布局 1:1 迁移）+ bridge.py 兼容层，
//! 后端为 Tauri commands（commands.rs 全量 + compat.rs Python 形状补齐）。

pub mod commands;
pub mod commands_bpa;
pub mod commands_chat;
pub mod compat;
pub mod core;
pub mod scheduler;
pub mod state;

use std::path::PathBuf;
use std::sync::Arc;
use tauri::Manager;

/// 为 WebView2 选择一个当前进程可写的数据目录。
///
/// Tauri 默认把数据目录放在 `%LOCALAPPDATA%\<identifier>` 下；在某些 Windows
/// 管理员保护 / 提升令牌场景下，该路径可能被 WebView2 的降权子进程拒绝访问，
/// 导致窗口创建阶段直接返回 `PermissionDenied (os error 5)`。
/// 这里优先使用显式环境变量或可执行文件同目录，并在真正创建窗口前验证可写性。
fn webview_data_dir() -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();

    // 用户可通过环境变量强制指定数据目录（最优先）。
    if let Some(p) = std::env::var_os("NEXUS_WEBVIEW_DATA_DIR") {
        candidates.push(PathBuf::from(p));
    }

    // 可执行文件同目录：绿色版 / 开发版通常可写。
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".webview-data"));
        }
    }

    let temp = std::env::temp_dir();
    candidates.push(temp.join("Nexus").join("WebView2"));
    candidates.push(temp.join("nexus-webview2"));

    if let Some(local) = dirs::data_local_dir() {
        candidates.push(local.join("Nexus").join("WebView2"));
    }
    candidates.push(PathBuf::from(r"C:\ProgramData\Nexus\WebView2"));
    candidates.push(PathBuf::from(r"C:\Temp\Nexus\WebView2"));
    candidates.push(PathBuf::from(r"C:\Users\Public\Nexus\WebView2"));

    for dir in candidates {
        if std::fs::create_dir_all(&dir).is_ok() {
            let probe = dir.join(".write-test");
            if std::fs::write(&probe, b"ok").is_ok() {
                let _ = std::fs::remove_file(probe);
                return dir;
            }
        }
    }

    // 全部失败时交给 Tauri 默认逻辑；若仍不可写会给出明确错误。
    temp.join("Nexus-WebView2-fallback")
}

pub fn run() {
    // 单实例：从桌面 / 外部工具 / 命令行再次启动时，第二进程把参数交给已运行的
    // 实例后立刻退出；回调中只做「显示主窗口 + 导航」，不再打开第二个窗口。
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // 日志优先初始化：后续所有初始化错误都能落到文件里。
            crate::core::logging::cleanup(crate::core::logging::DEFAULT_RETENTION_DAYS);
            crate::core::logging::info_with(
                "app",
                "应用启动",
                &[
                    ("version", env!("CARGO_PKG_VERSION").to_string()),
                    (
                        "exe",
                        std::env::current_exe()
                            .map(|p| p.to_string_lossy().to_string())
                            .unwrap_or_default(),
                    ),
                    (
                        "cache_dir",
                        crate::core::paths::cache_dir()
                            .to_string_lossy()
                            .to_string(),
                    ),
                ],
            );

            let state = Arc::new(state::AppState::new().map_err(|e| {
                crate::core::logging::error_with("app", "初始化状态失败", &[("err", e.clone())]);
                format!("初始化失败: {e}")
            })?);
            app.manage(state.clone());

            // 注册 Power BI 外部工具（nexus.pbitool.json）：失败不影响启动。
            crate::core::pbitool::register_on_startup();

            // 自动备份守护线程：读取 autobackup.json，异常不打断应用。
            let scheduler = Arc::new(scheduler::Scheduler::new());
            app.manage(scheduler.clone());
            scheduler::Scheduler::start(scheduler.clone(), app.handle().clone(), state.clone());

            // tauri.conf.json 中 create=false：在这里手动建窗并指定可写数据目录。
            let data_dir = webview_data_dir();
            let window = tauri::WebviewWindowBuilder::from_config(
                app.handle(),
                &app.config().app.windows[0],
            )?
            .data_directory(data_dir)
            .icon(tauri::image::Image::from_bytes(include_bytes!(
                "../icons/128x128.png"
            ))?)?
            .build()?;
            let _ = window;

            // 系统托盘：右键菜单直达页面；左键显示动态信息弹层（再点窗口或菜单关闭）。
            // Tauri 的原生托盘菜单不支持动态文本刷新，这里用一个轻量 Webview 窗口
            // 承载信息卡，内嵌 HTML 由前端渲染，避免维护两套状态。
            use tauri::{
                menu::{Menu, MenuItem},
                tray::{TrayIconBuilder, TrayIconEvent},
                Emitter, Manager,
            };
            let show = MenuItem::with_id(app, "show", "打开 Nexus", true, None::<&str>)?;
            let nav_model = MenuItem::with_id(app, "nav-model", "模型视图", true, None::<&str>)?;
            let nav_chat = MenuItem::with_id(app, "nav-chat", "智能对话", true, None::<&str>)?;
            let nav_news = MenuItem::with_id(app, "nav-news", "资讯", true, None::<&str>)?;
            let nav_settings = MenuItem::with_id(app, "nav-settings", "设置", true, None::<&str>)?;
            let status = MenuItem::with_id(app, "status", "查看运行状态", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &show,
                    &nav_model,
                    &nav_chat,
                    &nav_news,
                    &nav_settings,
                    &status,
                    &quit,
                ],
            )?;
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))
                .or_else(|_| tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png")))
                .map_err(|e| format!("托盘图标加载失败: {e}"))?;
            let _tray = TrayIconBuilder::with_id("main-tray")
                .icon(icon)
                .menu(&menu)
                .tooltip("Nexus")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    let nav = match event.id.as_ref() {
                        "show" => Some("model"),
                        "nav-model" => Some("model"),
                        "nav-chat" => Some("chat"),
                        "nav-news" => Some("news"),
                        "nav-settings" => Some("settings"),
                        "status" => Some("__status__"),
                        "quit" => {
                            app.exit(0);
                            None
                        }
                        _ => None,
                    };
                    if let Some(page) = nav {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                            // 前端监听 nexus:tray-navigate 事件完成页面切换 / 状态弹窗。
                            let _ = w.emit("nexus:tray-navigate", page);
                        }
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                            let _ = w.emit("nexus:tray-navigate", "__status__");
                        }
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // 点关闭按钮 = 隐藏到托盘（退出走托盘菜单「退出」）。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            // 配置
            commands::config_get,
            commands::config_set,
            commands::config_reset_profile,
            // DAX
            commands::dax_search_functions,
            commands::dax_categories,
            commands::dax_list_functions,
            commands::dax_get_function,
            commands::dax_format,
            commands::ti_list_presets,
            commands::ti_load_preset,
            commands::ti_build,
            // 工具权限
            commands::tool_registry_get,
            commands::tool_registry_save,
            // 会话
            commands::conv_list,
            commands::conv_new,
            commands::conv_get,
            commands::conv_delete,
            commands::conv_rename,
            commands::conv_save,
            commands::conv_save_usage,
            commands::conv_save_record,
            commands::conv_auto_title,
            // 对话流
            commands::chat_stream,
            commands::chat_stop,
            // 云端 Power BI 报表
            commands::cloud_login,
            commands::cloud_status,
            commands::cloud_logout,
            commands::cloud_get_remembered,
            commands::cloud_list_remembered,
            commands::cloud_use_remembered,
            commands::cloud_delete_remembered,
            commands::cloud_clear_remembered,
            commands::cloud_list_workspaces,
            commands::cloud_list_reports,
            commands::cloud_open_report,
            commands::cloud_query_dax,
            commands::cloud_model_schema,
            commands::cloud_ai_chat,
            // 对话增强（纯逻辑包装：编辑/分支导航/压缩/路径识别/版本徽章）
            commands_chat::chat_edit_message,
            commands_chat::chat_navigate_message,
            commands_chat::chat_split_for_compact,
            commands_chat::chat_apply_compact,
            commands_chat::chat_should_auto_compact,
            commands_chat::chat_find_file_paths,
            commands_chat::chat_siblings_badges,
            // 工具展示 / 系统
            commands::util_schema_mermaid,
            commands::util_search_markdown,
            commands::util_open_url,
            commands::util_open_file,
            commands::util_save_text,
            commands::app_info,
            commands::pbitool_register,
            commands::pbitool_unregister,
            commands::updater_check,
            commands::updater_install,
            commands::updater_launch_installer,
            commands::app_exit,
            commands::util_self_check,
            // 日志与诊断（错误弹窗）
            commands::log_tail,
            commands::log_export,
            commands::log_open,
            commands::log_write,
            commands::util_copy_text,
            // 备份 / 同步
            commands::backup_export,
            commands::backup_import,
            commands::backup_now,
            commands::backup_list,
            commands::backup_restore,
            // PBIP 项目
            commands::pbip_info,
            commands::pbip_scan,
            commands::pbip_tmdl_list,
            commands::pbip_tmdl_read,
            commands::pbip_tmdl_write,
            commands::pbip_pages,
            commands::pbip_visuals,
            commands::pbip_theme_apply,
            commands::pbip_measure_add,
            commands::pbip_measure_update,
            commands::pbip_measure_delete,
            commands::pbip_measure_batch_delete,
            commands::pbip_measure_folder,
            commands::pbip_measure_lineage,
            commands::pbip_measure_lineage_mermaid,
            commands::pbip_all_measures_lineage,
            commands::pbip_measure_lineage_dependents,
            // 技能包
            commands::skill_list,
            commands::skill_import,
            commands::skill_delete,
            commands::skill_resolve,
            commands::skill_prompt,
            commands::skill_build_block,
            // 本地函数库
            commands::lib_packages,
            commands::lib_read,
            commands::lib_save_function,
            commands::lib_delete_function,
            commands::lib_save_code,
            commands::lib_market_tree,
            commands::lib_market_package,
            commands::lib_install,
            commands::lib_import,
            commands::lib_export,
            commands::lib_update_meta,
            commands::lib_delete_package,
            commands::lib_meta_parse_manifest,
            commands::lib_meta_validate_dir,
            commands::lib_meta_resolve_market,
            commands::lib_meta_validate_zip,
            commands::lib_meta_slug,
            commands::lib_meta_semver,
            // 联网搜索与网页抓取
            commands::web_search,
            commands::web_fetch,
            commands::web_test,
            // Agnes AI
            commands::agnes_test,
            commands::agnes_chat,
            commands::agnes_image,
            commands::agnes_understand,
            commands::agnes_understand_local,
            // 远程内容
            commands::remote_dashboard,
            commands::remote_articles,
            commands::remote_about,
            commands::remote_dashboard_status,
            commands::remote_dashboard_mark,
            commands::remote_about_status,
            commands::remote_about_mark,
            // HTML 图表主题
            commands::html_themes,
            commands::html_theme_preview,
            commands::hc_build_trend_dax,
            commands::hc_build_share_ring_dax,
            commands::hc_build_bar_dax,
            commands::hc_build_kpi_row_dax,
            commands::hc_chart_html,
            commands::hc_add_html_page,
            commands::hc_chart_presets,
            commands::hc_build_chart_dax,
            commands::hc_chart_block_names,
            commands::hc_guide_items_for_recipe,
            commands::hc_component_css,
            commands::hc_full_style_html,
            // 供应商与错误提示
            commands::provider_meta,
            commands::provider_list,
            commands::validate_provider,
            commands::list_models,
            commands::error_classify,
            commands::error_mark,
            // 字段参数（TMDL 离线）
            commands::fp_parse,
            commands::fp_build,
            commands::fp_upsert,
            commands::fp_delete,
            commands::fp_usage,
            // 系统提示词
            commands::prompt_system,
            commands::prompt_tool_intro,
            // 聊天核心：附件与消息规范化
            commands::chat_attachment_types,
            commands::chat_validate_attachments,
            commands::chat_attachment_from_path,
            commands::chat_attachment_content,
            commands::mcp_exe_path,
            commands::mcp_token_get_or_create,
            commands::mcp_token_regenerate,
            commands::chat_normalize_message,
            // Token 用量
            commands::token_info,
            commands::token_reset,
            commands::token_add_call,
            // 后台调度
            scheduler::scheduler_status,
            // 实时模型 XMLA
            commands::dotnet_status,
            commands::scan_ports,
            commands::xmla_catalogs,
            commands::xmla_connect,
            commands::xmla_dax,
            commands::xmla_column_values,
            commands::xmla_available,
            commands::xmla_model_tree,
            // 模型体检（BPA）
            commands_bpa::bpa_scan,
            commands_bpa::bpa_apply_fix,
            commands::xmla_add_measure,
            commands::xmla_update_measure,
            commands::xmla_delete_measure,
            // 模型视图维护操作（TMSL）
            commands::model_batch_replace,
            commands::model_set_measures_folder,
            commands::model_batch_delete,
            commands::model_add_last_refresh,
            commands::model_update_holidays,
            commands::model_create_date_table,
            commands::model_generate_ti,
            commands::model_measure_dependents,
            // TOM/CLR PowerShell + MSOLAP TCP 降级
            commands::tom_add_measure_ps,
            commands::tom_update_measure_ps,
            commands::tom_delete_measure_ps,
            commands::tom_dotnet_snippet,
            commands::msolap_tcp_reachable,
            commands::msolap_execute_tcp,
            commands::msolap_execute_adomd,
            commands::msolap_connection_string,
            // 远端同步
            commands::sync_status,
            commands::sync_configure,
            commands::sync_configure_fields,
            commands::sync_now,
            commands::sync_upload,
            commands::sync_reset_state,
            // 消息平台（Telegram / Discord / 飞书 / 企业微信）
            commands::msg_send,
            // Python API 兼容层（compat.rs）
            compat::set_current_pbi_name,
            compat::pbi_conn_args,
            compat::model_all_measures_lineage,
            compat::model_measure_lineage,
            compat::model_measures_lineage,
            compat::model_column_lineage,
            compat::model_table_lineage,
            compat::model_measure_dependents_compat,
            compat::remote_article_status,
            compat::remote_article_mark,
            compat::tool_approval_respond,
            compat::chat_compact_session,
            compat::chat_message_edit_impl,
            compat::chat_message_navigate_impl,
            compat::backup_undo_impl,
            compat::backup_auto_config_impl,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
