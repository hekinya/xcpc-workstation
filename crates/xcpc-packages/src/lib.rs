//! `xcpc-packages`: Native XCPC package export/import, Polygon ZIP import, and DOMjudge / Hydro minimal-set OJ export.

pub mod error;
pub mod export;
pub mod latex;
pub mod polygon;
pub mod types;
pub mod xcpc;
pub mod zip_util;

pub use error::{PackageError, Result};
pub use export::{default_batch_export_dir, export_oj_package, export_oj_packages_batch};
pub use polygon::import_polygon;
pub use types::{
    BatchExportEvent, BatchExportItemResult, BatchExportItemStatus, BatchExportOjResult,
    BatchExportXcpcResult, DetectedArchiveKind, ExportOjOptions, ExportOjResult, ExportTarget,
    ExportXcpcArtifact, ExportXcpcOptions, ExportXcpcResult, ExportedArtifact, ImportXcpcOptions,
    ImportXcpcResult, ImportedProblemSummary, OjFormat, PackageWarning, PolygonImportKind,
    PolygonImportOptions, PolygonImportResult, XcpcPackageKind, XcpcPackageManifest,
};
pub use xcpc::{
    XCPC_PACKAGE_FORMAT_VERSION, XCPC_PACKAGE_MANIFEST_FILE, default_batch_xcpc_export_dir,
    default_xcpc_export_path, detect_archive_kind, export_xcpc_package, export_xcpc_packages_batch,
    import_xcpc_package,
};
