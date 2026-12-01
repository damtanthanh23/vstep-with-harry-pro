import React, { useState } from 'react';
import {
  Home,
  BookOpen,
  Headphones,
  FileText,
  Trophy,
  BookmarkCheck,
  RotateCcw,
  PenTool,
  LayoutGrid,
  Users,
  X,
} from 'lucide-react';
import { NavTabType } from './Sidebar';
import { useAuth } from '../../context/AuthContext';

interface MobileBottomNavProps {
  activeTab: NavTabType;
  onSelectTab: (tab: NavTabType) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
}) => {
  const { canManageExams } = useAuth();
  const [isMoreOpen, setIsMoreOpen] = useState(false);

  const primaryItems = [
    { id: 'home' as NavTabType, label: 'Trang chủ', icon: Home, color: 'text-[#58CC02]' },
    { id: 'tests' as NavTabType, label: 'Kho đề', icon: BookOpen, color: 'text-[#58CC02]' },
    { id: 'vocab' as NavTabType, label: 'Từ vựng', icon: BookmarkCheck, color: 'text-[#CE82FF]' },
    { id: 'leaderboard' as NavTabType, label: 'Xếp hạng', icon: Trophy, color: 'text-[#FFC800]' },
  ];

  const moreItems: Array<{
    id: NavTabType;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
    bg: string;
  }> = [
    {
      id: 'listening',
      label: 'Luyện nghe',
      desc: '3 Part · 35 câu Listening',
      icon: Headphones,
      color: 'text-[#1CB0F6]',
      bg: 'bg-[#DDF4FF] dark:bg-sky-950/60',
    },
    {
      id: 'reading',
      label: 'Luyện đọc',
      desc: '4 Passages · 40 câu Reading',
      icon: FileText,
      color: 'text-[#FF9600]',
      bg: 'bg-[#FFF0D6] dark:bg-amber-950/60',
    },
    {
      id: 'writing_speaking',
      label: 'Viết & Nói',
      desc: 'Task 1–2 & Speaking Part 1–3',
      icon: PenTool,
      color: 'text-[#CE82FF]',
      bg: 'bg-[#F3E5FF] dark:bg-purple-950/60',
    },
    {
      id: 'mistakes',
      label: 'Câu hay sai',
      desc: 'Sổ tay ôn lỗi & Mini-Quiz',
      icon: RotateCcw,
      color: 'text-[#FF4B4B]',
      bg: 'bg-[#FFDFE0] dark:bg-rose-950/60',
    },
    ...(canManageExams
      ? [
          {
            id: 'students' as NavTabType,
            label: 'Quản lý học viên',
            desc: 'Theo dõi điểm & bài nộp',
            icon: Users,
            color: 'text-[#1CB0F6]',
            bg: 'bg-[#DDF4FF] dark:bg-sky-950/60',
          },
        ]
      : []),
  ];

  const isSecondaryActive = moreItems.some((m) => m.id === activeTab);

  return (
    <>
      {/* Secondary "Thêm" Bottom Sheet Menu */}
      {isMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end"
          onClick={() => setIsMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl bg-white dark:bg-slate-900 border-t-2 border-slate-200 dark:border-slate-700 p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] space-y-3 shadow-2xl animate-in slide-in-from-bottom duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-sm font-black text-slate-900 dark:text-white">
                Luyện kỹ năng &amp; Tiện ích khác
              </span>
              <button
                type="button"
                onClick={() => setIsMoreOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Đóng menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {moreItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setIsMoreOpen(false);
                    }}
                    className={`flex items-center gap-2.5 p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                      isActive
                        ? 'border-[#58CC02] bg-[#D7FFB8]/40 dark:bg-emerald-950/50'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 hover:border-slate-300'
                    }`}
                  >
                    <div className={`h-9 w-9 rounded-xl ${item.bg} flex items-center justify-center shrink-0`}>
                      <Icon className={`h-4 w-4 ${item.color}`} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {item.label}
                      </div>
                      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">
                        {item.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Clean 5-Slot Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t-2 border-slate-200 dark:border-slate-800 px-2 py-1.5 safe-area-pb shadow-lg"
      >
        <div className="grid grid-cols-5 items-center max-w-lg mx-auto">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setIsMoreOpen(false);
                  onSelectTab(item.id);
                }}
                className={`flex flex-col items-center justify-center py-1 px-1 rounded-2xl transition-all cursor-pointer ${
                  isActive
                    ? 'text-[#3C8C02] dark:text-[#58CC02] font-black'
                    : 'text-slate-500 dark:text-slate-400 font-bold hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <div
                  className={`relative p-1.5 rounded-xl transition-all ${
                    isActive
                      ? 'bg-[#D7FFB8]/80 dark:bg-emerald-950/80 border-2 border-[#58CC02] border-b-3 border-b-[#46A302] -translate-y-0.5'
                      : ''
                  }`}
                >
                  <Icon className={`h-5 w-5 ${isActive ? 'text-[#58CC02]' : item.color}`} />
                </div>
                <span className="text-xs mt-0.5 tracking-tight truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}

          {/* 5th slot: Thêm (Skills & Extra Tabs) */}
          <button
            type="button"
            onClick={() => setIsMoreOpen((prev) => !prev)}
            className={`flex flex-col items-center justify-center py-1 px-1 rounded-2xl transition-all cursor-pointer ${
              isSecondaryActive || isMoreOpen
                ? 'text-[#3C8C02] dark:text-[#58CC02] font-black'
                : 'text-slate-500 dark:text-slate-400 font-bold hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <div
              className={`relative p-1.5 rounded-xl transition-all ${
                isSecondaryActive || isMoreOpen
                  ? 'bg-[#D7FFB8]/80 dark:bg-emerald-950/80 border-2 border-[#58CC02] border-b-3 border-b-[#46A302] -translate-y-0.5'
                  : ''
              }`}
            >
              <LayoutGrid
                className={`h-5 w-5 ${
                  isSecondaryActive || isMoreOpen ? 'text-[#58CC02]' : 'text-slate-500 dark:text-slate-400'
                }`}
              />
            </div>
            <span className="text-xs mt-0.5 tracking-tight truncate max-w-full">
              Thêm
            </span>
          </button>
        </div>
      </nav>
    </>
  );
};
