import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Lock,
  Code2,
  Video,
  ShieldCheck,
  Mic,
  Video as CamIcon,
} from 'lucide-react';
import { PairwiseLogo } from '../components/Logo';
import { Avatar } from '../components/Avatar';
import type { UserRole } from '../lib/types';

interface LandingPageProps {
  onNavigateAuth: (mode: 'login' | 'signup', presetRole?: UserRole) => void;
  onNavigateDashboard?: () => void;
  isAuthenticated: boolean;
}

type PreviewLang = 'javascript' | 'python' | 'cpp' | 'go';

const PREVIEW_SAMPLES: Record<PreviewLang, { file: string; label: string; lines: string[] }> = {
  javascript: {
    file: 'main.js',
    label: 'JavaScript',
    lines: [
      'function twoSum(nums, target) {',
      '  const seen = new Map();',
      '',
      '  for (let i = 0; i < nums.length; i++) {',
      '    const need = target - nums[i];',
      '    if (seen.has(need)) {',
      '      return [seen.get(need), i];',
      '    }',
      '    seen.set(nums[i], i);',
      '  }',
      '  return [];',
      '}',
    ],
  },
  python: {
    file: 'main.py',
    label: 'Python',
    lines: [
      'def two_sum(nums, target):',
      '    seen = {}',
      '',
      '    for i, value in enumerate(nums):',
      '        need = target - value',
      '        if need in seen:',
      '            return [seen[need], i]',
      '        seen[value] = i',
      '',
      '    return []',
    ],
  },
  cpp: {
    file: 'main.cpp',
    label: 'C++',
    lines: [
      '#include <unordered_map>',
      '#include <vector>',
      'using namespace std;',
      '',
      'vector<int> twoSum(vector<int>& nums, int target) {',
      '    unordered_map<int, int> seen;',
      '    for (int i = 0; i < nums.size(); i++) {',
      '        int need = target - nums[i];',
      '        if (seen.count(need)) return {seen[need], i};',
      '        seen[nums[i]] = i;',
      '    }',
      '    return {};',
      '}',
    ],
  },
  go: {
    file: 'main.go',
    label: 'Go',
    lines: [
      'package main',
      '',
      'func twoSum(nums []int, target int) []int {',
      '    seen := map[int]int{}',
      '    for i, value := range nums {',
      '        if j, ok := seen[target-value]; ok {',
      '            return []int{j, i}',
      '        }',
      '        seen[value] = i',
      '    }',
      '    return nil',
      '}',
    ],
  },
};

export function LandingPage({
  onNavigateAuth,
  onNavigateDashboard,
  isAuthenticated,
}: LandingPageProps) {
  const [previewLang, setPreviewLang] = useState<PreviewLang>('javascript');
  const activeSample = PREVIEW_SAMPLES[previewLang];

  return (
    <div id="home" className="min-h-screen bg-[#FAFAF7] text-[#17181D]">
      {/* Compact Top Navigation */}
      <header className="sticky top-0 z-30 bg-[#FAFAF7]/92 backdrop-blur-md border-b border-[#17181D]/10">
        <div className="max-w-[1260px] mx-auto px-6 md:px-10 h-16 flex items-center justify-between gap-8">
          <a href="#home" className="whitespace-nowrap shrink-0">
            <PairwiseLogo size="md" />
          </a>

          <nav
            className="hidden md:flex items-center gap-7 text-sm font-semibold text-[#5F6372]"
            aria-label="Primary"
          >
            <a
              href="#workspace"
              className="hover:text-[#17181D] transition-colors whitespace-nowrap"
            >
              Workspace
            </a>
            <a
              href="#how-it-works"
              className="hover:text-[#17181D] transition-colors whitespace-nowrap"
            >
              How it works
            </a>
            <a
              href="#privacy"
              className="hover:text-[#17181D] transition-colors whitespace-nowrap"
            >
              Privacy
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {isAuthenticated && onNavigateDashboard ? (
              <motion.button
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={onNavigateDashboard}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#FF7139] rounded-lg hover:bg-[#E2541C] transition-colors whitespace-nowrap cursor-pointer"
              >
                Open Workspace
              </motion.button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateAuth('login')}
                  className="px-3.5 py-2 text-sm font-semibold text-[#17181D] hover:text-[#3765F5] transition-colors whitespace-nowrap cursor-pointer"
                >
                  Log in
                </button>
                <motion.button
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={() => onNavigateAuth('signup')}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#FF7139] rounded-lg hover:bg-[#E2541C] transition-colors whitespace-nowrap cursor-pointer"
                >
                  Get Started
                </motion.button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="max-w-[1260px] mx-auto px-6 md:px-10 pt-14 pb-20 md:pt-20 md:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6"
          >
            <h1 className="font-display text-[clamp(2.65rem,5vw,4.35rem)] font-bold leading-[1.03] tracking-[-0.03em] text-[#17181D]">
              Mentor leads.{' '}
              <span className="text-[#3765F5]">Student joins.</span> Both build
              live.
            </h1>

            <p className="mt-6 text-[16px] md:text-[17px] leading-[1.65] text-[#4F5362] max-w-[46ch]">
              Pairwise is a focused 1-on-1 room for coding mentorship with live
              video, shared editing across 8 languages, and chat that clears
              automatically when your meeting wraps up.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <motion.button
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={() => onNavigateAuth('signup', 'mentor')}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#17181D] rounded-xl hover:bg-[#3765F5] transition-colors whitespace-nowrap cursor-pointer"
              >
                Start as Mentor
                <ArrowRight className="h-4 w-4" />
              </motion.button>
              <motion.button
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={() => onNavigateAuth('signup', 'student')}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#17181D] bg-white border border-[#17181D]/15 rounded-xl hover:border-[#FF7139] hover:text-[#E2541C] transition-colors whitespace-nowrap cursor-pointer"
              >
                Join as Student
              </motion.button>
            </div>

            <div className="mt-10 pt-6 border-t border-[#17181D]/10 grid grid-cols-3 gap-6 max-w-md text-xs text-[#5F6372]">
              <div>
                <p className="font-semibold text-[#17181D] text-sm">Mentor-controlled</p>
                <p className="mt-1 leading-relaxed">Rooms open when your mentor starts</p>
              </div>
              <div>
                <p className="font-semibold text-[#17181D] text-sm">8 languages</p>
                <p className="mt-1 leading-relaxed">Python, C++, JS, Java, Go &amp; more</p>
              </div>
              <div>
                <p className="font-semibold text-[#17181D] text-sm">Private by default</p>
                <p className="mt-1 leading-relaxed">Cleared when the meeting ends</p>
              </div>
            </div>
          </motion.div>

          {/* Interactive 4-Language Live Workspace Preview */}
          <motion.div
            id="workspace"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.52, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6 relative"
          >
            <div
              aria-hidden="true"
              className="hidden sm:block absolute -top-4 -right-4 w-24 h-24 rounded-2xl bg-[#FFD447] -z-10"
            />
            <div
              aria-hidden="true"
              className="hidden sm:block absolute -bottom-4 -left-4 w-28 h-28 rounded-full bg-[#B9E84B] -z-10"
            />

            <div className="rounded-2xl border border-[#17181D]/15 bg-white shadow-[0_20px_50px_rgba(23,24,29,0.12)] overflow-hidden">
              {/* Top chrome */}
              <div className="h-11 bg-[#17181D] px-3.5 flex items-center justify-between gap-2 text-xs text-white overflow-x-auto">
                <div className="flex items-center gap-2 shrink-0">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#B9E84B]" />
                  <span className="font-semibold text-white/90 whitespace-nowrap">
                    Live preview
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(['javascript', 'python', 'cpp', 'go'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setPreviewLang(lang)}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        previewLang === lang
                          ? 'bg-[#FF7139] text-white'
                          : 'text-white/65 hover:text-white'
                      }`}
                    >
                      {PREVIEW_SAMPLES[lang].file}
                    </button>
                  ))}
                </div>
              </div>

              {/* Editor + live tiles */}
              <div className="grid grid-cols-1 sm:grid-cols-12 bg-[#17181D]">
                <div className="sm:col-span-8 p-5 font-mono text-[12px] leading-[1.76] text-[#F4F4F0] relative overflow-x-auto min-h-[285px]">
                  {activeSample.lines.map((line, i) => (
                    <div key={`${previewLang}-${i}`} className="flex">
                      <span className="w-6 shrink-0 text-right pr-3 text-[#656A80] select-none tabular-nums">
                        {i + 1}
                      </span>
                      <span className="whitespace-pre">{line || ' '}</span>
                    </div>
                  ))}
                  <motion.div
                    animate={{ y: [0, -3, 0] }}
                    transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                    className="hidden sm:inline-flex items-center gap-1 absolute top-[28%] right-5 px-2 py-0.5 rounded bg-[#FF7139] text-white font-sans text-[10px] font-bold shadow-md"
                  >
                    Mentor
                  </motion.div>
                  <motion.div
                    animate={{ y: [0, 3, 0] }}
                    transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut' }}
                    className="hidden sm:inline-flex items-center gap-1 absolute bottom-[22%] right-9 px-2 py-0.5 rounded bg-[#3765F5] text-white font-sans text-[10px] font-bold shadow-md"
                  >
                    Student
                  </motion.div>
                </div>

                <div className="sm:col-span-4 border-t sm:border-t-0 sm:border-l border-white/10 p-3 flex sm:flex-col gap-2.5 bg-[#22242C]">
                  <div className="flex-1 rounded-xl bg-[#2D303A] p-3 flex flex-col items-center justify-center relative">
                    <Avatar name="Mentor" color="tangerine" style="geometric" size="lg" />
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-white/85">
                      <span>Mentor</span>
                      <Mic className="h-3 w-3 text-[#B9E84B]" />
                    </div>
                  </div>
                  <div className="flex-1 rounded-xl bg-[#2D303A] p-3 flex flex-col items-center justify-center relative">
                    <Avatar name="Student" color="cobalt" style="silhouette" size="lg" />
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-white/85">
                      <span>Student</span>
                      <CamIcon className="h-3 w-3 text-[#FFD447]" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Workflow Strip */}
      <section
        id="how-it-works"
        className="border-y border-[#17181D]/10 bg-white"
      >
        <div className="max-w-[1260px] mx-auto px-6 md:px-10 py-20">
          <div className="max-w-xl mb-12">
            <p className="text-xs font-semibold text-[#3765F5] mb-2">
              Simple mentoring flow
            </p>
            <h2 className="font-display text-3xl md:text-4xl font-bold tracking-[-0.02em] text-[#17181D]">
              Calm structure from invite to wrap-up.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            <StepItem
              num="01"
              accent="#3765F5"
              icon={<Lock className="h-4 w-4" />}
              title="Mentor schedules"
              copy="Pick a student, date, time, and starting language. It appears on their dashboard right away."
            />
            <StepItem
              num="02"
              accent="#FF7139"
              icon={<Video className="h-4 w-4" />}
              title="Student waits safely"
              copy="The Join Meeting button stays paused until the mentor opens the live room."
            />
            <StepItem
              num="03"
              accent="#B9E84B"
              icon={<Code2 className="h-4 w-4" />}
              title="Code together live"
              copy="Switch between Python, C, C++, JavaScript, Java, TypeScript, Go, and HTML/CSS with live cursors."
            />
            <StepItem
              num="04"
              accent="#C7B8FF"
              icon={<ShieldCheck className="h-4 w-4" />}
              title="Clean finish"
              copy="Ending the meeting disconnects the call and clears all chat messages and shared code."
            />
          </div>
        </div>
      </section>

      {/* Privacy Promise Section */}
      <section id="privacy" className="max-w-[1260px] mx-auto px-6 md:px-10 py-20">
        <div className="rounded-3xl bg-[#17181D] text-white p-8 md:p-14 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center overflow-hidden relative">
          <div
            aria-hidden="true"
            className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-[#3765F5]/25 blur-2xl pointer-events-none"
          />
          <div className="lg:col-span-7 relative">
            <p className="text-xs font-semibold text-[#FFD447] mb-3">
              Privacy by design
            </p>
            <h2 className="font-display text-3xl md:text-4xl font-bold leading-tight text-white">
              What happens in the meeting stays in the meeting.
            </h2>
            <p className="mt-4 text-sm md:text-[15px] text-white/75 leading-relaxed max-w-xl">
              Pairwise does not record calls, save chat transcripts, or keep old
              code history. When a mentor ends a meeting, everything inside the
              room is cleared automatically — leaving only the date, people, and
              duration in your history.
            </p>
          </div>
          <div className="lg:col-span-5 flex flex-wrap lg:justify-end gap-3 relative">
            <motion.button
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              onClick={() => onNavigateAuth('signup', 'mentor')}
              className="px-6 py-3 text-sm font-semibold bg-[#B9E84B] text-[#17181D] rounded-xl hover:bg-[#c6f062] transition-colors whitespace-nowrap cursor-pointer"
            >
              Create Mentor Account
            </motion.button>
            <motion.button
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              type="button"
              onClick={() => onNavigateAuth('signup', 'student')}
              className="px-6 py-3 text-sm font-semibold border border-white/25 text-white rounded-xl hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
            >
              Create Student Account
            </motion.button>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#17181D]/10 bg-[#FAFAF7]">
        <div className="max-w-[1260px] mx-auto px-6 md:px-10 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#5F6372]">
          <PairwiseLogo size="sm" />
          <div className="flex items-center gap-6">
            <a href="#workspace" className="hover:text-[#17181D] transition-colors">
              Workspace
            </a>
            <a href="#how-it-works" className="hover:text-[#17181D] transition-colors">
              How it works
            </a>
            <a href="#privacy" className="hover:text-[#17181D] transition-colors">
              Privacy
            </a>
            <button
              type="button"
              onClick={() => onNavigateAuth('login')}
              className="hover:text-[#3765F5] font-semibold transition-colors cursor-pointer"
            >
              Log in
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

function StepItem({
  num,
  accent,
  icon,
  title,
  copy,
}: {
  num: string;
  accent: string;
  icon: React.ReactNode;
  title: string;
  copy: string;
}) {
  return (
    <div className="pt-5 border-t border-[#17181D]/12 flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <span className="font-mono text-xs tabular-nums font-semibold text-[#5F6372]">
          {num}
        </span>
        <span
          className="h-8 w-8 rounded-lg inline-flex items-center justify-center"
          style={{
            backgroundColor: accent,
            color: accent === '#3765F5' || accent === '#FF7139' ? '#FFFFFF' : '#17181D',
          }}
        >
          {icon}
        </span>
      </div>
      <h3 className="font-display text-lg font-bold text-[#17181D]">{title}</h3>
      <p className="mt-2 text-sm text-[#4F5362] leading-relaxed">{copy}</p>
    </div>
  );
}
