import type { PortalLang, UserRole } from '../types/portal.ts';

export const ROLE_LABELS: Record<UserRole, { en: string; bn: string }> = {
  admin: { en: 'Management / Admin', bn: 'ম্যানেজমেন্ট / অ্যাডমিন' },
  rolling_operator: { en: 'Rolling Mills Operator', bn: 'রোলিং মিল অপারেটর' },
  steel_operator: { en: 'Steel Mills Operator', bn: 'স্টিল মিল (ফার্নেস) অপারেটর' },
  viewer: { en: 'Viewer (Read-Only)', bn: 'ভিউয়ার (শুধু দেখার অনুমতি)' },
};

export const SHIFT_LABELS: Record<string, { en: string; bn: string }> = {
  'Day Shift': { en: 'Day Shift', bn: 'দিনের শিফট' },
  'Night Shift': { en: 'Night Shift', bn: 'রাতের শিফট' },
  'Shift A': { en: 'Shift A', bn: 'শিফট এ' },
  'Shift B': { en: 'Shift B', bn: 'শিফট বি' },
  'Shift C': { en: 'Shift C', bn: 'শিফট সি' },
};

export function getShiftLabel(shiftName: string, lang: PortalLang): string {
  const entry = SHIFT_LABELS[shiftName];
  if (entry) return entry[lang];
  return shiftName || 'Day Shift';
}

export function t(lang: PortalLang, en: string, bn: string): string {
  return lang === 'bn' ? bn : en;
}
