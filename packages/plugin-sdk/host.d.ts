// @xcpc-workstation/plugin-sdk/host — QuickJS sandbox Host API & plugin module contracts

export interface HostHttpRequest {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
  credentialHeader?:
    | { header: string; key: string; prefix?: string }
    | Record<string, string>;
  timeoutMs?: number;
  /**
   * Controls how the response body is returned:
   * - `"text"` (default): UTF-8 string in `body`.
   * - `"base64"`: raw bytes (up to 5 MiB) Base64-encoded in `body_base64` (useful for images).
   */
  responseType?: "text" | "base64";
}

export interface HostHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  body_base64?: string;
}

export interface HtmlElementMatch {
  text: string;
  html: string;
  attrs: Record<string, string>;
}

export interface WorkspaceSample {
  input: string;
  output: string;
}

export interface WorkspaceProblemSource {
  platform: string;
  id: string;
  url?: string;
}

export interface WorkspaceProblemSummary {
  id: string;
  title: string;
  tags: string[];
  difficulty?: string;
  rating?: number;
  time_limit?: string;
  memory_limit?: string;
  sample_count?: number;
  has_editorial?: boolean;
}

export interface WorkspaceProblemDetail {
  id: string;
  title: string;
  tags: string[];
  difficulty?: string;
  rating?: number;
  time_limit?: string;
  memory_limit?: string;
  source?: WorkspaceProblemSource[];
  samples?: WorkspaceSample[];
  statement_md?: string;
  editorial_md?: string;
}

export interface WorkspaceContestItem {
  label: string;
  id: string;
  title: string;
}

export interface WorkspaceContestSummary {
  id: string;
  title: string;
  subtitle?: string;
  problem_count: number;
  frozen: boolean;
  template?: string;
}

export interface WorkspaceContestDetail extends WorkspaceContestSummary {
  location?: string;
  date?: string;
  author?: string;
  language: string;
  problems: WorkspaceContestItem[];
}

export interface WorkspaceSnippetSummary {
  id: string;
  title: string;
  category?: string;
  tags: string[];
  language: string;
}

export interface WorkspaceSnippetDetail extends WorkspaceSnippetSummary {
  code?: string;
  time_complexity?: string;
  space_complexity?: string;
  description?: string;
  notes_md?: string;
}

export interface WorkspaceTrdSection {
  title: string;
  items: string[];
}

export interface WorkspaceTrdSummary {
  id: string;
  title: string;
  template?: string;
  section_count: number;
  frozen: boolean;
}

export interface WorkspaceTrdDetail extends WorkspaceTrdSummary {
  author?: string;
  date?: string;
  sections: WorkspaceTrdSection[];
}

export interface CreateProblemInput {
  id: string;
  title: string;
  tags?: string[];
  difficulty?: string;
  rating?: number;
  time_limit?: string;
  memory_limit?: string;
  statement_md?: string;
  editorial_md?: string;
  samples?: WorkspaceSample[];
}

export interface UpdateProblemPatch {
  title?: string;
  tags?: string[];
  difficulty?: string;
  rating?: number;
  time_limit?: string;
  memory_limit?: string;
  statement_md?: string;
  editorial_md?: string;
}

export interface SetSamplesResult {
  count: number;
}

export interface UpsertSnippetInput {
  id: string;
  title: string;
  category?: string;
  tags?: string[];
  language?: string;
  code?: string;
  notes?: string;
  time_complexity?: string;
  space_complexity?: string;
  description?: string;
}

export interface RenderTypstOptions {
  format?: "svg" | "png";
  scale?: number;
  widthPt?: number;
  theme?: "light" | "dark";
}

export interface RenderMathOptions {
  display?: boolean;
  format?: "svg" | "png";
  scale?: number;
  theme?: "light" | "dark";
}

export interface RenderedTypstOutput {
  svg?: string;
  pngBase64?: string;
  width: number;
  height: number;
}

export interface ZipEntryMeta {
  path: string;
  size: number;
  is_dir: boolean;
}

export interface ZipEntryData {
  path: string;
  text?: string;
  content_base64?: string;
}

export interface ReadZipOptions {
  paths?: string[];
  asText?: boolean;
}

export interface CreateZipEntry {
  path: string;
  text?: string;
  content_base64?: string;
  base64?: string;
}

export interface RenderedRgba {
  width: number;
  height: number;
  rgba_base64: string;
}

export type HighlightTokenKind =
  | "keyword"
  | "type"
  | "string"
  | "number"
  | "comment"
  | "operator"
  | "ident"
  | "plain";

export interface HighlightToken {
  kind: HighlightTokenKind;
  text: string;
}

export interface HighlightLine {
  tokens: HighlightToken[];
}

export interface HighlightResult {
  language: string;
  lines: HighlightLine[];
}

export interface GraphNode {
  id: string;
  label?: string;
  x?: number;
  y?: number;
  color?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  weight?: string;
  label?: string;
  directed?: boolean;
}

export type ToolOutputBlock =
  | { type: "text"; title?: string; content: string; monospace?: boolean }
  | { type: "markdown"; title?: string; content: string }
  | {
      type: "table";
      title?: string;
      headers: string[];
      rows: string[][];
      align?: string[];
    }
  | {
      type: "graph";
      title?: string;
      directed?: boolean;
      weighted?: boolean;
      one_indexed?: boolean;
      nodes: GraphNode[];
      edges: GraphEdge[];
      layout?: string;
    }
  | { type: "svg"; title?: string; svg: string; width?: number; height?: number }
  | {
      type: "image";
      title?: string;
      png_base64: string;
      width?: number;
      height?: number;
    };

export interface ToolExecutionResult {
  blocks: ToolOutputBlock[];
  summary?: string;
}

export type PluginCommandAction =
  | { type: "message"; text: string }
  | {
      type: "open_tool";
      plugin_id: string;
      tool_id?: string;
      initial_inputs?: unknown;
    }
  | { type: "tool_result"; result: ToolExecutionResult }
  | { type: "none" };

export interface ImportFileInput {
  name: string;
  content_base64: string;
  text?: string;
}

export interface DraftSample {
  input: string;
  output: string;
}

export interface ProblemDraft {
  id?: string;
  title: string;
  statement_md: string;
  editorial_md?: string;
  tags?: string[];
  rating?: number;
  time_limit?: string;
  memory_limit?: string;
  samples: DraftSample[];
  source?: { platform: string; id: string; url?: string };
  assets?: Record<string, string>;
}

export interface ContestDraft {
  id?: string;
  title: string;
  subtitle?: string;
  problems: ProblemDraft[];
}

export type ImportDraft =
  | ({ kind: "problem" } & ProblemDraft)
  | ({ kind: "contest" } & ContestDraft);

export interface ExportContext {
  kind: "problem" | "contest";
  id: string;
  title: string;
  metadata: Record<string, unknown>;
  statement_md?: string;
  editorial_md?: string;
  samples?: DraftSample[];
  pdf_base64?: string;
  problems?: ExportContext[];
}

export interface ExportFileEntry {
  path: string;
  content_base64?: string;
  text?: string;
}

export interface ExportOutput {
  files: ExportFileEntry[];
  summary?: string;
}

export interface OjContext {
  handle: string;
  since?: string | null;
  cursor?: string | null;
}

export interface OjVerifyResult {
  ok: boolean;
  handle?: string;
  message?: string;
}

export interface OjSummarySync {
  handle: string;
  rating?: number | null;
  max_rating?: number | null;
  rank?: string | null;
  solved_count: number;
  submission_count: number;
  solved_problem_keys?: string[];
}

export interface OjSubmission {
  id: string;
  problem_key: string;
  problem_title?: string;
  verdict: string;
  submitted_at: string;
  language?: string;
  rating?: number | null;
  tags?: string[];
}

export interface OjSubmissionsBatch {
  submissions: OjSubmission[];
  next_cursor?: string | null;
}

export interface OjRatingChange {
  contest_id: string;
  contest_name: string;
  old_rating: number;
  new_rating: number;
  rank?: number | null;
  timestamp: string;
}

export interface OjContest {
  id: string;
  name: string;
  start_time: string;
  duration_seconds: number;
  url?: string;
}

export interface ParsedProblemUrl {
  platform: string;
  problem_key: string;
  url?: string;
}

export interface OjSourcePlugin {
  verify(ctx: OjContext): OjVerifyResult | Promise<OjVerifyResult>;
  syncSummary?(ctx: OjContext): OjSummarySync | Promise<OjSummarySync>;
  syncAccount?(ctx: OjContext): OjSummarySync | Promise<OjSummarySync>;
  syncSubmissions?(ctx: OjContext): OjSubmissionsBatch | Promise<OjSubmissionsBatch>;
  syncRatingHistory?(ctx: OjContext): OjRatingChange[] | Promise<OjRatingChange[]>;
  listContests?(ctx?: OjContext): OjContest[] | Promise<OjContest[]>;
  normalizeRating(raw: number): number | null;
  parseProblemUrl?(url: string): ParsedProblemUrl | null;
}

export interface ToolPlugin {
  runTool(
    toolId: string,
    inputs: Record<string, unknown>,
    ctx?: { plugin_id: string; tool_id: string },
  ): ToolExecutionResult | Promise<ToolExecutionResult>;
}

export interface CommandPlugin {
  runCommand(
    commandId: string,
    ctx?: Record<string, unknown>,
  ): PluginCommandAction | Promise<PluginCommandAction>;
}

export interface ImporterPlugin {
  importPackage(
    files: ImportFileInput[],
    importerId?: string,
  ): ImportDraft | Promise<ImportDraft>;
}

export interface ExporterPlugin {
  exportPackage(
    ctx: ExportContext,
    exporterId?: string,
  ): ExportOutput | Promise<ExportOutput>;
}

export type PluginModuleExports = Partial<
  OjSourcePlugin & ToolPlugin & CommandPlugin & ImporterPlugin & ExporterPlugin
>;

// ---- Declarative Training Pack (`training_pack`) Types (Phase 8C) ----

export type LocalizedText = string | Record<string, string>;

export type MasteryLevel =
  | "untouched"
  | "learning"
  | "novice"
  | "familiar"
  | "proficient";

export type SkillManualStatus = "auto" | "learning" | "proficient";

export type ProficiencySource = "none" | "sheet" | "tags" | "snippet";

export interface NodeMasteryThresholds {
  familiar_proficiency?: number;
  proficient_proficiency?: number;
}

export interface SkillDomainDef {
  id: string;
  name: LocalizedText;
  order?: number;
}

export interface SkillNodeDef {
  id: string;
  domain: string;
  name: LocalizedText;
  prereqs?: string[];
  tags?: string[];
  sheet_sections?: string[];
  thresholds?: NodeMasteryThresholds;
}

export interface SkillTreeDef {
  id?: string;
  name?: LocalizedText;
  domains?: SkillDomainDef[];
  nodes?: SkillNodeDef[];
  tag_aliases?: Record<string, string[]>;
}

export type AchievementKind = "tiered" | "highlight" | "hidden";

export type AchievementMetric =
  | "ac_count"
  | "max_solved_rating"
  | "longest_streak_days"
  | "contest_count"
  | "editorial_count"
  | "verified_snippet_count"
  | "skill_lit_count"
  | "skill_proficient_count"
  | "distinct_languages"
  | "distinct_platforms"
  | "max_daily_ac"
  | "max_contest_rating"
  | "max_rating_gain"
  | "longest_rating_gain_streak"
  | "longest_clean_ac_streak"
  | "max_monthly_active_days"
  | "sheet_items_solved"
  | "sheet_sections_completed"
  | "sheets_completed"
  | "one_shot_ac"
  | "comeback_ac"
  | "post_contest_upsolve"
  | "local_hour_ac"
  | "domain_fully_lit"
  | "domain_fully_proficient"
  | "in_contest_ac"
  | "all_domains_lit";

export interface AchievementRule {
  metric: AchievementMetric;
  min_rating?: number;
  tags?: string[];
  platform?: string;
  domain_id?: string;
  sheet_id?: string;
  include_optional?: boolean;
  upsolved_only?: boolean;
  min_ac_per_platform?: number;
  min_failed_attempts?: number;
  within_days?: number;
  hour_start?: number;
  hour_end?: number;
}

export interface AchievementDef {
  id: string;
  title: LocalizedText;
  description?: LocalizedText;
  icon: string;
  kind?: AchievementKind;
  hidden_hint?: LocalizedText;
  tiers?: number[];
  display_tier?: number;
  unit?: LocalizedText;
  rule: AchievementRule;
}

export interface AchievementPackDef {
  achievements: AchievementDef[];
}

export interface SheetAttribution {
  author?: string;
  license?: string;
  source_url?: string;
  homepage_url?: string;
  notice?: LocalizedText;
}

export interface ProblemSheetItemDef {
  platform?: string;
  problem_key?: string;
  problem_id?: string;
  title?: string;
  url?: string;
  rating?: number;
  required?: boolean;
  note?: LocalizedText;
}

export interface ProblemSheetSectionDef {
  id: string;
  name: LocalizedText;
  description?: LocalizedText;
  skill_nodes?: string[];
  items?: ProblemSheetItemDef[];
}

export interface ProblemSheetDef {
  id: string;
  name: LocalizedText;
  description?: LocalizedText;
  attribution?: SheetAttribution;
  sections?: ProblemSheetSectionDef[];
}

export interface ProblemSheetSpec {
  id: string;
  name?: LocalizedText;
  entry: string;
  file?: string;
}

export interface HostApi {
  readonly http: {
    fetch(req: HostHttpRequest): HostHttpResponse;
  };
  readonly credentials: {
    get(key: string): string | null;
  };
  readonly html: {
    select(html: string, cssSelector: string): HtmlElementMatch[];
  };
  readonly kv: {
    get<T = unknown>(key: string): T | null;
    set(key: string, value: unknown): void;
    delete(key: string): boolean;
  };
  readonly workspace: {
    listProblems(): WorkspaceProblemSummary[];
    getProblem(id: string): WorkspaceProblemDetail | null;
    listContests(): WorkspaceContestSummary[];
    getContest(id: string): WorkspaceContestDetail | null;
    listSnippets(): WorkspaceSnippetSummary[];
    getSnippet(id: string): WorkspaceSnippetDetail | null;
    listTrds(): WorkspaceTrdSummary[];
    getTrd(id: string): WorkspaceTrdDetail | null;
    createProblem(input: CreateProblemInput): WorkspaceProblemDetail;
    updateProblem(id: string, patch: UpdateProblemPatch): WorkspaceProblemDetail;
    setSamples(problemId: string, samples: WorkspaceSample[]): SetSamplesResult;
    upsertSnippet(input: UpsertSnippetInput): WorkspaceSnippetDetail;
  };
  readonly render: {
    svgToPng(svg: string, scale?: number): string;
    svgToRgba(svg: string, scale?: number): RenderedRgba;
    renderTypst(source: string, opts?: RenderTypstOptions): RenderedTypstOutput;
    renderMath(latex: string, opts?: RenderMathOptions): RenderedTypstOutput;
  };
  readonly archive: {
    listZip(zipBase64: string): ZipEntryMeta[];
    readZip(zipBase64: string, opts?: ReadZipOptions): ZipEntryData[];
    createZip(entries: CreateZipEntry[]): string;
  };
  readonly crypto: {
    sha256(data: string, encoding?: "utf8" | "base64"): string;
  };
  highlight(
    code: string,
    lang?:
      | "cpp"
      | "c"
      | "rust"
      | "python"
      | "js"
      | "ts"
      | "json"
      | "toml"
      | "text"
      | string,
  ): HighlightResult;
  log(level: "debug" | "info" | "warn" | "error", msg: unknown): void;
}

declare global {
  const host: HostApi;
}

export {};
