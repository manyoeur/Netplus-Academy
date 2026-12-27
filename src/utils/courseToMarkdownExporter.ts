import type { Course, CourseModule, ModuleType } from '../types';
import {
  resolveCourseHierarchy,
  ResolvedChapterSection
} from './courseHierarchy';

export type CourseExportFormat = 'single-md' | 'zip' | 'json';
export type ExportHeadingScheme = 'h1_h2_h3' | 'h1_h2';

export interface CourseMarkdownExportOptions {
  format: CourseExportFormat;
  scheme: ExportHeadingScheme;
  includeFrontmatter: boolean;
  includeDurationHints: boolean;
  includeTypeTags: boolean;
  includeChapterOverview: boolean;
  includeAssessments: boolean;
  includeJsonBackupInZip: boolean;
}

export interface ExportStats {
  chapterCount: number;
  sectionCount: number;
  lessonCount: number;
  wordCount: number;
  byteSize: number;
}

export interface ExportFileEntry {
  path: string;
  content: string;
}

export const EXPORT_PREFS_STORAGE_KEY = 'netpulse_md_export_prefs_v1';

export const DEFAULT_EXPORT_OPTIONS: CourseMarkdownExportOptions = {
  format: 'single-md',
  scheme: 'h1_h2_h3',
  includeFrontmatter: true,
  includeDurationHints: true,
  includeTypeTags: true,
  includeChapterOverview: true,
  includeAssessments: true,
  includeJsonBackupInZip: true
};

export function loadExportPreferences(): CourseMarkdownExportOptions {
  try {
    const raw = window.localStorage.getItem(EXPORT_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EXPORT_OPTIONS };
    const parsed = JSON.parse(raw) as Partial<CourseMarkdownExportOptions>;
    return {
      format:
        parsed.format === 'single-md' || parsed.format === 'zip' || parsed.format === 'json'
          ? parsed.format
          : DEFAULT_EXPORT_OPTIONS.format,
      scheme:
        parsed.scheme === 'h1_h2_h3' || parsed.scheme === 'h1_h2'
          ? parsed.scheme
          : DEFAULT_EXPORT_OPTIONS.scheme,
      includeFrontmatter:
        typeof parsed.includeFrontmatter === 'boolean'
          ? parsed.includeFrontmatter
          : DEFAULT_EXPORT_OPTIONS.includeFrontmatter,
      includeDurationHints:
        typeof parsed.includeDurationHints === 'boolean'
          ? parsed.includeDurationHints
          : DEFAULT_EXPORT_OPTIONS.includeDurationHints,
      includeTypeTags:
        typeof parsed.includeTypeTags === 'boolean'
          ? parsed.includeTypeTags
          : DEFAULT_EXPORT_OPTIONS.includeTypeTags,
      includeChapterOverview:
        typeof parsed.includeChapterOverview === 'boolean'
          ? parsed.includeChapterOverview
          : DEFAULT_EXPORT_OPTIONS.includeChapterOverview,
      includeAssessments:
        typeof parsed.includeAssessments === 'boolean'
          ? parsed.includeAssessments
          : DEFAULT_EXPORT_OPTIONS.includeAssessments,
      includeJsonBackupInZip:
        typeof parsed.includeJsonBackupInZip === 'boolean'
          ? parsed.includeJsonBackupInZip
          : DEFAULT_EXPORT_OPTIONS.includeJsonBackupInZip
    };
  } catch {
    return { ...DEFAULT_EXPORT_OPTIONS };
  }
}

export function saveExportPreferences(options: CourseMarkdownExportOptions): void {
  try {
    window.localStorage.setItem(EXPORT_PREFS_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // ignore storage quota errors
  }
}

export function slugifyFilename(input: string, fallback = 'export'): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

function escapeYamlValue(value: string): string {
  if (/[:#"'[\]{}\n]/.test(value) || value.trim() !== value) {
    return `"${value.replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
  }
  return value;
}

function padTwo(n: number): string {
  return String(n).padStart(2, '0');
}

function countWords(text: string): number {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/[#>*_`|\-\[\]()]/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function formatBytesReadable(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function typeTagPrefix(type: ModuleType): string {
  switch (type) {
    case 'video':
      return 'Video: ';
    case 'lab':
      return 'Lab: ';
    case 'quiz':
      return 'Quiz: ';
    case 'pcap':
      return 'PCAP: ';
    case 'flashcard':
      return 'Flashcards: ';
    default:
      return '';
  }
}

function buildLessonHeadingTitle(
  mod: CourseModule,
  options: Pick<CourseMarkdownExportOptions, 'includeTypeTags' | 'includeDurationHints'>
): string {
  let title = mod.title.trim() || 'Untitled Lesson';
  if (options.includeTypeTags) {
    const prefix = typeTagPrefix(mod.type);
    if (prefix) {
      const alreadyTagged = /^\s*\[?(video|lab|quiz|pcap|flashcard|flashcards|theory|reading|lesson)\]?\s*[:\-–—]\s*/i.test(
        title
      );
      if (!alreadyTagged) {
        title = `${prefix}${title}`;
      }
    }
  }
  if (options.includeDurationHints && mod.durationMin > 0) {
    const alreadyHasDuration = /(?:\(|\[)\s*\d{1,3}\s*(?:min|mins|minute|minutes|m)\s*(?:\)|\])\s*$/i.test(
      title
    );
    if (!alreadyHasDuration) {
      title = `${title} (${mod.durationMin} min)`;
    }
  }
  return title;
}

function renderAssessmentExtras(mod: CourseModule): string {
  const parts: string[] = [];

  if (mod.type === 'video' && mod.videoUrl) {
    const hasVideoTag = /@video\[/i.test(mod.contentMarkdown || '') || (mod.contentMarkdown || '').includes(mod.videoUrl);
    if (!hasVideoTag) {
      parts.push(`@video[${mod.title}](${mod.videoUrl})`);
    }
  }

  if (mod.type === 'quiz' && mod.quiz && mod.quiz.questions.length > 0) {
    const qLines: string[] = [
      `#### Quiz Questions (Passing Score: ${mod.quiz.passingScore}%)`,
      ''
    ];
    mod.quiz.questions.forEach((q, idx) => {
      qLines.push(`${idx + 1}. **${q.question}**`);
      q.options.forEach((opt, oIdx) => {
        const mark = oIdx === q.correctAnswerIndex ? 'x' : ' ';
        qLines.push(`   - [${mark}] ${opt}`);
      });
      if (q.explanation) {
        qLines.push(`   > Explanation: ${q.explanation}`);
      }
      qLines.push('');
    });
    parts.push(qLines.join('\n').trimEnd());
  }

  if (mod.type === 'flashcard' && mod.flashcards && mod.flashcards.cards.length > 0) {
    const fLines: string[] = [
      `#### Flashcard Deck: ${mod.flashcards.deckTitle}`,
      '',
      '| Term / Question | Answer |',
      '| :--- | :--- |'
    ];
    for (const card of mod.flashcards.cards) {
      const frontRaw = card.term ? `${card.term}: ${card.question}` : card.question;
      const front = frontRaw.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      const back = card.answer.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      fLines.push(`| ${front} | ${back} |`);
    }
    parts.push(fLines.join('\n'));
  }

  if (mod.type === 'lab' && mod.lab) {
    const lLines: string[] = ['#### Lab Instructions'];
    if (mod.lab.objective) {
      lLines.push('', `**Objective:** ${mod.lab.objective}`);
    }
    if (mod.lab.expectedCommands.length > 0) {
      lLines.push('', '**Expected Commands:**', '', '```text');
      for (const cmd of mod.lab.expectedCommands) {
        lLines.push(cmd);
      }
      lLines.push('```');
    }
    if (mod.lab.terminalHints.length > 0) {
      lLines.push('', '**Hints:**');
      for (const hint of mod.lab.terminalHints) {
        lLines.push(`- ${hint}`);
      }
    }
    if (mod.lab.verificationCheck) {
      lLines.push('', `**Verification:** ${mod.lab.verificationCheck}`);
    }
    parts.push(lLines.join('\n'));
  }

  return parts.join('\n\n').trim();
}

function renderLessonBody(
  mod: CourseModule,
  options: Pick<CourseMarkdownExportOptions, 'includeAssessments'>
): string {
  const sections: string[] = [];
  const rawBody = (mod.contentMarkdown || '').trim();
  if (rawBody) {
    sections.push(rawBody);
  } else if (mod.summary) {
    sections.push(mod.summary.trim());
  }

  if (options.includeAssessments) {
    const extras = renderAssessmentExtras(mod);
    if (extras) {
      sections.push(extras);
    }
  }

  return sections.join('\n\n').trim();
}

function filterHierarchyChapters(
  course: Course,
  selectedChapterIds?: string[]
): ResolvedChapterSection[] {
  const allChapters = resolveCourseHierarchy(course);
  if (!selectedChapterIds || selectedChapterIds.length === 0) {
    return allChapters;
  }
  const allowed = new Set(selectedChapterIds);
  return allChapters.filter(ch => allowed.has(ch.id));
}

function buildCourseFrontmatter(
  course: Course,
  chapterCount: number,
  lessonCount: number,
  totalMinutes: number
): string {
  const lines = [
    '---',
    `code: ${escapeYamlValue(course.code)}`,
    `title: ${escapeYamlValue(course.title)}`,
    `category: ${escapeYamlValue(course.category)}`,
    `level: ${escapeYamlValue(course.level)}`,
    `instructor: ${escapeYamlValue(course.instructor.name)}`,
    `chapters: ${chapterCount}`,
    `lessons: ${lessonCount}`,
    `duration_minutes: ${totalMinutes}`,
    `exported_at: ${new Date().toISOString()}`,
    '---'
  ];
  return lines.join('\n');
}

export function exportLessonToMarkdown(
  course: Course,
  mod: CourseModule,
  options: Partial<CourseMarkdownExportOptions> = {}
): { markdown: string; filename: string; byteSize: number } {
  const resolved: CourseMarkdownExportOptions = {
    ...DEFAULT_EXPORT_OPTIONS,
    ...options
  };
  const blocks: string[] = [];

  if (resolved.includeFrontmatter) {
    blocks.push(
      [
        '---',
        `course: ${escapeYamlValue(course.code)}`,
        `chapter: ${escapeYamlValue(mod.chapterTitle || '')}`,
        `section: ${escapeYamlValue(mod.mainContentTitle || '')}`,
        `title: ${escapeYamlValue(mod.title)}`,
        `type: ${mod.type}`,
        `duration_minutes: ${mod.durationMin}`,
        `exported_at: ${new Date().toISOString()}`,
        '---'
      ].join('\n')
    );
  }

  const headingTitle = buildLessonHeadingTitle(mod, resolved);
  blocks.push(`# ${headingTitle}`);

  const body = renderLessonBody(mod, resolved);
  if (body) {
    blocks.push(body);
  }

  const markdown = `${blocks.join('\n\n').trim()}\n`;
  const filename = `${slugifyFilename(`${course.code}-${mod.title}`, 'lesson')}.md`;
  return {
    markdown,
    filename,
    byteSize: utf8ByteLength(markdown)
  };
}

export function exportStandaloneMarkdownDraft(
  title: string,
  contentMarkdown: string,
  meta?: { subtitle?: string; type?: string }
): { markdown: string; filename: string; byteSize: number } {
  const cleanTitle = title.trim() || 'lesson-draft';
  const trimmedBody = contentMarkdown.trim();
  const lines: string[] = [];

  if (!trimmedBody.startsWith('---')) {
    lines.push('---');
    lines.push(`title: ${escapeYamlValue(cleanTitle)}`);
    if (meta?.type) lines.push(`type: ${escapeYamlValue(meta.type)}`);
    if (meta?.subtitle) lines.push(`context: ${escapeYamlValue(meta.subtitle)}`);
    lines.push(`exported_at: ${new Date().toISOString()}`);
    lines.push('---');
    lines.push('');
  }

  if (trimmedBody) {
    lines.push(trimmedBody);
  } else {
    lines.push(`# ${cleanTitle}`);
  }

  const markdown = `${lines.join('\n').trim()}\n`;
  return {
    markdown,
    filename: `${slugifyFilename(cleanTitle, 'lesson')}.md`,
    byteSize: utf8ByteLength(markdown)
  };
}

export function exportCourseToMarkdown(
  course: Course,
  options: Partial<CourseMarkdownExportOptions> = {},
  selectedChapterIds?: string[]
): {
  markdown: string;
  filename: string;
  stats: ExportStats;
} {
  const resolved: CourseMarkdownExportOptions = {
    ...DEFAULT_EXPORT_OPTIONS,
    ...options
  };
  const chapters = filterHierarchyChapters(course, selectedChapterIds);

  let sectionCount = 0;
  let lessonCount = 0;
  let totalMinutes = 0;

  for (const ch of chapters) {
    sectionCount += ch.mainContents.length;
    for (const sec of ch.mainContents) {
      lessonCount += sec.items.length;
      for (const item of sec.items) {
        totalMinutes += item.module.durationMin || 0;
      }
    }
  }

  const blocks: string[] = [];
  if (resolved.includeFrontmatter) {
    blocks.push(
      buildCourseFrontmatter(course, chapters.length, lessonCount, totalMinutes)
    );
  }

  for (const ch of chapters) {
    blocks.push(`# ${ch.title}`);

    if (resolved.includeChapterOverview) {
      const chBody = (ch.contentMarkdown || ch.summary || '').trim();
      if (chBody) blocks.push(chBody);
    }

    for (const sec of ch.mainContents) {
      if (resolved.scheme === 'h1_h2_h3') {
        blocks.push(`## ${sec.title}`);
        if (resolved.includeChapterOverview) {
          const secBody = (sec.contentMarkdown || sec.summary || '').trim();
          if (secBody) blocks.push(secBody);
        }
      }

      const lessonPrefix = resolved.scheme === 'h1_h2_h3' ? '###' : '##';
      for (const item of sec.items) {
        const headingTitle = buildLessonHeadingTitle(item.module, resolved);
        blocks.push(`${lessonPrefix} ${headingTitle}`);

        const body = renderLessonBody(item.module, resolved);
        if (body) blocks.push(body);
      }
    }
  }

  const markdown = `${blocks.join('\n\n').trim()}\n`;
  const filename = `${slugifyFilename(`${course.code}-${course.title}`, 'course')}.md`;
  return {
    markdown,
    filename,
    stats: {
      chapterCount: chapters.length,
      sectionCount,
      lessonCount,
      wordCount: countWords(markdown),
      byteSize: utf8ByteLength(markdown)
    }
  };
}

export function buildCourseJsonBackup(
  course: Course,
  selectedChapterIds?: string[]
): { json: string; filename: string; byteSize: number; chapterCount: number; lessonCount: number } {
  const chapters = filterHierarchyChapters(course, selectedChapterIds);
  const includedModuleIds = new Set(
    chapters.flatMap(ch => ch.mainContents.flatMap(sec => sec.items.map(i => i.module.id)))
  );
  const modules = selectedChapterIds && selectedChapterIds.length > 0
    ? course.modules.filter(m => includedModuleIds.has(m.id))
    : course.modules;

  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    app: 'NetPulse Academy',
    course: {
      ...course,
      chapters: course.chapters?.filter(ch =>
        !selectedChapterIds || selectedChapterIds.length === 0 || selectedChapterIds.includes(ch.id)
      ),
      modules,
      modulesCount: modules.length
    }
  };

  const json = JSON.stringify(payload, null, 2);
  const filename = `${slugifyFilename(`${course.code}-${course.title}`, 'course')}-backup.json`;
  return {
    json,
    filename,
    byteSize: utf8ByteLength(json),
    chapterCount: chapters.length,
    lessonCount: modules.length
  };
}

export function buildCourseMarkdownBundleFiles(
  course: Course,
  options: Partial<CourseMarkdownExportOptions> = {},
  selectedChapterIds?: string[]
): {
  files: ExportFileEntry[];
  zipFilename: string;
  stats: ExportStats;
} {
  const resolved: CourseMarkdownExportOptions = {
    ...DEFAULT_EXPORT_OPTIONS,
    ...options
  };
  const chapters = filterHierarchyChapters(course, selectedChapterIds);
  const files: ExportFileEntry[] = [];

  const readmeLines: string[] = [
    `# ${course.code}: ${course.title}`,
    '',
    course.subtitle || course.description || '',
    '',
    `- **Category:** ${course.category}`,
    `- **Level:** ${course.level}`,
    `- **Instructor:** ${course.instructor.name}`,
    `- **Exported:** ${new Date().toISOString()}`,
    '',
    '## Table of Contents',
    ''
  ];

  let sectionCount = 0;
  let lessonCount = 0;
  let totalWords = 0;

  chapters.forEach((ch, chIdx) => {
    const chDir = `${padTwo(chIdx + 1)}-${slugifyFilename(ch.title, `chapter-${chIdx + 1}`)}`;
    readmeLines.push(`### ${ch.chapterNumber} ${ch.title}`);

    if (resolved.includeChapterOverview && (ch.contentMarkdown || ch.summary)) {
      const overviewContent = `# ${ch.title}\n\n${(ch.contentMarkdown || ch.summary || '').trim()}\n`;
      files.push({ path: `${chDir}/README.md`, content: overviewContent });
    }

    ch.mainContents.forEach((sec, secIdx) => {
      sectionCount += 1;
      const secDir = `${padTwo(secIdx + 1)}-${slugifyFilename(sec.title, `section-${secIdx + 1}`)}`;
      readmeLines.push(`- **${sec.sectionNumber} ${sec.title}**`);

      if (resolved.includeChapterOverview && (sec.contentMarkdown || sec.summary)) {
        const secOverview = `# ${sec.title}\n\n${(sec.contentMarkdown || sec.summary || '').trim()}\n`;
        files.push({ path: `${chDir}/${secDir}/README.md`, content: secOverview });
      }

      sec.items.forEach((item, itemIdx) => {
        lessonCount += 1;
        const lessonFile = `${padTwo(itemIdx + 1)}-${slugifyFilename(item.module.title, `lesson-${itemIdx + 1}`)}.md`;
        const fullPath = `${chDir}/${secDir}/${lessonFile}`;
        const exported = exportLessonToMarkdown(course, item.module, resolved);
        files.push({ path: fullPath, content: exported.markdown });
        totalWords += countWords(exported.markdown);
        readmeLines.push(`  - [${item.itemNumber} ${item.module.title}](./${fullPath}) (${item.module.durationMin} min)`);
      });
    });

    readmeLines.push('');
  });

  const combined = exportCourseToMarkdown(course, resolved, selectedChapterIds);
  files.unshift({
    path: 'course-full.md',
    content: combined.markdown
  });
  files.unshift({
    path: 'README.md',
    content: `${readmeLines.join('\n').trim()}\n`
  });

  if (resolved.includeJsonBackupInZip) {
    const backup = buildCourseJsonBackup(course, selectedChapterIds);
    files.push({
      path: 'course-backup.json',
      content: backup.json
    });
  }

  const totalBytes = files.reduce((sum, f) => sum + utf8ByteLength(f.content), 0);
  const zipFilename = `${slugifyFilename(`${course.code}-${course.title}`, 'course')}-markdown.zip`;

  return {
    files,
    zipFilename,
    stats: {
      chapterCount: chapters.length,
      sectionCount,
      lessonCount,
      wordCount: totalWords,
      byteSize: totalBytes
    }
  };
}

// --- Zero-dependency PKZIP builder (STORE method, UTF-8 filenames, CRC32) ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date): { dosDate: number; dosTime: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosDate, dosTime };
}

export function createZipBlob(files: ExportFileEntry[]): Blob {
  const encoder = new TextEncoder();
  const now = getDosDateTime(new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.path.replace(/^\/+/, ''));
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // general purpose bit flag: UTF-8
    lv.setUint16(8, 0, true); // compression: STORE
    lv.setUint16(10, now.dosTime, true);
    lv.setUint16(12, now.dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true); // compressed size
    lv.setUint32(22, dataBytes.length, true); // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, now.dosTime, true);
    cv.setUint16(14, now.dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [
    ...localParts.map(p => new Uint8Array(p)),
    ...centralParts.map(p => new Uint8Array(p)),
    new Uint8Array(eocd)
  ];

  return new Blob(blobParts, { type: 'application/zip' });
}

export function triggerDownload(
  content: string | Blob,
  filename: string,
  mimeType = 'text/markdown;charset=utf-8'
): void {
  const blob =
    content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
