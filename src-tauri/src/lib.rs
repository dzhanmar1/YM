mod audio_device;
mod auth;
mod commands;
mod db;
mod discord_rpc;
mod http;
mod library;
mod lyrics;
mod models;
mod proxy;
mod rotor;

use commands::*;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        // Must be registered FIRST so launching a second instance focuses the existing window/tray copy
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            restore_main_window_nonblocking(app);
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());

    let builder = builder.plugin(tauri_plugin_opener::init());

    builder
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to get app data directory")
                .to_string_lossy()
                .to_string();

            if let Err(e) = db::init_db(&data_dir) {
                eprintln!("Failed to initialize database: {}", e);
            }

            if let Err(e) = proxy::init_proxy(&data_dir) {
                eprintln!("Failed to initialize streaming proxy: {}", e);
            }

            #[cfg(desktop)]
            {
                let play_i = MenuItem::with_id(app, "play_pause", "Воспроизведение / Пауза", true, None::<&str>)?;
                let next_i = MenuItem::with_id(app, "next_track", "Следующий трек", true, None::<&str>)?;
                let prev_i = MenuItem::with_id(app, "prev_track", "Предыдущий трек", true, None::<&str>)?;
                let sep_controls = PredefinedMenuItem::separator(app)?;

                let open_i = MenuItem::with_id(app, "open_main", "Открыть YM", true, None::<&str>)?;
                let mini_i = MenuItem::with_id(app, "toggle_mini", "Мини-плеер", true, None::<&str>)?;
                let sep_i = PredefinedMenuItem::separator(app)?;
                let quit_i = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;

                let menu = Menu::with_items(app, &[
                    &play_i,
                    &next_i,
                    &prev_i,
                    &sep_controls,
                    &open_i,
                    &mini_i,
                    &sep_i,
                    &quit_i,
                ])?;

                if let Some(icon) = app.default_window_icon() {
                    let _tray = TrayIconBuilder::with_id("main_tray")
                        .icon(icon.clone())
                        .menu(&menu)
                        .show_menu_on_left_click(false)
                        .tooltip("YM Desktop")
                        .on_menu_event(|app, event| match event.id.as_ref() {
                            "play_pause" => {
                                let app_c = app.clone();
                                tauri::async_runtime::spawn(async move {
                                    let _ = cmd_mini_action(app_c, "toggle_play".to_string(), None).await;
                                });
                            }
                            "next_track" => {
                                let app_c = app.clone();
                                tauri::async_runtime::spawn(async move {
                                    let _ = cmd_mini_action(app_c, "next".to_string(), None).await;
                                });
                            }
                            "prev_track" => {
                                let app_c = app.clone();
                                tauri::async_runtime::spawn(async move {
                                    let _ = cmd_mini_action(app_c, "prev".to_string(), None).await;
                                });
                            }
                            "open_main" => {
                                restore_main_window_nonblocking(app);
                            }
                            "toggle_mini" => {
                                show_mini_window_nonblocking(app, None, None);
                            }
                            "quit" => {
                                app.exit(0);
                            }
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, event| {
                            if let TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            } = event
                            {
                                let app = tray.app_handle();
                                restore_main_window_nonblocking(app);
                            }
                        })
                        .build(app)?;
                }

                if let Some(mini) = app.get_webview_window("mini") {
                    let app_handle = app.handle().clone();
                    mini.on_window_event(move |event| {
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            api.prevent_close();
                            restore_main_window_nonblocking(&app_handle);
                        }
                    });
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Auth
            cmd_login,
            cmd_check_auth,
            cmd_logout,
            cmd_extract_token_from_cookies,
            // Stream, Audio Device & Cache
            cmd_get_stream_url,
            cmd_get_external_proxy_url,
            cmd_get_stream_info,
            cmd_get_audio_output_device,
            cmd_get_cache_stats,
            cmd_set_cache_settings,
            cmd_get_cached_track_ids,
            cmd_cache_track_manual,
            cmd_remove_cached_track,
            cmd_clear_cache,
            // Lyrics
            cmd_get_lyrics,
            // Rotor («Моя волна») & Listening History
            cmd_start_my_wave,
            cmd_start_custom_wave,
            cmd_start_entity_wave,
            cmd_get_station_tracks,
            cmd_get_rotor_session_tracks,
            cmd_send_rotor_feedback,
            cmd_report_play_audio,
            cmd_get_yandex_history,
            // Library, Artists, Albums & Landing
            cmd_get_landing,
            cmd_get_liked_track_ids,
            cmd_get_tracks_by_ids,
            cmd_get_liked_tracks,
            cmd_get_liked_artists,
            cmd_get_similar_tracks,
            cmd_like_track,
            cmd_unlike_track,
            cmd_get_liked_album_ids,
            cmd_like_album,
            cmd_unlike_album,
            cmd_get_user_playlists,
            cmd_get_playlist_tracks,
            cmd_get_artist,
            cmd_get_album,
            // Search
            cmd_search,
            cmd_get_suggestions,
            // Audio Quality & Equalizer
            cmd_set_audio_quality,
            cmd_get_audio_quality,
            cmd_save_equalizer,
            cmd_load_equalizer,
            // App Updates
            cmd_check_github_release,
            cmd_download_release_asset,
            // Window Management
            cmd_show_mini_player,
            cmd_hide_mini_player,
            cmd_mini_action,
            cmd_emit_player_state,
            cmd_emit_player_time,
            cmd_resize_mini,
            cmd_resize_mini_anchored,
            cmd_restore_main,
            cmd_update_tray_tooltip,
            // Discord Rich Presence & External Metadata
            cmd_discord_rpc_update,
            cmd_discord_rpc_clear,
            cmd_get_artist_meta,
            cmd_get_album_meta,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
