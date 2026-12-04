import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Users,
  Search,
  Filter,
  GraduationCap,
  ShieldCheck,
  UserCheck,
  Phone,
  Mail,
  Calendar,
  Award,
  BookOpen,
  Headphones,
  FileText,
  PenTool,
  Mic,
  Clock,
  ChevronRight,
  X,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Eye,
  RefreshCw,
  Sparkles,
  Lock,
  HelpCircle,
  Radio,
  Layers,
  Activity,
  Flame,
  PlayCircle,
  Target,
  BarChart2,
  ClipboardList,
  Copy,
  Check,
  Download,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { UserProfile, UserRole, GuestSubmission } from '../../../types/studentManagement';
import {
  isEligibleFullMockExamAttempt,
  computeAttemptVstepBand,
} from '../../../services/examService';
import { QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import {
  fetchStudentsPage,
  subscribeToGuestSubmissions,
  isUserOnline,
  formatRelativeActiveTime,
  formatExactLoginTimestamp,
  resolveTestTitle,
  updateStudentRole,
  forceRefreshAllStudentsFromCloud,
  USER_DIRECTORY_BACKUP_KEY,
  STUDENTS_PAGE_SIZE,
  DEMO_STUDENTS,
  SUPER_ADMIN_EMAILS,
} from '../../../services/studentManagementService';
import { LazyModalSkeleton } from '../../LazyLoadFallback';
import { lazyWithRetry } from '../../../utils/lazyWithRetry';

const StudentDetail360Modal = lazyWithRetry(() =>
  import('./StudentDetail360Modal').then((m) => ({ default: m.StudentDetail360Modal }))
);
const VocabAssignmentsAdminSection = lazyWithRetry(() =>
  import('./VocabAssignmentsAdminSection').then((m) => ({
    default: m.VocabAssignmentsAdminSection,
  }))
);
import { getZodiacFromBirthDate } from '../ZodiacPixelMascot';
import firebaseConfig from '../../../../firebase-applet-config.json';
import {
  REAL_DATABASE_ID,
  FIREBASE_STORAGE_BUCKET,
  APP_SITE_ID,
  STORAGE_AUDIO_FOLDER,
  AUDIO_KEY_PREFIX,
} from '../../../firebase';

interface StudentManagementViewProps {
  onOpenTest?: (testId: string) => void;
}

type RoleFilterType = 'all' | 'student' | 'co_teacher' | 'admin';
type ActivityFilterType =
  | 'all'
  | 'online'
  | 'in_progress'
  | 'submitted'
  | 'vocab'
  | 'reached_goal'
  | 'needs_support'
  | 'active_7d';

export const StudentManagementView: React.FC<StudentManagementViewProps> = ({ onOpenTest }) => {
  const { currentUser, userProfile, isAdmin, isSuperAdmin, isCoTeacher, canManageExams } = useAuth();
  const [activeMainTab, setActiveMainTab] = useState<'registered' | 'guest' | 'vocab_assignments'>('registered');
  const [guestSubmissions, setGuestSubmissions] = useState<GuestSubmission[]>([]);
  const [realStudents, setRealStudents] = useState<UserProfile[]>([]);
  const [showDemoStudents, setShowDemoStudents] = useState<boolean>(false);
  const [isRealtimeConnected, setIsRealtimeConnected] = useState<boolean>(false);
  const [showDiagnosticModal, setShowDiagnosticModal] = useState<boolean>(false);
  const [showExportPromptModal, setShowExportPromptModal] = useState<boolean>(false);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<RoleFilterType>('all');
  const [activityFilter, setActivityFilter] = useState<ActivityFilterType>('all');
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [usersCursor, setUsersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreUsers, setHasMoreUsers] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  const sortStudentRoster = useCallback((list: UserProfile[]): UserProfile[] => {
    return [...list].sort((a, b) => {
      if (a.email && SUPER_ADMIN_EMAILS.includes(a.email.toLowerCase())) return -1;
      if (b.email && SUPER_ADMIN_EMAILS.includes(b.email.toLowerCase())) return 1;
      const aTime = a.lastActiveAt || a.createdAt || 0;
      const bTime = b.lastActiveAt || b.createdAt || 0;
      return bTime - aTime;
    });
  }, []);

  // Paginated load of Cloud Firestore users collection (limit 50; zero per-student subcollection reads)
  useEffect(() => {
    if (!canManageExams) return;
    let cancelled = false;

    setIsLoading(true);

    fetchStudentsPage(STUDENTS_PAGE_SIZE)
      .then((page) => {
        if (cancelled) return;
        const list = [...page.students];
        if (userProfile && !list.some((u) => u.uid === userProfile.uid)) {
          list.unshift(userProfile);
        }
        setRealStudents(sortStudentRoster(list));
        setUsersCursor(page.lastDoc);
        setHasMoreUsers(page.hasMore);
        setIsRealtimeConnected(true);
        setIsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setIsRealtimeConnected(false);
        try {
          const cached = localStorage.getItem(USER_DIRECTORY_BACKUP_KEY);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              setRealStudents(sortStudentRoster(parsed));
            }
          }
        } catch {
          // Ignore cache read error
        }
        setIsLoading(false);
      });

    // Subscribe in real-time to unauthenticated guest submissions
    const unsubGuest = subscribeToGuestSubmissions((list) => {
      if (!cancelled) setGuestSubmissions(list);
    });

    return () => {
      cancelled = true;
      unsubGuest();
    };
  }, [canManageExams, userProfile, sortStudentRoster]);

  // Combined student list: real Firestore students, plus optional demo students if toggled
  const allStudents = useMemo(() => {
    if (!showDemoStudents) {
      return realStudents;
    }
    const mergedMap = new Map<string, UserProfile>();
    realStudents.forEach((s) => mergedMap.set(s.uid, s));
    DEMO_STUDENTS.forEach((s) => {
      if (!mergedMap.has(s.uid)) mergedMap.set(s.uid, s);
    });
    return sortStudentRoster(Array.from(mergedMap.values()));
  }, [realStudents, showDemoStudents, sortStudentRoster]);

  // Use already-loaded guest submission attempts for lightweight class analytics without scanning users/{uid}/attempts
  const classAnalyticsAttempts = useMemo(() => {
    return guestSubmissions
      .map((sub) => sub.attempt)
      .filter((att): att is NonNullable<typeof att> => Boolean(att));
  }, [guestSubmissions]);

  // Load next page of 50 users from Firestore
  const handleLoadMoreUsers = async () => {
    if (!hasMoreUsers || isLoadingMore || !usersCursor) return;
    setIsLoadingMore(true);
    try {
      const page = await fetchStudentsPage(STUDENTS_PAGE_SIZE, usersCursor);
      setRealStudents((prev) => {
        const mergedMap = new Map<string, UserProfile>();
        prev.forEach((u) => mergedMap.set(u.uid, u));
        page.students.forEach((u) => mergedMap.set(u.uid, u));
        return sortStudentRoster(Array.from(mergedMap.values()));
      });
      setUsersCursor(page.lastDoc);
      setHasMoreUsers(page.hasMore);
    } catch (err) {
      console.warn('Load more students notice:', err);
      showToast('Không thể tải thêm học viên lúc này.', 'error');
    } finally {
      setIsLoadingMore(false);
    }
  };

  // Manual refresh trigger (re-fetches first 50 users from root collection without scanning subcollections)
  const handleManualRefresh = async () => {
    setIsLoading(true);
    try {
      const page = await forceRefreshAllStudentsFromCloud(STUDENTS_PAGE_SIZE);
      const list = [...page.students];
      if (userProfile && !list.some((u) => u.uid === userProfile.uid)) {
        list.unshift(userProfile);
      }
      setRealStudents(sortStudentRoster(list));
      setUsersCursor(page.lastDoc);
      setHasMoreUsers(page.hasMore);
      setIsRealtimeConnected(true);
      showToast(`Đã làm mới ${list.length} tài khoản từ Cloud Firestore!`, 'success');
    } catch (err) {
      console.warn('Manual refresh notice:', err);
      showToast('Không thể làm mới danh sách học viên lúc này.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  // Role Assignment Handler
  const handleRoleChange = async (targetUid: string, newRole: UserRole) => {
    try {
      await updateStudentRole(targetUid, newRole, currentUser?.email || 'admin');
      setRealStudents((prev) =>
        prev.map((s) => (s.uid === targetUid ? { ...s, role: newRole } : s))
      );
      if (selectedStudent && selectedStudent.uid === targetUid) {
        setSelectedStudent((prev) => (prev ? { ...prev, role: newRole } : null));
      }
      showToast(
        `Đã phân quyền thành công: ${
          newRole === 'admin' ? 'Giáo viên/Admin' : newRole === 'co_teacher' ? 'Trợ giảng' : 'Học viên'
        }`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Có lỗi khi phân quyền người dùng.', 'error');
      throw err;
    }
  };

  // Count online students
  const onlineCount = useMemo(() => {
    return allStudents.filter((s) => isUserOnline(s, currentUser?.uid)).length;
  }, [allStudents, currentUser]);

  // Filter students based on search, role, and activity
  const filteredStudents = useMemo(() => {
    return allStudents.filter((s) => {
      // 1. Role Filter
      if (roleFilter !== 'all' && s.role !== roleFilter) return false;

      // 2. Activity Filter
      if (activityFilter === 'online' && !isUserOnline(s, currentUser?.uid)) return false;
      if (activityFilter === 'vocab') {
        const hasVocab =
          s.vocabStats && (s.vocabStats.masteredCount > 0 || s.vocabStats.learningCount > 0);
        if (!hasVocab) return false;
      }
      if (activityFilter === 'submitted') {
        const hasAttempts = (s.totalExamAttempts || 0) > 0;
        if (!hasAttempts) return false;
      }
      if (activityFilter === 'in_progress') {
        const hasDraft = Boolean(s.activeDraftSummary && s.activeDraftSummary.testId);
        if (!hasDraft) return false;
      }
      if (activityFilter === 'reached_goal') {
        const bestScore =
          typeof s.mockBestBand === 'number'
            ? s.mockBestBand
            : s.uid.startsWith('demo_')
            ? s.bestVstepBandScore ?? 0
            : 0;
        const targetScore = s.targetScores?.overall ?? 6.0;
        if (bestScore <= 0 || bestScore < targetScore) return false;
      }
      if (activityFilter === 'needs_support') {
        const mockCount =
          typeof s.mockAttemptCount === 'number'
            ? s.mockAttemptCount
            : typeof s.fullExamAttemptsCount === 'number'
            ? s.fullExamAttemptsCount
            : s.uid.startsWith('demo_')
            ? s.totalExamAttempts || 0
            : 0;
        const bestScore =
          typeof s.mockBestBand === 'number'
            ? s.mockBestBand
            : s.uid.startsWith('demo_')
            ? s.bestVstepBandScore ?? 0
            : 0;
        if (mockCount === 0 || bestScore >= 5.0) return false;
      }
      if (activityFilter === 'active_7d') {
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        if (!s.lastActiveAt || s.lastActiveAt < sevenDaysAgo) return false;
      }

      // 3. Search Filter
      if (!searchTerm.trim()) return true;
      const term = searchTerm.toLowerCase().trim();
      const name = (s.displayName || '').toLowerCase();
      const nickname = (s.nickname || '').toLowerCase();
      const email = (s.email || '').toLowerCase();
      const phone = (s.phone || '').toLowerCase();
      return (
        name.includes(term) ||
        nickname.includes(term) ||
        email.includes(term) ||
        phone.includes(term)
      );
    });
  }, [allStudents, roleFilter, activityFilter, searchTerm, currentUser]);

  // Export filtered student roster to UTF-8 BOM CSV for Excel / Google Sheets
  const handleExportClassCsv = () => {
    const headers = [
      'STT',
      'Họ và tên',
      'Biệt danh',
      'Email',
      'Số điện thoại',
      'Vai trò',
      'Trạng thái Online',
      'Số đề đã nộp',
      'Điểm VSTEP Cao nhất (/10)',
      'Mục tiêu Overall (/10)',
      'Đánh giá Tiến độ',
      'Từ vựng SRS Đã thuộc',
      'Từ vựng SRS Đang học',
      'Hoạt động gần nhất',
    ];

    const escapeCsv = (val: unknown) => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    const rows = filteredStudents.map((s, idx) => {
      const isDemo = s.uid.startsWith('demo_');
      const attempts =
        typeof s.mockAttemptCount === 'number'
          ? s.mockAttemptCount
          : typeof s.fullExamAttemptsCount === 'number'
          ? s.fullExamAttemptsCount
          : isDemo
          ? s.totalExamAttempts || 0
          : 0;
      const best =
        attempts > 0
          ? typeof s.mockBestBand === 'number'
            ? s.mockBestBand
            : isDemo
            ? s.bestVstepBandScore || 0
            : 0
          : 0;
      const target = s.targetScores?.overall ?? 6.0;
      const progressStatus =
        attempts === 0
          ? 'Chưa nộp bài'
          : best >= target
          ? 'Đạt mục tiêu'
          : best < 5.0
          ? 'Cần kèm cặp (<5.0)'
          : 'Đang tiến bộ';

      return [
        idx + 1,
        s.displayName || 'Chưa cập nhật',
        s.nickname || '',
        s.email || '',
        s.phone || '',
        s.role === 'admin' ? 'Giáo viên/Admin' : s.role === 'co_teacher' ? 'Trợ giảng' : 'Học viên',
        isUserOnline(s, currentUser?.uid) ? 'Đang Online' : 'Offline',
        attempts,
        best > 0 ? best.toFixed(1) : '—',
        s.targetScores?.overall ? s.targetScores.overall.toFixed(1) : '—',
        progressStatus,
        s.vocabStats?.masteredCount ?? 0,
        s.vocabStats?.learningCount ?? 0,
        s.lastActiveAt ? formatExactLoginTimestamp(s.lastActiveAt) : 'Chưa ghi nhận',
      ]
        .map(escapeCsv)
        .join(',');
    });

    const csvContent = '\uFEFF' + [headers.map(escapeCsv).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateTag = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `Bao_Cao_Lop_Hoc_VSTEP_${dateTag}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`Đã xuất báo cáo Excel/CSV (${filteredStudents.length} học viên)!`, 'success');
  };

  // Filter guest submissions based on search term
  const filteredGuestSubmissions = useMemo(() => {
    if (!searchTerm.trim()) return guestSubmissions;
    const term = searchTerm.toLowerCase().trim();
    return guestSubmissions.filter((sub) => {
      const name = (sub.studentName || '').toLowerCase();
      const email = (sub.studentEmail || '').toLowerCase();
      const phone = (sub.studentPhone || '').toLowerCase();
      const title = (sub.testTitle || '').toLowerCase();
      return (
        name.includes(term) ||
        email.includes(term) ||
        phone.includes(term) ||
        title.includes(term)
      );
    });
  }, [guestSubmissions, searchTerm]);

  // Open 360 view for a guest submission (e.g. Uyên or Nam submitting before login)
  const handleOpenGuestSubmission = (sub: GuestSubmission) => {
    const synthUid = sub.id || `guest_${sub.submittedAt || Date.now()}`;
    const timestamp = sub.submittedAt || sub.completedAt || Date.now();
    const syntheticStudent: UserProfile = {
      uid: synthUid,
      displayName: sub.studentName || 'Học viên tự do',
      email: sub.studentEmail || '',
      phone: sub.studentPhone || '',
      role: 'student',
      createdAt: timestamp,
      lastActiveAt: timestamp,
      totalExamAttempts: 1,
      bestVstepBandScore: sub.attempt?.vstepBandScore,
      bestRawScore: sub.attempt?.score,
      lastAttemptAt: timestamp,
      lastTestTitle: sub.testTitle,
    };
    if (sub.attempt) {
      try {
        localStorage.setItem(`langcert_attempts_${synthUid}`, JSON.stringify([sub.attempt]));
      } catch {
        // Ignore
      }
    }
    setSelectedStudent(syntheticStudent);
  };

  // Summary Metrics
  const stats = useMemo(() => {
    const total = allStudents.length;
    const withGoals = allStudents.filter(
      (s) => s.targetScores && typeof s.targetScores.overall === 'number'
    ).length;
    const staff = allStudents.filter((s) => s.role === 'admin' || s.role === 'co_teacher').length;
    const studentsOnly = allStudents.filter((s) => s.role === 'student').length;
    const inProgressCount = allStudents.filter((s) =>
      Boolean(
        (s.activeDraftSummary && s.activeDraftSummary.testId) ||
          (Array.isArray(s.inProgressSummary) && s.inProgressSummary.length > 0)
      )
    ).length;
    const totalSubmittedAttempts =
      allStudents.reduce(
        (acc, s) =>
          acc +
          (s.totalExamAttempts ||
            s.leaderboardStats?.totalAttempts ||
            s.recentAttempts?.length ||
            0),
        0
      ) + guestSubmissions.length;

    return { total, withGoals, staff, studentsOnly, inProgressCount, totalSubmittedAttempts };
  }, [allStudents, guestSubmissions]);

  const realPromptExportText = useMemo(() => {
    const cleanConfig = {
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: FIREBASE_STORAGE_BUCKET,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId,
      firestoreDatabaseId: REAL_DATABASE_ID,
    };

    return `Hãy sửa lại toàn bộ kết nối Firebase, Firestore và Storage của ứng dụng Quản lý Học viên này để kết nối TRỰC TIẾP 100% với dữ liệu thật của hệ thống VSTEP B1-B2-C1.

⚠️ QUY TẮC BẮT BUỘC:
1. TUYỆT ĐỐI KHÔNG gọi công cụ \`set_up_firebase\` hay \`ProvisionFirebase\` (vì sẽ tạo ra một database mới trống rỗng làm mất kết nối với database thật đang có học viên).
2. TUYỆT ĐỐI KHÔNG dùng dữ liệu mẫu (Mock Data / Dummy Students). Phải lấy 100% từ Cloud Firestore theo thời gian thực (\`onSnapshot\`).
3. BẮT BUỘC truyền đúng \`firestoreDatabaseId\` là \`"${REAL_DATABASE_ID}"\` vào hàm \`getFirestore(app, REAL_DATABASE_ID)\`.

---

### BƯỚC 1: CẤU HÌNH \`firebase-applet-config.json\` THẬT
\`\`\`json
${JSON.stringify(cleanConfig, null, 2)}
\`\`\`

### BƯỚC 2: KHỞI TẠO KẾT NỐI ĐÚNG DATABASE THẬT & STORAGE (\`src/firebase.ts\`)
\`\`\`ts
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore, enableNetwork } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);
export const REAL_DATABASE_ID =
  firebaseConfig.firestoreDatabaseId || '${REAL_DATABASE_ID}';

export const db = getFirestore(app, REAL_DATABASE_ID);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const STORAGE_BUCKET_NAME = '${FIREBASE_STORAGE_BUCKET}';
export const storage = getStorage(app, \`gs://\${STORAGE_BUCKET_NAME}\`);
export const storageAppspot = getStorage(app, 'gs://harrytoeicbackup.appspot.com');

export const APP_SITE_ID = '${APP_SITE_ID}';
export const STORAGE_AUDIO_FOLDER = '${STORAGE_AUDIO_FOLDER}';
export const AUDIO_KEY_PREFIX = '${AUDIO_KEY_PREFIX}';

try {
  enableNetwork(db).catch(() => {});
} catch {}
\`\`\`

### BƯỚC 3: ĐỌC ĐÚNG CẤU TRÚC CÁC COLLECTION DỮ LIỆU THẬT TRÊN FIRESTORE (VSTEP 75 CÂU - THANG 10)
1. \`collection(db, 'users')\`: Hồ sơ học viên (\`uid\`, \`email\`, \`displayName\`, \`nickname\`, \`phone\`, \`birthDate\`, \`address\`, \`role\`, \`lastLoginAt\`, \`lastActiveAt\`, \`targetScores\`, \`leaderboardStats\`, \`vocabStats\`, \`recentAttempts\`, \`inProgressSummary\`).
2. \`collection(db, 'users', uid, 'attempts')\`: Toàn bộ lịch sử bài thi VSTEP đã nộp (75 câu trắc nghiệm: Listening 35 câu + Reading 40 câu, \`vstepBandScore\` thang 10, \`writingSubmission\` Task 1 & 2, \`speakingSubmission\` Part 1, 2, 3).
3. \`collection(db, 'users', uid, 'inProgress')\`: Bài thi đang làm dở theo thời gian thực (\`activeQuestionId\`, \`answers\`, \`elapsedSeconds\`, \`timeRemainingSeconds\`, \`writingDraft\`, \`speakingDraft\`).
4. \`collection(db, 'user_target_scores')\` & \`collection(db, 'user_vocab_stats')\`: Mục tiêu điểm VSTEP thang 10 và thống kê từ vựng Anki SRS 6 cấp độ (\`lv0\` -> \`lv5\`, \`recentSessions\`).
5. \`collection(db, 'tests')\`, \`collection(db, 'feedbacks')\`, \`collection(db, 'guest_submissions')\`: Kho đề thi gốc 75 câu (để đối chiếu \`correctAnswer\` và \`explanation\`), phản hồi và bài nộp khách.`;
  }, []);

  const handleCopyExportPrompt = async () => {
    try {
      await navigator.clipboard.writeText(realPromptExportText);
      setCopiedPrompt(true);
      showToast('Đã sao chép toàn bộ Prompt & Config thật vào bộ nhớ tạm!', 'success');
      setTimeout(() => setCopiedPrompt(false), 3000);
    } catch {
      showToast('Không thể sao chép tự động, vui lòng bôi đen và copy.', 'error');
    }
  };

  const getVstepBandLevel = (score: number) => {
    if (score >= 8.5) return 'Bậc 5 (C1)';
    if (score >= 6.0) return 'Bậc 4 (B2)';
    if (score >= 4.0) return 'Bậc 3 (B1)';
    return 'Chưa đạt B1';
  };

  const getRoleBadge = (role: string, email?: string) => {
    const isSuper = email && SUPER_ADMIN_EMAILS.includes(email.toLowerCase());
    if (isSuper) {
      return (
        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
          <span>SUPER ADMIN</span>
        </span>
      );
    }
    if (role === 'admin') {
      return (
        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
          <span>GIÁO VIÊN</span>
        </span>
      );
    }
    if (role === 'co_teacher') {
      return (
        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
          <span>TRỢ GIẢNG</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
        <span>HỌC VIÊN</span>
      </span>
    );
  };

  // Access Denied Screen for standard students
  if (!canManageExams) {
    return (
      <div className="rounded-3xl bg-white dark:bg-slate-900 p-8 sm:p-12 text-center border-2 border-slate-200 dark:border-slate-800 shadow-sm max-w-lg mx-auto my-12">
        <div className="h-16 w-16 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center mx-auto mb-4">
          <Lock className="h-8 w-8" />
        </div>
        <h3 className="text-xl font-black text-slate-900 dark:text-white mb-2">
          Khu vực bảo mật Giáo viên &amp; Admin
        </h3>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-6">
          Phân hệ Quản lý học viên &amp; Phân quyền Quản trị 360° chỉ dành riêng cho Giảng viên (Mr.Harry) và Ban trợ giảng được phân quyền. Vui lòng đăng nhập bằng tài khoản quản trị ({SUPER_ADMIN_EMAILS[0]}) để truy cập.
        </p>
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-500 text-left">
          <strong>Tài khoản hiện tại:</strong> {currentUser?.email || 'Chưa đăng nhập'} (Vai trò: {userProfile?.role || 'student'})
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20 min-w-0 max-w-full overflow-x-hidden">
      {/* Top Header Banner with Live Counter — Responsive Stack without Button Overflow */}
      <div className="rounded-3xl bg-gradient-to-r from-[#58CC02] via-[#4BB302] to-[#3C8C02] p-5 sm:p-6 text-white border-2 border-[#46A302] border-b-4 border-b-[#2B6600] shadow-md flex flex-col gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 border border-white/30 text-white text-xs font-black uppercase tracking-wider backdrop-blur-xs">
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span>Quản Lý Học Viên &amp; Phân Quyền 360°</span>
            </div>

            {/* Live Firestore WebSocket status with Online, InProgress & Submitted counters */}
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-black/25 border border-white/20 text-white text-xs font-bold backdrop-blur-xs max-w-full">
              <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${isRealtimeConnected ? 'bg-lime-400 animate-pulse' : 'bg-amber-400'}`} />
              <span className="tabular-nums truncate">
                {isRealtimeConnected
                  ? `Live Firestore: ${realStudents.length} học viên thật · ${onlineCount} Online · ${stats.inProgressCount} đang làm · ${stats.totalSubmittedAttempts} lượt nộp`
                  : 'Đang kết nối Firestore...'}
              </span>
            </div>
          </div>

          <h1 className="text-xl sm:text-2xl lg:text-3xl font-black tracking-tight leading-snug">
            Hồ Sơ Học Viên &amp; Tiến Trình Học Tập 360°
          </h1>
          <p className="text-xs sm:text-sm text-lime-100 font-semibold mt-1 max-w-3xl leading-relaxed">
            Giám sát thời gian thực hoạt động online, mục tiêu điểm số 4 kỹ năng VSTEP (Listening, Reading, Writing, Speaking), biểu đồ tiến trình điểm thi và kho từ vựng Anki của từng học viên.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportClassCsv}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-[#FFC800] hover:bg-[#FFD426] text-slate-900 font-black text-xs transition-all cursor-pointer border-2 border-amber-300 border-b-4 border-b-[#E5B400] active:border-b-0 active:translate-y-1"
            title="Xuất bảng điểm, mục tiêu và tiến độ học viên ra file CSV/Excel (hỗ trợ Tiếng Việt)"
          >
            <Download className="h-4 w-4 text-slate-900 shrink-0" />
            <span>Xuất Báo Cáo Lớp Học (CSV/Excel)</span>
          </button>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setShowExportPromptModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-emerald-950/60 hover:bg-emerald-950/80 text-lime-200 font-black text-xs backdrop-blur-xs transition-all cursor-pointer border-2 border-lime-300/40 border-b-4 border-b-emerald-950 active:border-b-0 active:translate-y-1"
              title="Chỉ dành cho Super Admin: Xuất Prompt & Config kết nối AI"
            >
              <ClipboardList className="h-4 w-4 text-lime-300 shrink-0" />
              <span>Xuất Prompt &amp; Config cho AI</span>
            </button>
          )}

          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setShowDiagnosticModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-black text-xs backdrop-blur-xs transition-all cursor-pointer border-2 border-white/30 border-b-4 border-b-black/25 active:border-b-0 active:translate-y-1"
              title="Chỉ dành cho Super Admin: Hướng dẫn kết nối Vercel & Domain"
            >
              <HelpCircle className="h-4 w-4 shrink-0" />
              <span>Kết nối Vercel &amp; Domain</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-white text-[#3C8C02] hover:bg-lime-50 font-black text-xs border-2 border-white border-b-4 border-b-[#D7FFB8] transition-all cursor-pointer active:border-b-0 active:translate-y-1"
          >
            <RefreshCw className={`h-4 w-4 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {/* 4 Summary Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Tổng tài khoản &amp; Online</span>
            <Users className="h-4 w-4 text-[#58CC02]" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums flex items-center gap-2">
            <span>{stats.total}</span>
            <span className="text-xs font-black px-2 py-0.5 rounded-full bg-[#D7FFB8] dark:bg-emerald-950/80 text-[#2B6600] dark:text-emerald-300 border border-[#58CC02]">
              {onlineCount} Online
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-400 mt-0.5 block">
            {realStudents.length} tài khoản thực từ Firestore
          </span>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Đã đặt mục tiêu VSTEP</span>
            <Award className="h-4 w-4 text-[#1CB0F6]" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {stats.withGoals}
          </div>
          <span className="text-[11px] font-bold text-[#1899D6] dark:text-sky-400 mt-0.5 block">
            Thang điểm 10 (L-R-W-S)
          </span>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Đội ngũ giảng dạy</span>
            <GraduationCap className="h-4 w-4 text-[#CE82FF]" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
            {stats.staff}
          </div>
          <span className="text-[11px] font-bold text-[#A560E8] dark:text-purple-400 mt-0.5 block">
            Giáo viên &amp; Trợ giảng
          </span>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Tiêu chuẩn quy chiếu</span>
            <Sparkles className="h-4 w-4 text-[#FF9600]" />
          </div>
          <div className="text-sm font-black text-slate-900 dark:text-white mt-2">
            B1 ≥ 4.0 · B2 ≥ 6.0
          </div>
          <span className="text-[11px] font-bold text-[#E58700] dark:text-amber-400 mt-0.5 block">
            C1 ≥ 8.5 (Bộ GD&amp;ĐT)
          </span>
        </div>
      </div>

      {/* Notification Toast */}
      {toastMessage && (
        <div
          className={`rounded-2xl border-2 border-b-4 p-3.5 text-xs font-black flex items-center gap-2 animate-in fade-in ${
            toastMessage.type === 'success'
              ? 'bg-[#D7FFB8] dark:bg-emerald-950/60 border-[#58CC02] border-b-[#46A302] text-[#2B6600] dark:text-emerald-300'
              : 'bg-[#FFDFE0] dark:bg-rose-950/60 border-[#FF4B4B] border-b-[#EA2B2B] text-[#EA2B2B] dark:text-rose-300'
          }`}
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#46A302] shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 text-[#EA2B2B] shrink-0" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Class-Wide Bottleneck Analytics: Deduplicated Most-Missed Questions From Authoritative Attempts */}
      {(() => {
        const formatShortTestLabel = (fullTitle: string, testId: string): string => {
          const match = fullTitle.match(/(?:Test|Đề)\s*\d+/i);
          if (match) return match[0].replace(/\s+/g, ' ');
          if (fullTitle.length <= 22) return fullTitle;
          return `${fullTitle.slice(0, 20).trim()}…`;
        };

        const missCounts: Record<
          string,
          {
            testId: string;
            testTitle: string;
            shortTitle: string;
            qNum: number;
            wrongCount: number;
            totalAnswered: number;
            mostChosenWrong: Record<string, number>;
          }
        > = {};

        // Deduplicate by attemptId before aggregating so no attempt or question is double-counted
        const seenAttemptIds = new Set<string>();
        const uniqueAttempts = classAnalyticsAttempts.filter((att) => {
          if (!att) return false;
          const id = att.attemptId || `${att.testId}_${att.completedAt}`;
          if (seenAttemptIds.has(id)) return false;
          seenAttemptIds.add(id);
          return true;
        });

        uniqueAttempts.forEach((att) => {
          const rawTestId = att.testId || 'test-1';
          const normalizedTestId = rawTestId === 'vstep_test_1' ? 'test-1' : rawTestId;
          const tTitle = resolveTestTitle(rawTestId, att.testTitle);
          const shortTitle = formatShortTestLabel(tTitle, normalizedTestId);

          if (att.answers && typeof att.answers === 'object') {
            Object.entries(att.answers).forEach(([qStr, ans]) => {
              const qNum = Number(qStr);
              if (Number.isNaN(qNum) || !ans) return;
              const key = `${normalizedTestId}::${qNum}`;
              if (!missCounts[key]) {
                missCounts[key] = {
                  testId: rawTestId,
                  testTitle: tTitle,
                  shortTitle,
                  qNum,
                  wrongCount: 0,
                  totalAnswered: 0,
                  mostChosenWrong: {},
                };
              }
              missCounts[key].totalAnswered += 1;
              const normAns = String(ans).trim().toUpperCase();
              missCounts[key].mostChosenWrong[normAns] =
                (missCounts[key].mostChosenWrong[normAns] || 0) + 1;
            });
          }

          if (Array.isArray(att.practiceAuditLogs)) {
            att.practiceAuditLogs.forEach((log: any) => {
              if (!log?.isCorrect && typeof log?.qId === 'number') {
                const key = `${normalizedTestId}::${log.qId}`;
                if (!missCounts[key]) {
                  missCounts[key] = {
                    testId: rawTestId,
                    testTitle: tTitle,
                    shortTitle,
                    qNum: log.qId,
                    wrongCount: 0,
                    totalAnswered: 0,
                    mostChosenWrong: {},
                  };
                }
                missCounts[key].wrongCount += 1;
                missCounts[key].totalAnswered = Math.max(
                  missCounts[key].totalAnswered,
                  missCounts[key].wrongCount
                );
              }
            });
          }
        });

        const topHotspots = Object.values(missCounts)
          .filter((item) => item.totalAnswered > 0)
          .sort((a, b) => b.wrongCount - a.wrongCount || b.totalAnswered - a.totalAnswered || a.qNum - b.qNum)
          .slice(0, 8);

        if (topHotspots.length === 0) return null;

        return (
          <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 sm:p-5 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-[#FF4B4B] flex items-center justify-center shrink-0">
                  <BarChart2 className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                    Thống Kê Câu Hỏi Toàn Lớp Tương Tác &amp; Hay Nhầm Nhất (Gợi ý Chữa Bài Trên Lớp)
                  </h3>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Tổng hợp tự động từ lịch sử bài nộp thật (đã gộp trùng theo đề + số câu) để Giáo viên ưu tiên chữa bài
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {topHotspots.map((item) => {
                const topChoice = Object.entries(item.mostChosenWrong).sort((a, b) => b[1] - a[1])[0];
                const skillLabel = item.qNum <= 35 ? 'Listening' : 'Reading';
                return (
                  <div
                    key={`${item.testId}::${item.qNum}`}
                    onClick={() => onOpenTest?.(item.testId)}
                    className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 hover:border-[#FF4B4B] transition-all cursor-pointer min-w-0"
                    title={`${item.testTitle} — Câu ${item.qNum} · Bấm để mở đề thi`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-black text-slate-500 dark:text-slate-400 gap-1">
                      <span>Câu {item.qNum}</span>
                      <span className={item.qNum <= 35 ? 'text-[#1CB0F6]' : 'text-[#FF9600]'}>
                        {skillLabel}
                      </span>
                    </div>
                    <div className="text-xs font-black text-slate-900 dark:text-white truncate mt-1">
                      {item.shortTitle}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-1 text-xs font-bold tabular-nums flex-wrap">
                      <span className="text-[#FF4B4B]">
                        {item.wrongCount > 0 ? `Sai: ${item.wrongCount} lượt` : `${item.totalAnswered} lượt làm`}
                      </span>
                      {topChoice && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-black">
                          Hay chọn {topChoice[0]}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Primary Main Tabs */}
      <div className="flex items-center gap-2.5 border-b-2 border-[#E5E5E5] dark:border-slate-800 pb-3 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveMainTab('registered')}
          className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center gap-2 active:border-b-0 active:translate-y-1 ${
            activeMainTab === 'registered'
              ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-4 border-b-[#46A302]'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950'
          }`}
        >
          <Users className="h-4 w-4" />
          <span>1. Học viên có tài khoản ({allStudents.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveMainTab('guest')}
          className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center gap-2 relative active:border-b-0 active:translate-y-1 ${
            activeMainTab === 'guest'
              ? 'bg-[#FF9600] text-white border-2 border-[#FF9600] border-b-4 border-b-[#E58700]'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950'
          }`}
        >
          <FileText className="h-4 w-4" />
          <span>2. Bài nộp tự do &amp; Khách ({guestSubmissions.length})</span>
          {guestSubmissions.length > 0 && (
            <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-xs font-black bg-[#FF4B4B] text-white">
              {guestSubmissions.length}
            </span>
          )}
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveMainTab('vocab_assignments')}
            className={`px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center gap-2 active:border-b-0 active:translate-y-1 ${
              activeMainTab === 'vocab_assignments'
                ? 'bg-indigo-600 text-white border-2 border-indigo-600 border-b-4 border-b-indigo-800'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            <span>3. Giao bài từ vựng</span>
          </button>
        )}
      </div>

      {/* Filter and Search Bar */}
      {activeMainTab !== 'vocab_assignments' && (
      <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 sm:p-5 border-2 border-[#E5E5E5] dark:border-slate-800 border-b-4 border-b-[#CECECE] dark:border-b-slate-950 space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm theo họ tên, email, biệt danh, hoặc số điện thoại..."
              className="w-full rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 bg-slate-50 dark:bg-slate-800 pl-10 pr-4 py-2.5 text-xs sm:text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#58CC02] focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition-colors"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
               aria-label="Xóa từ khóa tìm kiếm">
                ✕
              </button>
            )}
          </div>

          {/* Role Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 shrink-0">
            <span className="text-xs font-bold text-slate-400 flex items-center gap-1 px-1 shrink-0">
              <Filter className="h-3 w-3" />
              <span>Vai trò:</span>
            </span>
            {(['all', 'student', 'co_teacher', 'admin'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRoleFilter(r)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap active:border-b-0 active:translate-y-0.5 ${
                  roleFilter === r
                    ? 'bg-[#58CC02] text-white border-2 border-[#58CC02] border-b-3 border-b-[#46A302]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-3 border-b-[#CECECE] dark:border-b-slate-900 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {r === 'all'
                  ? 'Tất cả'
                  : r === 'student'
                  ? 'Học viên'
                  : r === 'co_teacher'
                  ? 'Trợ giảng'
                  : 'Giáo viên / Admin'}
              </button>
            ))}
          </div>
        </div>

        {/* Activity Filter Chips (Duolingo 3D Tactile Pills) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1.5 pt-2 border-t-2 border-[#F0F0F0] dark:border-slate-800 text-xs">
          <span className="text-slate-400 font-black flex items-center gap-1 shrink-0">
            <Activity className="h-3.5 w-3.5" />
            <span>Hoạt động:</span>
          </span>

          <button
            type="button"
            onClick={() => setActivityFilter('all')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'all'
                ? 'bg-[#58CC02] border-[#58CC02] border-b-[#46A302] text-white'
                : 'bg-white dark:bg-slate-800 border-[#E5E5E5] dark:border-slate-700 border-b-[#CECECE] text-slate-600 dark:text-slate-300 hover:bg-slate-50'
            }`}
          >
            Tất cả hoạt động
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('online')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'online'
                ? 'bg-[#58CC02] border-[#58CC02] border-b-[#46A302] text-white'
                : 'bg-[#D7FFB8]/60 dark:bg-emerald-950/60 border-[#58CC02] border-b-[#46A302] text-[#46A302] dark:text-emerald-300 hover:bg-[#D7FFB8]'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-[#FFC800] animate-pulse" />
            <span>Đang Online ({onlineCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('in_progress')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'in_progress'
                ? 'bg-[#FF9600] border-[#FF9600] border-b-[#E58700] text-white'
                : 'bg-[#FFF5D6] dark:bg-amber-950/60 border-[#FFC800] border-b-[#E5B400] text-[#FF9600] dark:text-amber-300 hover:bg-[#FFF5D6]/80'
            }`}
          >
            <Clock className="h-3 w-3" />
            <span>Đang làm đề dở</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('submitted')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'submitted'
                ? 'bg-[#1CB0F6] border-[#1CB0F6] border-b-[#1899D6] text-white'
                : 'bg-[#DDF4FF] dark:bg-sky-950/60 border-[#1CB0F6] border-b-[#1899D6] text-[#1899D6] dark:text-sky-300 hover:bg-[#DDF4FF]/80'
            }`}
          >
            <FileText className="h-3 w-3" />
            <span>Đã nộp bài thi</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('vocab')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'vocab'
                ? 'bg-[#CE82FF] border-[#CE82FF] border-b-[#A560E8] text-white'
                : 'bg-[#F3E5FF] dark:bg-purple-950/60 border-[#CE82FF] border-b-[#A560E8] text-[#A560E8] dark:text-purple-300 hover:bg-[#F3E5FF]/80'
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>Đang học từ vựng (SRS)</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('reached_goal')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'reached_goal'
                ? 'bg-[#58CC02] border-[#58CC02] border-b-[#46A302] text-white'
                : 'bg-lime-50 dark:bg-emerald-950/60 border-[#58CC02] border-b-[#46A302] text-[#3C8C02] dark:text-lime-300 hover:bg-lime-100'
            }`}
          >
            <TrendingUp className="h-3 w-3" />
            <span>Đạt mục tiêu Band</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('needs_support')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'needs_support'
                ? 'bg-[#FF4B4B] border-[#FF4B4B] border-b-[#EA2B2B] text-white'
                : 'bg-rose-50 dark:bg-rose-950/60 border-[#FF4B4B] border-b-[#EA2B2B] text-[#EA2B2B] dark:text-rose-300 hover:bg-rose-100'
            }`}
          >
            <AlertTriangle className="h-3 w-3" />
            <span>Cần kèm cặp (&lt; 5.0)</span>
          </button>

          <button
            type="button"
            onClick={() => setActivityFilter('active_7d')}
            className={`px-3.5 py-1.5 rounded-xl font-black border-2 border-b-4 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap active:border-b-0 active:translate-y-1 ${
              activityFilter === 'active_7d'
                ? 'bg-[#1CB0F6] border-[#1CB0F6] border-b-[#1899D6] text-white'
                : 'bg-sky-50 dark:bg-sky-950/60 border-[#1CB0F6] border-b-[#1899D6] text-[#1899D6] dark:text-sky-300 hover:bg-sky-100'
            }`}
          >
            <Calendar className="h-3 w-3" />
            <span>Hoạt động 7 ngày qua</span>
          </button>
        </div>

        {/* Real Data vs Demo Toggle Row */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 font-semibold">
            <Radio className="h-3.5 w-3.5 text-[#58CC02] animate-pulse" />
            <span>
              Chế độ hiển thị:{' '}
              <strong>{showDemoStudents ? 'Tài khoản thật + 3 hồ sơ mẫu demo' : '100% Học viên thật từ Cloud Firestore'}</strong>
            </span>
          </div>

          <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-300 font-bold px-2.5 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            <input
              type="checkbox"
              checked={showDemoStudents}
              onChange={(e) => setShowDemoStudents(e.target.checked)}
              className="rounded text-[#58CC02] focus:ring-[#58CC02] h-4 w-4 cursor-pointer"
            />
            <span>Bật xem thêm 3 tài khoản mẫu (Demo)</span>
          </label>
        </div>
      </div>
      )}

      {activeMainTab === 'vocab_assignments' && isAdmin ? (
        <React.Suspense
          fallback={
            <div className="rounded-3xl bg-white dark:bg-slate-900 p-8 text-center text-sm font-bold text-slate-500 border-2 border-slate-200 dark:border-slate-800">
              Đang tải mục Giao bài từ vựng...
            </div>
          }
        >
          <VocabAssignmentsAdminSection
            students={allStudents}
            currentUserUid={currentUser?.uid || ''}
            onShowToast={showToast}
          />
        </React.Suspense>
      ) : activeMainTab === 'guest' ? (
        /* Guest Submissions Section */
        <div>
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 p-4 border border-amber-200 dark:border-amber-800 mb-5 flex items-start gap-3">
            <Sparkles className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <strong className="block text-sm font-black mb-1">
                Khu vực lưu trữ bài nộp của Học viên tự do &amp; Khách (Không bị mất dữ liệu)
              </strong>
              <span>
                Khi học viên (như <strong>Uyên</strong> hoặc <strong>Hoàng Nam</strong>) làm bài thi mà chưa đăng nhập Google, hoặc làm bài trên trình duyệt ẩn danh, bài nộp của họ được ghi nhận và hiển thị tại đây theo thời gian thực từ Cloud Firestore. Giáo viên có thể bấm <strong>"Chi tiết &amp; Bài làm"</strong> để xem lại đầy đủ 75 câu trắc nghiệm, bài viết Essay và các file ghi âm Speaking.
              </span>
            </div>
          </div>

          {filteredGuestSubmissions.length === 0 ? (
            <div className="rounded-3xl bg-white dark:bg-slate-900 p-8 sm:p-12 text-center border-2 border-dashed border-slate-200 dark:border-slate-800">
              <div className="h-16 w-16 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center mx-auto mb-4 shadow-xs">
                <FileText className="h-8 w-8" />
              </div>
              <h4 className="text-lg font-black text-slate-900 dark:text-white mb-2">
                Chưa ghi nhận bài nộp tự do nào
              </h4>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed mb-4">
                Mỗi khi học viên nộp bài (kể cả chưa đăng nhập Google), hệ thống sẽ lưu vào Cloud Firestore và tự động hiển thị tại đây theo thời gian thực.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredGuestSubmissions.map((sub) => {
                const band = sub.attempt?.vstepBandScore || 0;
                const rawScore = sub.attempt?.score || 0;
                const totalQ = sub.attempt?.totalQuestions || 75;
                const listeningScore = sub.attempt?.listeningScore;
                const readingScore = sub.attempt?.readingScore;
                const hasWriting = Boolean(
                  sub.attempt?.writingSubmission?.task1Text || sub.attempt?.writingSubmission?.task2Text
                );
                const writingWords =
                  (sub.attempt?.writingSubmission?.task1WordCount || 0) +
                  (sub.attempt?.writingSubmission?.task2WordCount || 0);
                const hasSpeaking = Boolean(sub.attempt?.speakingSubmission);

                return (
                  <div
                    key={sub.id}
                    className="rounded-3xl bg-white dark:bg-slate-900 p-5 border-2 border-[#FFC800] dark:border-amber-800/80 border-b-4 border-b-[#E5B400] hover:shadow-md transition-all flex flex-col justify-between"
                  >
                    <div>
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-11 w-11 rounded-2xl bg-gradient-to-tr from-[#FF9600] to-[#FFC800] text-white flex items-center justify-center font-black text-lg shrink-0 border-2 border-[#E58700]">
                            {(sub.studentName || 'H').trim().charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">
                              {sub.studentName || 'Học viên tự do'}
                            </h3>
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-semibold mt-0.5">
                              <Clock className="h-3 w-3 shrink-0" />
                              <span>{formatRelativeActiveTime(sub.submittedAt)}</span>
                              <span>·</span>
                              <span>{formatExactLoginTimestamp(sub.submittedAt)}</span>
                            </div>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs md:text-[10px] font-black uppercase tracking-wider bg-[#FFF5D6] text-[#B36B00] dark:bg-amber-950/80 dark:text-amber-300 border border-[#FFC800] shrink-0">
                          BÀI NỘP KHÁCH
                        </span>
                      </div>

                      {/* Contact Info */}
                      <div className="py-2.5 space-y-1 text-xs border-b border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                          <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{sub.studentEmail || 'Chưa cung cấp email'}</span>
                        </div>
                        {sub.studentPhone && (
                          <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                            <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            <span>{sub.studentPhone}</span>
                          </div>
                        )}
                      </div>

                      {/* Test and Score Details */}
                      <div className="py-3 space-y-2">
                        <div className="flex items-center gap-2">
                          <FileText className="h-4 w-4 text-[#58CC02] shrink-0" />
                          <span className="text-xs font-black text-slate-800 dark:text-slate-200 line-clamp-1">
                            {sub.testTitle}
                          </span>
                        </div>

                        <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 border border-slate-100 dark:border-slate-800">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold text-slate-500">Quy đổi VSTEP:</span>
                            <span className="text-xs font-black text-[#3C8C02] dark:text-[#58CC02]">
                              Overall{' '}
                              {band > 0
                                ? band.toFixed(1)
                                : rawScore > 0
                                ? ((rawScore / totalQ) * 10).toFixed(1)
                                : '--'}
                              /10 · {getVstepBandLevel(band || (rawScore / totalQ) * 10)}
                            </span>
                          </div>

                          <div className="grid grid-cols-4 gap-1.5 text-center text-xs">
                            <div className="p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-700">
                              <span className="text-xs text-slate-400 block font-semibold">Nghe</span>
                              <span className="font-black text-[#1899D6]">
                                {listeningScore !== undefined ? `${listeningScore}/35` : '--'}
                              </span>
                            </div>
                            <div className="p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-700">
                              <span className="text-xs text-slate-400 block font-semibold">Đọc</span>
                              <span className="font-black text-[#46A302]">
                                {readingScore !== undefined ? `${readingScore}/40` : '--'}
                              </span>
                            </div>
                            <div className="p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-700">
                              <span className="text-xs text-slate-400 block font-semibold">Viết</span>
                              <span className="font-black text-[#A560E8]">
                                {hasWriting ? `${writingWords} từ` : '--'}
                              </span>
                            </div>
                            <div className="p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-700">
                              <span className="text-xs text-slate-400 block font-semibold">Nói</span>
                              <span className="font-black text-[#EA2B2B]">{hasSpeaking ? 'Đã thu' : '--'}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action Bar */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 mt-2">
                      <span className="text-[11px] font-bold text-slate-400">
                        {rawScore}/{totalQ} câu đúng
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenGuestSubmission(sub)}
                        className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-black cursor-pointer"
                      >
                        <BarChart2 className="h-3.5 w-3.5" />
                        <span>Chi tiết &amp; Bài làm</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
      /* Student List Grid */
      isLoading ? (
        <div className="py-20 text-center">
          <RefreshCw className="h-8 w-8 text-[#58CC02] animate-spin mx-auto mb-3" />
          <p className="text-xs font-bold text-slate-500">Đang đồng bộ danh sách học viên từ Cloud Firestore...</p>
        </div>
      ) : filteredStudents.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 p-8 sm:p-12 text-center border-2 border-dashed border-slate-200 dark:border-slate-800">
          <div className="h-16 w-16 rounded-2xl bg-lime-50 dark:bg-lime-950/60 text-[#58CC02] flex items-center justify-center mx-auto mb-4 shadow-xs">
            <Users className="h-8 w-8" />
          </div>
          <h4 className="text-lg font-black text-slate-900 dark:text-white mb-2">
            {realStudents.length === 0
              ? 'Chưa có tài khoản học viên nào được đồng bộ từ Firestore'
              : 'Không tìm thấy học viên phù hợp với bộ lọc'}
          </h4>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed mb-5">
            {realStudents.length === 0
              ? 'Khi học viên đăng nhập (qua Google hoặc Email) trên web Vercel (https://vsteppro.vercel.app), Firestore sẽ tự động ghi nhận hồ sơ và hiển thị trực tiếp tại đây ngay lập tức theo thời gian thực.'
              : 'Hãy thử tìm kiếm với từ khóa khác hoặc chuyển bộ lọc sang mục "Tất cả".'}
          </p>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => setShowDiagnosticModal(true)}
              className="btn-duo-green inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
            >
              <HelpCircle className="h-4 w-4" />
              <span>Xem hướng dẫn kết nối Vercel &amp; Firebase</span>
            </button>
            {!showDemoStudents && (
              <button
                type="button"
                onClick={() => setShowDemoStudents(true)}
                className="btn-duo-white inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black cursor-pointer"
              >
                <Sparkles className="h-4 w-4 text-[#FF9600]" />
                <span>Bật 3 tài khoản mẫu demo</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredStudents.map((st) => {
            const goals = st.targetScores;
            const hasGoals = Boolean(goals && typeof goals.overall === 'number');
            const isMe = currentUser?.uid === st.uid;
            const isDemo = st.uid.startsWith('demo_');
            const online = isUserOnline(st, currentUser?.uid);
            const isSuper = Boolean(st.email && SUPER_ADMIN_EMAILS.includes(st.email.toLowerCase()));
            const lastLoginTime = st.lastLoginAt || st.lastActiveAt || st.createdAt;
            const activeDraft = st.activeDraftSummary;
            const hasDedicatedMockFields = typeof st.mockAttemptCount === 'number';
            const hasEnrichedCounts =
              hasDedicatedMockFields || typeof st.fullExamAttemptsCount === 'number';
            const derivedRecentFull =
              !hasEnrichedCounts && Array.isArray(st.recentAttempts)
                ? st.recentAttempts.filter((a) => isEligibleFullMockExamAttempt(a))
                : [];
            const fullExamCount = hasDedicatedMockFields
              ? st.mockAttemptCount || 0
              : typeof st.fullExamAttemptsCount === 'number'
              ? st.fullExamAttemptsCount || 0
              : isDemo
              ? st.totalExamAttempts || 0
              : derivedRecentFull.length;
            const practiceCount =
              typeof st.practiceAttemptCount === 'number'
                ? st.practiceAttemptCount
                : typeof st.practiceAttemptsCount === 'number'
                ? st.practiceAttemptsCount
                : isDemo
                ? 0
                : Math.max(0, (st.totalExamAttempts || 0) - fullExamCount);
            const bestBand =
              fullExamCount > 0
                ? typeof st.mockBestBand === 'number'
                  ? st.mockBestBand
                  : isDemo
                  ? st.bestVstepBandScore || 0
                  : derivedRecentFull.reduce(
                      (max, a) => Math.max(max, computeAttemptVstepBand(a)),
                      0
                    )
                : 0;
            const vocab = st.vocabStats;
            const hasVocabActivity = Boolean(
              vocab && (vocab.masteredCount > 0 || vocab.learningCount > 0)
            );

            return (
              <div
                key={st.uid}
                className={`rounded-[28px] bg-white dark:bg-slate-900 border-2 border-b-4 p-5 transition-all flex flex-col justify-between ${
                  online
                    ? 'border-[#58CC02] border-b-[#46A302] shadow-[0_8px_24px_rgba(88,204,2,0.12)]'
                    : isDemo
                    ? 'border-[#FFC800] border-b-[#E5B400] bg-amber-50/10 dark:bg-amber-950/10'
                    : 'border-[#E5E5E5] dark:border-slate-800 border-b-[#CECECE] dark:border-b-slate-950 hover:border-[#58CC02] hover:border-b-[#46A302]'
                }`}
              >
                <div className="space-y-3">
                  {/* 1. Top Header: Avatar + Name/Email + Role Badge */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        {st.photoURL ? (
                          <img
                            src={st.photoURL}
                            alt={st.displayName || 'Ảnh đại diện học viên'}
                            className="h-13 w-13 rounded-2xl object-cover shadow-xs border-2 border-slate-200 dark:border-slate-700" loading="lazy" decoding="async" width={52} height={52} />
                        ) : (
                          <div className="h-13 w-13 rounded-2xl bg-[#1CB0F6] border-2 border-[#1899D6] text-white font-black text-xl flex items-center justify-center shadow-xs">
                            {(st.displayName || st.email || 'H').charAt(0).toUpperCase()}
                          </div>
                        )}

                        {/* Status Dot at bottom-right matching screenshot */}
                        {online ? (
                          <span
                            className="absolute -bottom-1 -right-1 flex h-4 w-4"
                            title="Học viên đang Online"
                          >
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#58CC02] opacity-75" />
                            <span className="relative inline-flex rounded-full h-4 w-4 bg-[#58CC02] border-2 border-white dark:border-slate-900" />
                          </span>
                        ) : (
                          <span
                            className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-slate-300 dark:bg-slate-600 border-2 border-white dark:border-slate-900"
                            title="Offline"
                          />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-base font-black text-slate-900 dark:text-white truncate">
                            {st.displayName || 'Học viên VSTEP'}
                          </h3>
                          {isMe && (
                            <span className="text-xs font-black text-[#1899D6] dark:text-sky-400">
                              (Bạn)
                            </span>
                          )}
                          {isDemo && (
                            <span className="px-1.5 py-0.5 rounded text-xs font-black uppercase bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                              Demo
                            </span>
                          )}
                        </div>

                        <p
                          className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 font-semibold"
                          title={st.email || ''}
                        >
                          {st.email || 'Chưa có email'}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {getRoleBadge(st.role || 'student', st.email)}
                    </div>
                  </div>

                  {/* 2. Online Status & Last Login Box */}
                  <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 p-3 border border-slate-100 dark:border-slate-800 space-y-2">
                    <div>
                      {online ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-extrabold bg-[#D7FFB8] text-[#2B6600] dark:bg-emerald-950/80 dark:text-emerald-300">
                          <span className="h-2 w-2 rounded-full bg-[#58CC02] animate-pulse" />
                          <span>Đang Online</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-extrabold bg-slate-200/75 text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                          <span className="h-2 w-2 rounded-full bg-slate-400" />
                          <span>Offline</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                      <Clock className="h-3.5 w-3.5 text-[#1CB0F6] shrink-0" />
                      <span>Đăng nhập cuối:</span>
                      <strong className="font-black text-slate-800 dark:text-slate-100 tabular-nums">
                        {formatExactLoginTimestamp(lastLoginTime)}
                      </strong>
                    </div>
                  </div>

                  {/* 3. Phone & BirthDate Pill Row */}
                  <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 px-3.5 py-2.5 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-bold truncate">
                      <Phone className="h-3.5 w-3.5 text-[#1CB0F6] shrink-0" />
                      <span className="truncate">{st.phone || 'Chưa cập nhật'}</span>
                    </div>

                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-bold shrink-0 tabular-nums">
                      <Calendar className="h-3.5 w-3.5 text-[#FF9600] shrink-0" />
                      <span>{st.birthDate || 'Chưa cập nhật'}</span>
                    </div>
                  </div>

                  {/* 4. 3-Row Activity Status Box (Đang làm / Đã nộp / Từ vựng B1) */}
                  <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 p-3.5 border border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                    {/* Row 1: Đang làm */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-bold text-slate-600 dark:text-slate-300 shrink-0">
                        <PlayCircle className="h-3.5 w-3.5 text-[#FF9600] shrink-0" />
                        <span>Đang làm:</span>
                      </span>
                      {activeDraft && activeDraft.testId ? (
                        <span
                          className="font-extrabold text-[#E58700] dark:text-amber-400 truncate text-right"
                          title={resolveTestTitle(activeDraft.testId, activeDraft.testTitle)}
                        >
                          {resolveTestTitle(activeDraft.testId, activeDraft.testTitle)} (
                          {activeDraft.answeredCount}/{activeDraft.totalQuestions || 75} câu)
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500 font-medium text-right">
                          Không có đề làm dở
                        </span>
                      )}
                    </div>

                    {/* Row 2a: Thi thử (chỉ tính lượt thi thử đầy đủ hợp lệ) */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-bold text-slate-600 dark:text-slate-300 shrink-0">
                        <FileText className="h-3.5 w-3.5 text-[#1CB0F6] shrink-0" />
                        <span>Thi thử:</span>
                      </span>
                      {fullExamCount > 0 ? (
                        <span className="font-extrabold text-[#1899D6] dark:text-sky-400 truncate text-right tabular-nums">
                          {fullExamCount} lượt · Cao nhất {bestBand.toFixed(1)}/10
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500 font-medium text-right">
                          Chưa thi thử
                        </span>
                      )}
                    </div>

                    {/* Row 2b: Luyện tập */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-bold text-slate-600 dark:text-slate-300 shrink-0">
                        <ClipboardList className="h-3.5 w-3.5 text-[#A560E8] shrink-0" />
                        <span>Luyện tập:</span>
                      </span>
                      <span
                        className={`truncate text-right tabular-nums ${
                          practiceCount > 0
                            ? 'font-extrabold text-[#8B46D4] dark:text-purple-400'
                            : 'text-slate-400 dark:text-slate-500 font-medium'
                        }`}
                      >
                        {practiceCount} lượt
                      </span>
                    </div>

                    {/* Row 3: Từ vựng B1 */}
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-bold text-slate-600 dark:text-slate-300 shrink-0">
                        <BookOpen className="h-3.5 w-3.5 text-[#58CC02] shrink-0" />
                        <span>Từ vựng B1:</span>
                      </span>
                      {hasVocabActivity && vocab ? (
                        <span className="font-extrabold text-[#46A302] dark:text-[#58CC02] truncate text-right tabular-nums">
                          Thuộc {vocab.masteredCount} · Đang học {vocab.learningCount} từ
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500 font-medium text-right">
                          Chưa ghi nhận học từ vựng
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 5. VSTEP 4-Skill Target Scores Box */}
                  <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 p-3.5 border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="text-xs font-black uppercase tracking-tight text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <Target className="h-4 w-4 text-[#58CC02] shrink-0" />
                        <span>MỤC TIÊU ĐIỂM SỐ</span>
                      </span>
                      {hasGoals && goals ? (
                        <span className="text-xs font-black text-[#46A302] dark:text-[#58CC02] tabular-nums">
                          Overall {goals.overall.toFixed(1)} ({getVstepBandLevel(goals.overall)})
                        </span>
                      ) : (
                        <span className="text-xs font-bold text-slate-400 dark:text-slate-500">
                          Chưa đặt mục tiêu
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-center tabular-nums">
                      <div className="rounded-xl bg-white dark:bg-slate-900 p-2 border border-slate-200/70 dark:border-slate-800">
                        <span className="block text-xs font-bold text-slate-400 mb-0.5">Nghe</span>
                        <span className="font-black text-xs text-[#1899D6] dark:text-sky-400">
                          {hasGoals && goals ? goals.listening.toFixed(1) : '--'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-white dark:bg-slate-900 p-2 border border-slate-200/70 dark:border-slate-800">
                        <span className="block text-xs font-bold text-slate-400 mb-0.5">Đọc</span>
                        <span className="font-black text-xs text-[#46A302] dark:text-[#58CC02]">
                          {hasGoals && goals ? goals.reading.toFixed(1) : '--'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-white dark:bg-slate-900 p-2 border border-slate-200/70 dark:border-slate-800">
                        <span className="block text-xs font-bold text-slate-400 mb-0.5">Viết</span>
                        <span className="font-black text-xs text-[#A560E8] dark:text-purple-400">
                          {hasGoals && goals ? goals.writing.toFixed(1) : '--'}
                        </span>
                      </div>
                      <div className="rounded-xl bg-white dark:bg-slate-900 p-2 border border-slate-200/70 dark:border-slate-800">
                        <span className="block text-xs font-bold text-slate-400 mb-0.5">Nói</span>
                        <span className="font-black text-xs text-[#EA2B2B] dark:text-rose-400">
                          {hasGoals && goals ? (goals.speaking ?? 6.5).toFixed(1) : '--'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 6. Bottom Card Actions */}
                <div className="pt-3.5 mt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  {/* Role selector dropdown — Locked for Super Admin & self so Super Admin cannot self-demote */}
                  {isSuper ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-2 rounded-2xl">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span>Super Admin (Cố định)</span>
                    </span>
                  ) : (isSuperAdmin || isAdmin) && !isMe ? (
                    <select
                      value={st.role || 'student'}
                      onChange={(e) => handleRoleChange(st.uid, e.target.value as UserRole)}
                      className="text-xs font-extrabold rounded-2xl border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 px-3 py-2 focus:border-[#58CC02] focus:outline-none cursor-pointer"
                    >
                      <option value="student">Vai trò: Học viên</option>
                      <option value="co_teacher">Vai trò: Trợ giảng</option>
                      <option value="admin">Vai trò: Giáo viên</option>
                    </select>
                  ) : (
                    <span className="text-xs font-bold text-slate-500 px-2">
                      Vai trò:{' '}
                      {st.role === 'admin'
                        ? 'Giáo viên'
                        : st.role === 'co_teacher'
                        ? 'Trợ giảng'
                        : 'Học viên'}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedStudent(st)}
                    className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-black cursor-pointer"
                  >
                    <BarChart2 className="h-3.5 w-3.5" />
                    <span>Chi tiết &amp; Bài làm</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )
    )}

      {/* Pagination Load More button (50 users per page) */}
      {activeMainTab === 'registered' && hasMoreUsers && !isLoading && (
        <div className="flex flex-col items-center justify-center pt-2 gap-1.5">
          <button
            type="button"
            onClick={handleLoadMoreUsers}
            disabled={isLoadingMore}
            className="btn-duo-white inline-flex items-center gap-2 px-6 py-2.5 rounded-2xl text-xs font-black cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${isLoadingMore ? 'animate-spin' : ''}`} />
            <span>
              {isLoadingMore
                ? 'Đang tải thêm học viên...'
                : `Tải thêm học viên (đã hiển thị ${realStudents.length})`}
            </span>
          </button>
        </div>
      )}

      {/* STUDENT 360° DETAIL MODAL (Lazy Loaded) */}
      {selectedStudent && (
        <React.Suspense fallback={<LazyModalSkeleton label="Đang tải hồ sơ học viên 360°..." />}>
          <StudentDetail360Modal
            student={allStudents.find((s) => s.uid === selectedStudent.uid) || selectedStudent}
            isOpen={Boolean(selectedStudent)}
            onClose={() => setSelectedStudent(null)}
            onOpenTest={onOpenTest}
            isCurrentAdmin={isAdmin}
            isSuperAdmin={isSuperAdmin}
            onRoleChange={handleRoleChange}
            onStudentUpdated={(updated) => {
              setRealStudents((prev) =>
                prev.map((s) => (s.uid === updated.uid ? { ...s, ...updated } : s))
              );
              setSelectedStudent(updated);
            }}
          />
        </React.Suspense>
      )}

      {/* Export Prompt & Real Config Modal for AI */}
      {showExportPromptModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs animate-in fade-in"
          onClick={() => setShowExportPromptModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 border-2 border-[#58CC02] shadow-2xl p-6 max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-2xl bg-lime-100 dark:bg-lime-950/70 text-[#3C8C02] dark:text-[#58CC02] flex items-center justify-center">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    📋 Xuất Prompt &amp; Config Thật VSTEP cho AI
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Đã điền sẵn <code className="font-mono font-bold">apiKey</code>, <code className="font-mono font-bold">projectId: {firebaseConfig.projectId}</code> và <code className="font-mono font-bold">firestoreDatabaseId: {REAL_DATABASE_ID}</code>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExportPromptModal(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
               aria-label="Đóng cửa sổ">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="py-3 flex-1 overflow-y-auto space-y-3">
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3 flex-wrap">
                <span>
                  Bấm nút <strong>Sao chép toàn bộ Prompt</strong> bên dưới để lấy đầy đủ cấu hình Database VSTEP thật (<code className="font-mono font-bold">{REAL_DATABASE_ID}</code>) và Storage Bucket (<code className="font-mono font-bold">{FIREBASE_STORAGE_BUCKET}</code>).
                </span>
                <button
                  type="button"
                  onClick={handleCopyExportPrompt}
                  className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-black cursor-pointer shrink-0"
                 aria-label="Sao chép nội dung">
                  {copiedPrompt ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>Đã sao chép!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      <span>Sao chép toàn bộ Prompt</span>
                    </>
                  )}
                </button>
              </div>

              <pre className="w-full rounded-2xl bg-slate-950 text-lime-300 p-4 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed border border-slate-800 max-h-[52vh]">
                {realPromptExportText}
              </pre>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <span className="text-[11px] text-slate-400">
                Named Database VSTEP: <code className="font-mono font-bold text-slate-600 dark:text-slate-300">{REAL_DATABASE_ID}</code>
              </span>
              <button
                type="button"
                onClick={() => setShowExportPromptModal(false)}
                className="btn-duo-white px-5 py-2 rounded-2xl text-xs font-black cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Diagnostic & Integration Guide Modal */}
      {showDiagnosticModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="h-9 w-9 rounded-xl bg-lime-100 dark:bg-lime-950/70 text-[#3C8C02] dark:text-[#58CC02] flex items-center justify-center">
                  <HelpCircle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Hướng dẫn kết nối học viên từ trang Vercel
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    Đảm bảo tài khoản đăng nhập từ https://vsteppro.vercel.app xuất hiện đầy đủ
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDiagnosticModal(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
               aria-label="Đóng cửa sổ">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-3.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300 pr-1">
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-4 border border-slate-200/80 dark:border-slate-700">
                <div className="flex items-center gap-2 font-black text-slate-900 dark:text-white mb-1.5">
                  <span className="h-5 w-5 rounded-full bg-[#58CC02] text-white text-[11px] flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>Thêm tên miền Authorized Domains vào Firebase Console</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400 mb-2">
                  Khi học viên đăng nhập bằng Google trên tên miền Vercel, Firebase yêu cầu tên miền đó phải được cấp phép trong Console:
                </p>
                <ol className="list-decimal list-inside space-y-1 text-slate-700 dark:text-slate-300 font-semibold pl-1">
                  <li>Truy cập <a href="https://console.firebase.google.com/" target="_blank" rel="noreferrer" className="text-blue-600 dark:text-blue-400 underline">Firebase Console</a> &gt; chọn dự án của bạn.</li>
                  <li>Vào mục <strong>Authentication</strong> &gt; chọn tab <strong>Settings</strong> &gt; chọn mục <strong>Authorized domains</strong>.</li>
                  <li>Bấm <strong>Add domain</strong> và dán: <code className="bg-lime-100 dark:bg-lime-950/80 text-lime-800 dark:text-lime-300 px-1.5 py-0.5 rounded font-mono font-bold">vsteppro.vercel.app</code> rồi bấm <strong>Save</strong>.</li>
                </ol>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-4 border border-slate-200/80 dark:border-slate-700">
                <div className="flex items-center gap-2 font-black text-slate-900 dark:text-white mb-1.5">
                  <span className="h-5 w-5 rounded-full bg-[#58CC02] text-white text-[11px] flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>Đồng bộ mã nguồn mới nhất lên GitHub để Vercel build lại</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400">
                  Mọi cập nhật sửa lỗi (phân hệ Quản lý học viên 360°, cơ chế Online Heartbeat 90s, biểu đồ tiến trình điểm thi, SRS Vocab tracking) đã sẵn sàng. Bạn hãy commit/push mã nguồn này lên GitHub để Vercel tự động build và triển khai phiên bản mới nhất.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-4 border border-slate-200/80 dark:border-slate-700">
                <div className="flex items-center gap-2 font-black text-slate-900 dark:text-white mb-1.5">
                  <span className="h-5 w-5 rounded-full bg-[#58CC02] text-white text-[11px] flex items-center justify-center shrink-0">
                    3
                  </span>
                  <span>Học viên bấm Đăng nhập (Google hoặc Email)</span>
                </div>
                <p className="text-slate-500 dark:text-slate-400">
                  Chỉ cần học viên đăng nhập thành công một lần, hệ thống sẽ tự động tạo hồ sơ học viên trên Firestore. Nhờ kết nối thời gian thực (Real-time listener), tài khoản học viên sẽ tự động nhảy số và xuất hiện trên bảng này ngay lập tức!
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <span className="text-[11px] text-slate-400">
                Cơ sở dữ liệu: <code className="font-mono font-bold text-slate-600 dark:text-slate-300">Cloud Firestore ({REAL_DATABASE_ID})</code>
              </span>
              <button
                type="button"
                onClick={() => setShowDiagnosticModal(false)}
                className="btn-duo-green px-5 py-2 rounded-2xl text-xs font-black cursor-pointer"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
