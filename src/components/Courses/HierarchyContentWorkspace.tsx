import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Code2,
  Columns2,
  Download,
  Edit3,
  Eye,
  FileText,
  FileUp,
  CheckCircle2,
  Heading2,
  ImagePlus,
  List,
  Plus,
  Save,
  Table2,
  Type,
  Video,
  X
} from 'lucide-react';
import {
  CourseModule
} from '../../types';
import {
  ModuleSectionBreadcrumb,
  ResolvedChapterSection,
  ResolvedMainContentSection
} from '../../utils/courseHierarchy';
import {
  countMarkdownImages,
  MarkdownImageAlign,
  MarkdownImageModal,
  MarkdownImagePlacement,
  processImageFileToDataUrl,
  updateMarkdownImageAtIndex
} from './MarkdownImageModal';
import {
  isMarkdownTableStart,
  MarkdownTableModal,
  parseTableAlignments,
  splitMarkdownTableRow,
  updateMarkdownTableAtIndex
} from './MarkdownTableModal';
import { EditableMarkdownTable } from './EditableMarkdownTable';
import { ResizableMarkdownImage } from './ResizableMarkdownImage';
import {
  MarkdownVideoModal,
  ParsedMarkdownVideoModifiers,
  STANDALONE_VIDEO_RE,
  updateMarkdownVideoAtIndex
} from './MarkdownVideoModal';
import { MarkdownVideoEmbed } from './MarkdownVideoEmbed';
import { useAcademy } from '../../context/AcademyContext';
import { CloudSyncIndicator } from './CloudSyncIndicator';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import {
  applyMarkdownFileImport,
  formatBytesCompact,
  isSupportedMarkdownFile,
  MarkdownImportModal,
  MarkdownImportMode,
  ParsedMarkdownFile,
  readMarkdownFile
} from './MarkdownImportModal';
import {
  exportStandaloneMarkdownDraft,
  formatBytesReadable,
  triggerDownload
} from '../../utils/courseToMarkdownExporter';

interface HierarchyContentWorkspaceProps {
  courseCode: string;
  chapter: ResolvedChapterSection;
  section?: ResolvedMainContentSection | null;
  canEdit?: boolean;
  startInEditMode?: boolean;
  onConsumeStartInEditMode?: () => void;
  onSelectSection: (chapterId: string, sectionId: string, openEditor?: boolean) => void;
  onSaveContent: (payload: {
    level: 'chapter' | 'section';
    chapterId: string;
    sectionId?: string;
    title: string;
    summary: string;
    contentMarkdown: string;
  }) => void;
  onBackToActiveModule: () => void;
  activeModuleTitle?: string;
  onDirtyChange?: (dirty: boolean) => void;
}

const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;

function applyMarkdownTableInsertion(
  prev: string,
  tableMarkdown: string,
  selection: { start: number; end: number } | null
): string {
  const start = selection?.start ?? prev.length;
  const end = selection?.end ?? prev.length;
  const before = prev.slice(0, start);
  const after = prev.slice(end);
  const leading =
    before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trailing =
    after.length === 0 ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return `${before}${leading}${tableMarkdown}${trailing}${after}`;
}

function applyMarkdownVideoInsertion(
  prev: string,
  videoMarkdown: string,
  selection: { start: number; end: number } | null
): string {
  const start = selection?.start ?? prev.length;
  const end = selection?.end ?? prev.length;
  const before = prev.slice(0, start);
  const after = prev.slice(end);
  const leading =
    before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trailing =
    after.length === 0 ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return `${before}${leading}${videoMarkdown}${trailing}${after}`;
}

function applyMarkdownImageInsertion(
  prev: string,
  src: string,
  alt: string,
  placement: MarkdownImagePlacement | undefined,
  selection: { start: number; end: number } | null
): string {
  const cleanAlt = alt.trim().replace(/[\r\n[\]|]/g, ' ').trim();
  const tag = placement === 'left' || placement === 'right' ? `|${placement}` : '';
  const altWithTag = cleanAlt ? `${cleanAlt}${tag}` : tag || 'Course illustration';
  const markdown = `![${altWithTag}](${src})`;

  if (placement === 'top') {
    const trimmed = prev.replace(/^\n+/, '');
    return trimmed ? `${markdown}\n\n${trimmed}` : markdown;
  }

  if (placement === 'bottom') {
    const trimmed = prev.replace(/\n+$/, '');
    return trimmed ? `${trimmed}\n\n${markdown}` : markdown;
  }

  let start = selection?.start ?? prev.length;
  let end = selection?.end ?? prev.length;

  // For left/right placement, if cursor is at the very end after existing text,
  // place the image immediately before the current paragraph so text wraps beside it.
  if (
    (placement === 'left' || placement === 'right') &&
    prev.trim().length > 0 &&
    prev.slice(end).trim().length === 0
  ) {
    const trimmedEnd = prev.replace(/\s+$/, '');
    const lastBreak = trimmedEnd.lastIndexOf('\n\n');
    let blockStart = lastBreak >= 0 ? lastBreak + 2 : 0;
    // If the block starts with a Markdown heading line, place image right below the heading
    while (blockStart < trimmedEnd.length && trimmedEnd.slice(blockStart).startsWith('#')) {
      const nextNl = trimmedEnd.indexOf('\n', blockStart);
      if (nextNl === -1) {
        blockStart = 0;
        break;
      }
      blockStart = nextNl + 1;
    }
    start = blockStart;
    end = blockStart;
  }

  if ((placement === 'left' || placement === 'right') && prev.trim().length === 0) {
    return `${markdown}\n\n`;
  }

  const prefixNeedsNewline = start > 0 && prev[start - 1] !== '\n' ? '\n' : '';
  const suffixNeedsNewline = end < prev.length && prev[end] !== '\n' ? '\n' : '';
  return (
    prev.slice(0, start) +
    prefixNeedsNewline +
    markdown +
    suffixNeedsNewline +
    prev.slice(end)
  );
}

interface MarkdownImageEditCallbacks {
  allocateIndex: () => number;
  editable: boolean;
  onResizeImage?: (imageIndex: number, width: number, height: number) => void;
  onResetImageSize?: (imageIndex: number) => void;
  onChangeImageAlign?: (imageIndex: number, align: MarkdownImageAlign) => void;
}

function renderInlineFormatting(
  text: string,
  imageControls?: MarkdownImageEditCallbacks
): React.ReactNode[] {
  const tokens = text.split(/(!\[[^\]]*\]\([^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((token, idx) => {
    const imgMatch = token.match(STANDALONE_IMAGE_RE);
    if (imgMatch) {
      const imageIndex = imageControls?.allocateIndex();
      return (
        <ResizableMarkdownImage
          key={idx}
          rawAlt={imgMatch[1]}
          src={imgMatch[2]}
          inline
          editable={imageControls?.editable}
          imageIndex={imageIndex}
          onResize={imageControls?.onResizeImage}
          onResetSize={imageControls?.onResetImageSize}
          onChangeAlign={imageControls?.onChangeImageAlign}
        />
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[12px] text-blue-700 dark:text-cyan-300 border border-slate-200/80 dark:border-slate-700/80"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      return (
        <strong key={idx} className="font-bold text-slate-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

export interface MarkdownProseProps {
  content: string;
  editableImages?: boolean;
  onResizeImage?: (imageIndex: number, width: number, height: number) => void;
  onResetImageSize?: (imageIndex: number) => void;
  onChangeImageAlign?: (imageIndex: number, align: MarkdownImageAlign) => void;
  editableTables?: boolean;
  onUpdateTableCell?: (
    tableIndex: number,
    section: 'header' | 'body',
    rowIndex: number,
    colIndex: number,
    value: string
  ) => void;
  onAddTableRow?: (tableIndex: number) => void;
  onRemoveTableRow?: (tableIndex: number, rowIndex: number) => void;
  onAddTableColumn?: (tableIndex: number) => void;
  onRemoveTableColumn?: (tableIndex: number, colIndex: number) => void;
  editableVideos?: boolean;
  onUpdateVideo?: (
    videoIndex: number,
    nextMeta: ParsedMarkdownVideoModifiers | null
  ) => void;
}

export const MarkdownProse: React.FC<MarkdownProseProps> = ({
  content,
  editableImages = false,
  onResizeImage,
  onResetImageSize,
  onChangeImageAlign,
  editableTables = false,
  onUpdateTableCell,
  onAddTableRow,
  onRemoveTableRow,
  onAddTableColumn,
  onRemoveTableColumn,
  editableVideos = false,
  onUpdateVideo
}) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let imageCounter = 0;
  let tableCounter = 0;
  let videoCounter = 0;
  const imageControls: MarkdownImageEditCallbacks = {
    allocateIndex: () => imageCounter++,
    editable: editableImages,
    onResizeImage,
    onResetImageSize,
    onChangeImageAlign
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <div
          key={`code-${i}`}
          className="clear-both my-3 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100"
        >
          {lang && (
            <div className="px-3.5 py-1.5 bg-slate-900 border-b border-slate-800 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              {lang}
            </div>
          )}
          <pre className="p-3.5 overflow-x-auto font-mono text-xs leading-relaxed">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="text-sm font-bold text-slate-900 dark:text-white mt-4 mb-1.5">
          {renderInlineFormatting(line.slice(4), imageControls)}
        </h3>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${i}`} className="clear-both text-base font-extrabold text-slate-900 dark:text-white mt-5 mb-2">
          {renderInlineFormatting(line.slice(3), imageControls)}
        </h2>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${i}`} className="clear-both text-lg font-extrabold text-slate-900 dark:text-white mt-5 mb-2">
          {renderInlineFormatting(line.slice(2), imageControls)}
        </h1>
      );
      i += 1;
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="flow-root list-disc pl-5 space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineFormatting(item, imageControls)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="flow-root list-decimal pl-5 space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineFormatting(item, imageControls)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Markdown table (| Col 1 | Col 2 |)
    if (isMarkdownTableStart(lines, i)) {
      const tableIndex = tableCounter++;
      const headers = splitMarkdownTableRow(lines[i]);
      const alignments = parseTableAlignments(lines[i + 1]) || headers.map(() => 'left' as const);
      i += 2;
      const bodyRows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes('|') &&
        !lines[i].trim().startsWith('```')
      ) {
        const rawCells = splitMarkdownTableRow(lines[i]);
        const normalizedRow = headers.map((_, colIdx) => rawCells[colIdx] ?? '');
        bodyRows.push(normalizedRow);
        i += 1;
      }

      blocks.push(
        <EditableMarkdownTable
          key={`table-${i}-${tableIndex}`}
          headers={headers}
          alignments={alignments}
          rows={bodyRows}
          tableIndex={tableIndex}
          editable={editableTables}
          renderCellText={(segment) => renderInlineFormatting(segment, imageControls)}
          onUpdateCell={onUpdateTableCell}
          onAddRow={onAddTableRow}
          onRemoveRow={onRemoveTableRow}
          onAddColumn={onAddTableColumn}
          onRemoveColumn={onRemoveTableColumn}
        />
      );
      continue;
    }

    // Standalone Markdown image
    const standaloneImageMatch = line.trim().match(STANDALONE_IMAGE_RE);
    if (standaloneImageMatch) {
      const imageIndex = imageControls.allocateIndex();
      blocks.push(
        <ResizableMarkdownImage
          key={`img-${i}-${imageIndex}`}
          rawAlt={standaloneImageMatch[1]}
          src={standaloneImageMatch[2]}
          editable={editableImages}
          imageIndex={imageIndex}
          onResize={onResizeImage}
          onResetSize={onResetImageSize}
          onChangeAlign={onChangeImageAlign}
        />
      );
      i += 1;
      continue;
    }

    // Standalone Markdown video embed (@video[Title|autoplay|loop|muted](url))
    const standaloneVideoMatch = line.trim().match(STANDALONE_VIDEO_RE);
    if (standaloneVideoMatch) {
      const videoIndex = videoCounter++;
      blocks.push(
        <MarkdownVideoEmbed
          key={`video-${i}-${videoIndex}`}
          rawMeta={standaloneVideoMatch[1]}
          src={standaloneVideoMatch[2]}
          editable={editableVideos}
          videoIndex={videoIndex}
          onUpdateVideo={onUpdateVideo}
        />
      );
      i += 1;
      continue;
    }

    // Paragraph (combine contiguous non-empty, non-special lines)
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !isMarkdownTableStart(lines, i) &&
      !STANDALONE_IMAGE_RE.test(lines[i].trim()) &&
      !STANDALONE_VIDEO_RE.test(lines[i].trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
        {renderInlineFormatting(paraLines.join(' '), imageControls)}
      </p>
    );
  }

  return <div className="flow-root space-y-2.5">{blocks}</div>;
};

export interface RichMarkdownEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  rows?: number;
  defaultTab?: 'write' | 'split' | 'preview';
  compact?: boolean;
  resetKey?: string;
}

export const RichMarkdownEditor: React.FC<RichMarkdownEditorProps> = ({
  value,
  onChange,
  placeholder = 'Write detailed content using Markdown or plain text...',
  rows = 12,
  defaultTab = 'write',
  compact = false,
  resetKey
}) => {
  const [editorTab, setEditorTab] = useState<'write' | 'split' | 'preview'>(defaultTab);
  const [isImageModalOpen, setIsImageModalOpen] = useState<boolean>(false);
  const [isTableModalOpen, setIsTableModalOpen] = useState<boolean>(false);
  const [isVideoModalOpen, setIsVideoModalOpen] = useState<boolean>(false);
  const [pendingMdImport, setPendingMdImport] = useState<ParsedMarkdownFile | null>(null);
  const [mdImportNotice, setMdImportNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [imageInsertError, setImageInsertError] = useState<string | null>(null);
  const [isTextareaDragOver, setIsTextareaDragOver] = useState<boolean>(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mdFileInputRef = useRef<HTMLInputElement>(null);
  const savedSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const valueRef = useRef<string>(value);
  valueRef.current = value;

  useEffect(() => {
    setEditorTab(defaultTab);
    setIsImageModalOpen(false);
    setIsTableModalOpen(false);
    setIsVideoModalOpen(false);
    setPendingMdImport(null);
    setMdImportNotice(null);
    setImageInsertError(null);
  }, [resetKey, defaultTab]);

  useEffect(() => {
    if (!mdImportNotice || mdImportNotice.kind !== 'success') return;
    const timer = window.setTimeout(() => setMdImportNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [mdImportNotice]);

  const applyTransform = (updater: (prev: string) => string) => {
    const next = updater(valueRef.current);
    valueRef.current = next;
    onChange(next);
  };

  const insertSnippet = (before: string, after = '', placeholderText = '') => {
    const el = textareaRef.current;
    const currentVal = valueRef.current;
    if (!el) {
      applyTransform(
        prev => `${prev}${prev && !prev.endsWith('\n') ? '\n' : ''}${before}${placeholderText}${after}`
      );
      return;
    }
    const start = el.selectionStart ?? currentVal.length;
    const end = el.selectionEnd ?? currentVal.length;
    const selected = currentVal.slice(start, end) || placeholderText;
    const nextValue =
      currentVal.slice(0, start) + before + selected + after + currentVal.slice(end);
    valueRef.current = nextValue;
    onChange(nextValue);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + before.length + selected.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  };

  const insertImageMarkdown = (
    src: string,
    alt: string,
    placement?: MarkdownImagePlacement
  ) => {
    const el = textareaRef.current;
    const currentVal = valueRef.current;
    const sel =
      savedSelectionRef.current ??
      (el
        ? {
            start: el.selectionStart ?? currentVal.length,
            end: el.selectionEnd ?? currentVal.length
          }
        : null);
    savedSelectionRef.current = null;

    applyTransform(prev => applyMarkdownImageInsertion(prev, src, alt, placement, sel));
    setImageInsertError(null);
    setEditorTab(prevTab => (prevTab === 'write' ? 'split' : prevTab));
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleResizeImage = (imageIndex: number, width: number, height: number) => {
    applyTransform(prev =>
      updateMarkdownImageAtIndex(prev, imageIndex, current => ({
        ...current,
        width,
        height
      }))
    );
  };

  const handleResetImageSize = (imageIndex: number) => {
    applyTransform(prev =>
      updateMarkdownImageAtIndex(prev, imageIndex, current => ({
        alt: current.alt,
        align: current.align
      }))
    );
  };

  const handleChangeImageAlign = (imageIndex: number, align: MarkdownImageAlign) => {
    applyTransform(prev =>
      updateMarkdownImageAtIndex(prev, imageIndex, current => ({
        ...current,
        align
      }))
    );
  };

  const handleOpenImageModal = () => {
    const el = textareaRef.current;
    const len = valueRef.current.length;
    savedSelectionRef.current = el
      ? {
          start: el.selectionStart ?? len,
          end: el.selectionEnd ?? len
        }
      : { start: len, end: len };
    setImageInsertError(null);
    setIsImageModalOpen(true);
  };

  const handleOpenTableModal = () => {
    const el = textareaRef.current;
    const len = valueRef.current.length;
    savedSelectionRef.current = el
      ? {
          start: el.selectionStart ?? len,
          end: el.selectionEnd ?? len
        }
      : { start: len, end: len };
    setIsTableModalOpen(true);
  };

  const insertTableMarkdown = (tableMarkdown: string) => {
    const el = textareaRef.current;
    const currentVal = valueRef.current;
    const sel =
      savedSelectionRef.current ??
      (el
        ? {
            start: el.selectionStart ?? currentVal.length,
            end: el.selectionEnd ?? currentVal.length
          }
        : null);
    savedSelectionRef.current = null;
    applyTransform(prev => applyMarkdownTableInsertion(prev, tableMarkdown, sel));
    setEditorTab(prevTab => (prevTab === 'write' ? 'split' : prevTab));
  };

  const handleOpenVideoModal = () => {
    const el = textareaRef.current;
    const len = valueRef.current.length;
    savedSelectionRef.current = el
      ? {
          start: el.selectionStart ?? len,
          end: el.selectionEnd ?? len
        }
      : { start: len, end: len };
    setIsVideoModalOpen(true);
  };

  const insertVideoMarkdown = (videoMarkdown: string) => {
    const el = textareaRef.current;
    const currentVal = valueRef.current;
    const sel =
      savedSelectionRef.current ??
      (el
        ? {
            start: el.selectionStart ?? currentVal.length,
            end: el.selectionEnd ?? currentVal.length
          }
        : null);
    savedSelectionRef.current = null;
    applyTransform(prev => applyMarkdownVideoInsertion(prev, videoMarkdown, sel));
    setEditorTab(prevTab => (prevTab === 'write' ? 'split' : prevTab));
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleUpdateVideo = (
    videoIndex: number,
    nextMeta: ParsedMarkdownVideoModifiers | null
  ) => {
    applyTransform(prev =>
      updateMarkdownVideoAtIndex(prev, videoIndex, () => nextMeta)
    );
  };

  const handleUpdateTableCell = (
    tableIndex: number,
    section: 'header' | 'body',
    rowIndex: number,
    colIndex: number,
    cellValue: string
  ) => {
    applyTransform(prev =>
      updateMarkdownTableAtIndex(prev, tableIndex, table => {
        if (section === 'header') {
          const nextHeaders = [...table.headers];
          nextHeaders[colIndex] = cellValue;
          return { ...table, headers: nextHeaders };
        }
        const nextRows = table.rows.map((r, rIdx) =>
          rIdx === rowIndex ? r.map((c, cIdx) => (cIdx === colIndex ? cellValue : c)) : r
        );
        return { ...table, rows: nextRows };
      })
    );
  };

  const handleAddTableRow = (tableIndex: number) => {
    applyTransform(prev =>
      updateMarkdownTableAtIndex(prev, tableIndex, table => ({
        ...table,
        rows: [...table.rows, Array.from({ length: table.headers.length }, () => '')]
      }))
    );
  };

  const handleRemoveTableRow = (tableIndex: number, rowIndex: number) => {
    applyTransform(prev =>
      updateMarkdownTableAtIndex(prev, tableIndex, table => {
        if (table.rows.length <= 1) return table;
        return {
          ...table,
          rows: table.rows.filter((_, idx) => idx !== rowIndex)
        };
      })
    );
  };

  const handleAddTableColumn = (tableIndex: number) => {
    applyTransform(prev =>
      updateMarkdownTableAtIndex(prev, tableIndex, table => {
        if (table.headers.length >= 10) return table;
        return {
          headers: [...table.headers, `Column ${table.headers.length + 1}`],
          alignments: [...table.alignments, 'left'],
          rows: table.rows.map(r => [...r, ''])
        };
      })
    );
  };

  const handleRemoveTableColumn = (tableIndex: number, colIndex: number) => {
    applyTransform(prev =>
      updateMarkdownTableAtIndex(prev, tableIndex, table => {
        if (table.headers.length <= 1) return table;
        return {
          headers: table.headers.filter((_, idx) => idx !== colIndex),
          alignments: table.alignments.filter((_, idx) => idx !== colIndex),
          rows: table.rows.map(r => r.filter((_, idx) => idx !== colIndex))
        };
      })
    );
  };

  const handleDirectImageFile = async (file: File) => {
    setImageInsertError(null);
    const el = textareaRef.current;
    const len = valueRef.current.length;
    if (el) {
      savedSelectionRef.current = {
        start: el.selectionStart ?? len,
        end: el.selectionEnd ?? len
      };
    }
    try {
      const processed = await processImageFileToDataUrl(file);
      insertImageMarkdown(processed.dataUrl, processed.suggestedAlt);
    } catch (err) {
      setImageInsertError(err instanceof Error ? err.message : 'Could not insert image.');
    }
  };

  const commitMarkdownImport = (
    mode: MarkdownImportMode,
    content: string,
    fileMeta: ParsedMarkdownFile
  ) => {
    const el = textareaRef.current;
    const currentVal = valueRef.current;
    const sel =
      savedSelectionRef.current ??
      (el
        ? {
            start: el.selectionStart ?? currentVal.length,
            end: el.selectionEnd ?? currentVal.length
          }
        : null);
    savedSelectionRef.current = null;
    applyTransform(prev => applyMarkdownFileImport(prev, content, mode, sel));
    setPendingMdImport(null);
    setEditorTab(prevTab => (prevTab === 'write' ? 'split' : prevTab));
    const actionLabel =
      mode === 'append' ? 'Appended' : mode === 'insert' ? 'Inserted' : 'Imported';
    setMdImportNotice({
      kind: 'success',
      text: `${actionLabel} "${fileMeta.fileName}" (${fileMeta.lineCount} lines · ${formatBytesCompact(fileMeta.sizeBytes)})`
    });
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleMarkdownFileSelected = async (file: File) => {
    setMdImportNotice(null);
    setImageInsertError(null);
    const el = textareaRef.current;
    const len = valueRef.current.length;
    savedSelectionRef.current = el
      ? {
          start: el.selectionStart ?? len,
          end: el.selectionEnd ?? len
        }
      : { start: len, end: len };

    try {
      const parsed = await readMarkdownFile(file);
      const hasExisting = Boolean(valueRef.current.trim());
      if (!hasExisting && !parsed.hasFrontmatter && !parsed.wasTruncated) {
        commitMarkdownImport('replace', parsed.rawContent, parsed);
      } else {
        setPendingMdImport(parsed);
      }
    } catch (err) {
      setMdImportNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not read Markdown file.'
      });
    }
  };

  const handleTriggerMdFilePicker = () => {
    const el = textareaRef.current;
    const len = valueRef.current.length;
    savedSelectionRef.current = el
      ? {
          start: el.selectionStart ?? len,
          end: el.selectionEnd ?? len
        }
      : { start: len, end: len };
    mdFileInputRef.current?.click();
  };

  const handleExportMarkdownDraft = () => {
    const currentText = valueRef.current;
    const headingMatch = currentText.match(/^#\s+(.+)$/m);
    const inferredTitle =
      headingMatch?.[1]?.trim() ||
      (resetKey ? resetKey.replace(/[:/\\]/g, ' ') : '') ||
      'lesson-draft';
    const exported = exportStandaloneMarkdownDraft(inferredTitle, currentText);
    triggerDownload(exported.markdown, exported.filename, 'text/markdown;charset=utf-8');
    setMdImportNotice({
      kind: 'success',
      text: `Exported "${exported.filename}" (${formatBytesReadable(exported.byteSize)}).`
    });
  };

  const renderTextarea = (extraRows: number, minHeightClass?: string) => (
    <textarea
      ref={textareaRef}
      rows={extraRows}
      value={value}
      onChange={(e) => {
        valueRef.current = e.target.value;
        onChange(e.target.value);
      }}
      onPaste={(e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (let idx = 0; idx < items.length; idx++) {
          if (items[idx].type.startsWith('image/')) {
            const file = items[idx].getAsFile();
            if (file) {
              e.preventDefault();
              void handleDirectImageFile(file);
              return;
            }
          }
        }
      }}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types || []).includes('Files')) {
          e.preventDefault();
          setIsTextareaDragOver(true);
        }
      }}
      onDragLeave={() => setIsTextareaDragOver(false)}
      onDrop={(e) => {
        const file = e.dataTransfer.files?.[0];
        setIsTextareaDragOver(false);
        if (!file) return;
        if (file.type.startsWith('image/')) {
          e.preventDefault();
          void handleDirectImageFile(file);
        } else if (isSupportedMarkdownFile(file)) {
          e.preventDefault();
          void handleMarkdownFileSelected(file);
        }
      }}
      placeholder={placeholder}
      className={`w-full ${minHeightClass || ''} p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border text-sm font-mono leading-relaxed text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors ${
        isTextareaDragOver
          ? 'border-blue-500 ring-2 ring-blue-500/40 bg-blue-50/40 dark:bg-blue-950/30'
          : 'border-slate-200 dark:border-slate-700'
      }`}
    />
  );

  const imageCount = countMarkdownImages(value);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setEditorTab('write')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              editorTab === 'write'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Write</span>
          </button>
          <button
            type="button"
            onClick={() => setEditorTab('split')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              editorTab === 'split'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={() => setEditorTab('preview')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              editorTab === 'preview'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
        </div>

        {editorTab !== 'preview' && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => insertSnippet('## ', '', 'Section Heading')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Insert Heading"
            >
              <Heading2 className="w-3.5 h-3.5" />
              <span>Heading</span>
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('**', '**', 'important term')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Bold text"
            >
              <Type className="w-3.5 h-3.5" />
              <span>Bold</span>
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('- ', '', 'Key point')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Insert bullet list item"
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('\n```bash\n', '\n```\n', '# CLI or architecture snippet')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Insert code block"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Code Block</span>
            </button>
            <button
              type="button"
              onClick={handleOpenTableModal}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Insert an editable table grid with custom rows and columns"
            >
              <Table2 className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={handleOpenImageModal}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Upload, drag/paste, or insert an image URL"
            >
              <ImagePlus className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
              <span>Insert Image</span>
            </button>
            <button
              type="button"
              onClick={handleOpenVideoModal}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 whitespace-nowrap"
              title="Embed a YouTube, Vimeo, or MP4 educational video"
            >
              <Video className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
              <span>Video</span>
            </button>
            <button
              type="button"
              onClick={handleTriggerMdFilePicker}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-[11px] font-semibold text-blue-700 dark:text-cyan-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors whitespace-nowrap shrink-0"
              title="Import content from a .md, .markdown, or .txt file"
            >
              <FileUp className="w-3.5 h-3.5 shrink-0" />
              <span>Import .md</span>
            </button>
            <button
              type="button"
              onClick={handleExportMarkdownDraft}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
              title="Download this lesson draft as a Markdown (.md) file"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Export .md</span>
            </button>
          </div>
        )}
      </div>

      <input
        ref={mdFileInputRef}
        type="file"
        accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            void handleMarkdownFileSelected(file);
          }
        }}
      />

      {mdImportNotice && (
        <div
          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
            mdImportNotice.kind === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
          }`}
          role={mdImportNotice.kind === 'error' ? 'alert' : 'status'}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            {mdImportNotice.kind === 'success' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
            <span className="truncate">{mdImportNotice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setMdImportNotice(null)}
            className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {editorTab === 'write' ? (
        <div className="space-y-1.5">
          {renderTextarea(rows)}
          {imageInsertError && (
            <p className="text-xs text-red-600 dark:text-red-400">{imageInsertError}</p>
          )}
          {(imageCount > 0 || /^\|.*\|/m.test(value) || /^@video\[/m.test(value)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/60 text-[11px] text-slate-700 dark:text-slate-300">
              <span>
                Switch to <strong>Split</strong> or <strong>Preview</strong> to preview embedded videos, edit table cells inline, or resize images.
              </span>
              <button
                type="button"
                onClick={() => setEditorTab('split')}
                className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
              >
                <Columns2 className="w-3 h-3" />
                <span>Open Split Visual View</span>
              </button>
            </div>
          )}
        </div>
      ) : editorTab === 'split' ? (
        <div className={`grid grid-cols-1 ${compact ? 'gap-3' : 'lg:grid-cols-2 gap-4'} items-stretch`}>
          <div className="space-y-1.5 flex flex-col">
            {renderTextarea(
              compact ? Math.max(8, rows - 2) : Math.max(12, rows),
              compact ? 'flex-1 min-h-[200px]' : 'flex-1 min-h-[300px]'
            )}
            {imageInsertError && (
              <p className="text-xs text-red-600 dark:text-red-400">{imageInsertError}</p>
            )}
          </div>

          <div
            className={`${
              compact ? 'min-h-[200px] p-3.5' : 'min-h-[300px] p-4 sm:p-5'
            } rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-3 overflow-x-auto`}
          >
            {imageCount > 0 && (
              <div className="pb-2 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Drag image corner or edge handles to adjust width &amp; height</span>
                <span className="font-mono text-[10px] text-slate-400">Shift = lock ratio</span>
              </div>
            )}
            {value.trim() ? (
              <MarkdownProse
                content={value}
                editableImages
                onResizeImage={handleResizeImage}
                onResetImageSize={handleResetImageSize}
                onChangeImageAlign={handleChangeImageAlign}
                editableTables
                onUpdateTableCell={handleUpdateTableCell}
                onAddTableRow={handleAddTableRow}
                onRemoveTableRow={handleRemoveTableRow}
                onAddTableColumn={handleAddTableColumn}
                onRemoveTableColumn={handleRemoveTableColumn}
                editableVideos
                onUpdateVideo={handleUpdateVideo}
              />
            ) : (
              <p className="text-xs text-slate-400 italic">
                Start typing on the {compact ? 'editor' : 'left'} or click Table / Insert Image / Video to add visuals, grids, and embeds.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div
          className={`${
            compact ? 'min-h-[200px] p-4' : 'min-h-[260px] p-5'
          } rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-3 overflow-x-auto`}
        >
          {imageCount > 0 && (
            <div className="pb-2 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Interactive preview — drag image corner or edge handles to adjust width &amp; height</span>
              <span className="font-mono text-[10px] text-slate-400">Hold Shift on corner to lock aspect ratio</span>
            </div>
          )}
          {value.trim() ? (
            <MarkdownProse
              content={value}
              editableImages
              onResizeImage={handleResizeImage}
              onResetImageSize={handleResetImageSize}
              onChangeImageAlign={handleChangeImageAlign}
              editableTables
              onUpdateTableCell={handleUpdateTableCell}
              onAddTableRow={handleAddTableRow}
              onRemoveTableRow={handleRemoveTableRow}
              onAddTableColumn={handleAddTableColumn}
              onRemoveTableColumn={handleRemoveTableColumn}
              editableVideos
              onUpdateVideo={handleUpdateVideo}
            />
          ) : (
            <p className="text-xs text-slate-400 italic">
              Nothing written yet. Switch back to Write to compose content.
            </p>
          )}
        </div>
      )}

      <MarkdownImageModal
        isOpen={isImageModalOpen}
        onClose={() => setIsImageModalOpen(false)}
        onInsert={({ src, alt, placement }) => insertImageMarkdown(src, alt, placement)}
      />
      <MarkdownTableModal
        isOpen={isTableModalOpen}
        onClose={() => setIsTableModalOpen(false)}
        onInsert={insertTableMarkdown}
      />
      <MarkdownVideoModal
        isOpen={isVideoModalOpen}
        onClose={() => setIsVideoModalOpen(false)}
        onInsert={insertVideoMarkdown}
      />
      <MarkdownImportModal
        parsedFile={pendingMdImport}
        hasExistingContent={Boolean(value.trim())}
        onClose={() => setPendingMdImport(null)}
        onConfirmImport={(mode, content) => {
          if (pendingMdImport) {
            commitMarkdownImport(mode, content, pendingMdImport);
          }
        }}
      />
    </div>
  );
};

export const HierarchyContentWorkspace: React.FC<HierarchyContentWorkspaceProps> = ({
  chapter,
  section,
  canEdit = false,
  startInEditMode = false,
  onConsumeStartInEditMode,
  onSelectSection,
  onSaveContent,
  onBackToActiveModule,
  activeModuleTitle,
  onDirtyChange
}) => {
  const { cloudSyncState, lastCloudSyncAt, cloudSyncError, refreshFromCloud } = useAcademy();
  const isSectionLevel = Boolean(section);
  const targetTitle = section ? section.title : chapter.title;
  const targetSummary = section ? section.summary || '' : chapter.summary || '';
  const targetContent = section ? section.contentMarkdown || '' : chapter.contentMarkdown || '';
  const targetNumber = section ? section.sectionNumber : chapter.chapterNumber;

  const targetKey = `${chapter.id}::${section?.id || 'chapter'}`;
  const prevTargetKeyRef = useRef<string>(targetKey);
  const consumeStartInEditModeRef = useRef(onConsumeStartInEditMode);
  useEffect(() => {
    consumeStartInEditModeRef.current = onConsumeStartInEditMode;
  }, [onConsumeStartInEditMode]);

  const [isEditing, setIsEditing] = useState<boolean>(canEdit && startInEditMode);
  const [draftTitle, setDraftTitle] = useState<string>(targetTitle);
  const [draftSummary, setDraftSummary] = useState<string>(targetSummary);
  const [draftContent, setDraftContent] = useState<string>(targetContent);
  const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null);

  const isDirty =
    canEdit &&
    isEditing &&
    (draftTitle !== targetTitle ||
      draftSummary !== targetSummary ||
      draftContent !== targetContent);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Reset editor state only when navigating to a different chapter or section
  useEffect(() => {
    if (prevTargetKeyRef.current === targetKey) return;
    prevTargetKeyRef.current = targetKey;
    setDraftTitle(targetTitle);
    setDraftSummary(targetSummary);
    setDraftContent(targetContent);
    setIsEditing(canEdit && startInEditMode);
  }, [targetKey, targetTitle, targetSummary, targetContent, canEdit, startInEditMode]);

  // Keep drafts synced with external prop updates only when not actively editing
  useEffect(() => {
    if (isEditing) return;
    setDraftTitle(targetTitle);
    setDraftSummary(targetSummary);
    setDraftContent(targetContent);
  }, [isEditing, targetTitle, targetSummary, targetContent]);

  // Consume one-shot startInEditMode trigger without exiting edit mode once consumed
  useEffect(() => {
    if (!startInEditMode) return;
    if (canEdit) {
      setDraftTitle(targetTitle);
      setDraftSummary(targetSummary);
      setDraftContent(targetContent);
      setIsEditing(true);
    }
    consumeStartInEditModeRef.current?.();
  }, [startInEditMode, canEdit, targetTitle, targetSummary, targetContent]);

  useEffect(() => {
    if (!canEdit) {
      setIsEditing(false);
    }
  }, [canEdit]);

  const enterEditMode = () => {
    if (!canEdit) return;
    setDraftTitle(targetTitle);
    setDraftSummary(targetSummary);
    setDraftContent(targetContent);
    setIsEditing(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const cleanTitle = draftTitle.trim() || targetTitle;
    onSaveContent({
      level: isSectionLevel ? 'section' : 'chapter',
      chapterId: chapter.id,
      sectionId: section?.id,
      title: cleanTitle,
      summary: draftSummary.trim(),
      contentMarkdown: draftContent
    });
    setIsEditing(false);
  };

  const commitCancelEdit = () => {
    setDraftTitle(targetTitle);
    setDraftSummary(targetSummary);
    setDraftContent(targetContent);
    setIsEditing(false);
  };

  const handleCancelEdit = () => {
    if (isDirty) {
      setPendingDiscardAction(() => commitCancelEdit);
      return;
    }
    commitCancelEdit();
  };

  const handleBackWithGuard = () => {
    if (isDirty) {
      setPendingDiscardAction(() => () => {
        commitCancelEdit();
        onBackToActiveModule();
      });
      return;
    }
    onBackToActiveModule();
  };

  return (
    <div className="space-y-4">
      {/* Main Chapter / Section Workspace Card */}
      <div className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              <span className="tabular-nums mr-2 text-slate-500 dark:text-slate-400">
                {targetNumber}
              </span>
              {targetTitle}
            </h1>
            {!isEditing && targetSummary && (
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                {targetSummary}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEdit && isEditing && (
              <>
                <CloudSyncIndicator
                  state={cloudSyncState}
                  lastSyncAt={lastCloudSyncAt}
                  error={cloudSyncError}
                  onRetry={refreshFromCloud}
                  compact
                />
                {isDirty && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                    <span>Unsaved changes</span>
                  </span>
                )}
              </>
            )}

            {canEdit && (
              !isEditing ? (
                <button
                  type="button"
                  onClick={enterEditMode}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{targetContent.trim() ? 'Edit Content' : 'Write Content'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )
            )}

            {activeModuleTitle && (
              <button
                type="button"
                onClick={handleBackWithGuard}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400 dark:hover:border-cyan-500 transition-colors whitespace-nowrap shrink-0"
              >
                <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                <span>Resume Active Lesson</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Editor OR Rendered Content */}
        {canEdit && isEditing ? (
          <>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {isSectionLevel ? 'Section Title (Level 2)' : 'Chapter Title (Level 1)'}
                </label>
                <input
                  type="text"
                  required
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder={isSectionLevel ? 'Enter section title...' : 'Enter chapter title...'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Summary / Learning Focus
                </label>
                <input
                  type="text"
                  value={draftSummary}
                  onChange={(e) => setDraftSummary(e.target.value)}
                  placeholder={
                    isSectionLevel
                      ? 'Short overview of concepts covered in this section...'
                      : 'Short overview of chapter outcomes and scope...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <RichMarkdownEditor
              value={draftContent}
              onChange={setDraftContent}
              resetKey={targetKey}
              placeholder={`Write detailed ${isSectionLevel ? 'section' : 'chapter'} content here using Markdown or plain text...\n\nExample:\n## Key Objectives\n- Understand architectural planes and controller roles\n![Topology Diagram](https://example.com/topology.png)`}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Supports Markdown headings (<code className="font-mono">##</code>), lists,{' '}
                <code className="font-mono">**bold**</code>, tables (<code className="font-mono">| col |</code> with <code className="font-mono">&lt;br&gt;</code> line breaks), code blocks, images, and videos.
              </p>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save {isSectionLevel ? 'Section' : 'Chapter'} Content</span>
                </button>
              </div>
            </div>
          </form>
          </>
        ) : targetContent.trim() ? (
          <div className="pt-1">
            <MarkdownProse content={targetContent} />
          </div>
        ) : (
          <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 text-center space-y-3">
            <div className="w-11 h-11 mx-auto rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-cyan-400 flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <div className="max-w-md mx-auto space-y-1">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                No {isSectionLevel ? 'section' : 'chapter'} content written yet
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {canEdit ? (
                  <>
                    Add introductory notes, architecture diagrams summary, protocol rules, or study guidance directly inside{' '}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {targetNumber} {targetTitle}
                    </strong>
                    .
                  </>
                ) : (
                  <>
                    {isSectionLevel
                      ? 'Use the Course Outline or the Next arrow above to explore lessons in '
                      : 'Use the Course Outline or the Next arrow above to explore sections in '}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {targetNumber} {targetTitle}
                    </strong>
                    .
                  </>
                )}
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={enterEditMode}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Write {isSectionLevel ? 'Section' : 'Chapter'} Content</span>
              </button>
            )}
          </div>
        )}
      </div>

      <UnsavedChangesModal
        open={Boolean(pendingDiscardAction)}
        title="Discard unsaved content changes?"
        description={`You have unsaved edits in ${targetNumber} ${targetTitle}. If you leave now, those changes will be lost.`}
        onKeepEditing={() => setPendingDiscardAction(null)}
        onConfirmDiscard={() => {
          const action = pendingDiscardAction;
          setPendingDiscardAction(null);
          action?.();
        }}
      />
    </div>
  );
};

interface ModuleContentWorkspaceProps {
  courseCode: string;
  breadcrumb: ModuleSectionBreadcrumb | null;
  module: CourseModule;
  moduleIndex: number;
  canEdit?: boolean;
  startInEditMode?: boolean;
  onConsumeStartInEditMode?: () => void;
  onSelectChapter: (chapterId: string) => void;
  onSelectSection: (chapterId: string, sectionId: string) => void;
  onSaveModuleContent: (moduleId: string, updated: Partial<CourseModule>) => void;
  children?: React.ReactNode;
}

export const ModuleContentWorkspace: React.FC<ModuleContentWorkspaceProps> = ({
  breadcrumb,
  module,
  moduleIndex,
  canEdit = false,
  startInEditMode = false,
  onConsumeStartInEditMode,
  onSaveModuleContent,
  children
}) => {
  const { cloudSyncState, lastCloudSyncAt, cloudSyncError, refreshFromCloud } = useAcademy();
  const itemNumber = breadcrumb?.itemNumber || `M${moduleIndex + 1}`;
  const targetContent = module.contentMarkdown || '';

  const prevModuleIdRef = useRef<string>(module.id);
  const consumeStartInEditModeRef = useRef(onConsumeStartInEditMode);
  useEffect(() => {
    consumeStartInEditModeRef.current = onConsumeStartInEditMode;
  }, [onConsumeStartInEditMode]);

  const [isEditing, setIsEditing] = useState<boolean>(canEdit && startInEditMode);
  const [editorTab, setEditorTab] = useState<'write' | 'split' | 'preview'>('write');
  const [draftTitle, setDraftTitle] = useState<string>(module.title);
  const [draftSummary, setDraftSummary] = useState<string>(module.summary || '');
  const [draftDurationMin, setDraftDurationMin] = useState<number>(module.durationMin || 20);
  const [draftVideoUrl, setDraftVideoUrl] = useState<string>(module.videoUrl || '');
  const [draftVideoDuration, setDraftVideoDuration] = useState<string>(module.videoDuration || '');
  const [draftContent, setDraftContent] = useState<string>(targetContent);
  const [pendingDiscardCancel, setPendingDiscardCancel] = useState<boolean>(false);

  const isDirty =
    canEdit &&
    isEditing &&
    (draftTitle !== module.title ||
      draftSummary !== (module.summary || '') ||
      Number(draftDurationMin) !== (module.durationMin || 20) ||
      draftVideoUrl !== (module.videoUrl || '') ||
      draftVideoDuration !== (module.videoDuration || '') ||
      draftContent !== targetContent);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Reset editor state only when switching to a different lesson module
  useEffect(() => {
    if (prevModuleIdRef.current === module.id) return;
    prevModuleIdRef.current = module.id;
    setDraftTitle(module.title);
    setDraftSummary(module.summary || '');
    setDraftDurationMin(module.durationMin || 20);
    setDraftVideoUrl(module.videoUrl || '');
    setDraftVideoDuration(module.videoDuration || '');
    setDraftContent(targetContent);
    setIsEditing(canEdit && startInEditMode);
  }, [
    module.id,
    module.title,
    module.summary,
    module.durationMin,
    module.videoUrl,
    module.videoDuration,
    targetContent,
    canEdit,
    startInEditMode
  ]);

  // Keep drafts synced with external prop updates only when not actively editing
  useEffect(() => {
    if (isEditing) return;
    setDraftTitle(module.title);
    setDraftSummary(module.summary || '');
    setDraftDurationMin(module.durationMin || 20);
    setDraftVideoUrl(module.videoUrl || '');
    setDraftVideoDuration(module.videoDuration || '');
    setDraftContent(targetContent);
  }, [
    isEditing,
    module.title,
    module.summary,
    module.durationMin,
    module.videoUrl,
    module.videoDuration,
    targetContent
  ]);

  // Consume one-shot startInEditMode trigger without exiting edit mode once consumed
  useEffect(() => {
    if (!startInEditMode) return;
    if (canEdit) {
      setDraftTitle(module.title);
      setDraftSummary(module.summary || '');
      setDraftDurationMin(module.durationMin || 20);
      setDraftVideoUrl(module.videoUrl || '');
      setDraftVideoDuration(module.videoDuration || '');
      setDraftContent(targetContent);
      setIsEditing(true);
    }
    consumeStartInEditModeRef.current?.();
  }, [
    startInEditMode,
    canEdit,
    module.title,
    module.summary,
    module.durationMin,
    module.videoUrl,
    module.videoDuration,
    targetContent
  ]);

  useEffect(() => {
    if (!canEdit) {
      setIsEditing(false);
    }
  }, [canEdit]);

  const enterEditMode = () => {
    if (!canEdit) return;
    setDraftTitle(module.title);
    setDraftSummary(module.summary || '');
    setDraftDurationMin(module.durationMin || 20);
    setDraftVideoUrl(module.videoUrl || '');
    setDraftVideoDuration(module.videoDuration || '');
    setDraftContent(targetContent);
    setIsEditing(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const cleanTitle = draftTitle.trim() || module.title;
    const payload: Partial<CourseModule> = {
      title: cleanTitle,
      summary: draftSummary.trim(),
      durationMin: Math.max(1, Number(draftDurationMin) || module.durationMin || 20),
      contentMarkdown: draftContent
    };
    if (module.type === 'video') {
      payload.videoUrl = draftVideoUrl.trim();
      payload.videoDuration = draftVideoDuration.trim();
    }
    onSaveModuleContent(module.id, payload);
    setIsEditing(false);
  };

  const commitCancelEdit = () => {
    setDraftTitle(module.title);
    setDraftSummary(module.summary || '');
    setDraftDurationMin(module.durationMin || 20);
    setDraftVideoUrl(module.videoUrl || '');
    setDraftVideoDuration(module.videoDuration || '');
    setDraftContent(targetContent);
    setIsEditing(false);
  };

  const handleCancelEdit = () => {
    if (isDirty) {
      setPendingDiscardCancel(true);
      return;
    }
    commitCancelEdit();
  };

  return (
    <div className="space-y-4">
      {/* Level-3 Header & Inline Editor Card (Mirrors Chapter & Section Editing Experience) */}
      <div className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        {/* Header */}
        <div
          className={`flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
            (canEdit && isEditing) || module.type === 'theory'
              ? 'pb-5 border-b border-slate-100 dark:border-slate-800'
              : ''
          }`}
        >
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              <span className="tabular-nums mr-2 text-slate-500 dark:text-slate-400">
                {itemNumber}
              </span>
              {module.title}
            </h1>
            {!isEditing && module.summary && (
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                {module.summary}
              </p>
            )}
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isEditing && (
                <>
                  <CloudSyncIndicator
                    state={cloudSyncState}
                    lastSyncAt={lastCloudSyncAt}
                    error={cloudSyncError}
                    onRetry={refreshFromCloud}
                    compact
                  />
                  {isDirty && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                      <span>Unsaved changes</span>
                    </span>
                  )}
                </>
              )}
              {!isEditing ? (
                <button
                  type="button"
                  onClick={enterEditMode}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{targetContent.trim() ? 'Edit Content' : 'Write Content'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Inline Editor OR Theory Rendered Content */}
        {canEdit && isEditing ? (
          <>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Lesson Title (Level 3)
                </label>
                <input
                  type="text"
                  required
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="Enter lesson title..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Summary / Learning Focus
                </label>
                <input
                  type="text"
                  value={draftSummary}
                  onChange={(e) => setDraftSummary(e.target.value)}
                  placeholder="Short overview of concepts covered in this lesson..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className={`grid grid-cols-1 ${module.type === 'video' ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-4`}>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Duration (minutes)
                </label>
                <input
                  type="number"
                  min={1}
                  max={600}
                  value={draftDurationMin}
                  onChange={(e) => setDraftDurationMin(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {module.type === 'video' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Video Stream URL
                    </label>
                    <input
                      type="text"
                      value={draftVideoUrl}
                      onChange={(e) => setDraftVideoUrl(e.target.value)}
                      placeholder="https://.../lecture.mp4"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Video Length (mm:ss)
                    </label>
                    <input
                      type="text"
                      value={draftVideoDuration}
                      onChange={(e) => setDraftVideoDuration(e.target.value)}
                      placeholder="18:30"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </>
              )}
            </div>

            <RichMarkdownEditor
              value={draftContent}
              onChange={setDraftContent}
              resetKey={module.id}
              placeholder={`Write detailed lesson content or companion notes here using Markdown or plain text...\n\nExample:\n## Key Objectives\n- Understand architectural concepts and command syntax\n![Topology Diagram](https://example.com/topology.png)`}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Supports Markdown headings (<code className="font-mono">##</code>), lists,{' '}
                <code className="font-mono">**bold**</code>, tables (<code className="font-mono">| col |</code> with <code className="font-mono">&lt;br&gt;</code> line breaks), code blocks, images, and videos.
              </p>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Lesson Content</span>
                </button>
              </div>
            </div>
          </form>
          </>
        ) : module.type === 'theory' ? (
          targetContent.trim() ? (
            <div className="pt-1">
              <MarkdownProse content={targetContent} />
            </div>
          ) : (
            <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 text-center space-y-3">
              <div className="w-11 h-11 mx-auto rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-cyan-400 flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  No lesson content written yet
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {canEdit ? (
                    <>
                      Add lesson explanations, CLI examples, protocol rules, or study notes directly inside{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {itemNumber} {module.title}
                      </strong>
                      .
                    </>
                  ) : (
                    <>
                      Lesson content for{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {itemNumber} {module.title}
                      </strong>{' '}
                      has not been published yet.
                    </>
                  )}
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={enterEditMode}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Write Lesson Content</span>
                </button>
              )}
            </div>
          )
        ) : null}
      </div>

      {/* Render Interactive Module Body (Video / Lab / PCAP / Quiz) when not editing */}
      {!(canEdit && isEditing) && module.type !== 'theory' && children}

      <UnsavedChangesModal
        open={pendingDiscardCancel}
        title="Discard unsaved lesson changes?"
        description={`You have unsaved edits in ${itemNumber} ${module.title}. Leaving edit mode now will discard your draft.`}
        onKeepEditing={() => setPendingDiscardCancel(false)}
        onConfirmDiscard={() => {
          setPendingDiscardCancel(false);
          commitCancelEdit();
        }}
      />
    </div>
  );
};
