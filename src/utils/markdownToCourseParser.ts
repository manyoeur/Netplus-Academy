import type {
  Course,
  CourseChapterSection,
  CourseMainContentSection,
  CourseModule,
  ModuleType
} from '../types';
import { MAX_MARKDOWN_CHARS, sanitizeFirestoreId } from './courseCloudSync';
import {
  resolveCourseHierarchy,
  toChapterConfigFromHierarchy
} from './courseHierarchy';

export type HeadingScheme = 'auto' | 'h1_h2' | 'h1_h2_h3' | 'h2_h3';
export type ResolvedHeadingScheme = 'h1_h2' | 'h1_h2_h3' | 'h2_h3';

export interface ParsedCourseImportResult {
  schemeUsed: ResolvedHeadingScheme;
  chapters: CourseChapterSection[];
  modules: CourseModule[];
  warnings: string[];
  stats: {
    chapterCount: number;
    sectionCount: number;
    lessonCount: number;
    totalMinutes: number;
    wordCount: number;
  };
  documentTitle?: string;
}

export interface ParseMarkdownOptions {
  scheme?: HeadingScheme;
  stripFrontmatter?: boolean;
  defaultSectionTitle?: string;
  idSeed?: string;
  fallbackChapterTitle?: string;
}

const FRONTMATTER_RE = /^---\n[\s\S]*?\n---\n?/;
const FENCE_RE = /^(\s*)(`{3,}|~{3,})/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const DURATION_HINT_RE = /(?:\(|\[)\s*(\d{1,3})\s*(?:min|mins|minute|minutes|m)\s*(?:\)|\])\s*$/i;
const TYPE_TAG_RE = /^\s*\[?(video|lab|quiz|pcap|flashcard|flashcards|theory|reading|lesson)\]?\s*[:\-–—]\s*/i;

export const SAMPLE_COURSE_MARKDOWN = `# Chapter 1: Enterprise Switching Foundations
Overview of Layer 2 switching, VLAN segmentation, and trunking architecture.

## VLANs & 802.1Q Trunking

### Understanding VLANs and Broadcast Domains (15 min)
Virtual LANs (VLANs) segment a single physical switch into multiple isolated Layer 2 broadcast domains.

- Improves security by isolating departmental traffic
- Reduces unnecessary broadcast flooding across campus links
- Simplifies troubleshooting and policy enforcement

\`\`\`text
Switch(config)# vlan 10
Switch(config-vlan)# name ENGINEERING
Switch(config)# interface GigabitEthernet0/1
Switch(config-if)# switchport mode access
Switch(config-if)# switchport access vlan 10
\`\`\`

### Lab: Configure Access and Trunk Ports (25 min)
Practice configuring 802.1Q trunks between two distribution switches and verifying allowed VLANs.

1. Create VLAN 10 (Staff) and VLAN 20 (Voice) on both switches.
2. Configure \`GigabitEthernet0/24\` as an 802.1Q trunk.
3. Verify trunk encapsulation and native VLAN settings with \`show interfaces trunk\`.

## Spanning Tree Protocol (STP)

### Video: Preventing Layer 2 Loops with RSTP (12 min)
Watch how Rapid Spanning Tree Protocol (802.1w) converges in milliseconds when an uplink fails.

@video[RSTP Convergence Walkthrough](https://www.youtube.com/watch?v=dQw4w9WgXcQ)

### Quiz: Switching & STP Knowledge Check (10 min)
Review root bridge election criteria, BPDU guard, and port role transitions before advancing.

# Chapter 2: Dynamic Routing with OSPF
Single-area and multi-area OSPF design for resilient enterprise topologies.

## OSPF Neighbor Formation

### OSPF States and Hello Timers (20 min)
OSPF routers exchange Hello packets to discover neighbors and establish adjacencies across multicast address \`224.0.0.5\`.

| State | Purpose |
| :--- | :--- |
| Init | Hello packet received, neighbor hasn't seen our Router ID |
| 2-Way | Bidirectional communication established (DR/BDR elected) |
| Full | Link-state databases (LSDB) are fully synchronized |
`;

function slugSegment(value: string, fallback: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return cleaned || fallback;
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

function extractSummary(markdown: string): string {
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  const candidateLines: string[] = [];

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[2][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (candidateLines.length > 0) break;
      continue;
    }
    if (
      trimmed.startsWith('#') ||
      trimmed.startsWith('|') ||
      trimmed.startsWith('![') ||
      trimmed.startsWith('@video[')
    ) {
      if (candidateLines.length > 0) break;
      continue;
    }
    const clean = trimmed
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    candidateLines.push(clean);
    if (candidateLines.join(' ').length >= 160) break;
  }

  const joined = candidateLines.join(' ').trim();
  if (!joined) return 'Imported from Markdown outline.';
  return joined.length > 180 ? `${joined.slice(0, 177).trimEnd()}...` : joined;
}

function parseHeadingMetadata(rawTitle: string, body: string): {
  title: string;
  durationMin: number;
  type: ModuleType;
} {
  let working = rawTitle.trim();
  let durationMin: number | null = null;
  let explicitType: ModuleType | null = null;

  const durationMatch = working.match(DURATION_HINT_RE);
  if (durationMatch) {
    const parsed = Number(durationMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 600) {
      durationMin = Math.round(parsed);
    }
    working = working.slice(0, durationMatch.index).trim();
  }

  const tagMatch = working.match(TYPE_TAG_RE);
  if (tagMatch) {
    const kw = tagMatch[1].toLowerCase();
    if (kw === 'video') explicitType = 'video';
    else if (kw === 'lab') explicitType = 'lab';
    else if (kw === 'quiz') explicitType = 'quiz';
    else if (kw === 'pcap') explicitType = 'pcap';
    else if (kw === 'flashcard' || kw === 'flashcards') explicitType = 'flashcard';
    else explicitType = 'theory';
    working = working.slice(tagMatch[0].length).trim();
  }

  let inferredType: ModuleType = explicitType || 'theory';
  if (!explicitType) {
    const lowerTitle = rawTitle.toLowerCase();
    const lowerBody = body.toLowerCase();
    if (
      /@video\[/i.test(body) ||
      /\b(youtube\.com|youtu\.be|vimeo\.com)\b/i.test(body) ||
      /\bvideo\b/.test(lowerTitle)
    ) {
      inferredType = 'video';
    } else if (/\bpcap\b|\bwireshark\b|\bpacket capture\b/.test(lowerTitle)) {
      inferredType = 'pcap';
    } else if (/\bquiz\b|\bassessment\b|\bknowledge check\b/.test(lowerTitle)) {
      inferredType = 'quiz';
    } else if (/\bflashcards?\b/.test(lowerTitle)) {
      inferredType = 'flashcard';
    } else if (/\blab\b|\bhands[- ]on\b|\bpacket tracer\b|\bexercise\b/.test(lowerTitle) || lowerBody.includes('switch(config)')) {
      inferredType = 'lab';
    }
  }

  const words = countWords(body);
  const estimated =
    inferredType === 'lab'
      ? Math.max(15, Math.min(60, Math.round(words / 120) || 20))
      : inferredType === 'quiz'
      ? 10
      : Math.max(5, Math.min(45, Math.round(words / 180) || 8));

  return {
    title: working || rawTitle.trim() || 'Untitled Lesson',
    durationMin: durationMin ?? estimated,
    type: inferredType
  };
}

interface HeadingToken {
  level: number;
  title: string;
  body: string;
}

function tokenizeByHeadings(markdown: string): {
  preamble: string;
  tokens: HeadingToken[];
} {
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  const preambleLines: string[] = [];
  const tokens: HeadingToken[] = [];
  let current: { level: number; title: string; lines: string[] } | null = null;

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[2][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      if (current) current.lines.push(line);
      else preambleLines.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = line.match(HEADING_RE);
      if (headingMatch) {
        const level = headingMatch[1].length;
        // Only split structural headings H1–H3; keep H4–H6 inside lesson bodies
        if (level <= 3) {
          if (current) {
            tokens.push({
              level: current.level,
              title: current.title,
              body: current.lines.join('\n').trim()
            });
          }
          current = {
            level,
            title: headingMatch[2].trim(),
            lines: []
          };
          continue;
        }
      }
    }

    if (current) current.lines.push(line);
    else preambleLines.push(line);
  }

  if (current) {
    tokens.push({
      level: current.level,
      title: current.title,
      body: current.lines.join('\n').trim()
    });
  }

  return {
    preamble: preambleLines.join('\n').trim(),
    tokens
  };
}

function detectScheme(tokens: HeadingToken[], requested: HeadingScheme): ResolvedHeadingScheme {
  if (requested !== 'auto') return requested;
  const h1Count = tokens.filter(t => t.level === 1).length;
  const h2Count = tokens.filter(t => t.level === 2).length;
  const h3Count = tokens.filter(t => t.level === 3).length;

  if (h1Count >= 1 && h2Count >= 1 && h3Count >= 1) return 'h1_h2_h3';
  if (h1Count <= 1 && h2Count >= 2 && h3Count >= 1) return 'h2_h3';
  if (h1Count >= 1 && h2Count >= 1) return 'h1_h2';
  if (h2Count >= 1 && h3Count >= 1) return 'h2_h3';
  return 'h1_h2';
}

function extractFirstVideoUrl(markdown: string): string | undefined {
  const custom = markdown.match(/@video\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (custom) return custom[1];
  const bare = markdown.match(/(https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|vimeo\.com\/)[^\s)]+)/i);
  if (bare) return bare[1];
  return undefined;
}

export function parseMarkdownToCourseStructure(
  rawMarkdown: string,
  options: ParseMarkdownOptions = {}
): ParsedCourseImportResult {
  const {
    scheme = 'auto',
    stripFrontmatter = true,
    defaultSectionTitle = 'Core Lessons',
    idSeed = String(Date.now()).slice(-6),
    fallbackChapterTitle = 'Imported Chapter'
  } = options;

  const warnings: string[] = [];
  let text = rawMarkdown
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (stripFrontmatter && FRONTMATTER_RE.test(text)) {
    text = text.replace(FRONTMATTER_RE, '').replace(/^\n+/, '');
  }

  if (!text.trim()) {
    return {
      schemeUsed: scheme === 'auto' ? 'h1_h2' : scheme,
      chapters: [],
      modules: [],
      warnings: ['Paste Markdown text or upload a .md file to preview course chapters and lessons.'],
      stats: {
        chapterCount: 0,
        sectionCount: 0,
        lessonCount: 0,
        totalMinutes: 0,
        wordCount: 0
      }
    };
  }

  const { preamble, tokens } = tokenizeByHeadings(text);
  const resolvedScheme = detectScheme(tokens, scheme);

  let documentTitle: string | undefined;
  let workingTokens = tokens;

  if (resolvedScheme === 'h2_h3' && tokens.length > 0 && tokens[0].level === 1) {
    documentTitle = tokens[0].title;
    workingTokens = tokens.slice(1);
    if (tokens[0].body) {
      warnings.push(`Document intro under "# ${documentTitle}" was attached to the first chapter overview.`);
    }
  }

  const chapterLevel = resolvedScheme === 'h2_h3' ? 2 : 1;
  const sectionLevel = resolvedScheme === 'h1_h2_h3' ? 2 : null;
  const lessonLevel = resolvedScheme === 'h1_h2_h3' ? 3 : resolvedScheme === 'h2_h3' ? 3 : 2;

  interface BuilderSection {
    id: string;
    title: string;
    summary?: string;
    contentMarkdown?: string;
  }
  interface BuilderChapter {
    id: string;
    title: string;
    summary?: string;
    contentMarkdown?: string;
    sections: BuilderSection[];
  }

  const chaptersAcc: BuilderChapter[] = [];
  const modulesAcc: CourseModule[] = [];

  let activeChapter: BuilderChapter | null = null;
  let activeSection: BuilderSection | null = null;
  let sectionSeq = 0;
  let lessonSeq = 0;

  const ensureChapter = (title: string, body?: string): BuilderChapter => {
    const idx = chaptersAcc.length + 1;
    const ch: BuilderChapter = {
      id: sanitizeFirestoreId(`chap-${slugSegment(title, String(idx))}-${idSeed}-${idx}`, `chap-${idx}`),
      title: title.trim() || `${fallbackChapterTitle} ${idx}`,
      summary: body ? extractSummary(body) : undefined,
      contentMarkdown: body ? body.slice(0, MAX_MARKDOWN_CHARS) : undefined,
      sections: []
    };
    chaptersAcc.push(ch);
    activeChapter = ch;
    activeSection = null;
    return ch;
  };

  const ensureSection = (chapter: BuilderChapter, title: string, body?: string): BuilderSection => {
    const existing = chapter.sections.find(
      s => s.title.toLowerCase() === title.trim().toLowerCase()
    );
    if (existing) {
      if (body && !existing.contentMarkdown) {
        existing.contentMarkdown = body.slice(0, MAX_MARKDOWN_CHARS);
        existing.summary = extractSummary(body);
      }
      activeSection = existing;
      return existing;
    }
    sectionSeq += 1;
    const sec: BuilderSection = {
      id: sanitizeFirestoreId(`sec-${slugSegment(title, String(sectionSeq))}-${idSeed}-${sectionSeq}`, `sec-${sectionSeq}`),
      title: title.trim() || defaultSectionTitle,
      summary: body ? extractSummary(body) : undefined,
      contentMarkdown: body ? body.slice(0, MAX_MARKDOWN_CHARS) : undefined
    };
    chapter.sections.push(sec);
    activeSection = sec;
    return sec;
  };

  const addLesson = (rawTitle: string, body: string) => {
    const chapter = activeChapter ?? ensureChapter(documentTitle || fallbackChapterTitle);
    const section = activeSection ?? ensureSection(chapter, defaultSectionTitle);
    const meta = parseHeadingMetadata(rawTitle, body);
    lessonSeq += 1;

    if (body.length > MAX_MARKDOWN_CHARS) {
      warnings.push(`Lesson "${meta.title}" exceeds 850 KB and was trimmed for Firestore compatibility.`);
    }
    const safeBody = body.slice(0, MAX_MARKDOWN_CHARS);
    const videoUrl = meta.type === 'video' ? extractFirstVideoUrl(safeBody) : undefined;

    const mod: CourseModule = {
      id: sanitizeFirestoreId(`mod-${slugSegment(meta.title, String(lessonSeq))}-${idSeed}-${lessonSeq}`, `mod-${lessonSeq}`),
      title: meta.title,
      type: meta.type,
      durationMin: meta.durationMin,
      summary: extractSummary(safeBody),
      chapterTitle: chapter.title,
      mainContentTitle: section.title,
      contentMarkdown: safeBody || `# ${meta.title}\n\nContent pending.`,
      ...(videoUrl ? { videoUrl, videoDuration: `${meta.durationMin}:00` } : {}),
      ...(meta.type === 'quiz'
        ? {
            quiz: {
              passingScore: 75,
              questions: []
            }
          }
        : {}),
      ...(meta.type === 'lab'
        ? {
            lab: {
              objective: extractSummary(safeBody),
              nodes: [],
              links: [],
              initialConfigPrompt: 'Router>',
              expectedCommands: [],
              terminalHints: [],
              verificationCheck: ''
            }
          }
        : {}),
      ...(meta.type === 'flashcard'
        ? {
            flashcards: {
              deckTitle: meta.title,
              summary: extractSummary(safeBody),
              cards: []
            }
          }
        : {})
    };

    modulesAcc.push(mod);
  };

  if (workingTokens.length === 0) {
    // Plain markdown without H1–H3 headings: create one chapter + one lesson
    ensureChapter(documentTitle || fallbackChapterTitle);
    addLesson(documentTitle || 'Imported Lesson', text.trim());
    warnings.push('No #/##/### headings detected — wrapped the entire Markdown into a single chapter and lesson.');
  } else {
    for (const token of workingTokens) {
      if (token.level === chapterLevel) {
        const ch = ensureChapter(token.title, token.body);
        if (sectionLevel === null) {
          // If the author wrote body content directly under a chapter heading in h1_h2/h2_h3 mode
          // and has child lesson headings coming next, keep it as chapter overview.
          activeChapter = ch;
        }
      } else if (sectionLevel !== null && token.level === sectionLevel) {
        const ch = activeChapter ?? ensureChapter(documentTitle || fallbackChapterTitle);
        ensureSection(ch, token.title, token.body);
      } else if (token.level === lessonLevel) {
        addLesson(token.title, token.body);
      } else if (token.level > lessonLevel) {
        // Deeper heading than lesson level: attach to previous lesson or create a lesson
        if (modulesAcc.length > 0) {
          const last = modulesAcc[modulesAcc.length - 1];
          const headingPrefix = '#'.repeat(token.level);
          last.contentMarkdown = `${last.contentMarkdown || ''}\n\n${headingPrefix} ${token.title}${token.body ? `\n${token.body}` : ''}`.slice(0, MAX_MARKDOWN_CHARS);
        } else {
          addLesson(token.title, token.body);
        }
      } else {
        // Stranded heading higher than chapter level (e.g. H1 inside h2_h3 mode)
        ensureChapter(token.title, token.body);
      }
    }

    // If any chapter has contentMarkdown (or was created with no lessons), ensure it has at least one section
    // and optionally create a lesson if the ENTIRE import had zero lessons.
    for (const ch of chaptersAcc) {
      if (ch.sections.length === 0) {
        ensureSection(ch, defaultSectionTitle);
      }
    }

    if (modulesAcc.length === 0 && chaptersAcc.length > 0) {
      for (const ch of chaptersAcc) {
        if (ch.contentMarkdown) {
          activeChapter = ch;
          activeSection = ch.sections[0] || ensureSection(ch, defaultSectionTitle);
          addLesson(ch.title, ch.contentMarkdown);
          ch.contentMarkdown = undefined;
        }
      }
      if (modulesAcc.length > 0) {
        warnings.push('No separate lesson headings found — converted each chapter body into a lesson.');
      }
    }

    if (preamble && chaptersAcc.length > 0 && !chaptersAcc[0].contentMarkdown) {
      chaptersAcc[0].contentMarkdown = preamble.slice(0, MAX_MARKDOWN_CHARS);
      chaptersAcc[0].summary = extractSummary(preamble);
    }
  }

  // Finalize chapters array matching CourseChapterSection
  const chapters: CourseChapterSection[] = chaptersAcc.map(ch => ({
    id: ch.id,
    title: ch.title,
    ...(ch.summary ? { summary: ch.summary } : {}),
    ...(ch.contentMarkdown ? { contentMarkdown: ch.contentMarkdown } : {}),
    mainContents: ch.sections.map((sec): CourseMainContentSection => ({
      id: sec.id,
      title: sec.title,
      ...(sec.summary ? { summary: sec.summary } : {}),
      ...(sec.contentMarkdown ? { contentMarkdown: sec.contentMarkdown } : {})
    }))
  }));

  const sectionCount = chapters.reduce((sum, ch) => sum + ch.mainContents.length, 0);
  const totalMinutes = modulesAcc.reduce((sum, m) => sum + m.durationMin, 0);
  const wordCount = countWords(text);

  if (chapters.length > 0 && modulesAcc.length === 0) {
    warnings.push('Chapters were parsed, but no lesson content was found under them.');
  }

  return {
    schemeUsed: resolvedScheme,
    chapters,
    modules: modulesAcc,
    warnings,
    stats: {
      chapterCount: chapters.length,
      sectionCount,
      lessonCount: modulesAcc.length,
      totalMinutes,
      wordCount
    },
    documentTitle
  };
}

/**
 * Merges a parsed Markdown course import into an existing course's chapters and modules.
 * In `append` mode, matching chapter/section titles reuse existing casing so hierarchy links stay intact.
 */
export function mergeCourseMarkdownImport(
  course: Course,
  payload: {
    chapters: CourseChapterSection[];
    modules: CourseModule[];
    mode: 'append' | 'replace';
  }
): {
  chapters: CourseChapterSection[];
  modules: CourseModule[];
  modulesCount: number;
  durationHours: number;
} {
  let nextChapters: CourseChapterSection[];
  let nextModules: CourseModule[];

  if (payload.mode === 'replace') {
    nextChapters = payload.chapters;
    nextModules = payload.modules;
  } else {
    const existingChapters = toChapterConfigFromHierarchy(
      resolveCourseHierarchy(course)
    ).map(ch => ({
      ...ch,
      mainContents: ch.mainContents.map(mc => ({ ...mc }))
    }));

    const chapterTitleMap = new Map<string, string>();
    const sectionTitleMap = new Map<string, string>();

    const existingChapterIds = new Set(existingChapters.map(ch => ch.id));
    const existingSectionIds = new Set(
      existingChapters.flatMap(ch => ch.mainContents.map(mc => mc.id))
    );

    for (const incomingCh of payload.chapters) {
      const chKey = incomingCh.title.trim().toLowerCase();
      const target = existingChapters.find(
        c => c.title.trim().toLowerCase() === chKey
      );

      if (target) {
        chapterTitleMap.set(chKey, target.title);
        for (const incomingSec of incomingCh.mainContents) {
          const secKey = incomingSec.title.trim().toLowerCase();
          const existingSec = target.mainContents.find(
            s => s.title.trim().toLowerCase() === secKey
          );
          if (existingSec) {
            sectionTitleMap.set(`${chKey}::${secKey}`, existingSec.title);
          } else {
            let safeSecId = incomingSec.id;
            let bump = 2;
            while (existingSectionIds.has(safeSecId)) {
              safeSecId = sanitizeFirestoreId(`${incomingSec.id}-${bump}`, `sec-${bump}`);
              bump += 1;
            }
            existingSectionIds.add(safeSecId);
            target.mainContents.push({ ...incomingSec, id: safeSecId });
            sectionTitleMap.set(`${chKey}::${secKey}`, incomingSec.title);
          }
        }
      } else {
        let safeChId = incomingCh.id;
        let chBump = 2;
        while (existingChapterIds.has(safeChId)) {
          safeChId = sanitizeFirestoreId(`${incomingCh.id}-${chBump}`, `chap-${chBump}`);
          chBump += 1;
        }
        existingChapterIds.add(safeChId);

        const safeMainContents = incomingCh.mainContents.map(sec => {
          let safeSecId = sec.id;
          let secBump = 2;
          while (existingSectionIds.has(safeSecId)) {
            safeSecId = sanitizeFirestoreId(`${sec.id}-${secBump}`, `sec-${secBump}`);
            secBump += 1;
          }
          existingSectionIds.add(safeSecId);
          return { ...sec, id: safeSecId };
        });

        existingChapters.push({
          ...incomingCh,
          id: safeChId,
          mainContents: safeMainContents
        });
      }
    }

    const existingModIds = new Set(course.modules.map(m => m.id));
    const normalizedIncomingModules = payload.modules.map(mod => {
      const chKey = (mod.chapterTitle || '').trim().toLowerCase();
      const secKey = (mod.mainContentTitle || '').trim().toLowerCase();
      const resolvedChapterTitle = chapterTitleMap.get(chKey) ?? mod.chapterTitle;
      const resolvedSectionTitle =
        sectionTitleMap.get(`${chKey}::${secKey}`) ?? mod.mainContentTitle;

      let safeId = mod.id;
      let bump = 2;
      while (existingModIds.has(safeId)) {
        safeId = sanitizeFirestoreId(`${mod.id}-${bump}`, `mod-${bump}`);
        bump += 1;
      }
      existingModIds.add(safeId);

      return {
        ...mod,
        id: safeId,
        chapterTitle: resolvedChapterTitle,
        mainContentTitle: resolvedSectionTitle
      };
    });

    nextChapters = existingChapters;
    nextModules = [...course.modules, ...normalizedIncomingModules];
  }

  const totalMinutes = nextModules.reduce((sum, m) => sum + (m.durationMin || 0), 0);
  const durationHours = Math.max(1, Math.round((totalMinutes / 60) * 10) / 10);

  return {
    chapters: nextChapters,
    modules: nextModules,
    modulesCount: nextModules.length,
    durationHours
  };
}
