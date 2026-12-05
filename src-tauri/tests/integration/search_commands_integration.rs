use std::sync::Arc;

use axopane_lib::ipc::commands;
use axopane_lib::ipc::types::{
    SearchPageRequest, SearchQueryRequest, SearchRejection, SearchScope,
};
use axopane_lib::search::service::SearchService;
use axopane_lib::size::everything::EverythingRow;
use tauri::Manager;
use tauri::test::mock_builder;

use crate::common::ipc_harness::build_mock_app;
use crate::common::search::{everything_backend, everything_row};

fn service() -> Arc<SearchService> {
    let rows: Vec<EverythingRow> = (0..55)
        .map(|index| everything_row(r"D:\Work", &format!("report-{index:02}.docx")))
        .collect();
    Arc::new(SearchService::new(everything_backend(rows), None))
}

#[test]
fn search_commands_query_page_and_close() {
    let app = build_mock_app(mock_builder().manage(service()));
    let first = commands::search_query(
        SearchQueryRequest {
            query: "report".into(),
            include_hidden: false,
            scope: SearchScope::All,
        },
        app.state::<Arc<SearchService>>(),
    )
    .expect("first page");
    assert_eq!((first.total, first.items.len()), (55, 50));

    let next = commands::search_page(
        SearchPageRequest {
            query_id: first.query_id,
            offset: 50,
        },
        app.state::<Arc<SearchService>>(),
    )
    .expect("next page");
    assert_eq!(next.items.len(), 5);

    commands::search_close(app.state::<Arc<SearchService>>());
    assert_eq!(
        commands::search_page(
            SearchPageRequest {
                query_id: first.query_id,
                offset: 0,
            },
            app.state::<Arc<SearchService>>(),
        ),
        Err(SearchRejection::Stale)
    );
}
