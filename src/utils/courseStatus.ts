import { CoursePublicationStatus } from '../types';

export interface CourseStatusLike {
  status?: string | null;
  isPublished?: boolean | null;
}

export interface CourseContentLike {
  structureType?: 'modules' | 'single_lesson' | 'direct_link' | string | null;
  modules?: Array<{
    status?: string | null;
    lessons?: Array<any> | null;
    lessonCount?: number | null;
  }> | null;
  singleLessonVideoData?: string | null;
  directLinkUrl?: string | null;
}

/**
 * Resolve o estado canónico do curso entre 'draft' | 'upcoming' | 'published'.
 * Mantém compatibilidade total com cursos legados que só possuíam `isPublished: boolean`.
 */
export function resolveCourseStatus(course?: CourseStatusLike | null): CoursePublicationStatus {
  if (!course) return 'draft';
  if (course.status === 'upcoming') return 'upcoming';
  if (course.status === 'published') return 'published';
  if (course.status === 'draft') return 'draft';
  return course.isPublished ? 'published' : 'draft';
}

export function isCourseUpcoming(course?: CourseStatusLike | null): boolean {
  return resolveCourseStatus(course) === 'upcoming';
}

export function isCourseDraft(course?: CourseStatusLike | null): boolean {
  return resolveCourseStatus(course) === 'draft';
}

export function isCoursePublishedForSale(course?: CourseStatusLike | null): boolean {
  return resolveCourseStatus(course) === 'published';
}

/**
 * Verdadeiro quando o curso deve aparecer na vitrine pública e no catálogo
 * (inclui 'published' e 'upcoming').
 */
export function isCourseVisibleInShowcase(course?: CourseStatusLike | null): boolean {
  const status = resolveCourseStatus(course);
  return status === 'published' || status === 'upcoming';
}

/**
 * Calcula quantas aulas visíveis o curso já possui publicadas/ativas.
 * Usado para detectar o gatilho de lançamento automático (0 -> >=1).
 */
export function countVisibleCourseLessons(course?: CourseContentLike | null): number {
  if (!course) return 0;

  if (course.structureType === 'single_lesson') {
    return course.singleLessonVideoData && String(course.singleLessonVideoData).trim().length > 0 ? 1 : 0;
  }

  if (course.structureType === 'direct_link') {
    return course.directLinkUrl && String(course.directLinkUrl).trim().length > 0 ? 1 : 0;
  }

  const mods = Array.isArray(course.modules) ? course.modules : [];
  return mods.reduce((sum, mod) => {
    if (!mod || mod.status === 'draft') return sum;
    const lessonCount = Array.isArray(mod.lessons)
      ? mod.lessons.length
      : Number(mod.lessonCount) || 0;
    return sum + lessonCount;
  }, 0);
}

export function courseHasVisibleLesson(course?: CourseContentLike | null): boolean {
  return countVisibleCourseLessons(course) > 0;
}

export const COURSE_STATUS_META: Record<
  CoursePublicationStatus,
  {
    label: string;
    shortLabel: string;
    badgeLabel: string;
    description: string;
  }
> = {
  draft: {
    label: 'Rascunho (Pendente)',
    shortLabel: 'Rascunho',
    badgeLabel: 'RASCUNHO',
    description: 'Oculto da vitrine pública e dos alunos.',
  },
  upcoming: {
    label: 'Próximo Lançamento (Brevemente)',
    shortLabel: 'Brevemente',
    badgeLabel: 'BREVEMENTE',
    description: 'Visível na vitrine com preço previsto e botão "Avise-me", sem botão de compra até sair a 1.ª aula.',
  },
  published: {
    label: 'Publicado (Disponível)',
    shortLabel: 'Publicado',
    badgeLabel: 'PUBLICADO',
    description: 'Visível na vitrine e aberto para compra ou matrícula imediata.',
  },
};
