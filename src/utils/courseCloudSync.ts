import type {
  ClassAnnouncement,
  Course,
  CourseChapterSection,
  CourseClass,
  CourseMainContentSection,
  CourseModule,
  ModuleType,
  StudentProgressRecord
} from '../types';

export type CloudSyncState = 'idle' | 'syncing' | 'synced' | 'error' | 'offline';

export interface CloudMigrationSummary {
  coursesSynced: number;
  chaptersSynced: number;
  modulesSynced: number;
  classesSynced: number;
  progressSynced: number;
  warnings: string[];
  completedAt: string;
}

export interface CloudPayloadCheck {
  bytes: number;
  isOversized: boolean;
  warning?: string;
}

/** Safe Firestore document payload ceiling (well below 1 MiB limit). */
export const SAFE_DOC_BYTE_LIMIT = 900_000;
export const MAX_MARKDOWN_CHARS = 850_000;

const VALID_LEVELS: ReadonlySet<Course['level']> = new Set([
  'Beginner',
  'Intermediate',
  'Advanced',
  'Expert'
]);

const VALID_MODULE_TYPES: ReadonlySet<ModuleType> = new Set([
  'theory',
  'video',
  'lab',
  'quiz',
  'pcap',
  'flashcard'
]);

const VALID_CLASS_STATUSES: ReadonlySet<CourseClass['status']> = new Set([
  'active',
  'upcoming',
  'completed'
]);

const VALID_PROGRESS_STATUSES: ReadonlySet<StudentProgressRecord['status']> = new Set([
  'active',
  'completed',
  'behind',
  'inactive'
]);

export function sanitizeFirestoreId(raw: string | undefined | null, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  return cleaned || fallback;
}

export function buildProgressDocId(studentUid: string, courseId: string): string {
  const safeStudent = sanitizeFirestoreId(studentUid, 'student').slice(0, 62);
  const safeCourse = sanitizeFirestoreId(courseId, 'course').slice(0, 62);
  return `${safeStudent}_${safeCourse}`.slice(0, 128);
}

/** Recursively strip `undefined` keys so Firestore writes never fail on undefined properties. */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export function estimateJsonBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length;
  } catch {
    return 0;
  }
}

export function checkMarkdownDocSize(
  payload: unknown,
  label: string
): CloudPayloadCheck {
  const bytes = estimateJsonBytes(payload);
  if (bytes > SAFE_DOC_BYTE_LIMIT) {
    const kb = Math.round(bytes / 1024);
    return {
      bytes,
      isOversized: true,
      warning: `"${label}" is ~${kb} KB (exceeds safe 900 KB Firestore limit). Replace large embedded base64 images with external URLs.`
    };
  }
  return { bytes, isOversized: false };
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val : val == null ? '' : String(val);
  const trimmed = str.trim();
  return (trimmed || fallback).slice(0, maxLen);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function sanitizeCourseMetaPayload(
  course: Course,
  updatedByUid: string
): Record<string, unknown> {
  const safeId = sanitizeFirestoreId(course.id, 'course');
  const safeLevel: Course['level'] = VALID_LEVELS.has(course.level)
    ? course.level
    : 'Intermediate';

  const prerequisites = Array.isArray(course.prerequisites)
    ? course.prerequisites
        .map(p => clampString(p, 300))
        .filter(Boolean)
        .slice(0, 30)
    : [];

  const learningOutcomes = Array.isArray(course.learningOutcomes)
    ? course.learningOutcomes
        .map(p => clampString(p, 400))
        .filter(Boolean)
        .slice(0, 30)
    : [];

  const rawInstructor = course.instructor || {
    name: 'Netplus Instructor',
    title: 'Senior Network Architect',
    avatar: ''
  };

  const payload: Record<string, unknown> = {
    id: safeId,
    code: clampString(course.code, 64, 'COURSE-101'),
    title: clampString(course.title, 200, 'Untitled Course'),
    subtitle: clampString(course.subtitle, 300),
    category: clampString(course.category, 80, 'Enterprise Routing & Switching'),
    level: safeLevel,
    instructor: stripUndefinedDeep({
      name: clampString(rawInstructor.name, 120, 'Netplus Instructor'),
      title: clampString(rawInstructor.title, 160, 'Network Instructor'),
      avatar: clampString(rawInstructor.avatar, 1200)
    }),
    rating: clampNumber(course.rating, 0, 5, 4.8),
    reviewsCount: clampInt(course.reviewsCount, 0, 1_000_000, 0),
    durationHours: clampNumber(course.durationHours, 0, 1000, 1),
    modulesCount: clampInt(
      Array.isArray(course.modules) ? course.modules.length : course.modulesCount,
      0,
      500,
      0
    ),
    enrolledCount: clampInt(course.enrolledCount, 0, 10_000_000, 0),
    price: clampNumber(course.price, 0, 50_000, 0),
    bannerColor: clampString(course.bannerColor, 120, 'from-blue-600 to-cyan-500'),
    badge: clampString(course.badge, 64, 'Core'),
    description: clampString(course.description, 4000),
    prerequisites,
    learningOutcomes,
    isPublished: Boolean(course.isPublished),
    updatedByUid: sanitizeFirestoreId(updatedByUid, 'admin'),
    clientUpdatedAt: clampString(course.updatedAt || new Date().toISOString().split('T')[0], 64, '2026-01-01')
  };

  if (course.thumbnail && typeof course.thumbnail === 'string') {
    const thumb = course.thumbnail.trim();
    if (thumb && thumb.length <= 1200) {
      payload.thumbnail = thumb;
    }
  }
  if (course.gradingCriteria) {
    payload.gradingCriteria = stripUndefinedDeep(course.gradingCriteria);
  }
  if (typeof course.disableRetentionChecks === 'boolean') {
    payload.disableRetentionChecks = course.disableRetentionChecks;
  }
  if (course.createdById) {
    payload.createdById = clampString(course.createdById, 128);
  }
  if (course.createdByEmail) {
    payload.createdByEmail = clampString(course.createdByEmail, 254);
  }
  if (typeof course.defaultAccessDays === 'number' && Number.isFinite(course.defaultAccessDays)) {
    payload.defaultAccessDays = clampInt(course.defaultAccessDays, 1, 3650, 90);
  }

  return stripUndefinedDeep(payload);
}

export function sanitizeCourseChapterPayload(
  courseId: string,
  chapter: CourseChapterSection,
  orderIndex: number,
  updatedByUid: string
): { payload: Record<string, unknown>; check: CloudPayloadCheck } {
  const safeCourseId = sanitizeFirestoreId(courseId, 'course');
  const safeChapterId = sanitizeFirestoreId(chapter.id, `chap-${orderIndex}`);

  const mainContents: CourseMainContentSection[] = Array.isArray(chapter.mainContents)
    ? chapter.mainContents.slice(0, 40).map((sec, idx) =>
        stripUndefinedDeep({
          id: sanitizeFirestoreId(sec.id, `sec-${orderIndex}-${idx}`),
          title: clampString(sec.title, 240, `Section ${idx + 1}`),
          ...(sec.summary ? { summary: clampString(sec.summary, 1000) } : {}),
          ...(typeof sec.contentMarkdown === 'string' && sec.contentMarkdown.length > 0
            ? { contentMarkdown: sec.contentMarkdown.slice(0, 200_000) }
            : {})
        })
      )
    : [];

  const payload: Record<string, unknown> = {
    id: safeChapterId,
    courseId: safeCourseId,
    orderIndex: clampInt(orderIndex, 0, 200, 0),
    title: clampString(chapter.title, 240, `Chapter ${orderIndex + 1}`),
    mainContents,
    updatedByUid: sanitizeFirestoreId(updatedByUid, 'admin')
  };

  if (chapter.summary) {
    payload.summary = clampString(chapter.summary, 1000);
  }
  if (typeof chapter.contentMarkdown === 'string' && chapter.contentMarkdown.length > 0) {
    payload.contentMarkdown = chapter.contentMarkdown.slice(0, MAX_MARKDOWN_CHARS);
  }

  const clean = stripUndefinedDeep(payload);
  const check = checkMarkdownDocSize(clean, `Chapter: ${chapter.title}`);
  return { payload: clean, check };
}

export function sanitizeCourseModulePayload(
  courseId: string,
  mod: CourseModule,
  orderIndex: number,
  updatedByUid: string
): { payload: Record<string, unknown>; check: CloudPayloadCheck } {
  const safeCourseId = sanitizeFirestoreId(courseId, 'course');
  const safeModuleId = sanitizeFirestoreId(mod.id, `mod-${orderIndex}`);
  const safeType: ModuleType = VALID_MODULE_TYPES.has(mod.type) ? mod.type : 'theory';

  const payload: Record<string, unknown> = {
    id: safeModuleId,
    courseId: safeCourseId,
    orderIndex: clampInt(orderIndex, 0, 500, 0),
    title: clampString(mod.title, 240, `Module ${orderIndex + 1}`),
    type: safeType,
    durationMin: clampInt(mod.durationMin, 1, 600, 15),
    summary: clampString(mod.summary, 1200),
    updatedByUid: sanitizeFirestoreId(updatedByUid, 'admin')
  };

  if (mod.chapterTitle) {
    payload.chapterTitle = clampString(mod.chapterTitle, 240);
  }
  if (mod.mainContentTitle) {
    payload.mainContentTitle = clampString(mod.mainContentTitle, 240);
  }
  if (typeof mod.contentMarkdown === 'string' && mod.contentMarkdown.length > 0) {
    payload.contentMarkdown = mod.contentMarkdown.slice(0, MAX_MARKDOWN_CHARS);
  }
  if (mod.videoUrl && mod.videoUrl.trim()) {
    payload.videoUrl = mod.videoUrl.trim().slice(0, 1200);
  }
  if (mod.videoDuration && mod.videoDuration.trim()) {
    payload.videoDuration = mod.videoDuration.trim().slice(0, 40);
  }
  if (mod.quiz) {
    payload.quiz = stripUndefinedDeep(mod.quiz);
  }
  if (mod.checkpointQuiz) {
    payload.checkpointQuiz = stripUndefinedDeep(mod.checkpointQuiz);
  }
  if (typeof mod.disableCheckpoint === 'boolean') {
    payload.disableCheckpoint = mod.disableCheckpoint;
  }
  if (mod.lab) {
    payload.lab = stripUndefinedDeep(mod.lab);
  }
  if (mod.flashcards) {
    payload.flashcards = stripUndefinedDeep(mod.flashcards);
  }

  const clean = stripUndefinedDeep(payload);
  const check = checkMarkdownDocSize(clean, `Module: ${mod.title}`);
  return { payload: clean, check };
}

export function sanitizeCourseClassPayload(cls: CourseClass): Record<string, unknown> {
  const safeId = sanitizeFirestoreId(cls.id, 'class');
  const safeStatus: CourseClass['status'] = VALID_CLASS_STATUSES.has(cls.status)
    ? cls.status
    : 'active';

  const announcements: ClassAnnouncement[] = Array.isArray(cls.announcements)
    ? cls.announcements.slice(0, 100).map((ann, idx) =>
        stripUndefinedDeep({
          id: sanitizeFirestoreId(ann.id, `ann-${idx}`),
          title: clampString(ann.title, 200, 'Announcement'),
          message: clampString(ann.message, 2000),
          category: ann.category || 'general',
          ...(typeof ann.pinned === 'boolean' ? { pinned: ann.pinned } : {}),
          authorName: clampString(ann.authorName, 120, 'Instructor'),
          createdAt: clampString(ann.createdAt, 64, new Date().toISOString().split('T')[0])
        })
      )
    : [];

  const payload: Record<string, unknown> = {
    id: safeId,
    name: clampString(cls.name, 200, 'Untitled Class'),
    sectionCode: clampString(cls.sectionCode, 64, 'SEC-101'),
    courseId: sanitizeFirestoreId(cls.courseId, 'course'),
    courseCode: clampString(cls.courseCode, 64, 'COURSE'),
    courseTitle: clampString(cls.courseTitle, 200, 'Course'),
    instructorId: sanitizeFirestoreId(cls.instructorId, 'instructor'),
    instructorName: clampString(cls.instructorName, 120, 'Instructor'),
    instructorEmail: clampString(cls.instructorEmail, 254, 'instructor@netplus.academy'),
    scheduleLabel: clampString(cls.scheduleLabel, 200),
    startDate: clampString(cls.startDate, 32),
    endDate: clampString(cls.endDate, 32),
    expiresAt: clampString(cls.expiresAt || cls.endDate, 32),
    maxSeats: clampInt(cls.maxSeats, 1, 10_000, 30),
    enrolledStudentIds: Array.isArray(cls.enrolledStudentIds)
      ? Array.from(new Set(cls.enrolledStudentIds.map(id => clampString(id, 128)).filter(Boolean))).slice(0, 200)
      : [],
    invitedEmails: Array.isArray(cls.invitedEmails)
      ? Array.from(new Set(cls.invitedEmails.map(e => clampString(e, 254).toLowerCase()).filter(Boolean))).slice(0, 200)
      : [],
    status: safeStatus,
    clientCreatedAt: clampString(cls.createdAt || new Date().toISOString().split('T')[0], 64)
  };

  if (cls.joinCode) payload.joinCode = clampString(cls.joinCode, 64);
  if (typeof cls.enrollmentOpen === 'boolean') payload.enrollmentOpen = cls.enrollmentOpen;
  if (cls.meetingUrl) payload.meetingUrl = clampString(cls.meetingUrl, 1000);
  if (cls.deliveryType === 'Instructor-led' || cls.deliveryType === 'Self-paced') {
    payload.deliveryType = cls.deliveryType;
  }
  if (cls.language) payload.language = clampString(cls.language, 64);
  if (typeof cls.pinned === 'boolean') payload.pinned = cls.pinned;
  if (cls.instructorAvatar && cls.instructorAvatar.trim().length <= 1200) {
    payload.instructorAvatar = cls.instructorAvatar.trim();
  }
  if (announcements.length > 0) payload.announcements = announcements;
  if (cls.attendanceRecords && typeof cls.attendanceRecords === 'object') {
    payload.attendanceRecords = stripUndefinedDeep(cls.attendanceRecords);
  }
  if (cls.notes) payload.notes = clampString(cls.notes, 2000);

  return stripUndefinedDeep(payload);
}

export function sanitizeStudentProgressPayload(
  record: StudentProgressRecord,
  completedModuleIds: string[]
): Record<string, unknown> {
  const safeStudentUid = sanitizeFirestoreId(record.studentId, 'student');
  const safeCourseId = sanitizeFirestoreId(record.courseId, 'course');
  const safeId = buildProgressDocId(safeStudentUid, safeCourseId);
  const safeStatus: StudentProgressRecord['status'] = VALID_PROGRESS_STATUSES.has(record.status)
    ? record.status
    : 'active';

  const safeCompletedIds = Array.from(
    new Set(completedModuleIds.map(id => clampString(id, 128)).filter(Boolean))
  ).slice(0, 200);

  const payload: Record<string, unknown> = {
    id: safeId,
    studentUid: safeStudentUid,
    studentName: clampString(record.studentName, 120, 'Student'),
    studentEmail: clampString(record.studentEmail, 254, 'student@netplus.academy'),
    courseId: safeCourseId,
    courseCode: clampString(record.courseCode, 64, 'COURSE'),
    courseTitle: clampString(record.courseTitle, 200, 'Course'),
    progressPercent: clampInt(record.progressPercent, 0, 100, 0),
    completedModuleIds: safeCompletedIds,
    completedModulesCount: clampInt(record.completedModulesCount, 0, 500, 0),
    totalModulesCount: clampInt(record.totalModulesCount, 0, 500, 0),
    quizAverage: clampInt(record.quizAverage, 0, 100, 0),
    lastActive: clampString(record.lastActive, 64, 'Just now'),
    status: safeStatus,
    timeSpentHours: clampNumber(record.timeSpentHours, 0, 10_000, 0)
  };

  if (record.avatar && record.avatar.trim().length <= 1200) {
    payload.avatar = record.avatar.trim();
  }
  if (record.startDate) payload.startDate = clampString(record.startDate, 32);
  if (record.endDate) payload.endDate = clampString(record.endDate, 32);
  if (record.expiresAt) payload.expiresAt = clampString(record.expiresAt, 32);

  return stripUndefinedDeep(payload);
}

export function formatRelativeSyncTime(isoOrMs: string | number | null): string {
  if (!isoOrMs) return '';
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  return `${diffHr}h ago`;
}
