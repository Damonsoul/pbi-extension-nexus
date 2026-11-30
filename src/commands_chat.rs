//! Tauri command wrappers for the pure-logic `core::chat_mutations` module.
//!
//! All real logic lives in `rust/src/core/chat_mutations.rs` (unit-tested, no
//! I/O, no Tauri dependency). These wrappers only marshal `serde_json::Value`
//! across the IPC boundary and map the module's `FileLink` / `SiblingsBadge`
//! structs into plain JSON objects so the frontend never needs to know Rust
//! type names.

use serde_json::{json, Value};

use crate::core::chat_mutations;

#[tauri::command]
pub fn chat_edit_message(
    record: Value,
    index: usize,
    new_content: Value,
    new_attachments: Option<Value>,
) -> Result<Value, String> {
    chat_mutations::edit_message(&record, index, &new_content, new_attachments.as_ref())
}

#[tauri::command]
pub fn chat_navigate_message(
    record: Value,
    index: usize,
    direction: String,
) -> Result<Value, String> {
    chat_mutations::navigate_message(&record, index, &direction)
}

#[tauri::command]
pub fn chat_split_for_compact(record: Value, keep_recent: usize) -> Value {
    let (prefix, to_summarize, recent) = chat_mutations::split_for_compact(&record, keep_recent);
    json!({ "prefix": prefix, "to_summarize": to_summarize, "recent": recent })
}

#[tauri::command]
pub fn chat_apply_compact(
    record: Value,
    summary: String,
    keep_recent: usize,
) -> Result<Value, String> {
    chat_mutations::apply_compact(&record, &summary, keep_recent)
}

#[tauri::command]
pub fn chat_should_auto_compact(
    record: Value,
    context_limit: usize,
    ratio: f64,
    est_tokens: usize,
) -> bool {
    chat_mutations::should_auto_compact(&record, context_limit, ratio, est_tokens)
}

#[tauri::command]
pub fn chat_find_file_paths(text: String) -> Vec<Value> {
    chat_mutations::find_file_paths(&text)
        .into_iter()
        .map(|l| json!({ "start": l.start, "end": l.end, "path": l.path }))
        .collect()
}

#[tauri::command]
pub fn chat_siblings_badges(record: Value) -> Vec<Value> {
    chat_mutations::siblings_badges(&record)
        .into_iter()
        .map(|b| json!({ "index": b.index, "active": b.active, "total": b.total }))
        .collect()
}
