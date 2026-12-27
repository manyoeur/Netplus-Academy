import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardPaste,
  FileCode2,
  FileText,
  FileUp,
  FolderKanban,
  HelpCircle,
  Layers,
  Sparkles,
  SquareStack,
  Terminal,
  Video,
  Activity,
  X
} from 'lucide-react';
import {
  Course,
  CourseChapterSection,
  CourseModule,
  ModuleType
} from '../../types';
import {
  HeadingScheme,
  parseMarkdownToCourseStructure,
  ResolvedHeadingScheme,
  SAMPLE_COURSE_MARKDOWN
} from '../../utils/markdownToCourseParser';
import { isSupportedMarkdownFile } from '../Courses/MarkdownImportModal';

export type CourseMarkdownImportMode = 'append' | 'replace';

export interface CourseMarkdownImportPayload {
  chapters: CourseChapterSection[];
  modules: CourseModule[];
  mode: CourseMarkdownImportMode;
  chapterCount: number;
  sectionCount: number;
  lessonCount: number;
}

interface MarkdownCourseImporterModalProps {
  isOpen: boolean;
  course: Course;
  onClose: () => void;
  onImport: (payload: CourseMarkdownImportPayload) => void;
}

const SCHEME_LABELS: Record<ResolvedHeadingScheme, string> = {
  h1_h2_h3: '# Chapter · ## Section · ### Lesson',
  h1_h2: '# Chapter · ## Lesson',
  h2_h3: '## Chapter · ### Lesson'
};

function getModuleTypeBadge(type: ModuleType): {
  label: string;
  icon: React.FC<{ className?: string }>;
  className: string;
} {
  switch (type) {
    case 'video':
      return {
        label: 'Video',
        icon: Video,
        className: 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
      };
    case 'lab':
      return {
        label: 'Lab',
        icon: Terminal,
        className: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
      };
    case 'quiz':
      return {
        label: 'Quiz',
        icon: HelpCircle,
        className: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
      };
    case 'pcap':
      return {
        label: 'PCAP',
        icon: Activity,
        className: 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800'
      };
    case 'flashcard':
      return {
        label: 'Cards',
        icon: SquareStack,
        className: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
      };
    default:
      return {
        label: 'Lesson',
        icon: FileText,
        className: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-cyan-300 border-blue-200 dark:border-blue-800'
      };
  }
}

export const MarkdownCourseImporterModal: React.FC<MarkdownCourseImporterModalProps> = ({
  isOpen,
  course,
  onClose,
  onImport
}) => {
  const [inputMode, setInputMode] = useState<'upload' | 'paste'>('upload');
  const [markdownText, setMarkdownText] = useState('');
  const [uploadedFileNames, setUploadedFileNames] = useState<string[]>([]);
  const [headingScheme, setHeadingScheme] = useState<HeadingScheme>('auto');
  const [stripFrontmatter, setStripFrontmatter] = useState(true);
  const [importMode, setImportMode] = useState<CourseMarkdownImportMode>('append');
  const [isDragOver, setIsDragOver] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [confirmReplaceStep, setConfirmReplaceStep] = useState(false);
  const [idSeed, setIdSeed] = useState(() => String(Date.now()).slice(-6));
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFileError(null);
    setConfirmReplaceStep(false);
    setIdSeed(String(Date.now()).slice(-6));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const parsed = useMemo(
    () =>
      parseMarkdownToCourseStructure(markdownText, {
        scheme: headingScheme,
        stripFrontmatter,
        idSeed,
        fallbackChapterTitle: 'Imported Chapter'
      }),
    [markdownText, headingScheme, stripFrontmatter, idSeed]
  );

  if (!isOpen) return null;

  const handleFiles = async (fileList: FileList | File[]) => {
    setFileError(null);
    setConfirmReplaceStep(false);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const validFiles: File[] = [];
    for (const file of files) {
      if (!isSupportedMarkdownFile(file)) {
        setFileError(`Unsupported file "${file.name}". Please upload .md, .markdown, or .txt files.`);
        return;
      }
      if (file.size > 2_000_000) {
        setFileError(`"${file.name}" exceeds the 2 MB upload limit.`);
        return;
      }
      validFiles.push(file);
    }

    try {
      const contents = await Promise.all(
        validFiles.map(async f => {
          const text = await f.text();
          return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        })
      );
      const combined = contents.filter(Boolean).join('\n\n');
      setMarkdownText(combined);
      setUploadedFileNames(validFiles.map(f => f.name));
      setIdSeed(String(Date.now()).slice(-6));
    } catch {
      setFileError('Could not read the selected Markdown file(s).');
    }
  };

  const canConvert = parsed.chapters.length > 0 && parsed.modules.length > 0;
  const hasExistingContent = (course.chapters?.length || 0) > 0 || course.modules.length > 0;

  const handleExecuteImport = () => {
    if (!canConvert) return;
    if (importMode === 'replace' && hasExistingContent && !confirmReplaceStep) {
      setConfirmReplaceStep(true);
      return;
    }
    onImport({
      chapters: parsed.chapters,
      modules: parsed.modules,
      mode: importMode,
      chapterCount: parsed.stats.chapterCount,
      sectionCount: parsed.stats.sectionCount,
      lessonCount: parsed.stats.lessonCount
    });
    setMarkdownText('');
    setUploadedFileNames([]);
    setConfirmReplaceStep(false);
    onClose();
  };

  const handleLoadSample = () => {
    setFileError(null);
    setConfirmReplaceStep(false);
    setUploadedFileNames([]);
    setMarkdownText(SAMPLE_COURSE_MARKDOWN);
    setInputMode('paste');
    setIdSeed(String(Date.now()).slice(-6));
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="course-md-importer-title"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <FileCode2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-cyan-300 font-mono text-[10px] font-bold shrink-0">
                  {course.code}
                </span>
                <h2
                  id="course-md-importer-title"
                  className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate"
                >
                  Import Markdown into Chapters &amp; Lessons
                </h2>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Upload one or more <code className="font-mono">.md</code> files or paste an outline to generate course chapters, sections, and lessons automatically.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Close importer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Source Input & Parsing Settings */}
            <div className="lg:col-span-6 space-y-4">
              {/* Source Mode Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setInputMode('upload')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      inputMode === 'upload'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>Upload .md</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputMode('paste')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      inputMode === 'paste'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Paste Markdown</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-[11px] font-semibold text-blue-600 dark:text-cyan-400 hover:border-blue-400 transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Load Sample</span>
                  </button>
                  {markdownText && (
                    <button
                      type="button"
                      onClick={() => {
                        setMarkdownText('');
                        setUploadedFileNames([]);
                        setFileError(null);
                        setConfirmReplaceStep(false);
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* File Upload Dropzone */}
              {inputMode === 'upload' && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    if (e.dataTransfer.files?.length) {
                      void handleFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
                    isDragOver
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 hover:border-blue-400 dark:hover:border-cyan-500'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleFiles(e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                  <div className="w-11 h-11 mx-auto rounded-xl bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-cyan-400 flex items-center justify-center mb-3">
                    <FileUp className="w-5 h-5" />
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Drop <code className="font-mono">.md</code> file(s) here, or browse
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Supports multiple chapter files combined in order (<code className="font-mono">.md</code>, <code className="font-mono">.markdown</code>, <code className="font-mono">.txt</code>)
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>Choose Markdown File(s)</span>
                  </button>

                  {uploadedFileNames.length > 0 && (
                    <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                      {uploadedFileNames.map(name => (
                        <span
                          key={name}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span className="max-w-[180px] truncate">{name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Direct Paste / Edit Textarea */}
              {(inputMode === 'paste' || markdownText) && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {inputMode === 'upload' ? 'Loaded Markdown (editable before import)' : 'Paste Markdown Course Outline'}
                  </label>
                  <textarea
                    rows={inputMode === 'paste' ? 12 : 7}
                    value={markdownText}
                    onChange={(e) => {
                      setMarkdownText(e.target.value);
                      setConfirmReplaceStep(false);
                    }}
                    placeholder={`# Chapter 1: Introduction\n\n## Core Concepts\n\n### Lesson 1: Overview (15 min)\nWrite lesson notes, tables, code blocks, or @video[...] links here...`}
                    className="w-full p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700 text-xs font-mono leading-relaxed text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {fileError && (
                <div
                  className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
                  role="alert"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{fileError}</span>
                </div>
              )}

              {/* Mapping Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80">
                <div className="space-y-1">
                  <label
                    htmlFor="md-heading-scheme"
                    className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                  >
                    Heading Structure
                  </label>
                  <select
                    id="md-heading-scheme"
                    value={headingScheme}
                    onChange={(e) => setHeadingScheme(e.target.value as HeadingScheme)}
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="auto">Auto-detect ({SCHEME_LABELS[parsed.schemeUsed]})</option>
                    <option value="h1_h2"># Chapter · ## Lesson</option>
                    <option value="h1_h2_h3"># Chapter · ## Section · ### Lesson</option>
                    <option value="h2_h3">## Chapter · ### Lesson</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Import Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => {
                        setImportMode('append');
                        setConfirmReplaceStep(false);
                      }}
                      className={`px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        importMode === 'append'
                          ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-cyan-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Append
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImportMode('replace');
                        setConfirmReplaceStep(false);
                      }}
                      className={`px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        importMode === 'replace'
                          ? 'bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Replace
                    </button>
                  </div>
                </div>

                <label className="sm:col-span-2 flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={stripFrontmatter}
                    onChange={(e) => setStripFrontmatter(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Strip YAML frontmatter (<code className="font-mono">---</code>) if present</span>
                </label>
              </div>
            </div>

            {/* Right: Live Structure Preview */}
            <div className="lg:col-span-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wide">
                    Live Structure Preview
                  </h3>
                </div>
                {canConvert && (
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {parsed.stats.chapterCount} Ch
                    </span>
                    <span>·</span>
                    <span>{parsed.stats.sectionCount} Sec</span>
                    <span>·</span>
                    <span className="font-semibold text-blue-600 dark:text-cyan-400">
                      {parsed.stats.lessonCount} Lessons
                    </span>
                    <span>·</span>
                    <span>~{parsed.stats.totalMinutes} min</span>
                  </div>
                )}
              </div>

              {parsed.warnings.length > 0 && markdownText.trim() && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 space-y-1">
                  {parsed.warnings.map((w, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="max-h-[420px] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-3">
                {parsed.chapters.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2.5">
                    <div className="w-11 h-11 mx-auto rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Preview will appear here
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                      Use headings (<code className="font-mono"># Chapter</code>, <code className="font-mono">## Section</code>, <code className="font-mono">### Lesson</code>). Optional tags like <code className="font-mono">Lab:</code>, <code className="font-mono">Video:</code>, <code className="font-mono">Quiz:</code>, and <code className="font-mono">(15 min)</code> are detected automatically.
                    </p>
                  </div>
                ) : (
                  parsed.chapters.map((ch, chIdx) => {
                    const chLessons = parsed.modules.filter(m => m.chapterTitle === ch.title);
                    return (
                      <div
                        key={ch.id}
                        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xs"
                      >
                        <div className="px-3.5 py-2.5 bg-slate-50/80 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-cyan-300 font-mono text-[10px] font-bold tabular-nums shrink-0">
                              Ch {chIdx + 1}
                            </span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {ch.title}
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            {chLessons.length} {chLessons.length === 1 ? 'lesson' : 'lessons'}
                          </span>
                        </div>

                        <div className="p-2.5 space-y-2">
                          {ch.mainContents.map((sec, secIdx) => {
                            const secLessons = chLessons.filter(
                              m => m.mainContentTitle === sec.title
                            );
                            return (
                              <div key={sec.id} className="space-y-1">
                                <div className="flex items-center gap-1.5 px-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                  <FolderKanban className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="tabular-nums text-slate-400">
                                    {chIdx + 1}.{secIdx + 1}
                                  </span>
                                  <span className="truncate">{sec.title}</span>
                                </div>

                                {secLessons.length > 0 ? (
                                  <ul className="space-y-1 pl-4">
                                    {secLessons.map(mod => {
                                      const badge = getModuleTypeBadge(mod.type);
                                      const Icon = badge.icon;
                                      return (
                                        <li
                                          key={mod.id}
                                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 text-[11px]"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span
                                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${badge.className}`}
                                            >
                                              <Icon className="w-2.5 h-2.5" />
                                              <span>{badge.label}</span>
                                            </span>
                                            <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                                              {mod.title}
                                            </span>
                                          </div>
                                          <span className="text-[10px] text-slate-400 font-mono tabular-nums shrink-0">
                                            {mod.durationMin}m
                                          </span>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                ) : (
                                  <p className="pl-6 text-[10px] italic text-slate-400">
                                    Section header only
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Replace Confirmation Strip */}
        {confirmReplaceStep && importMode === 'replace' && (
          <div className="px-5 py-3 bg-rose-50 dark:bg-rose-950/50 border-t border-rose-200 dark:border-rose-900 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200 shrink-0">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Replace will overwrite <strong>{course.chapters?.length || 0} existing chapters</strong> and <strong>{course.modules.length} existing lessons</strong> in <strong>{course.code}</strong>.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setConfirmReplaceStep(false)}
              className="text-xs font-semibold underline hover:opacity-80"
            >
              Cancel replace
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950/40 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {importMode === 'append'
              ? 'Imported chapters and lessons will be added after existing content and synced to Firestore.'
              : 'Existing chapters and lessons in this course will be replaced and synced to Firestore.'}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canConvert}
              onClick={handleExecuteImport}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50 whitespace-nowrap ${
                importMode === 'replace' && confirmReplaceStep
                  ? 'bg-rose-600 hover:bg-rose-500'
                  : 'bg-blue-600 hover:bg-blue-500'
              }`}
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>
                {importMode === 'replace' && confirmReplaceStep
                  ? 'Confirm Replace & Import'
                  : canConvert
                  ? `Import ${parsed.stats.chapterCount} Ch · ${parsed.stats.lessonCount} Lessons`
                  : 'Import Chapters & Lessons'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
