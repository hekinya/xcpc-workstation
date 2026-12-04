//! Render stage: turns a document's processed Markdown (`pack_files.rendered_md`, the output of the
//! five-stage parser) into the block tree NSH's `TextView` shows (`TextViewDocument`), split into
//! H2/H3 sections so the reader can measure and scroll to anchors.
//!
//! This is a thin mapping over `pulldown-cmark`'s event stream, not a Markdown parser: structure
//! the parser encoded as HTML comment markers (admonitions, tabbed blocks) is rebuilt with a frame
//! stack; external / unsafe images (`xcpc-blocked:`) become placeholder nodes.

use std::collections::{BTreeMap, HashMap};

use pulldown_cmark::{
    Alignment, BlockQuoteKind, CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd,
};
use serde::{Deserialize, Serialize};

use crate::wiki_parser::{BLOCKED_IMAGE_SCHEME, uslugify};

/// A document ready for the reader: its sections in order, then its footnotes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WikiRenderDoc {
    pub sections: Vec<WikiRenderSection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub footnotes: Vec<RenderFootnote>,
}

/// One H2/H3 section (the first one is the introduction before any such heading).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WikiRenderSection {
    /// The heading's anchor (`intro` for the introduction), as `WikiSectionMeta::anchor`.
    pub anchor: String,
    /// 1 for the introduction, else the heading's level (2 or 3).
    pub level: u8,
    /// The heading's plain text (empty for the introduction).
    pub heading: String,
    /// The blocks, the heading first.
    pub blocks: Vec<RenderBlock>,
}

/// A footnote (`TextViewFootnote`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenderFootnote {
    pub label: String,
    pub index: usize,
    pub children: Vec<RenderBlock>,
}

/// A block (`TextViewBlock`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RenderBlock {
    Paragraph {
        content: Vec<RenderInline>,
    },
    Heading {
        level: u8,
        content: Vec<RenderInline>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        anchor: Option<String>,
    },
    Blockquote {
        children: Vec<RenderBlock>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alert: Option<String>,
    },
    List {
        #[serde(default, skip_serializing_if = "is_false")]
        ordered: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start: Option<u64>,
        #[serde(default, skip_serializing_if = "is_false")]
        loose: bool,
        items: Vec<RenderListItem>,
    },
    CodeBlock {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        language: Option<String>,
        code: String,
    },
    Math {
        tex: String,
    },
    Table {
        align: Vec<String>,
        head: Vec<RenderCell>,
        rows: Vec<Vec<RenderCell>>,
    },
    Rule,
    Details {
        open: bool,
        summary: Vec<RenderInline>,
        children: Vec<RenderBlock>,
    },
    Custom {
        name: String,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        attributes: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        children: Vec<RenderBlock>,
    },
}

/// A list item (`TextViewListItem`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenderListItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    pub children: Vec<RenderBlock>,
}

/// A table cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenderCell {
    pub content: Vec<RenderInline>,
}

/// Inline content (`TextViewInline`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RenderInline {
    Text {
        text: String,
    },
    Strong {
        content: Vec<RenderInline>,
    },
    Emphasis {
        content: Vec<RenderInline>,
    },
    Strikethrough {
        content: Vec<RenderInline>,
    },
    Superscript {
        content: Vec<RenderInline>,
    },
    Subscript {
        content: Vec<RenderInline>,
    },
    Highlight {
        content: Vec<RenderInline>,
    },
    Code {
        code: String,
    },
    Keyboard {
        text: String,
    },
    Link {
        url: String,
        content: Vec<RenderInline>,
    },
    Image {
        src: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        alt: String,
    },
    Math {
        tex: String,
    },
    Break,
    FootnoteReference {
        label: String,
        index: usize,
    },
    Custom {
        name: String,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        attributes: BTreeMap<String, String>,
    },
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Custom node names the reader renders itself.
pub const RENDER_NODE_TABS: &str = "tabs";
pub const RENDER_NODE_TAB: &str = "tab";
pub const RENDER_NODE_BLOCKED_IMAGE: &str = "blockedImage";
pub const RENDER_NODE_KIND_LABEL: &str = "kindLabel";

/// Marker for a soft line break, resolved once a run of inline content is complete (no space
/// between two CJK characters, a space otherwise).
const SOFT_BREAK: &str = "\u{E000}";

#[derive(Debug)]
enum InlineKind {
    Root,
    Strong,
    Emphasis,
    Strikethrough,
    Superscript,
    Subscript,
    Highlight,
    Keyboard,
    Link(String),
    Image(String),
}

#[derive(Debug)]
enum FrameKind {
    Root,
    BlockQuote(Option<String>),
    List {
        ordered: bool,
        start: Option<u64>,
        items: Vec<RenderListItem>,
        loose: bool,
    },
    Item {
        checked: Option<bool>,
        saw_paragraph: bool,
    },
    Admonition {
        kind: String,
        state: String,
        title: String,
    },
    RawDetails {
        summary: String,
    },
    Tabs {
        tabs: Vec<RenderBlock>,
    },
    Tab {
        label: String,
    },
    Footnote {
        label: String,
    },
    Heading(u8),
    Table {
        align: Vec<String>,
        head: Vec<RenderCell>,
        rows: Vec<Vec<RenderCell>>,
        in_head: bool,
        row: Vec<RenderCell>,
    },
}

struct Frame {
    kind: FrameKind,
    blocks: Vec<RenderBlock>,
    inlines: Vec<(InlineKind, Vec<RenderInline>)>,
}

impl Frame {
    fn new(kind: FrameKind) -> Self {
        Self {
            kind,
            blocks: Vec::new(),
            inlines: vec![(InlineKind::Root, Vec::new())],
        }
    }
}

struct Builder {
    frames: Vec<Frame>,
    footnotes: Vec<(String, Vec<RenderBlock>)>,
    footnote_index: HashMap<String, usize>,
    code_count: usize,
    in_code: Option<(Option<String>, String)>,
    raw_html_block: Option<String>,
    /// Raw HTML is literal text (feed articles: their Markdown was sanitized from HTML, so a
    /// `<` left in it is prose such as `vector<int>`, never markup).
    literal_html: bool,
    /// Treat Markdown soft breaks (`\n` inside a paragraph) as hard line breaks (feed articles).
    soft_break_as_hard: bool,
}

impl Builder {
    fn new() -> Self {
        Self {
            frames: vec![Frame::new(FrameKind::Root)],
            footnotes: Vec::new(),
            footnote_index: HashMap::new(),
            code_count: 0,
            in_code: None,
            raw_html_block: None,
            literal_html: false,
            soft_break_as_hard: false,
        }
    }

    /// Raw HTML as prose: its lines become text runs joined by soft breaks (or hard breaks in feed mode).
    fn push_literal_html(&mut self, html: &str) {
        for (i, line) in html.trim_end_matches('\n').split('\n').enumerate() {
            if i > 0 {
                if self.soft_break_as_hard {
                    self.push_inline(RenderInline::Break);
                } else {
                    self.push_text(SOFT_BREAK);
                }
            }
            self.push_text(line);
        }
    }

    fn top(&mut self) -> &mut Frame {
        self.frames.last_mut().expect("root frame")
    }

    fn push_inline(&mut self, node: RenderInline) {
        let frame = self.top();
        if let Some((_, content)) = frame.inlines.last_mut() {
            content.push(node);
        }
    }

    fn push_text(&mut self, text: &str) {
        if text.is_empty() {
            return;
        }
        self.push_inline(RenderInline::Text {
            text: text.to_string(),
        });
    }

    /// The inline content gathered at the frame's root level, finished (and cleared).
    fn take_root_inlines(&mut self) -> Vec<RenderInline> {
        let frame = self.top();
        // Close any unbalanced inline containers into their parent.
        while frame.inlines.len() > 1 {
            let (kind, content) = frame.inlines.pop().expect("inline");
            let node = close_inline(kind, content);
            if let Some((_, parent)) = frame.inlines.last_mut() {
                parent.extend(node);
            }
        }
        let content = std::mem::take(&mut frame.inlines[0].1);
        finish_inlines(content)
    }

    /// Ends the paragraph being gathered at the frame's root inline level, if any.
    fn flush_paragraph(&mut self) {
        let content = self.take_root_inlines();
        if content.iter().any(|n| !is_blank_inline(n)) {
            self.top().blocks.push(RenderBlock::Paragraph { content });
        }
    }

    fn push_block(&mut self, block: RenderBlock) {
        self.flush_paragraph();
        self.top().blocks.push(block);
    }

    fn open_frame(&mut self, kind: FrameKind) {
        self.flush_paragraph();
        self.frames.push(Frame::new(kind));
    }

    /// Pops the top frame (never the root), its pending paragraph flushed.
    fn pop_frame(&mut self) -> Option<Frame> {
        if self.frames.len() <= 1 {
            return None;
        }
        self.flush_paragraph();
        self.frames.pop()
    }

    fn top_is(&self, pred: impl Fn(&FrameKind) -> bool) -> bool {
        self.frames.last().is_some_and(|f| pred(&f.kind))
    }

    fn close_admonition(&mut self) {
        if !self.top_is(|k| matches!(k, FrameKind::Admonition { .. })) {
            return;
        }
        let Some(frame) = self.pop_frame() else {
            return;
        };
        let FrameKind::Admonition { kind, state, title } = frame.kind else {
            return;
        };
        let block = if state == "static" {
            let mut children = Vec::with_capacity(frame.blocks.len() + 1);
            if !title.trim().is_empty() {
                children.push(RenderBlock::Paragraph {
                    content: vec![RenderInline::Strong {
                        content: inline_markdown(title.trim()),
                    }],
                });
            }
            children.extend(frame.blocks);
            RenderBlock::Blockquote {
                children,
                alert: Some(alert_for_kind(&kind).to_string()),
            }
        } else {
            // Untitled: a marker the reader shows as the kind's name in the interface language.
            let summary = if title.trim().is_empty() {
                let mut attributes = BTreeMap::new();
                attributes.insert("kind".to_string(), alert_for_kind(&kind).to_string());
                vec![RenderInline::Custom {
                    name: RENDER_NODE_KIND_LABEL.to_string(),
                    attributes,
                }]
            } else {
                inline_markdown(title.trim())
            };
            RenderBlock::Details {
                open: state == "open",
                summary,
                children: frame.blocks,
            }
        };
        self.push_block(block);
    }

    fn close_raw_details(&mut self) {
        if !self.top_is(|k| matches!(k, FrameKind::RawDetails { .. })) {
            return;
        }
        let Some(frame) = self.pop_frame() else {
            return;
        };
        let FrameKind::RawDetails { summary } = frame.kind else {
            return;
        };
        self.push_block(RenderBlock::Details {
            open: false,
            summary: vec![RenderInline::Text { text: summary }],
            children: frame.blocks,
        });
    }

    fn close_tab(&mut self) {
        if !self.top_is(|k| matches!(k, FrameKind::Tab { .. })) {
            return;
        }
        let Some(frame) = self.pop_frame() else {
            return;
        };
        let FrameKind::Tab { label } = frame.kind else {
            return;
        };
        let mut attributes = BTreeMap::new();
        attributes.insert("label".to_string(), label);
        let tab = RenderBlock::Custom {
            name: RENDER_NODE_TAB.to_string(),
            attributes,
            children: frame.blocks,
        };
        if let Some(Frame {
            kind: FrameKind::Tabs { tabs },
            ..
        }) = self.frames.last_mut()
        {
            tabs.push(tab);
        }
    }

    fn close_tabs(&mut self) {
        self.close_tab();
        if !self.top_is(|k| matches!(k, FrameKind::Tabs { .. })) {
            return;
        }
        let Some(frame) = self.pop_frame() else {
            return;
        };
        let FrameKind::Tabs { tabs } = frame.kind else {
            return;
        };
        if !tabs.is_empty() {
            self.push_block(RenderBlock::Custom {
                name: RENDER_NODE_TABS.to_string(),
                attributes: BTreeMap::new(),
                children: tabs,
            });
        }
    }

    fn handle_marker(&mut self, html: &str) -> bool {
        let t = html.trim();
        if let Some(rest) = t.strip_prefix("<!-- xcpc-admonition ") {
            let attrs = parse_marker_attrs(rest.trim_end_matches("-->"));
            self.open_frame(FrameKind::Admonition {
                kind: attrs.get("kind").cloned().unwrap_or_else(|| "note".into()),
                state: attrs
                    .get("state")
                    .cloned()
                    .unwrap_or_else(|| "static".into()),
                title: attrs.get("title").cloned().unwrap_or_default(),
            });
            return true;
        }
        if t == "<!-- /xcpc-admonition -->" {
            self.close_admonition();
            return true;
        }
        if t == "<!-- xcpc-tabs -->" {
            self.open_frame(FrameKind::Tabs { tabs: Vec::new() });
            return true;
        }
        if let Some(rest) = t.strip_prefix("<!-- xcpc-tab ") {
            let attrs = parse_marker_attrs(rest.trim_end_matches("-->"));
            if self.top_is(|k| matches!(k, FrameKind::Tabs { .. })) {
                self.open_frame(FrameKind::Tab {
                    label: attrs.get("label").cloned().unwrap_or_default(),
                });
            }
            return true;
        }
        if t == "<!-- /xcpc-tab -->" {
            self.close_tab();
            return true;
        }
        if t == "<!-- /xcpc-tabs -->" {
            self.close_tabs();
            return true;
        }
        t.starts_with("<!--")
    }

    fn handle_inline_html(&mut self, html: &str) {
        let lower = html.trim().to_ascii_lowercase();
        let (closing, name) = match lower.strip_prefix("</") {
            Some(rest) => (true, rest),
            None => (false, lower.strip_prefix('<').unwrap_or("")),
        };
        let name: String = name
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect();
        if name == "br" {
            self.push_inline(RenderInline::Break);
            return;
        }
        let kind = match name.as_str() {
            "sup" => InlineKind::Superscript,
            "sub" => InlineKind::Subscript,
            "mark" => InlineKind::Highlight,
            "kbd" => InlineKind::Keyboard,
            "strong" | "b" => InlineKind::Strong,
            "em" | "i" => InlineKind::Emphasis,
            "del" | "s" => InlineKind::Strikethrough,
            _ => return,
        };
        if closing {
            self.end_inline(|k| std::mem::discriminant(k) == std::mem::discriminant(&kind));
        } else {
            self.top().inlines.push((kind, Vec::new()));
        }
    }

    fn end_inline(&mut self, pred: impl Fn(&InlineKind) -> bool) {
        let frame = self.top();
        if frame.inlines.len() <= 1 || !pred(&frame.inlines.last().expect("inline").0) {
            return;
        }
        let (kind, content) = frame.inlines.pop().expect("inline");
        let nodes = close_inline(kind, content);
        if let Some((_, parent)) = frame.inlines.last_mut() {
            parent.extend(nodes);
        }
    }

    fn handle_block_html(&mut self, html: &str) {
        let lower = html.to_ascii_lowercase();
        if let Some(pos) = lower.find("<details") {
            let summary = extract_between(&html[pos..], "<summary>", "</summary>")
                .map(strip_tags)
                .unwrap_or_default();
            self.open_frame(FrameKind::RawDetails {
                summary: summary.trim().to_string(),
            });
            if lower.contains("</details>") {
                self.close_raw_details();
            }
            return;
        }
        if lower.contains("</details>") {
            self.close_raw_details();
            return;
        }
        let text = strip_tags(html);
        let text = text.trim();
        if !text.is_empty() {
            self.push_block(RenderBlock::Paragraph {
                content: vec![RenderInline::Text {
                    text: text.to_string(),
                }],
            });
        }
    }

    fn finish(mut self) -> (Vec<RenderBlock>, Vec<RenderFootnote>) {
        // Unwind frames left open by unbalanced markers.
        while self.frames.len() > 1 {
            match self.frames.last().map(|f| &f.kind) {
                Some(FrameKind::Admonition { .. }) => self.close_admonition(),
                Some(FrameKind::RawDetails { .. }) => self.close_raw_details(),
                Some(FrameKind::Tab { .. }) => self.close_tab(),
                Some(FrameKind::Tabs { .. }) => self.close_tabs(),
                _ => {
                    if let Some(frame) = self.pop_frame() {
                        let blocks = frame.blocks;
                        for b in blocks {
                            self.push_block(b);
                        }
                    }
                }
            }
        }
        self.flush_paragraph();
        let blocks = std::mem::take(&mut self.top().blocks);
        let mut footnotes: Vec<RenderFootnote> = Vec::new();
        let mut unreferenced: Vec<(String, Vec<RenderBlock>)> = Vec::new();
        for (label, children) in self.footnotes {
            match self.footnote_index.get(&label) {
                Some(&index) => footnotes.push(RenderFootnote {
                    label,
                    index,
                    children,
                }),
                None => unreferenced.push((label, children)),
            }
        }
        footnotes.sort_by_key(|f| f.index);
        let first_unreferenced = footnotes.len() + 1;
        for (index, (label, children)) in (first_unreferenced..).zip(unreferenced) {
            footnotes.push(RenderFootnote {
                label,
                index,
                children,
            });
        }
        (blocks, footnotes)
    }

    fn handle(&mut self, event: Event<'_>) {
        if let Some((_, code)) = self.in_code.as_mut() {
            match event {
                Event::Text(t) => {
                    code.push_str(&t);
                    return;
                }
                Event::End(TagEnd::CodeBlock) => {}
                _ => return,
            }
        }
        if let Some(buf) = self.raw_html_block.as_mut() {
            match event {
                Event::Html(h) => {
                    buf.push_str(&h);
                    return;
                }
                Event::End(TagEnd::HtmlBlock) => {
                    let html = self.raw_html_block.take().unwrap_or_default();
                    if !self.handle_marker(&html) {
                        self.handle_block_html(&html);
                    }
                    return;
                }
                _ => {}
            }
        }

        if self.literal_html {
            match event {
                Event::Html(h) | Event::InlineHtml(h) => {
                    self.push_literal_html(&h);
                    return;
                }
                Event::Start(Tag::HtmlBlock) => return,
                Event::End(TagEnd::HtmlBlock) => {
                    self.flush_paragraph();
                    return;
                }
                _ => {}
            }
        }

        match event {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(t) => self.push_text(&t),
            Event::Code(c) => self.push_inline(RenderInline::Code {
                code: c.to_string(),
            }),
            Event::InlineMath(tex) => self.push_inline(RenderInline::Math {
                tex: tex.trim().to_string(),
            }),
            Event::DisplayMath(tex) => {
                let tex = tex.trim().to_string();
                let at_root_inline = self.top().inlines.len() == 1;
                let block_context = !matches!(
                    self.top().kind,
                    FrameKind::Heading(_) | FrameKind::Table { .. }
                );
                if at_root_inline && block_context {
                    self.push_block(RenderBlock::Math { tex });
                } else {
                    self.push_inline(RenderInline::Math { tex });
                }
            }
            Event::Html(h) => {
                if !self.handle_marker(&h) {
                    self.handle_block_html(&h);
                }
            }
            Event::InlineHtml(h) => {
                if !h.trim_start().starts_with("<!--") {
                    self.handle_inline_html(&h);
                }
            }
            Event::FootnoteReference(label) => {
                let label = label.to_string();
                let next = self.footnote_index.len() + 1;
                let index = *self.footnote_index.entry(label.clone()).or_insert(next);
                self.push_inline(RenderInline::FootnoteReference { label, index });
            }
            Event::SoftBreak => {
                if self.soft_break_as_hard {
                    self.push_inline(RenderInline::Break);
                } else {
                    self.push_text(SOFT_BREAK);
                }
            }
            Event::HardBreak => self.push_inline(RenderInline::Break),
            Event::Rule => self.push_block(RenderBlock::Rule),
            Event::TaskListMarker(done) => {
                for frame in self.frames.iter_mut().rev() {
                    if let FrameKind::Item { checked, .. } = &mut frame.kind {
                        *checked = Some(done);
                        break;
                    }
                }
            }
        }
    }

    fn start(&mut self, tag: Tag<'_>) {
        match tag {
            Tag::Paragraph => {
                self.flush_paragraph();
                if let Some(Frame {
                    kind: FrameKind::Item { saw_paragraph, .. },
                    ..
                }) = self.frames.last_mut()
                {
                    *saw_paragraph = true;
                }
            }
            Tag::Heading { level, .. } => self.open_frame(FrameKind::Heading(level_num(level))),
            Tag::BlockQuote(kind) => {
                self.open_frame(FrameKind::BlockQuote(
                    kind.map(|k| gfm_alert(k).to_string()),
                ));
            }
            Tag::CodeBlock(kind) => {
                self.flush_paragraph();
                let lang = match kind {
                    CodeBlockKind::Fenced(info) => code_language(&info),
                    CodeBlockKind::Indented => None,
                };
                self.in_code = Some((lang, String::new()));
            }
            Tag::HtmlBlock => {
                self.raw_html_block = Some(String::new());
            }
            Tag::List(start) => self.open_frame(FrameKind::List {
                ordered: start.is_some(),
                start: start.filter(|&s| s != 1),
                items: Vec::new(),
                loose: false,
            }),
            Tag::Item => self.open_frame(FrameKind::Item {
                checked: None,
                saw_paragraph: false,
            }),
            Tag::FootnoteDefinition(label) => self.open_frame(FrameKind::Footnote {
                label: label.to_string(),
            }),
            Tag::Table(aligns) => self.open_frame(FrameKind::Table {
                align: aligns.iter().map(|a| align_name(*a).to_string()).collect(),
                head: Vec::new(),
                rows: Vec::new(),
                in_head: false,
                row: Vec::new(),
            }),
            Tag::TableHead => {
                if let Some(Frame {
                    kind: FrameKind::Table { in_head, .. },
                    ..
                }) = self.frames.last_mut()
                {
                    *in_head = true;
                }
            }
            Tag::TableRow | Tag::TableCell => {}
            Tag::Emphasis => self.top().inlines.push((InlineKind::Emphasis, Vec::new())),
            Tag::Strong => self.top().inlines.push((InlineKind::Strong, Vec::new())),
            Tag::Strikethrough => self
                .top()
                .inlines
                .push((InlineKind::Strikethrough, Vec::new())),
            Tag::Superscript => self
                .top()
                .inlines
                .push((InlineKind::Superscript, Vec::new())),
            Tag::Subscript => self.top().inlines.push((InlineKind::Subscript, Vec::new())),
            Tag::Link { dest_url, .. } => self
                .top()
                .inlines
                .push((InlineKind::Link(dest_url.to_string()), Vec::new())),
            Tag::Image { dest_url, .. } => self
                .top()
                .inlines
                .push((InlineKind::Image(dest_url.to_string()), Vec::new())),
            Tag::DefinitionList
            | Tag::DefinitionListTitle
            | Tag::DefinitionListDefinition
            | Tag::MetadataBlock(_) => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph => self.flush_paragraph(),
            TagEnd::Heading(_) => {
                let content = self.take_root_inlines();
                if let Some(frame) = self.frames.pop()
                    && let FrameKind::Heading(level) = frame.kind
                {
                    self.push_block(RenderBlock::Heading {
                        level,
                        content,
                        anchor: None,
                    });
                }
            }
            TagEnd::BlockQuote(_) => {
                if !self.top_is(|k| matches!(k, FrameKind::BlockQuote(_))) {
                    return;
                }
                if let Some(frame) = self.pop_frame()
                    && let FrameKind::BlockQuote(alert) = frame.kind
                {
                    self.push_block(RenderBlock::Blockquote {
                        children: frame.blocks,
                        alert,
                    });
                }
            }
            TagEnd::CodeBlock => {
                if let Some((language, mut code)) = self.in_code.take() {
                    while code.ends_with('\n') {
                        code.pop();
                    }
                    self.code_count += 1;
                    let id = format!("cb-{}", self.code_count);
                    self.push_block(RenderBlock::CodeBlock { id, language, code });
                }
            }
            TagEnd::HtmlBlock => {}
            TagEnd::List(_) => {
                if !self.top_is(|k| matches!(k, FrameKind::List { .. })) {
                    return;
                }
                if let Some(frame) = self.pop_frame()
                    && let FrameKind::List {
                        ordered,
                        start,
                        items,
                        loose,
                    } = frame.kind
                {
                    self.push_block(RenderBlock::List {
                        ordered,
                        start,
                        loose,
                        items,
                    });
                }
            }
            TagEnd::Item => {
                if !self.top_is(|k| matches!(k, FrameKind::Item { .. })) {
                    return;
                }
                if let Some(frame) = self.pop_frame()
                    && let FrameKind::Item {
                        checked,
                        saw_paragraph,
                    } = frame.kind
                    && let Some(Frame {
                        kind: FrameKind::List { items, loose, .. },
                        ..
                    }) = self.frames.last_mut()
                {
                    *loose |= saw_paragraph;
                    items.push(RenderListItem {
                        checked,
                        children: frame.blocks,
                    });
                }
            }
            TagEnd::FootnoteDefinition => {
                if !self.top_is(|k| matches!(k, FrameKind::Footnote { .. })) {
                    return;
                }
                if let Some(frame) = self.pop_frame()
                    && let FrameKind::Footnote { label } = frame.kind
                {
                    self.footnotes.push((label, frame.blocks));
                }
            }
            TagEnd::TableCell => {
                let content = self.take_root_inlines();
                if let Some(Frame {
                    kind: FrameKind::Table { row, .. },
                    ..
                }) = self.frames.last_mut()
                {
                    row.push(RenderCell { content });
                }
            }
            TagEnd::TableHead => {
                if let Some(Frame {
                    kind:
                        FrameKind::Table {
                            head, row, in_head, ..
                        },
                    ..
                }) = self.frames.last_mut()
                {
                    *head = std::mem::take(row);
                    *in_head = false;
                }
            }
            TagEnd::TableRow => {
                if let Some(Frame {
                    kind:
                        FrameKind::Table {
                            rows, row, in_head, ..
                        },
                    ..
                }) = self.frames.last_mut()
                    && !*in_head
                {
                    rows.push(std::mem::take(row));
                }
            }
            TagEnd::Table => {
                if !self.top_is(|k| matches!(k, FrameKind::Table { .. })) {
                    return;
                }
                if let Some(frame) = self.frames.pop()
                    && let FrameKind::Table {
                        align, head, rows, ..
                    } = frame.kind
                {
                    self.push_block(RenderBlock::Table { align, head, rows });
                }
            }
            TagEnd::Emphasis => self.end_inline(|k| matches!(k, InlineKind::Emphasis)),
            TagEnd::Strong => self.end_inline(|k| matches!(k, InlineKind::Strong)),
            TagEnd::Strikethrough => self.end_inline(|k| matches!(k, InlineKind::Strikethrough)),
            TagEnd::Superscript => self.end_inline(|k| matches!(k, InlineKind::Superscript)),
            TagEnd::Subscript => self.end_inline(|k| matches!(k, InlineKind::Subscript)),
            TagEnd::Link => self.end_inline(|k| matches!(k, InlineKind::Link(_))),
            TagEnd::Image => self.end_inline(|k| matches!(k, InlineKind::Image(_))),
            TagEnd::DefinitionList
            | TagEnd::DefinitionListTitle
            | TagEnd::DefinitionListDefinition
            | TagEnd::MetadataBlock(_) => {}
        }
    }
}

fn close_inline(kind: InlineKind, content: Vec<RenderInline>) -> Vec<RenderInline> {
    let content = finish_inlines(content);
    match kind {
        InlineKind::Root => content,
        InlineKind::Strong => vec![RenderInline::Strong { content }],
        InlineKind::Emphasis => vec![RenderInline::Emphasis { content }],
        InlineKind::Strikethrough => vec![RenderInline::Strikethrough { content }],
        InlineKind::Superscript => vec![RenderInline::Superscript { content }],
        InlineKind::Subscript => vec![RenderInline::Subscript { content }],
        InlineKind::Highlight => vec![RenderInline::Highlight { content }],
        InlineKind::Keyboard => vec![RenderInline::Keyboard {
            text: plain_text(&content),
        }],
        InlineKind::Link(url) => vec![RenderInline::Link { url, content }],
        InlineKind::Image(src) => {
            let alt = plain_text(&content);
            if let Some(url) = src.strip_prefix(BLOCKED_IMAGE_SCHEME) {
                let mut attributes = BTreeMap::new();
                attributes.insert("label".to_string(), alt);
                if !url.is_empty() {
                    attributes.insert("url".to_string(), url.to_string());
                }
                vec![RenderInline::Custom {
                    name: RENDER_NODE_BLOCKED_IMAGE.to_string(),
                    attributes,
                }]
            } else {
                vec![RenderInline::Image { src, alt }]
            }
        }
    }
}

/// Merges adjacent text runs and resolves soft breaks.
fn finish_inlines(content: Vec<RenderInline>) -> Vec<RenderInline> {
    let mut out: Vec<RenderInline> = Vec::with_capacity(content.len());
    for node in content {
        if let RenderInline::Text { text } = &node
            && let Some(RenderInline::Text { text: prev }) = out.last_mut()
        {
            prev.push_str(text);
            continue;
        }
        out.push(node);
    }
    // Resolve soft breaks against neighbouring characters (also across inline nodes).
    let len = out.len();
    for i in 0..len {
        let (before, after) = {
            let prev_char = if i > 0 { last_char(&out[i - 1]) } else { None };
            let next_char = if i + 1 < len {
                first_char(&out[i + 1])
            } else {
                None
            };
            (prev_char, next_char)
        };
        if let RenderInline::Text { text } = &mut out[i]
            && text.contains(SOFT_BREAK)
        {
            *text = resolve_soft_breaks(text, before, after);
        }
    }
    // Trim leading / trailing whitespace of the run.
    if let Some(RenderInline::Text { text }) = out.first_mut() {
        *text = text.trim_start().to_string();
    }
    if let Some(RenderInline::Text { text }) = out.last_mut() {
        *text = text.trim_end().to_string();
    }
    out.retain(|n| !matches!(n, RenderInline::Text { text } if text.is_empty()));
    out
}

fn resolve_soft_breaks(text: &str, before: Option<char>, after: Option<char>) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let soft = SOFT_BREAK.chars().next().expect("marker");
    for (i, &c) in chars.iter().enumerate() {
        if c != soft {
            out.push(c);
            continue;
        }
        let prev = out.chars().last().or(before);
        let next = chars[i + 1..]
            .iter()
            .copied()
            .find(|&n| n != soft)
            .or(after);
        let joins_cjk = prev.is_some_and(is_cjk_like) && next.is_some_and(is_cjk_like);
        if !joins_cjk && !out.ends_with(' ') {
            out.push(' ');
        }
    }
    out
}

fn is_cjk_like(c: char) -> bool {
    matches!(c as u32,
        0x3000..=0x303F // CJK punctuation
        | 0x3040..=0x30FF // kana
        | 0x3400..=0x4DBF
        | 0x4E00..=0x9FFF
        | 0xF900..=0xFAFF
        | 0xFF00..=0xFFEF // full-width forms
        | 0x20000..=0x2A6DF)
}

fn last_char(node: &RenderInline) -> Option<char> {
    match node {
        RenderInline::Text { text } => text.chars().last(),
        RenderInline::Strong { content }
        | RenderInline::Emphasis { content }
        | RenderInline::Strikethrough { content }
        | RenderInline::Link { content, .. } => content.last().and_then(last_char),
        _ => None,
    }
}

fn first_char(node: &RenderInline) -> Option<char> {
    match node {
        RenderInline::Text { text } => text.chars().next(),
        RenderInline::Strong { content }
        | RenderInline::Emphasis { content }
        | RenderInline::Strikethrough { content }
        | RenderInline::Link { content, .. } => content.first().and_then(first_char),
        _ => None,
    }
}

fn is_blank_inline(node: &RenderInline) -> bool {
    matches!(node, RenderInline::Text { text } if text.trim().is_empty())
        || matches!(node, RenderInline::Break)
}

/// The plain text of inline content (text, code and formula sources).
pub fn plain_text(content: &[RenderInline]) -> String {
    let mut out = String::new();
    for node in content {
        match node {
            RenderInline::Text { text } => out.push_str(text),
            RenderInline::Code { code } => out.push_str(code),
            RenderInline::Keyboard { text } => out.push_str(text),
            RenderInline::Math { tex } => out.push_str(tex),
            RenderInline::Strong { content }
            | RenderInline::Emphasis { content }
            | RenderInline::Strikethrough { content }
            | RenderInline::Superscript { content }
            | RenderInline::Subscript { content }
            | RenderInline::Highlight { content }
            | RenderInline::Link { content, .. } => out.push_str(&plain_text(content)),
            RenderInline::Image { alt, .. } => out.push_str(alt),
            RenderInline::Break => out.push(' '),
            RenderInline::FootnoteReference { .. } | RenderInline::Custom { .. } => {}
        }
    }
    out
}

/// Heading text as the parser keys anchors (text and code only, no formulas).
fn heading_key_text(content: &[RenderInline]) -> String {
    let mut out = String::new();
    for node in content {
        match node {
            RenderInline::Text { text } => out.push_str(text),
            RenderInline::Code { code } => out.push_str(code),
            RenderInline::Strong { content }
            | RenderInline::Emphasis { content }
            | RenderInline::Strikethrough { content }
            | RenderInline::Superscript { content }
            | RenderInline::Subscript { content }
            | RenderInline::Highlight { content }
            | RenderInline::Link { content, .. } => out.push_str(&heading_key_text(content)),
            _ => {}
        }
    }
    out
}

fn level_num(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

fn gfm_alert(kind: BlockQuoteKind) -> &'static str {
    match kind {
        BlockQuoteKind::Note => "note",
        BlockQuoteKind::Tip => "tip",
        BlockQuoteKind::Important => "important",
        BlockQuoteKind::Warning => "warning",
        BlockQuoteKind::Caution => "caution",
    }
}

/// MkDocs Material admonition kinds folded into the five `TextView` alerts.
pub fn alert_for_kind(kind: &str) -> &'static str {
    match kind.to_ascii_lowercase().as_str() {
        "tip" | "hint" | "success" | "check" | "done" | "example" => "tip",
        "question" | "help" | "faq" => "important",
        "warning" | "attention" => "warning",
        "danger" | "error" | "bug" | "failure" | "fail" | "missing" | "caution" => "caution",
        _ => "note",
    }
}

fn align_name(a: Alignment) -> &'static str {
    match a {
        Alignment::None => "none",
        Alignment::Left => "left",
        Alignment::Center => "center",
        Alignment::Right => "right",
    }
}

fn code_language(info: &str) -> Option<String> {
    let info = info.trim();
    let token = if info.starts_with('{') {
        info.trim_matches(|c| c == '{' || c == '}')
            .split_whitespace()
            .find_map(|t| t.strip_prefix('.'))
            .unwrap_or("")
    } else {
        info.split_whitespace().next().unwrap_or("")
    };
    let lang = match token.to_ascii_lowercase().as_str() {
        "" => return None,
        "c++" | "cc" | "cxx" | "cpp" => "cpp".to_string(),
        "py" | "python3" | "python" => "python".to_string(),
        "rs" | "rust" => "rust".to_string(),
        "js" | "javascript" => "javascript".to_string(),
        "ts" | "typescript" => "typescript".to_string(),
        other => other.to_string(),
    };
    Some(lang)
}

fn parse_marker_attrs(s: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut rest = s.trim();
    while let Some(eq) = rest.find("=\"") {
        let key = rest[..eq].trim().to_string();
        let after = &rest[eq + 2..];
        let Some(end) = after.find('"') else {
            break;
        };
        out.insert(key, after[..end].to_string());
        rest = after[end + 1..].trim_start();
    }
    out
}

fn extract_between<'a>(s: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let lower = s.to_ascii_lowercase();
    let start = lower.find(open)? + open.len();
    let end = lower[start..].find(close)? + start;
    Some(&s[start..end])
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

/// Inline Markdown of a one-line text (an admonition's title: links, code, formulas), as inline
/// content; plain text when it is not a single paragraph.
fn inline_markdown(text: &str) -> Vec<RenderInline> {
    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_MATH | Options::ENABLE_STRIKETHROUGH);
    let mut builder = Builder::new();
    for event in Parser::new_ext(text, opts) {
        builder.handle(event);
    }
    let (blocks, _) = builder.finish();
    match blocks.as_slice() {
        [RenderBlock::Paragraph { content }] => content.clone(),
        _ => vec![RenderInline::Text {
            text: text.to_string(),
        }],
    }
}

/// The blocks and footnotes of a Markdown document (GFM, footnotes, math); `literal_html` keeps
/// raw HTML as text instead of reading it as markup; `soft_break_as_hard` preserves single
/// newlines inside paragraphs as hard breaks.
pub(crate) fn render_blocks(
    md: &str,
    literal_html: bool,
    soft_break_as_hard: bool,
) -> (Vec<RenderBlock>, Vec<RenderFootnote>) {
    let mut opts = Options::empty();
    opts.insert(
        Options::ENABLE_TABLES
            | Options::ENABLE_FOOTNOTES
            | Options::ENABLE_STRIKETHROUGH
            | Options::ENABLE_TASKLISTS
            | Options::ENABLE_MATH
            | Options::ENABLE_GFM,
    );
    let mut builder = Builder::new();
    builder.literal_html = literal_html;
    builder.soft_break_as_hard = soft_break_as_hard;
    for event in Parser::new_ext(md, opts) {
        builder.handle(event);
    }
    builder.finish()
}

/// Builds the reader's document from a page's processed Markdown. A leading H1 equal to `title`
/// is dropped (the reader shows the title itself); H2/H3 headings get the parser's anchors and
/// start a new section.
pub fn render_wiki_markdown(rendered_md: &str, title: &str) -> WikiRenderDoc {
    let (blocks, footnotes) = render_blocks(rendered_md, false, false);

    let mut sections = vec![WikiRenderSection {
        anchor: "intro".to_string(),
        level: 1,
        heading: String::new(),
        blocks: Vec::new(),
    }];
    let mut anchor_counts: HashMap<String, usize> = HashMap::new();
    let mut dropped_title = false;
    let title_norm = title.trim();

    for block in blocks {
        if let RenderBlock::Heading { level, content, .. } = &block {
            let key = heading_key_text(content);
            if *level == 1
                && !dropped_title
                && sections.len() == 1
                && (key.trim() == title_norm || sections[0].blocks.is_empty())
            {
                dropped_title = true;
                continue;
            }
            if *level == 2 || *level == 3 {
                let base = uslugify(key.trim());
                let count = anchor_counts.entry(base.clone()).or_insert(0);
                let anchor = if *count == 0 {
                    base
                } else {
                    format!("{base}-{count}")
                };
                *count += 1;
                let level = *level;
                let heading = plain_text(content).trim().to_string();
                let RenderBlock::Heading { content, .. } = block else {
                    unreachable!()
                };
                sections.push(WikiRenderSection {
                    anchor: anchor.clone(),
                    level,
                    heading,
                    blocks: vec![RenderBlock::Heading {
                        level,
                        content,
                        anchor: Some(anchor),
                    }],
                });
                continue;
            }
        }
        if let Some(section) = sections.last_mut() {
            section.blocks.push(block);
        }
    }

    if sections.len() > 1 && sections[0].blocks.is_empty() {
        sections.remove(0);
    }

    WikiRenderDoc {
        sections,
        footnotes,
    }
}
