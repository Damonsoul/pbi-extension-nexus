// Nexus — Rust/Tauri rewrite entry point.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    nexus_rust::run();
}
