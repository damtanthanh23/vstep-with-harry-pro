import React from 'react';
import { FileText, Headphones, PenTool, Mic, ArrowRight } from 'lucide-react';
import { ExamSection } from '../types/exam';

interface SectionTransitionViewProps {
  section: ExamSection;
  selectedParts?: string[];
  sectionQuestionsCount?: number;
  onProceed: () => void;
}

const LISTENING_PART_INFO: Record<string, { label: string; count: number; mins: number }> = {
  L1: { label: 'Part 1: 8 Short Announcements (Q1–8)', count: 8, mins: 10 },
  L2: { label: 'Part 2: 3 Conversations (Q9–20)', count: 12, mins: 14 },
  L3: { label: 'Part 3: 3 Talks/Lectures (Q21–35)', count: 15, mins: 16 },
};

const READING_PART_INFO: Record<string, { label: string; count: number; mins: number }> = {
  R1: { label: 'Passage 1 (Q1–10)', count: 10, mins: 15 },
  R2: { label: 'Passage 2 (Q11–20)', count: 10, mins: 15 },
  R3: { label: 'Passage 3 (Q21–30)', count: 10, mins: 15 },
  R4: { label: 'Passage 4 (Q31–40)', count: 10, mins: 15 },
};

const WRITING_PART_INFO: Record<string, { label: string; mins: number }> = {
  W1: { label: 'Task 1: Letter / Email Writing (≥ 120 words, weight 1/3)', mins: 20 },
  W2: { label: 'Task 2: Essay Writing (≥ 250 words, weight 2/3)', mins: 40 },
};

const SPEAKING_PART_INFO: Record<string, { label: string; mins: number }> = {
  S1: { label: "Part 1: Social Interaction (3')", mins: 3 },
  S2: { label: "Part 2: Solution Discussion (4')", mins: 4 },
  S3: { label: "Part 3: Topic Development & Mind-map (5')", mins: 5 },
};

export const SectionTransitionView: React.FC<SectionTransitionViewProps> = ({
  section,
  selectedParts,
  sectionQuestionsCount,
  onProceed,
}) => {
  const isListening = section === 'LISTENING';
  const isWriting = section === 'WRITING';
  const isSpeaking = section === 'SPEAKING';

  const getSectionTitle = () => {
    if (isListening) {
      const lParts = (selectedParts || ['L1', 'L2', 'L3']).filter((p) => p in LISTENING_PART_INFO);
      const active = lParts.length > 0 ? lParts : ['L1', 'L2', 'L3'];
      const qCount =
        typeof sectionQuestionsCount === 'number' && sectionQuestionsCount > 0
          ? sectionQuestionsCount
          : active.reduce((acc, k) => acc + LISTENING_PART_INFO[k].count, 0);
      const mins = active.reduce((acc, k) => acc + LISTENING_PART_INFO[k].mins, 0);
      return `SKILL 1: LISTENING (${active.length} ${active.length === 1 ? 'PART' : 'PARTS'} · ${qCount} QUESTIONS · ~${mins} MINUTES)`;
    }
    if (isWriting) {
      const wParts = (selectedParts || ['W1', 'W2']).filter((p) => p in WRITING_PART_INFO);
      const active = wParts.length > 0 ? wParts : ['W1', 'W2'];
      const mins = active.reduce((acc, k) => acc + WRITING_PART_INFO[k].mins, 0);
      return `SKILL 3: WRITING (${active.length} ${active.length === 1 ? 'TASK' : 'TASKS'} · ${mins} MINUTES)`;
    }
    if (isSpeaking) {
      const sParts = (selectedParts || ['S1', 'S2', 'S3']).filter((p) => p in SPEAKING_PART_INFO);
      const active = sParts.length > 0 ? sParts : ['S1', 'S2', 'S3'];
      const mins = active.reduce((acc, k) => acc + SPEAKING_PART_INFO[k].mins, 0);
      return `SKILL 4: SPEAKING (${active.length} ${active.length === 1 ? 'PART' : 'PARTS'} · ${mins} MINUTES)`;
    }
    const rParts = (selectedParts || ['R1', 'R2', 'R3', 'R4']).filter((p) => p in READING_PART_INFO);
    const active = rParts.length > 0 ? rParts : ['R1', 'R2', 'R3', 'R4'];
    const qCount =
      typeof sectionQuestionsCount === 'number' && sectionQuestionsCount > 0
        ? sectionQuestionsCount
        : active.reduce((acc, k) => acc + READING_PART_INFO[k].count, 0);
    const mins = active.reduce((acc, k) => acc + READING_PART_INFO[k].mins, 0);
    return `SKILL 2: READING (${active.length} ${active.length === 1 ? 'PASSAGE' : 'PASSAGES'} · ${qCount} QUESTIONS · ${mins} MINUTES)`;
  };

  const getSectionSubtitle = () => {
    if (isListening) {
      const lParts = (selectedParts || ['L1', 'L2', 'L3']).filter((p) => p in LISTENING_PART_INFO);
      const active = lParts.length > 0 ? lParts : ['L1', 'L2', 'L3'];
      return active.map((k) => LISTENING_PART_INFO[k].label).join(' · ');
    }
    if (isWriting) {
      const wParts = (selectedParts || ['W1', 'W2']).filter((p) => p in WRITING_PART_INFO);
      const active = wParts.length > 0 ? wParts : ['W1', 'W2'];
      return active.map((k) => WRITING_PART_INFO[k].label).join(' · ');
    }
    if (isSpeaking) {
      const sParts = (selectedParts || ['S1', 'S2', 'S3']).filter((p) => p in SPEAKING_PART_INFO);
      const active = sParts.length > 0 ? sParts : ['S1', 'S2', 'S3'];
      return active.map((k) => SPEAKING_PART_INFO[k].label).join(' · ');
    }
    const rParts = (selectedParts || ['R1', 'R2', 'R3', 'R4']).filter((p) => p in READING_PART_INFO);
    const active = rParts.length > 0 ? rParts : ['R1', 'R2', 'R3', 'R4'];
    return `${active.map((k) => READING_PART_INFO[k].label).join(' · ')} · 10 Multiple-Choice Questions (A, B, C, D) per Passage`;
  };

  const getButtonText = () => {
    if (isListening) return 'Bắt đầu phần thi Nghe (Listening)';
    if (isWriting) return 'Bắt đầu phần thi Viết (Writing)';
    if (isSpeaking) return 'Bắt đầu phần thi Nói (Speaking)';
    return 'Bắt đầu phần thi Đọc (Reading)';
  };

  const outerRingClass = isListening
    ? 'bg-[#DDF4FF] ring-[#1CB0F6]/25'
    : isWriting
    ? 'bg-[#F3E5FF] ring-[#CE82FF]/25'
    : isSpeaking
    ? 'bg-[#FFDFE0] ring-[#FF4B4B]/25'
    : 'bg-[#D7FFB8] ring-[#58CC02]/25';

  const innerCircleClass = isListening
    ? 'bg-[#1CB0F6] border-2 border-[#1899D6] border-b-6 border-b-[#0E74A5]'
    : isWriting
    ? 'bg-[#CE82FF] border-2 border-[#A560E8] border-b-6 border-b-[#8438C8]'
    : isSpeaking
    ? 'bg-[#FF4B4B] border-2 border-[#EA2B2B] border-b-6 border-b-[#C91D1D]'
    : 'bg-[#58CC02] border-2 border-[#46A302] border-b-6 border-b-[#2B6600]';

  const btnClass = isListening
    ? 'btn-duo-blue'
    : isWriting
    ? 'btn-duo-purple'
    : isSpeaking
    ? 'btn-duo-red'
    : 'btn-duo-green';

  return (
    <div className="flex min-h-[calc(100vh-140px)] flex-col items-center justify-center bg-[#F7F9FA] dark:bg-slate-950 px-6 py-12 text-center animate-in fade-in duration-300">
      <div className="card-duo max-w-2xl w-full p-8 sm:p-10 bg-white dark:bg-slate-900 flex flex-col items-center">
        <div
          className={`mb-6 flex h-36 w-36 items-center justify-center rounded-full ring-12 shadow-xs ${outerRingClass}`}
        >
          <div
            className={`flex h-24 w-24 items-center justify-center rounded-3xl text-white shadow-md ${innerCircleClass}`}
          >
            {isListening ? (
              <Headphones className="h-12 w-12 stroke-[2.2]" />
            ) : isWriting ? (
              <PenTool className="h-12 w-12 stroke-[2.2]" />
            ) : isSpeaking ? (
              <Mic className="h-12 w-12 stroke-[2.2]" />
            ) : (
              <FileText className="h-12 w-12 stroke-[2.2]" />
            )}
          </div>
        </div>

        <span className="mb-3 inline-flex items-center rounded-xl bg-[#D7FFB8] dark:bg-lime-900/50 border-2 border-[#58CC02] border-b-3 border-b-[#46A302] px-3.5 py-1 text-xs font-black uppercase tracking-wider text-[#2B6600] dark:text-lime-300">
          VSTEP B1 - B2 - C1 Computer-Based Test
        </span>

        <h2 className="mb-3 text-2xl sm:text-3xl font-black tracking-tight text-[#3C3C3C] dark:text-white">
          {getSectionTitle()}
        </h2>

        <p className="mb-3 max-w-xl text-sm sm:text-base font-bold text-[#4B4B4B] dark:text-slate-300">
          {getSectionSubtitle()}
        </p>

        <p className="mb-8 text-xs sm:text-sm font-bold text-[#777777] dark:text-slate-400">
          Nhấn nút 3D bên dưới hoặc mũi tên{' '}
          <span className="font-black text-[#3C3C3C] dark:text-white">Tiếp theo (&rarr;)</span> ở góc dưới bên phải để bắt đầu làm bài.
        </p>

        <button
          type="button"
          onClick={onProceed}
          className={`${btnClass} inline-flex items-center gap-2.5 rounded-2xl px-8 py-4 text-sm sm:text-base font-black cursor-pointer`}
         aria-label="Tiếp tục">
          <span>{getButtonText()}</span>
          <ArrowRight className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
};
