import { useState } from 'react';
import { motion } from 'framer-motion';
import { X, Copy, Check, Link2, Calendar, Clock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  LANGUAGE_CATALOG,
  SELECTABLE_LANGUAGES,
  type SupportedLanguage,
} from '../lib/languages';
import { getDefaultISTParts, istDateTimeToIso } from '../lib/format';
import type { SessionSummary, StudentDirectoryEntry } from '../lib/types';

interface ScheduleSessionModalProps {
  students: StudentDirectoryEntry[];
  onClose: () => void;
  onCreated: (session: SessionSummary, inviteUrl: string) => void;
}

export function ScheduleSessionModal({
  students,
  onClose,
  onCreated,
}: ScheduleSessionModalProps) {
  const { apiFetch } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [studentId, setStudentId] = useState<string>('');
  const [studentEmail, setStudentEmail] = useState('');
  const initialIst = getDefaultISTParts(30);
  const [dateValue, setDateValue] = useState(initialIst.dateValue);
  const [timeValue, setTimeValue] = useState(initialIst.timeValue);
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [language, setLanguage] = useState<SupportedLanguage>('javascript');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    session: SessionSummary;
    inviteUrl: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 3) {
      setError('Enter a session title of at least 3 characters.');
      return;
    }
    const scheduledIso = istDateTimeToIso(dateValue, timeValue);
    if (!scheduledIso) {
      setError('Choose a valid date and starting time.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        session: SessionSummary;
        inviteUrl: string;
      }>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          studentId: studentId ? Number(studentId) : null,
          studentEmail: !studentId && studentEmail.trim() ? studentEmail.trim() : '',
          scheduledAt: scheduledIso,
          durationMinutes,
          language,
        }),
      });
      setCreatedResult(res);
      onCreated(res.session, res.inviteUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not schedule session.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!createdResult) return;
    await navigator.clipboard.writeText(createdResult.inviteUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17181D]/55 backdrop-blur-[3px] px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-modal-title"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white rounded-2xl border border-[#17181D]/15 shadow-[0_24px_60px_rgba(23,24,29,0.22)] overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-6 py-4 border-b border-[#17181D]/10 flex items-center justify-between bg-[#FAFAF7] shrink-0">
          <h2
            id="schedule-modal-title"
            className="font-display text-xl font-bold text-[#17181D]"
          >
            {createdResult ? 'Invitation Link Ready' : 'Schedule a Session'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#5F6372] hover:text-[#17181D] rounded-lg cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto">
          {createdResult ? (
            <div className="p-6 space-y-4">
              <p className="text-sm text-[#4F5362] leading-relaxed">
                <span className="font-semibold text-[#17181D]">
                  {createdResult.session.title}
                </span>{' '}
                is scheduled.
                {createdResult.session.student
                  ? ` ${createdResult.session.student.name} can already see it on their dashboard.`
                  : ' Share this private link with your student.'}{' '}
                They can join once you start the meeting.
              </p>
              <div className="p-3 bg-[#F2F0E8] border border-[#17181D]/12 rounded-xl flex items-center gap-2">
                <Link2 className="h-4 w-4 text-[#3765F5] shrink-0" />
                <input
                  type="text"
                  readOnly
                  value={createdResult.inviteUrl}
                  className="flex-1 text-xs font-mono bg-transparent text-[#17181D] focus:outline-none truncate"
                />
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={handleCopy}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shrink-0 cursor-pointer transition-colors ${
                    copied
                      ? 'bg-[#B9E84B] text-[#17181D]'
                      : 'bg-[#FF7139] text-white hover:bg-[#E2541C]'
                  }`}
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy link'}
                </motion.button>
              </div>
              <p className="text-xs text-[#5F6372]">
                This private link is protected and cleared automatically after the meeting ends.
              </p>
              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                  Session title
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Two Pointers & Sliding Window Practice"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                  Session goal <span className="font-normal text-[#5F6372]">(optional, cleared after the meeting ends)</span>
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What you plan to work through together..."
                  className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12 transition resize-none"
                />
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                      Student
                    </label>
                    <select
                      value={studentId}
                      onChange={(e) => {
                        setStudentId(e.target.value);
                        if (e.target.value) setStudentEmail('');
                      }}
                      className="w-full px-3 py-2.5 text-sm border border-[#17181D]/15 rounded-xl bg-white focus:outline-none focus:border-[#3765F5]"
                    >
                      <option value="">Share open invite link instead</option>
                      {students.map((st) => (
                        <option key={st.id} value={String(st.id)}>
                          {st.name} ({st.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  {!studentId && (
                    <div>
                      <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                        Or student email
                      </label>
                      <input
                        type="email"
                        value={studentEmail}
                        onChange={(e) => setStudentEmail(e.target.value)}
                        placeholder="student@example.com"
                        className="w-full px-3.5 py-2.5 text-sm border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
                      />
                    </div>
                  )}
                </div>
                {!studentId && !studentEmail.trim() && (
                  <p className="text-[11px] text-[#8A5A00] bg-[#FFF4CC] border border-[#FFD447] rounded-lg px-3 py-2">
                    This meeting will not appear on a student&apos;s dashboard
                    until you assign them or they open the invitation link.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#17181D] mb-1.5 inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-[#3765F5]" />
                    Date (IST)
                  </label>
                  <input
                    type="date"
                    required
                    value={dateValue}
                    onChange={(e) => setDateValue(e.target.value)}
                    className="w-full px-3 py-2.5 text-xs border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#17181D] mb-1.5 inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-[#FF7139]" />
                    Start time (IST)
                  </label>
                  <input
                    type="time"
                    required
                    value={timeValue}
                    onChange={(e) => setTimeValue(e.target.value)}
                    className="w-full px-3 py-2.5 text-xs border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                    Duration
                  </label>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-[#F2F0E8] rounded-xl h-[38px]">
                    {[30, 45, 60, 90].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setDurationMinutes(mins)}
                        className={`text-[11px] font-semibold rounded-lg tabular-nums transition cursor-pointer ${
                          durationMinutes === mins
                            ? 'bg-[#17181D] text-[#FFD447]'
                            : 'text-[#5F6372] hover:text-[#17181D]'
                        }`}
                      >
                        {mins}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#17181D] mb-2">
                  Starting language
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SELECTABLE_LANGUAGES.map((lang) => {
                    const meta = LANGUAGE_CATALOG[lang];
                    const selected = language === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setLanguage(lang)}
                        className={`flex flex-col items-start p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          selected
                            ? 'border-[#17181D] bg-[#17181D] text-white'
                            : 'border-[#17181D]/12 bg-[#FAFAF7] text-[#17181D] hover:border-[#17181D]/35'
                        }`}
                      >
                        <span className="text-xs font-bold leading-tight">
                          {meta.label}
                        </span>
                        <span
                          className={`text-[10px] font-mono mt-0.5 ${
                            selected ? 'text-[#B9E84B]' : 'text-[#5F6372]'
                          }`}
                        >
                          {meta.defaultFilename}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && (
                <p className="text-xs text-[#B42321] bg-[#FFF1F0] border border-[#DC3D3A]/25 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-[#5F6372] hover:text-[#17181D] cursor-pointer"
                >
                  Cancel
                </button>
                <motion.button
                  whileTap={{ scale: 0.98 }}
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 text-sm font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Scheduling...' : 'Schedule Session'}
                </motion.button>
              </div>
            </form>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
