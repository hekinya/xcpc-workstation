use thiserror::Error;

pub type Result<T> = std::result::Result<T, InfoError>;

#[derive(Debug, Error)]
pub enum InfoError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("TOML error: {0}")]
    Toml(#[from] toml::de::Error),

    #[error("XML parse error: {0}")]
    Xml(String),

    #[error("HTTP error: {0}")]
    Http(String),

    #[error("invalid URL: {0}")]
    InvalidUrl(String),

    #[error("invalid source: {0}")]
    InvalidSource(String),

    #[error("payload exceeds limit ({actual} bytes > {limit} bytes)")]
    PayloadTooLarge { limit: usize, actual: usize },

    #[error("validation error: {0}")]
    Validation(String),

    #[error("not found: {0}")]
    NotFound(String),

    #[error("parse error: {0}")]
    Parse(String),

    /// A folder offered as a wiki has no Markdown pages (`mkdocs.yml`, `navigation.md`,
    /// `SUMMARY.md` or any `.md`).
    #[error("no Markdown pages in folder: {0}")]
    WikiNoMarkdown(String),

    /// A mounted wiki's folder is gone (moved or deleted); its index stays readable.
    #[error("wiki folder not found: {0}")]
    WikiRootMissing(String),
}
