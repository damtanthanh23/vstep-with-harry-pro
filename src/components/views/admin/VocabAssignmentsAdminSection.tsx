import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ClipboardList,
  Plus,
  Trash2,
  Users,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ChevronDown,
  ChevronUp,
  Search,
  RefreshCw,
  BookOpen,
  Eye,
  EyeOff,
  Target,
} from 'lucide-react';
import { UserProfile } from '../../../types/studentManagement';
import {
  ASSIGNMENT_MODE_LABELS,
  AssignmentDisplayStatus,
  VocabAssignment,
  VocabAssignmentMode,
  VocabAssignmentProgress,
  computeAssignmentDisplayStatus,
  createVocabAssignment,
  deleteVocabAssignment,
  fetchAllVocabAssignmentsAdmin,
  fetchAssignmentProgressList,
  formatAssignmentCountdown,
  formatAssignmentDateTime,
  setVocabAssignmentActive,
} from '../../../services/vocabAssignmentService';
import { loadPublishedVocabCatalog } from '../../../services/vocabCatalogService';
import { generateDefault15TopicDecks } from '../../../data/b1Official15TopicsData';

interface VocabAssignmentsAdminSectionProps {
  students: UserProfile[];
  currentUserUid: string;
  onShowToast: (text: string, type?: 'success' | 'error') => void;
}

interface AssignableDeckOption {
  id: string;
  title: string;
  wordCount: number;
}

const MODE_OPTIONS: VocabAssignmentMode[] = [
  'any',
  'quiz',
  'spell',
  'dictation',
  'match',
  'mixed',
  'flashcard',
  'flappy',
  'monkey',
];

function getDefaultDueDateLocalString(): string {
  const target = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  target.setHours(23, 59, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(
    target.getHours()
  )}:${pad(target.getMinutes())}`;
}

export const VocabAssignmentsAdminSection: React.FC<VocabAssignmentsAdminSectionProps> = ({
  students,
  currentUserUid,
  onShowToast,
}) => {
  const [assignments, setAssignments] = useState<VocabAssignment[]>([]);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [availableDecks, setAvailableDecks] = useState<AssignableDeckOption[]>([]);

  // Create form states
  const [isFormOpen, setIsFormOpen] = useState<boolean>(true);
  const [title, setTitle] = useState<string>('');
  const [selectedDeckIds, setSelectedDeckIds] = useState<string[]>([]);
  const [deckSearch, setDeckSearch] = useState<string>('');
  const [mode, setMode] = useState<VocabAssignmentMode>('any');
  const [minAccuracy, setMinAccuracy] = useState<number>(80);
  const [dueAtLocal, setDueAtLocal] = useState<string>(() => getDefaultDueDateLocalString());
  const [targetType, setTargetType] = useState<'all' | 'selected'>('all');
  const [selectedStudentUids, setSelectedStudentUids] = useState<string[]>([]);
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Per-assignment lazy progress tracking (ONLY reads progress of the currently opened assignment)
  const [expandedAssignmentId, setExpandedAssignmentId] = useState<string | null>(null);
  const [progressByAssignmentId, setProgressByAssignmentId] = useState<
    Record<string, VocabAssignmentProgress[]>
  >({});
  const [loadingProgressId, setLoadingProgressId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const loadDecks = useCallback(async () => {
    const map = new Map<string, AssignableDeckOption>();
    try {
      const catalog = await loadPublishedVocabCatalog();
      if (catalog && catalog.sets.length > 0) {
        catalog.sets.forEach((s) => {
          map.set(s.id, {
            id: s.id,
            title: s.title,
            wordCount: s.wordCount || s.items.length,
          });
        });
      }
    } catch {
      // Fallback below
    }
    try {
      generateDefault15TopicDecks().forEach((d) => {
        if (!map.has(d.id)) {
          map.set(d.id, {
            id: d.id,
            title: d.title || d.name || d.id,
            wordCount: d.items?.length ?? d.itemCount ?? 0,
          });
        }
      });
    } catch {
      // Ignore
    }
    setAvailableDecks(Array.from(map.values()));
  }, []);

  const loadAssignments = useCallback(async () => {
    setIsLoadingList(true);
    try {
      const list = await fetchAllVocabAssignmentsAdmin();
      setAssignments(list);
    } catch (err) {
      console.warn('[VocabAssignmentsAdmin] Failed to load assignments:', err);
      onShowToast('Không thể tải danh sách bài từ vựng đã giao.', 'error');
    } finally {
      setIsLoadingList(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    loadDecks();
    loadAssignments();
  }, [loadDecks, loadAssignments]);

  const deckTitleMap = useMemo(() => {
    const m: Record<string, string> = {};
    availableDecks.forEach((d) => {
      m[d.id] = d.title;
    });
    return m;
  }, [availableDecks]);

  // Only include non-demo real students in selector/roster
  const studentMap = useMemo(() => {
    const m = new Map<string, UserProfile>();
    students.forEach((s) => {
      if (!s.uid.startsWith('demo_')) {
        m.set(s.uid, s);
      }
    });
    return m;
  }, [students]);

  const selectableStudents = useMemo(() => {
    return Array.from(studentMap.values()).filter((s) => s.role !== 'admin');
  }, [studentMap]);

  const filteredDecks = useMemo(() => {
    const q = deckSearch.trim().toLowerCase();
    if (!q) return availableDecks;
    return availableDecks.filter(
      (d) => d.title.toLowerCase().includes(q) || d.id.toLowerCase().includes(q)
    );
  }, [availableDecks, deckSearch]);

  const filteredStudentsForForm = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return selectableStudents;
    return selectableStudents.filter((s) => {
      const hay = `${s.displayName || ''} ${s.nickname || ''} ${s.email || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [selectableStudents, studentSearch]);

  const toggleDeckSelection = (deckId: string) => {
    setSelectedDeckIds((prev) =>
      prev.includes(deckId) ? prev.filter((id) => id !== deckId) : [...prev, deckId]
    );
  };

  const toggleStudentSelection = (uid: string) => {
    setSelectedStudentUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedDueAt = new Date(dueAtLocal).getTime();
    if (!title.trim()) {
      onShowToast('Vui lòng nhập tên bài từ vựng.', 'error');
      return;
    }
    if (selectedDeckIds.length === 0) {
      onShowToast('Vui lòng chọn ít nhất 1 bộ từ vựng.', 'error');
      return;
    }
    if (!Number.isFinite(parsedDueAt) || parsedDueAt <= 0) {
      onShowToast('Vui lòng chọn hạn chót hợp lệ.', 'error');
      return;
    }
    if (targetType === 'selected' && selectedStudentUids.length === 0) {
      onShowToast('Vui lòng chọn ít nhất 1 học viên hoặc chọn "Cả lớp".', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createVocabAssignment({
        title: title.trim(),
        deckIds: selectedDeckIds,
        mode,
        minAccuracy,
        dueAt: parsedDueAt,
        assignedTo: targetType === 'all' ? 'all' : selectedStudentUids,
        createdBy: currentUserUid,
      });
      setAssignments((prev) => [created, ...prev]);
      setTitle('');
      setSelectedDeckIds([]);
      setSelectedStudentUids([]);
      setDueAtLocal(getDefaultDueDateLocalString());
      onShowToast(`Đã giao bài "${created.title}" thành công!`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Không thể tạo bài giao. Kiểm tra quyền Firestore.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const loadProgressForAssignment = useCallback(
    async (assignmentId: string) => {
      setLoadingProgressId(assignmentId);
      try {
        const list = await fetchAssignmentProgressList(assignmentId);
        setProgressByAssignmentId((prev) => ({
          ...prev,
          [assignmentId]: list,
        }));
      } catch (err) {
        console.warn('[VocabAssignmentsAdmin] Failed to load progress:', err);
        onShowToast('Không thể tải tiến độ của bài giao này.', 'error');
      } finally {
        setLoadingProgressId((prev) => (prev === assignmentId ? null : prev));
      }
    },
    [onShowToast]
  );

  const handleToggleExpand = (assignmentId: string) => {
    if (expandedAssignmentId === assignmentId) {
      setExpandedAssignmentId(null);
      return;
    }
    setExpandedAssignmentId(assignmentId);
    // Only read progress of the currently opened assignment
    void loadProgressForAssignment(assignmentId);
  };

  const handleToggleActive = async (assignment: VocabAssignment) => {
    setBusyActionId(assignment.id);
    try {
      const nextActive = !assignment.active;
      await setVocabAssignmentActive(assignment.id, nextActive);
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignment.id ? { ...a, active: nextActive } : a))
      );
      onShowToast(
        nextActive ? 'Đã kích hoạt lại bài từ vựng.' : 'Đã tạm ẩn bài từ vựng với học viên.',
        'success'
      );
    } catch {
      onShowToast('Không thể cập nhật trạng thái bài giao.', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteAssignment = async (assignment: VocabAssignment) => {
    setBusyActionId(assignment.id);
    try {
      await deleteVocabAssignment(assignment.id);
      setAssignments((prev) => prev.filter((a) => a.id !== assignment.id));
      if (expandedAssignmentId === assignment.id) {
        setExpandedAssignmentId(null);
      }
      setConfirmDeleteId(null);
      onShowToast(`Đã xóa bài "${assignment.title}".`, 'success');
    } catch {
      onShowToast('Không thể xóa bài giao này.', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const buildTrackingRows = (assignment: VocabAssignment) => {
    const progressList = progressByAssignmentId[assignment.id] || [];
    const progressByUid = new Map<string, VocabAssignmentProgress>();
    progressList.forEach((p) => progressByUid.set(p.uid, p));

    const targetUids = new Set<string>();
    if (assignment.assignedTo === 'all') {
      selectableStudents.forEach((s) => targetUids.add(s.uid));
      progressList.forEach((p) => targetUids.add(p.uid));
    } else {
      assignment.assignedTo.forEach((uid) => targetUids.add(uid));
      progressList.forEach((p) => targetUids.add(p.uid));
    }

    const now = Date.now();
    const rows = Array.from(targetUids).map((uid) => {
      const profile = studentMap.get(uid);
      const progress = progressByUid.get(uid) || null;
      const status: AssignmentDisplayStatus = computeAssignmentDisplayStatus(
        assignment,
        progress,
        now
      );
      const name =
        profile?.displayName ||
        profile?.nickname ||
        progress?.displayName ||
        profile?.email ||
        `UID: ${uid.slice(0, 10)}`;
      const email = profile?.email || '';
      return {
        uid,
        name,
        email,
        progress,
        status,
      };
    });

    const order: Record<AssignmentDisplayStatus, number> = {
      overdue: 0,
      in_progress: 1,
      not_started: 2,
      passed: 3,
    };

    return rows.sort((a, b) => {
      const diff = order[a.status] - order[b.status];
      if (diff !== 0) return diff;
      return a.name.localeCompare(b.name, 'vi');
    });
  };

  return (
    <div className="space-y-6">
      {/* Create Assignment Card */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 overflow-hidden">
        <button
          type="button"
          onClick={() => setIsFormOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center shrink-0">
              <Plus className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                Tạo bài giao từ vựng mới
              </h3>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Chọn bộ từ, chế độ luyện tập, % đạt yêu cầu và hạn chót cho cả lớp hoặc từng học viên.
              </p>
            </div>
          </div>
          {isFormOpen ? (
            <ChevronUp className="h-5 w-5 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="h-5 w-5 text-slate-400 shrink-0" />
          )}
        </button>

        {isFormOpen && (
          <form
            onSubmit={handleCreateAssignment}
            className="px-5 pb-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4"
          >
            {/* Row 1: Title, Mode, Min Accuracy, DueAt */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="lg:col-span-2">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1.5">
                  Tên bài giao <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Ôn từ vựng Chủ đề Giáo dục & Môi trường (Tuần 3)"
                  className="w-full rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1.5">
                  Chế độ yêu cầu
                </label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as VocabAssignmentMode)}
                  className="w-full rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs sm:text-sm font-bold text-slate-900 dark:text-white focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                >
                  {MODE_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {ASSIGNMENT_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1.5">
                    % Đạt (≥)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={minAccuracy}
                    onChange={(e) =>
                      setMinAccuracy(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                    }
                    className="w-full rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs sm:text-sm font-black text-slate-900 dark:text-white focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1.5">
                    Hạn chót <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    value={dueAtLocal}
                    onChange={(e) => setDueAtLocal(e.target.value)}
                    className="w-full rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs font-bold text-slate-900 dark:text-white focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Deck selector + Target student selector */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Deck Multi-Select */}
              <div className="rounded-2xl border-2 border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-indigo-500" />
                    <span>Chọn bộ từ vựng ({selectedDeckIds.length} đã chọn)</span>
                  </span>
                  {selectedDeckIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDeckIds([])}
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      Bỏ chọn hết
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={deckSearch}
                    onChange={(e) => setDeckSearch(e.target.value)}
                    placeholder="Tìm bộ từ theo tên..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="max-h-44 overflow-y-auto space-y-1 pr-1">
                  {filteredDecks.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Không tìm thấy bộ từ phù hợp.
                    </p>
                  ) : (
                    filteredDecks.map((deck) => {
                      const checked = selectedDeckIds.includes(deck.id);
                      return (
                        <label
                          key={deck.id}
                          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition-colors border ${
                            checked
                              ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700'
                              : 'bg-white dark:bg-slate-900 border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleDeckSelection(deck.id)}
                              className="h-4 w-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                            />
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                              {deck.title}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-slate-400 shrink-0">
                            {deck.wordCount} từ
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Target Students Selector */}
              <div className="rounded-2xl border-2 border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Đối tượng giao bài</span>
                  </span>
                  <div className="inline-flex rounded-xl bg-white dark:bg-slate-900 p-0.5 border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setTargetType('all')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                        targetType === 'all'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      Cả lớp
                    </button>
                    <button
                      type="button"
                      onClick={() => setTargetType('selected')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                        targetType === 'selected'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      Chọn học viên ({selectedStudentUids.length})
                    </button>
                  </div>
                </div>

                {targetType === 'all' ? (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300 font-medium leading-relaxed">
                    Tất cả học viên đã đăng nhập trong hệ thống sẽ thấy bài giao này trên{' '}
                    <strong className="text-slate-900 dark:text-white">Trang chủ</strong> và đầu{' '}
                    <strong className="text-slate-900 dark:text-white">tab Từ vựng</strong>.
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Tìm học viên theo tên hoặc email..."
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                      {filteredStudentsForForm.length === 0 ? (
                        <p className="text-xs text-slate-400 py-3 text-center">
                          Không có học viên nào khớp từ khóa.
                        </p>
                      ) : (
                        filteredStudentsForForm.map((st) => {
                          const checked = selectedStudentUids.includes(st.uid);
                          return (
                            <label
                              key={st.uid}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl cursor-pointer transition-colors border ${
                                checked
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700'
                                  : 'bg-white dark:bg-slate-900 border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleStudentSelection(st.uid)}
                                  className="h-4 w-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                                    {st.displayName || st.nickname || st.email}
                                  </div>
                                  {st.email && (
                                    <div className="text-[11px] text-slate-400 truncate">
                                      {st.email}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-[#58CC02] hover:bg-[#46A302] text-white text-xs sm:text-sm font-black border-2 border-[#58CC02] border-b-4 border-b-[#3C8C02] active:border-b-0 active:translate-y-0.5 transition-all cursor-pointer disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                <span>{isSubmitting ? 'Đang lưu...' : 'Giao bài từ vựng'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Assignments List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
            <ClipboardList className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
            <span>Danh sách bài từ vựng đã giao ({assignments.length})</span>
          </h3>
          <button
            type="button"
            onClick={loadAssignments}
            disabled={isLoadingList}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoadingList ? 'animate-spin' : ''}`} />
            <span>Tải lại</span>
          </button>
        </div>

        {isLoadingList ? (
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="h-28 rounded-3xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-3xl bg-white dark:bg-slate-900 p-8 sm:p-10 text-center border-2 border-dashed border-slate-200 dark:border-slate-800">
            <ClipboardList className="h-10 w-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <h4 className="text-sm sm:text-base font-black text-slate-800 dark:text-white mb-1">
              Chưa có bài từ vựng nào được giao
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hãy tạo bài đầu tiên ở biểu mẫu phía trên để giao cho cả lớp hoặc từng học viên.
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {assignments.map((assignment) => {
              const isExpanded = expandedAssignmentId === assignment.id;
              const isPastDue = Date.now() > assignment.dueAt;
              const isLoadingProgress = loadingProgressId === assignment.id;
              const trackingRows = isExpanded ? buildTrackingRows(assignment) : [];
              const passedCount = trackingRows.filter((r) => r.status === 'passed').length;
              const overdueCount = trackingRows.filter((r) => r.status === 'overdue').length;

              return (
                <div
                  key={assignment.id}
                  className={`rounded-3xl bg-white dark:bg-slate-900 border-2 border-b-4 transition-colors overflow-hidden ${
                    assignment.active
                      ? 'border-[#E5E5E5] dark:border-slate-800 border-b-[#CECECE] dark:border-b-slate-950'
                      : 'border-slate-200/70 dark:border-slate-800/70 border-b-slate-300 dark:border-b-slate-950 opacity-75'
                  }`}
                >
                  {/* Assignment Summary Header */}
                  <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                          {assignment.title}
                        </h4>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-black ${
                            assignment.active
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {assignment.active ? 'Đang mở' : 'Đang ẩn'}
                        </span>
                        {isPastDue && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-black bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                            <AlertTriangle className="h-3 w-3" />
                            <span>Đã quá hạn</span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          <span>
                            Hạn: {formatAssignmentDateTime(assignment.dueAt)} (
                            {formatAssignmentCountdown(assignment.dueAt)})
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Target className="h-3.5 w-3.5 text-indigo-500" />
                          <span>Đạt ≥ {assignment.minAccuracy}%</span>
                        </span>
                        <span>{ASSIGNMENT_MODE_LABELS[assignment.mode] || assignment.mode}</span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5 text-emerald-500" />
                          <span>
                            {assignment.assignedTo === 'all'
                              ? 'Cả lớp'
                              : `${assignment.assignedTo.length} học viên`}
                          </span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {assignment.deckIds.map((dId) => (
                          <span
                            key={dId}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800"
                          >
                            <BookOpen className="h-3 w-3 shrink-0" />
                            <span>{deckTitleMap[dId] || dId}</span>
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Action Controls */}
                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleExpand(assignment.id)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                          isExpanded
                            ? 'bg-indigo-600 text-white border-b-2 border-indigo-800'
                            : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800'
                        }`}
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                        <span>{isExpanded ? 'Đóng bảng theo dõi' : 'Theo dõi tiến độ'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyActionId === assignment.id}
                        onClick={() => handleToggleActive(assignment)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                        title={assignment.active ? 'Ẩn bài với học viên' : 'Mở lại bài'}
                      >
                        {assignment.active ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" />
                            <span>Ẩn</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" />
                            <span>Mở lại</span>
                          </>
                        )}
                      </button>

                      {confirmDeleteId === assignment.id ? (
                        <div className="inline-flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-xl px-2 py-1">
                          <span className="text-[11px] font-black text-rose-700 dark:text-rose-300">
                            Xóa?
                          </span>
                          <button
                            type="button"
                            disabled={busyActionId === assignment.id}
                            onClick={() => handleDeleteAssignment(assignment)}
                            className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black hover:bg-rose-700 cursor-pointer"
                          >
                            Xác nhận
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(assignment.id)}
                          className="inline-flex items-center justify-center p-2 rounded-xl text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                          title="Xóa bài giao"
                          aria-label="Xóa bài giao"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Lazy Per-Assignment Tracking Table */}
                  {isExpanded && (
                    <div className="border-t-2 border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 sm:p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap text-xs font-bold">
                          <span className="text-slate-700 dark:text-slate-200">
                            Tổng: {trackingRows.length} học viên
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                            Đạt: {passedCount}
                          </span>
                          {overdueCount > 0 && (
                            <span className="px-2 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300">
                              Quá hạn: {overdueCount}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => loadProgressForAssignment(assignment.id)}
                          disabled={isLoadingProgress}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isLoadingProgress ? 'animate-spin' : ''}`}
                          />
                          <span>Làm mới tiến độ</span>
                        </button>
                      </div>

                      {isLoadingProgress ? (
                        <div className="py-6 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
                          Đang tải tiến độ học viên...
                        </div>
                      ) : trackingRows.length === 0 ? (
                        <div className="py-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Chưa có học viên nào trong danh sách theo dõi.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-100/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                                <th className="py-2.5 px-3 font-black">Học viên</th>
                                <th className="py-2.5 px-3 font-black">Trạng thái</th>
                                <th className="py-2.5 px-3 font-black">% Tốt nhất</th>
                                <th className="py-2.5 px-3 font-black">Lần cuối làm</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {trackingRows.map((row) => {
                                const isOverdue = row.status === 'overdue';
                                const isPassed = row.status === 'passed';
                                const isInProgress = row.status === 'in_progress';
                                return (
                                  <tr
                                    key={row.uid}
                                    className={
                                      isOverdue
                                        ? 'bg-rose-50/90 dark:bg-rose-950/40 text-rose-900 dark:text-rose-100'
                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                    }
                                  >
                                    <td className="py-2.5 px-3">
                                      <div
                                        className={`font-black ${
                                          isOverdue
                                            ? 'text-rose-700 dark:text-rose-300'
                                            : 'text-slate-900 dark:text-white'
                                        }`}
                                      >
                                        {row.name}
                                      </div>
                                      {row.email && (
                                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                          {row.email}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap">
                                      {isPassed ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-black bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                                          <CheckCircle2 className="h-3 w-3" />
                                          <span>Đạt</span>
                                        </span>
                                      ) : isOverdue ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-black bg-rose-600 text-white">
                                          <AlertTriangle className="h-3 w-3" />
                                          <span>Quá hạn</span>
                                        </span>
                                      ) : isInProgress ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-black bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300">
                                          <span>Đang làm</span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-lg font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                                          Chưa làm
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap font-black tabular-nums">
                                      {row.progress && row.progress.sessions > 0 ? (
                                        <span
                                          className={
                                            row.progress.bestAccuracy >= assignment.minAccuracy
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : isOverdue
                                              ? 'text-rose-700 dark:text-rose-300'
                                              : 'text-slate-800 dark:text-slate-200'
                                          }
                                        >
                                          {row.progress.bestAccuracy}%{' '}
                                          <span className="font-semibold text-slate-400">
                                            ({row.progress.sessions} lượt)
                                          </span>
                                        </span>
                                      ) : (
                                        <span className="text-slate-400">—</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-600 dark:text-slate-300">
                                      {row.progress?.lastSessionAt
                                        ? formatAssignmentDateTime(row.progress.lastSessionAt)
                                        : '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
