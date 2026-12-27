import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FolderTree,
  Layers,
  X
} from 'lucide-react';
import type { Course } from '../../types';
import { resolveCourseHierarchy } from '../../utils/courseHierarchy';
import {
  buildCourseJsonBackup,
  buildCourseMarkdownBundleFiles,
  CourseExportFormat,
  CourseMarkdownExportOptions,
  createZipBlob,
  exportCourseToMarkdown,
  formatBytesReadable,
  loadExportPreferences,
  saveExportPreferences,
  triggerDownload
} from '../../utils/courseToMarkdownExporter';

interface MarkdownCourseExporterModalProps {
  isOpen: boolean;
  course: Course;
  onClose: () => void;
  onExported?: (message: string) => void;
}

const FORMAT_OPTIONS: {
  id: CourseExportFormat;
  label: string;
  description: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'single-md',
    label: 'Single .md File',
    description: 'Round-trip ready with Import .md',
    icon: FileText
  },
  {
    id: 'zip',
    label: 'Structured .zip',
    description: 'Folder per chapter & lesson file',
    icon: Archive
  },
  {
    id: 'json',
    label: 'JSON Backup',
    description: 'Lossless course snapshot',
    icon: FileJson
  }
];

export const MarkdownCourseExporterModal: React.FC<MarkdownCourseExporterModalProps> = ({
  isOpen,
  course,
  onClose,
  onExported
}) => {
  const [options, setOptions] = useState<CourseMarkdownExportOptions>(() =>
    loadExportPreferences()
  );
  const [selectedChapterIds, setSelectedChapterIds] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hierarchy = useMemo(() => resolveCourseHierarchy(course), [course]);

  // Reset chapter selection & transient feedback whenever the modal opens for a course
  useEffect(() => {
    if (isOpen) {
      setOptions(loadExportPreferences());
      setSelectedChapterIds(hierarchy.map(ch => ch.id));
      setCopied(false);
      setFeedback(null);
    }
  }, [isOpen, course.id, hierarchy]);

  useEffect(() => {
    if (!isOpen) return;
    saveExportPreferences(options);
  }, [isOpen, options]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const allSelected =
    hierarchy.length > 0 && selectedChapterIds.length === hierarchy.length;

  const effectiveChapterIds = useMemo(
    () => (allSelected ? undefined : selectedChapterIds),
    [allSelected, selectedChapterIds]
  );

  const singleMdPreview = useMemo(
    () =>
      isOpen
        ? exportCourseToMarkdown(course, options, effectiveChapterIds)
        : null,
    [isOpen, course, options, effectiveChapterIds]
  );

  const zipPreview = useMemo(
    () =>
      isOpen && options.format === 'zip'
        ? buildCourseMarkdownBundleFiles(course, options, effectiveChapterIds)
        : null,
    [isOpen, course, options, effectiveChapterIds]
  );

  const jsonPreview = useMemo(
    () =>
      isOpen && options.format === 'json'
        ? buildCourseJsonBackup(course, effectiveChapterIds)
        : null,
    [isOpen, course, options.format, effectiveChapterIds]
  );

  if (!isOpen) return null;

  const toggleChapter = (chapterId: string) => {
    setSelectedChapterIds(prev => {
      if (prev.includes(chapterId)) {
        if (prev.length === 1) return prev; // Keep at least one chapter selected
        return prev.filter(id => id !== chapterId);
      }
      return [...prev, chapterId];
    });
  };

  const handleToggleAllChapters = () => {
    if (allSelected && hierarchy.length > 0) {
      setSelectedChapterIds([hierarchy[0].id]);
    } else {
      setSelectedChapterIds(hierarchy.map(ch => ch.id));
    }
  };

  const handleCopy = async () => {
    const text =
      options.format === 'json'
        ? jsonPreview?.json || ''
        : singleMdPreview?.markdown || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setFeedback('Copied preview to clipboard.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setFeedback('Clipboard access was blocked. Use Download instead.');
    }
  };

  const handleDownload = () => {
    if (options.format === 'single-md' && singleMdPreview) {
      triggerDownload(
        singleMdPreview.markdown,
        singleMdPreview.filename,
        'text/markdown;charset=utf-8'
      );
      const msg = `Exported ${singleMdPreview.filename} (${singleMdPreview.stats.lessonCount} lessons)`;
      setFeedback(msg);
      onExported?.(msg);
      return;
    }

    if (options.format === 'zip' && zipPreview) {
      const zipBlob = createZipBlob(zipPreview.files);
      triggerDownload(zipBlob, zipPreview.zipFilename, 'application/zip');
      const msg = `Exported ${zipPreview.zipFilename} (${zipPreview.files.length} files)`;
      setFeedback(msg);
      onExported?.(msg);
      return;
    }

    if (options.format === 'json' && jsonPreview) {
      triggerDownload(
        jsonPreview.json,
        jsonPreview.filename,
        'application/json;charset=utf-8'
      );
      const msg = `Downloaded backup ${jsonPreview.filename}`;
      setFeedback(msg);
      onExported?.(msg);
    }
  };

  const activeStats =
    options.format === 'zip' && zipPreview
      ? zipPreview.stats
      : singleMdPreview?.stats;

  const activeFilename =
    options.format === 'zip'
      ? zipPreview?.zipFilename
      : options.format === 'json'
      ? jsonPreview?.filename
      : singleMdPreview?.filename;

  const activeBytes =
    options.format === 'zip'
      ? zipPreview?.stats.byteSize || 0
      : options.format === 'json'
      ? jsonPreview?.byteSize || 0
      : singleMdPreview?.stats.byteSize || 0;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="md-export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-cyan-400 shrink-0">
                <Download className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2
                  id="md-export-modal-title"
                  className="text-base font-extrabold text-slate-900 dark:text-white truncate"
                >
                  Export Course to Markdown
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {course.code} · {course.title} · Preferences auto-save on this device
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* Left Configuration Column */}
          <div className="lg:col-span-5 p-5 space-y-5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30">
            {/* Format Picker */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold uppercase tracking-wider font-mono text-slate-600 dark:text-slate-300">
                Export Format
              </label>
              <div className="grid grid-cols-1 gap-2">
                {FORMAT_OPTIONS.map(opt => {
                  const Icon = opt.icon;
                  const active = options.format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setOptions(prev => ({ ...prev, format: opt.id }))}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                        active
                          ? 'bg-white dark:bg-slate-900 border-blue-500 dark:border-cyan-500 ring-1 ring-blue-500/30 dark:ring-cyan-500/30'
                          : 'bg-white/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {opt.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {opt.description}
                        </div>
                      </div>
                      {active && (
                        <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Markdown Options */}
            {options.format !== 'json' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider font-mono text-slate-600 dark:text-slate-300">
                    Markdown Options
                  </label>
                </div>

                {options.format === 'single-md' && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Heading Structure
                    </span>
                    <select
                      value={options.scheme}
                      onChange={e =>
                        setOptions(prev => ({
                          ...prev,
                          scheme: e.target.value as 'h1_h2_h3' | 'h1_h2'
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    >
                      <option value="h1_h2_h3"># Chapter · ## Section · ### Lesson (Full outline)</option>
                      <option value="h1_h2"># Chapter · ## Lesson (Simplified)</option>
                    </select>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  {[
                    {
                      key: 'includeFrontmatter' as const,
                      label: 'Include YAML frontmatter metadata'
                    },
                    {
                      key: 'includeDurationHints' as const,
                      label: 'Add duration hints (e.g. (15 min))'
                    },
                    {
                      key: 'includeTypeTags' as const,
                      label: 'Prefix lesson types (Lab:, Video:, Quiz:)'
                    },
                    {
                      key: 'includeChapterOverview' as const,
                      label: 'Include chapter & section overviews'
                    },
                    {
                      key: 'includeAssessments' as const,
                      label: 'Append quizzes, flashcards & lab steps'
                    },
                    ...(options.format === 'zip'
                      ? [
                          {
                            key: 'includeJsonBackupInZip' as const,
                            label: 'Include lossless course-backup.json'
                          }
                        ]
                      : [])
                  ].map(item => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={options[item.key]}
                        onChange={e =>
                          setOptions(prev => ({ ...prev, [item.key]: e.target.checked }))
                        }
                        className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Chapter Scope */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider font-mono text-slate-600 dark:text-slate-300">
                  <Layers className="w-3.5 h-3.5" />
                  Chapters ({selectedChapterIds.length}/{hierarchy.length})
                </span>
                {hierarchy.length > 1 && (
                  <button
                    type="button"
                    onClick={handleToggleAllChapters}
                    className="text-[11px] font-semibold text-blue-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
                  >
                    {allSelected ? 'First only' : 'Select all'}
                  </button>
                )}
              </div>

              <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800/80">
                {hierarchy.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500 dark:text-slate-400">
                    No chapters available in this course yet.
                  </div>
                ) : (
                  hierarchy.map(ch => {
                    const checked = selectedChapterIds.includes(ch.id);
                    const chLessons = ch.mainContents.reduce((s, sec) => s + sec.items.length, 0);
                    return (
                      <label
                        key={ch.id}
                        className="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleChapter(ch.id)}
                          className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 shrink-0"
                        />
                        <span className="flex-1 min-w-0 truncate font-medium text-slate-800 dark:text-slate-100">
                          {ch.chapterNumber} {ch.title}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {chLessons} lessons
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Right Live Preview Column */}
          <div className="lg:col-span-7 p-5 flex flex-col gap-3 min-h-[320px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {options.format === 'zip' ? (
                  <FolderTree className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                ) : (
                  <FileCode2 className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                )}
                <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {activeFilename}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {activeStats && (
                  <>
                    <span>{activeStats.chapterCount} ch</span>
                    <span>·</span>
                    <span>{activeStats.lessonCount} lessons</span>
                    <span>·</span>
                    <span>{activeStats.wordCount.toLocaleString()} words</span>
                    <span>·</span>
                  </>
                )}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {formatBytesReadable(activeBytes)}
                </span>
              </div>
            </div>

            {options.format === 'zip' && zipPreview ? (
              <div className="flex-1 min-h-[260px] max-h-[430px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1 font-mono text-[11px]">
                {zipPreview.files.map(file => (
                  <div
                    key={file.path}
                    className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-900 text-slate-700 dark:text-slate-200"
                  >
                    <span className="truncate">{file.path}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                      {formatBytesReadable(new TextEncoder().encode(file.content).length)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <pre className="flex-1 min-h-[260px] max-h-[430px] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 text-[11px] leading-relaxed font-mono whitespace-pre-wrap break-words">
                {options.format === 'json'
                  ? jsonPreview?.json
                  : singleMdPreview?.markdown}
              </pre>
            )}

            {feedback && (
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300"
                role="status"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{feedback}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Re-import any exported <span className="font-mono font-semibold">.md</span> file anytime using <span className="font-semibold">Import .md</span>.
          </p>

          <div className="flex items-center gap-2">
            {options.format !== 'zip' && (
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleDownload}
              disabled={hierarchy.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {options.format === 'zip'
                  ? 'Download .zip'
                  : options.format === 'json'
                  ? 'Download JSON'
                  : 'Download .md'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
