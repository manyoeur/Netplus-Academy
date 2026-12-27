import React, { useEffect, useState } from 'react';
import {
  FileText,
  FileUp,
  Replace,
  ListPlus,
  TextCursorInput,
  X,
  AlertTriangle
} from 'lucide-react';
import { MAX_MARKDOWN_CHARS } from '../../utils/courseCloudSync';

export type MarkdownImportMode = 'replace' | 'append' | 'insert';

export interface ParsedMarkdownFile {
  fileName: string;
  rawContent: string;
  bodyWithoutFrontmatter: string;
  hasFrontmatter: boolean;
  sizeBytes: number;
  lineCount: number;
  wordCount: number;
  wasTruncated: boolean;
}

const ACCEPTED_EXTENSIONS = /\.(md|markdown|mdown|mkd|txt)$/i;
const FRONTMATTER_RE = /^---\n[\s\S]*?\n---\n?/;

export function isSupportedMarkdownFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (
    type === 'text/markdown' ||
    type === 'text/x-markdown' ||
    type === 'text/plain'
  ) {
    return true;
  }
  return ACCEPTED_EXTENSIONS.test(file.name || '');
}

export async function readMarkdownFile(file: File): Promise<ParsedMarkdownFile> {
  if (!isSupportedMarkdownFile(file)) {
    throw new Error(
      `Unsupported file "${file.name}". Please choose a .md, .markdown, or .txt file.`
    );
  }

  // Guard against multi-megabyte binary files mislabeled as .md
  if (file.size > 2_000_000) {
    throw new Error(
      `"${file.name}" is too large (${Math.round(file.size / 1024)} KB). Keep Markdown files under 2 MB.`
    );
  }

  const rawText = await file.text();
  // Strip UTF-8 BOM and normalize line endings
  const normalized = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const wasTruncated = normalized.length > MAX_MARKDOWN_CHARS;
  const clamped = wasTruncated ? normalized.slice(0, MAX_MARKDOWN_CHARS) : normalized;

  const hasFrontmatter = FRONTMATTER_RE.test(clamped);
  const bodyWithoutFrontmatter = hasFrontmatter
    ? clamped.replace(FRONTMATTER_RE, '').replace(/^\n+/, '')
    : clamped;

  const trimmed = clamped.trim();
  const lineCount = clamped ? clamped.split('\n').length : 0;
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;

  return {
    fileName: file.name || 'imported.md',
    rawContent: clamped,
    bodyWithoutFrontmatter,
    hasFrontmatter,
    sizeBytes: file.size || clamped.length,
    lineCount,
    wordCount,
    wasTruncated
  };
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

export function applyMarkdownFileImport(
  existing: string,
  imported: string,
  mode: MarkdownImportMode,
  selection: { start: number; end: number } | null
): string {
  const cleanImported = imported.replace(/^\n+/, '');
  if (mode === 'replace' || !existing.trim()) {
    return cleanImported;
  }

  if (mode === 'insert') {
    const start = selection?.start ?? existing.length;
    const end = selection?.end ?? existing.length;
    const before = existing.slice(0, start);
    const after = existing.slice(end);
    const leading =
      before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trailing =
      after.length === 0 ? '' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    return `${before}${leading}${cleanImported}${trailing}${after}`;
  }

  // append
  const separator = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  return `${existing}${separator}${cleanImported}`;
}

interface MarkdownImportModalProps {
  parsedFile: ParsedMarkdownFile | null;
  hasExistingContent: boolean;
  onClose: () => void;
  onConfirmImport: (mode: MarkdownImportMode, content: string) => void;
}

export const MarkdownImportModal: React.FC<MarkdownImportModalProps> = ({
  parsedFile,
  hasExistingContent,
  onClose,
  onConfirmImport
}) => {
  const [stripFrontmatter, setStripFrontmatter] = useState(true);

  useEffect(() => {
    setStripFrontmatter(true);
  }, [parsedFile]);

  useEffect(() => {
    if (!parsedFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [parsedFile, onClose]);

  if (!parsedFile) return null;

  const selectedContent =
    parsedFile.hasFrontmatter && stripFrontmatter
      ? parsedFile.bodyWithoutFrontmatter
      : parsedFile.rawContent;

  const previewLines = selectedContent.split('\n').slice(0, 8).join('\n');
  const hasMoreLines = selectedContent.split('\n').length > 8;

  const handleChooseMode = (mode: MarkdownImportMode) => {
    onConfirmImport(mode, selectedContent);
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="md-import-modal-title"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <FileUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="md-import-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                Import Markdown File
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {parsedFile.fileName} · {parsedFile.lineCount} lines · {parsedFile.wordCount} words ·{' '}
                {formatBytesCompact(parsedFile.sizeBytes)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Close import dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {parsedFile.wasTruncated && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                This file exceeds the 850 KB cloud lesson limit and was trimmed to fit safely.
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>File Preview</span>
              </span>
              {hasMoreLines && (
                <span className="text-slate-400 font-normal">First 8 lines shown</span>
              )}
            </div>
            <pre className="max-h-40 overflow-auto p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-[11px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
              {previewLines || '(Empty file)'}
              {hasMoreLines ? '\n…' : ''}
            </pre>
          </div>

          {parsedFile.hasFrontmatter && (
            <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer text-xs text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={stripFrontmatter}
                onChange={(e) => setStripFrontmatter(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
              />
              <span>Strip YAML frontmatter header (<code className="font-mono text-[11px]">---</code> block)</span>
            </label>
          )}

          {hasExistingContent ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                This lesson already has content. How would you like to import this file?
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleChooseMode('replace');
                  }}
                  className="flex flex-col items-start gap-1 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-blue-500 hover:bg-blue-50/70 dark:hover:bg-blue-950/40 text-left transition-colors"
                >
                  <Replace className="w-4 h-4 text-rose-500" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Replace</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Overwrite current draft
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleChooseMode('append');
                  }}
                  className="flex flex-col items-start gap-1 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-blue-500 hover:bg-blue-50/70 dark:hover:bg-blue-950/40 text-left transition-colors"
                >
                  <ListPlus className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Append</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Add to end of lesson
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleChooseMode('insert');
                  }}
                  className="flex flex-col items-start gap-1 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-blue-500 hover:bg-blue-50/70 dark:hover:bg-blue-950/40 text-left transition-colors"
                >
                  <TextCursorInput className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white">At Cursor</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Insert at cursor spot
                  </span>
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          {!hasExistingContent && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleChooseMode('replace');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>Import Markdown</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
