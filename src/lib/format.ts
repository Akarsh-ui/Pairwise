import type { SessionStatus } from './types';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export function formatTimeShort(
  iso: string,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDateOnly(
  iso: string,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(
  iso: string,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatConductedDate(
  iso: string,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Convert an HTML date (YYYY-MM-DD) + time (HH:mm) entered in Asia/Kolkata (IST, UTC+05:30)
 * into a canonical UTC ISO timestamp string so mentor & student always share the exact instant.
 */
export function istDateTimeToIso(dateValue: string, timeValue: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || !/^\d{2}:\d{2}$/.test(timeValue)) {
    return '';
  }
  const dt = new Date(`${dateValue}T${timeValue}:00+05:30`);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toISOString();
}

export function getDefaultISTParts(offsetMinutes = 30): {
  dateValue: string;
  timeValue: string;
} {
  const future = new Date(Date.now() + offsetMinutes * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(future);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const hour = map.get('hour') === '24' ? '00' : map.get('hour') ?? '10';
  return {
    dateValue: `${map.get('year')}-${map.get('month')}-${map.get('day')}`,
    timeValue: `${hour}:${map.get('minute') ?? '00'}`,
  };
}

export function formatTimeUntil(iso: string): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '';
  const diffMs = target - Date.now();
  if (diffMs <= 0) return 'Starting soon';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `In ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `In ${hrs}h ${remMins}m` : `In ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `In ${days}d`;
}

export function formatDurationTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function getStatusLabel(status: SessionStatus): string {
  switch (status) {
    case 'live':
      return 'Live';
    case 'waiting':
      return 'Waiting room';
    case 'scheduled':
      return 'Upcoming';
    case 'ended':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired';
    default:
      return status;
  }
}

export function getStatusTextClass(status: SessionStatus): string {
  switch (status) {
    case 'live':
      return 'text-[#E2541C] font-semibold';
    case 'waiting':
      return 'text-[#3765F5] font-semibold';
    case 'ended':
      return 'text-[#5F6372]';
    case 'cancelled':
      return 'text-[#7A7E8C]';
    case 'expired':
      return 'text-[#DC3D3A]';
    default:
      return 'text-[#17181D] font-medium';
  }
}

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function isSameDay(
  a: Date,
  b: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): boolean {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(a) === fmt.format(b);
}
