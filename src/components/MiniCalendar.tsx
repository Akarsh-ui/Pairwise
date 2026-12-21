import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { isSameDay } from '../lib/format';
import type { SessionSummary } from '../lib/types';

interface MiniCalendarProps {
  sessions: SessionSummary[];
  selectedDate: Date | null;
  onSelectDate: (date: Date | null) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export function MiniCalendar({
  sessions,
  selectedDate,
  onSelectDate,
}: MiniCalendarProps) {
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const days = useMemo(() => {
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<Date | null> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
    return cells;
  }, [year, month]);

  const monthLabel = cursor.toLocaleDateString([], {
    month: 'long',
    year: 'numeric',
  });
  const today = new Date();

  return (
    <div className="bg-white border border-[#17181D]/12 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <span className="font-display text-sm font-bold text-[#17181D]">
          {monthLabel}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            aria-label="Previous month"
            className="p-1 text-[#5F6372] hover:text-[#17181D] rounded-lg hover:bg-[#F2F0E8] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            aria-label="Next month"
            className="p-1 text-[#5F6372] hover:text-[#17181D] rounded-lg hover:bg-[#F2F0E8] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-[#7A7E8C] mb-1.5">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map((date, idx) => {
          if (!date) return <span key={`empty-${idx}`} />;
          const matches = sessions.filter((s) =>
            isSameDay(new Date(s.scheduledAt), date),
          );
          const hasLive = matches.some((m) => m.status === 'live');
          const hasUpcoming = matches.some((m) => m.status !== 'ended');
          const isSelected = selectedDate ? isSameDay(selectedDate, date) : false;
          const isToday = isSameDay(today, date);

          return (
            <button
              key={date.toISOString()}
              type="button"
              onClick={() => onSelectDate(isSelected ? null : date)}
              className={`h-8 w-full rounded-lg text-xs tabular-nums flex flex-col items-center justify-center relative transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#17181D] text-[#FFD447] font-bold'
                  : isToday
                    ? 'bg-[#FFD447]/65 text-[#17181D] font-bold'
                    : 'text-[#17181D] hover:bg-[#F2F0E8]'
              }`}
            >
              <span>{date.getDate()}</span>
              {matches.length > 0 && !isSelected && (
                <span
                  className={`absolute bottom-0.5 h-1.5 w-1.5 rounded-full ${
                    hasLive
                      ? 'bg-[#FF7139]'
                      : hasUpcoming
                        ? 'bg-[#3765F5]'
                        : 'bg-[#8E92A0]'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      {selectedDate && (
        <button
          type="button"
          onClick={() => onSelectDate(null)}
          className="mt-3 w-full py-1.5 text-xs font-semibold text-[#17181D] bg-[#C7B8FF]/55 rounded-lg hover:bg-[#C7B8FF]/80 transition-colors cursor-pointer"
        >
          Clear date filter
        </button>
      )}
    </div>
  );
}
