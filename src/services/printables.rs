use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

const PAGE_SIZE: usize = 36;

#[derive(Clone, Debug, Serialize)]
pub struct PrintablesSearchResult {
    pub items: Vec<PrintablesItem>,
    pub status: String,
    pub total_count: Option<u64>,
    pub next_cursor: Option<String>,
    pub has_more: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct PrintablesItem {
    pub id: String,
    pub title: String,
    pub author: String,
    pub stats: String,
    pub cover_url: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct PrintablesStl {
    pub id: String,
    pub name: String,
    pub size_label: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct PrintablesDetail {
    pub id: String,
    pub title: String,
    pub author: String,
    pub stats: String,
    pub description: String,
    pub image_urls: Vec<String>,
    pub stls: Vec<PrintablesStl>,
}

fn http_agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(std::time::Duration::from_secs(4))
            .timeout_read(std::time::Duration::from_secs(12))
            .build()
    })
}

#[derive(Serialize)]
struct GraphqlRequest<'a> {
    query: &'a str,
    variables: serde_json::Value,
}

#[derive(Deserialize)]
struct GraphqlResponse {
    data: Option<GraphqlData>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GraphqlData {
    search_prints2: Option<PrintList>,
    more_prints: Option<PrintList>,
    print: Option<PrintDetailRaw>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintList {
    items: Vec<PrintItemRaw>,
    total_count: Option<u64>,
    cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintItemRaw {
    id: String,
    name: String,
    likes_count: Option<u64>,
    download_count: Option<u64>,
    user: Option<PrintUser>,
    image: Option<PrintImage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintDetailRaw {
    id: String,
    name: String,
    summary: Option<String>,
    description: Option<String>,
    likes_count: Option<u64>,
    download_count: Option<u64>,
    user: Option<PrintUser>,
    images: Option<Vec<PrintImage>>,
    stls: Option<Vec<PrintStlRaw>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintStlRaw {
    id: String,
    name: String,
    file_size: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintUser {
    public_username: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintImage {
    file_path: Option<String>,
}

fn format_count(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out.chars().rev().collect()
}

fn error_result(status: String) -> PrintablesSearchResult {
    PrintablesSearchResult {
        items: Vec::new(),
        status,
        total_count: None,
        next_cursor: None,
        has_more: false,
    }
}

/// Queries Printables' public GraphQL API (`morePrints` for trending, `searchPrints2` for search).
pub fn search_models(query: &str, offset: usize, cursor: Option<&str>) -> PrintablesSearchResult {
    let trimmed = query.trim();
    let is_search = !trimmed.is_empty();
    let (gql_query, variables) = if !is_search {
        let cursor_val = cursor.map(str::trim).filter(|c| !c.is_empty());
        (
            "query Trending($limit: Int!, $cursor: String) { morePrints(limit: $limit, cursor: $cursor, ordering: \"-likes_count_7_days\") { cursor items { id name likesCount downloadCount user { publicUsername } image { filePath } } } }",
            serde_json::json!({ "limit": PAGE_SIZE, "cursor": cursor_val }),
        )
    } else {
        (
            "query Search($q: String!, $limit: Int!, $offset: Int!) { searchPrints2(query: $q, printType: print, limit: $limit, offset: $offset, ordering: best_match) { totalCount items { id name likesCount downloadCount user { publicUsername } image { filePath } } } }",
            serde_json::json!({ "q": trimmed, "limit": PAGE_SIZE, "offset": offset }),
        )
    };

    let body = GraphqlRequest {
        query: gql_query,
        variables,
    };

    let resp = http_agent()
        .post("https://api.printables.com/graphql/")
        .set("Content-Type", "application/json")
        .set("User-Agent", "mm-dashboard/0.1")
        .send_json(&body);

    match resp {
        Ok(r) => match r.into_json::<GraphqlResponse>() {
            Ok(parsed) => {
                let list = parsed
                    .data
                    .and_then(|d| d.search_prints2.or(d.more_prints));

                let total_count = list.as_ref().and_then(|l| l.total_count);
                let next_cursor = list
                    .as_ref()
                    .and_then(|l| l.cursor.as_deref())
                    .map(str::trim)
                    .filter(|c| !c.is_empty())
                    .map(str::to_string);
                let raw_items = list.map(|l| l.items).unwrap_or_default();

                let count = raw_items.len();
                let items: Vec<PrintablesItem> = raw_items
                    .into_iter()
                    .map(|p| {
                        let author = p
                            .user
                            .and_then(|u| u.public_username)
                            .unwrap_or_else(|| "Maker".into());
                        let likes = p.likes_count.unwrap_or(0);
                        let dls = p.download_count.unwrap_or(0);
                        let cover_url = p
                            .image
                            .and_then(|i| i.file_path)
                            .map(|fp| format!("https://media.printables.com/{}", fp.replace(' ', "%20")))
                            .unwrap_or_default();

                        PrintablesItem {
                            id: p.id,
                            title: p.name,
                            author,
                            stats: format!("♥ {likes} · ↓ {dls}"),
                            cover_url,
                        }
                    })
                    .collect();

                let has_more = if is_search {
                    total_count.map_or(count == PAGE_SIZE, |total| {
                        ((offset + count) as u64) < total && count > 0
                    })
                } else {
                    next_cursor.is_some() && count > 0
                };

                let status = if let Some(total) = total_count {
                    if count == 0 {
                        format!("Live Printables ({} results)", format_count(total))
                    } else {
                        let start = offset + 1;
                        let end = offset + count;
                        format!(
                            "Live Printables ({}–{} of {})",
                            format_count(start as u64),
                            format_count(end as u64),
                            format_count(total)
                        )
                    }
                } else {
                    format!("Live Printables ({count} results)")
                };

                PrintablesSearchResult {
                    items,
                    status,
                    total_count,
                    next_cursor,
                    has_more,
                }
            }
            Err(e) => error_result(format!("Parse error: {e}")),
        },
        Err(e) => error_result(format!("Network error: {e}")),
    }
}

/// Fetches full project details (all photos, description, and STL files) for a model ID.
pub fn fetch_project_detail(id: &str) -> Result<PrintablesDetail, String> {
    let body = GraphqlRequest {
        query: "query Detail($id: ID!) { print(id: $id) { id name summary description likesCount downloadCount user { publicUsername } images { filePath } stls { id name fileSize } } }",
        variables: serde_json::json!({ "id": id }),
    };

    let resp = http_agent()
        .post("https://api.printables.com/graphql/")
        .set("Content-Type", "application/json")
        .set("User-Agent", "mm-dashboard/0.1")
        .send_json(&body)
        .map_err(|e| format!("Network error: {e}"))?;

    let parsed = resp
        .into_json::<GraphqlResponse>()
        .map_err(|e| format!("Parse error: {e}"))?;

    let p = parsed
        .data
        .and_then(|d| d.print)
        .ok_or_else(|| "Model not found".to_string())?;

    let author = p
        .user
        .and_then(|u| u.public_username)
        .unwrap_or_else(|| "Maker".into());
    let likes = p.likes_count.unwrap_or(0);
    let dls = p.download_count.unwrap_or(0);

    let summary = p.summary.unwrap_or_default();
    let desc_raw = p.description.unwrap_or_default();
    let clean_desc = strip_html(&desc_raw);
    let description = if summary.trim().is_empty() {
        clean_desc
    } else if clean_desc.trim().is_empty() {
        summary
    } else {
        format!("{}\n\n{}", summary.trim(), clean_desc.trim())
    };

    let image_urls = p
        .images
        .unwrap_or_default()
        .into_iter()
        .filter_map(|img| img.file_path)
        .take(10)
        .map(|fp| format!("https://media.printables.com/{}", fp.replace(' ', "%20")))
        .collect();

    let stls = p
        .stls
        .unwrap_or_default()
        .into_iter()
        .map(|s| PrintablesStl {
            id: s.id,
            name: s.name,
            size_label: format_bytes(s.file_size.unwrap_or(0)),
        })
        .collect();

    Ok(PrintablesDetail {
        id: p.id,
        title: p.name,
        author,
        stats: format!("♥ {likes} · ↓ {dls}"),
        description,
        image_urls,
        stls,
    })
}

/// Resolves a temporary Printables STL download URL via `getDownloadLink` and fetches its bytes.
pub fn fetch_stl_bytes(print_id: &str, stl_id: &str) -> Result<Vec<u8>, String> {
    let body = GraphqlRequest {
        query: "mutation GetLink($id: ID!, $printId: ID!) { getDownloadLink(id: $id, fileType: stl, printId: $printId, source: model_detail) { ok output { link } } }",
        variables: serde_json::json!({ "id": stl_id, "printId": print_id }),
    };

    let resp = http_agent()
        .post("https://api.printables.com/graphql/")
        .set("Content-Type", "application/json")
        .set("User-Agent", "mm-dashboard/0.1")
        .send_json(&body)
        .map_err(|e| format!("GraphQL error: {e}"))?;

    let val: serde_json::Value = resp.into_json().map_err(|e| format!("JSON error: {e}"))?;
    let link = val
        .pointer("/data/getDownloadLink/output/link")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Download link unavailable".to_string())?;

    let file_resp = http_agent()
        .get(link)
        .set("User-Agent", "mm-dashboard/0.1")
        .call()
        .map_err(|e| format!("STL download error: {e}"))?;

    let mut bytes = Vec::new();
    use std::io::Read;
    file_resp
        .into_reader()
        .take(50_000_000)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Read error: {e}"))?;

    Ok(bytes)
}

fn format_bytes(bytes: u64) -> String {
    if bytes >= 1_048_576 {
        format!("{:.1} MB", bytes as f64 / 1_048_576.0)
    } else if bytes >= 1024 {
        format!("{:.0} KB", bytes as f64 / 1024.0)
    } else {
        format!("{bytes} B")
    }
}

fn strip_html(input: &str) -> String {
    let with_breaks = input
        .replace("</p>", "\n\n")
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</li>", "\n")
        .replace("<li>", "• ");

    let mut out = String::with_capacity(with_breaks.len());
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }

    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .trim()
        .to_string()
}
