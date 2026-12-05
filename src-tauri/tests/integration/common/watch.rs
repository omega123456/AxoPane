use std::sync::{Arc, Mutex};

use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::SetTabWatchRequest;
use axopane_lib::watch::{DirPatch, TabWatchArm, WatchEmitters, WatchService, WatchTarget};

use crate::common::ipc_harness::as_state;

macro_rules! watch_fixtures {
    () => {
        pub fn watch_target(root: &::std::path::Path) -> WatchTarget {
            WatchTarget {
                tab_id: $crate::common::LEFT_TAB.to_string(),
                path: $crate::common::fs_fixtures::path_text(root),
                sort_key: ::axopane_lib::fs::SortKey::Name,
                sort_direction: ::axopane_lib::fs::SortDirection::Asc,
                filter: String::new(),
                show_hidden: true,
                include_item_counts: true,
            }
        }

        pub fn watched_tab(target: WatchTarget) -> TabWatchArm {
            TabWatchArm {
                target: Some(target),
                listing_seed_entries: None,
                entries: None,
            }
        }

        pub fn noop_emitters() -> WatchEmitters {
            WatchEmitters {
                patch: ::std::sync::Arc::new(|_| {}),
                error: ::std::sync::Arc::new(|_, _| {}),
            }
        }
    };
}

pub(crate) use watch_fixtures;

watch_fixtures!();

pub struct RecordedError {
    pub path: String,
    pub message: String,
}

#[derive(Default)]
pub struct RecordingEmitters {
    pub patches: Arc<Mutex<Vec<DirPatch>>>,
    pub errors: Arc<Mutex<Vec<RecordedError>>>,
}

impl RecordingEmitters {
    pub fn emitters(&self) -> WatchEmitters {
        let patches = Arc::clone(&self.patches);
        let errors = Arc::clone(&self.errors);
        WatchEmitters {
            patch: Arc::new(move |patch| patches.lock().expect("patches lock").push(patch)),
            error: Arc::new(move |path, message| {
                let recorded = RecordedError { path, message };
                errors.lock().expect("errors lock").push(recorded);
            }),
        }
    }

    pub fn has_no_patches(&self) -> bool {
        self.patches.lock().expect("patches lock").is_empty()
    }

    pub fn has_no_errors(&self) -> bool {
        self.errors.lock().expect("errors lock").is_empty()
    }
}

pub fn set_watch(
    watch_service: &Arc<WatchService>,
    target: Option<WatchTarget>,
) -> Result<(), String> {
    commands::set_tab_watch(
        SetTabWatchRequest {
            target,
            entries: None,
        },
        as_state(watch_service),
    )
}
