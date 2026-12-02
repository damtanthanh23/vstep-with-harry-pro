import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  RefreshCw,
  ScanSearch,
  X,
} from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import {
  PartAudioMap,
  Question,
  TestMetadata,
  isDraftTest,
} from '../types/exam';
import { WritingTask } from '../types/writing';
import { SpeakingTask } from '../types/speaking';
import { TESTS_LIST } from '../data/testsList';
import { loadTest1Questions } from '../data/test1Loader';
import { hydrateQuestionsFromStorage } from '../services/examService';
import {
  ExamAuditRuleCode,
  ExamQualityReport,
  auditExamQuality,
} from '../utils/examQualityAudit';

export interface BankAuditResultItem {
  testId: string;
  testTitle: string;
  isDraft: boolean;
  questionCount: number;
  report: ExamQualityReport;
}

interface ExamBankAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  allTests?: TestMetadata[];
  customQuestionsMap?: Record<string, Question[]>;
  currentEditingTest?: {
    id: string;
    title: string;
    audioMode: 'single' | 'per_part';
    audioUrl: string;
    partAudioUrls: PartAudioMap;
    questions: Question[];
    writingTasks: WritingTask[];
    speakingTasks?: SpeakingTask[];
  };
  onOpenTestForEdit?: (testId: string) => void;
}

const RULE_LABELS: Record<ExamAuditRuleCode, string> = {
  contradictory_explanation: 'Mâu thuẫn giải thích (a)',
  answer_explanation_mismatch: 'Lệch đáp án (b)',
  missing_explanation_or_evidence: 'Thiếu giải thích / trích dẫn (c)',
  missing_data: 'Thiếu dữ liệu đề',
  missing_audio_or_script: 'Thiếu Audio / Script',
};

const RULE_BADGE_CLASS: Record<ExamAuditRuleCode, string> = {
  contradictory_explanation: 'bg-rose-100 text-rose-800 border-rose-300',
  answer_explanation_mismatch: 'bg-orange-100 text-orange-900 border-orange-300',
  missing_explanation_or_evidence: 'bg-amber-100 text-amber-900 border-amber-300',
  missing_data: 'bg-red-100 text-red-900 border-red-300',
  missing_audio_or_script: 'bg-slate-100 text-slate-700 border-slate-300',
};

export const ExamBankAuditModal: React.FC<ExamBankAuditModalProps> = ({
  isOpen,
  onClose,
  allTests,
  customQuestionsMap = {},
  currentEditingTest,
  onOpenTestForEdit,
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [results, setResults] = useState<BankAuditResultItem[]>([]);
  const [ruleFilter, setRuleFilter] = useState<'all' | ExamAuditRuleCode>('all');
  const [expandedTestIds, setExpandedTestIds] = useState<Record<string, boolean>>({});

  const runFullBankScan = async () => {
    setIsScanning(true);
    setScanError(null);
    try {
      const testMap = new Map<string, TestMetadata>();

      if (allTests && allTests.length > 0) {
        allTests.forEach((t) => {
          if (t && t.id) testMap.set(t.id, t);
        });
      } else {
        TESTS_LIST.forEach((t) => testMap.set(t.id, t));
        try {
          const snap = await getDocs(collection(db, 'tests'));
          snap.forEach((docSnap) => {
            const data = docSnap.data() as TestMetadata;
            const id = data.id || docSnap.id;
            if (!id) return;
            testMap.set(id, {
              ...data,
              id,
              questions: hydrateQuestionsFromStorage(data.questions || []),
            });
          });
        } catch (err) {
          console.warn('[ExamBankAudit] Firestore fallback scan error:', err);
        }
      }

      const builtInQuestions = await loadTest1Questions().catch(() => []);
      const audited: BankAuditResultItem[] = [];

      for (const test of testMap.values()) {
        const isCurrent = Boolean(currentEditingTest && currentEditingTest.id === test.id);
        let qs: Question[] = [];

        if (isCurrent && currentEditingTest) {
          qs = currentEditingTest.questions;
        } else if (customQuestionsMap[test.id] && customQuestionsMap[test.id].length > 0) {
          qs = customQuestionsMap[test.id];
        } else if (Array.isArray(test.questions) && test.questions.length > 0) {
          qs = hydrateQuestionsFromStorage(test.questions);
        } else if (test.id === 'test-1' && builtInQuestions.length > 0) {
          qs = builtInQuestions;
        }

        const report = auditExamQuality({
          testTitle: isCurrent && currentEditingTest ? currentEditingTest.title : test.title,
          audioMode: isCurrent && currentEditingTest ? currentEditingTest.audioMode : test.audioMode,
          audioUrl: isCurrent && currentEditingTest ? currentEditingTest.audioUrl : test.audioUrl,
          partAudioUrls:
            isCurrent && currentEditingTest ? currentEditingTest.partAudioUrls : test.partAudioUrls,
          questions: qs,
          writingTasks:
            isCurrent && currentEditingTest ? currentEditingTest.writingTasks : test.writingTasks,
          speakingTasks:
            isCurrent && currentEditingTest ? currentEditingTest.speakingTasks : test.speakingTasks,
        });

        audited.push({
          testId: test.id,
          testTitle: isCurrent && currentEditingTest ? currentEditingTest.title || test.title : test.title,
          isDraft: isDraftTest(test),
          questionCount: qs.length,
          report,
        });
      }

      // Sort: tests with most critical warnings (a/b) or errors first
      audited.sort((a, b) => {
        const scoreA =
          (a.report.ruleCounts.answer_explanation_mismatch +
            a.report.ruleCounts.contradictory_explanation) *
            100 +
          a.report.errorCount * 10 +
          a.report.warningCount;
        const scoreB =
          (b.report.ruleCounts.answer_explanation_mismatch +
            b.report.ruleCounts.contradictory_explanation) *
            100 +
          b.report.errorCount * 10 +
          b.report.warningCount;
        return scoreB - scoreA;
      });

      setResults(audited);
      const initialExpand: Record<string, boolean> = {};
      audited.forEach((item, idx) => {
        if (idx < 2 && item.report.issues.length > 0) {
          initialExpand[item.testId] = true;
        }
      });
      setExpandedTestIds(initialExpand);
    } catch (err: any) {
      setScanError(err?.message || 'Không thể quét kho đề lúc này.');
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      runFullBankScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const totals = useMemo(() => {
    const counts: Record<ExamAuditRuleCode, number> = {
      missing_data: 0,
      missing_audio_or_script: 0,
      contradictory_explanation: 0,
      answer_explanation_mismatch: 0,
      missing_explanation_or_evidence: 0,
    };
    let totalErrors = 0;
    let totalWarnings = 0;
    results.forEach((r) => {
      totalErrors += r.report.errorCount;
      totalWarnings += r.report.warningCount;
      (Object.keys(counts) as ExamAuditRuleCode[]).forEach((k) => {
        counts[k] += r.report.ruleCounts[k];
      });
    });
    return { counts, totalErrors, totalWarnings };
  }, [results]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-5">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-3xl bg-white border-2 border-slate-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-2xl bg-amber-100 border-2 border-amber-300 text-amber-800 flex items-center justify-center shrink-0">
              <ScanSearch className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                Quét Chất Lượng Toàn Bộ Kho Đề ({results.length} đề)
              </h2>
              <p className="text-xs font-semibold text-slate-500">
                Chỉ CẢNH BÁO để giáo viên rà soát thủ công — hệ thống tuyệt đối không tự động sửa đáp án.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isScanning}
              onClick={runFullBankScan}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-200 bg-white hover:border-[#58CC02] px-3 py-1.5 text-xs font-black text-slate-700 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Đang quét...' : 'Quét lại'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-500 hover:bg-slate-200 cursor-pointer"
              aria-label="Đóng bảng quét kho đề"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Filter Chips */}
        <div className="border-b border-slate-200 px-5 py-3 bg-white flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRuleFilter('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all cursor-pointer tabular-nums ${
              ruleFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Tất cả ({totals.totalErrors + totals.totalWarnings})
          </button>

          {(
            [
              'contradictory_explanation',
              'answer_explanation_mismatch',
              'missing_explanation_or_evidence',
              'missing_data',
              'missing_audio_or_script',
            ] as ExamAuditRuleCode[]
          ).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setRuleFilter(code)}
              className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all cursor-pointer tabular-nums ${
                ruleFilter === code
                  ? 'bg-amber-600 text-white border-amber-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {RULE_LABELS[code]} ({totals.counts[code]})
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/50">
          {isScanning ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 animate-pulse"
                >
                  <div className="h-5 w-64 rounded bg-slate-200" />
                  <div className="h-3.5 w-96 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          ) : scanError ? (
            <div className="rounded-2xl border-2 border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-800 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{scanError}</span>
            </div>
          ) : results.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-bold text-slate-500">
              Không tìm thấy bộ đề nào trong kho đề để quét.
            </div>
          ) : (
            results.map((item) => {
              const filteredIssues =
                ruleFilter === 'all'
                  ? item.report.issues
                  : item.report.issues.filter((iss) => iss.ruleCode === ruleFilter);

              const isExpanded = Boolean(expandedTestIds[item.testId]);
              const criticalCount =
                item.report.ruleCounts.contradictory_explanation +
                item.report.ruleCounts.answer_explanation_mismatch;

              return (
                <div
                  key={item.testId}
                  className="rounded-2xl border-2 border-slate-200 bg-white overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 bg-white">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTestIds((prev) => ({
                          ...prev,
                          [item.testId]: !prev[item.testId],
                        }))
                      }
                      className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                    >
                      {filteredIssues.length === 0 ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                      ) : criticalCount > 0 || item.report.errorCount > 0 ? (
                        <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
                      ) : (
                        <AlertCircle className="h-5 w-5 text-amber-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-sm text-slate-900 truncate">
                            {item.testTitle}
                          </span>
                          {item.isDraft && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-black">
                              Bản nháp
                            </span>
                          )}
                          <span className="text-xs font-bold text-slate-400">
                            ({item.questionCount} câu)
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-black tabular-nums">
                          {item.report.issues.length === 0 ? (
                            <span className="text-emerald-700">Đạt chuẩn 100% — Không có cảnh báo</span>
                          ) : (
                            <>
                              {item.report.ruleCounts.contradictory_explanation > 0 && (
                                <span className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-800">
                                  {item.report.ruleCounts.contradictory_explanation} mâu thuẫn (a)
                                </span>
                              )}
                              {item.report.ruleCounts.answer_explanation_mismatch > 0 && (
                                <span className="px-2 py-0.5 rounded-lg bg-orange-100 text-orange-900">
                                  {item.report.ruleCounts.answer_explanation_mismatch} lệch đáp án (b)
                                </span>
                              )}
                              {item.report.ruleCounts.missing_explanation_or_evidence > 0 && (
                                <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900">
                                  {item.report.ruleCounts.missing_explanation_or_evidence} thiếu giải thích/trích dẫn (c)
                                </span>
                              )}
                              {item.report.errorCount > 0 && (
                                <span className="px-2 py-0.5 rounded-lg bg-red-100 text-red-800">
                                  {item.report.errorCount} lỗi thiếu dữ liệu
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {onOpenTestForEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenTestForEdit(item.testId);
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 hover:bg-emerald-50 hover:border-[#58CC02] px-3 py-1.5 text-xs font-black text-slate-800 cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5 text-[#58CC02]" />
                          <span>Mở sửa đề</span>
                        </button>
                      )}
                      {filteredIssues.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTestIds((prev) => ({
                              ...prev,
                              [item.testId]: !prev[item.testId],
                            }))
                          }
                          className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                          aria-label={isExpanded ? 'Thu gọn chi tiết' : 'Mở rộng chi tiết'}
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && filteredIssues.length > 0 && (
                    <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 space-y-2 max-h-72 overflow-y-auto">
                      {filteredIssues.map((iss) => (
                        <div
                          key={`${item.testId}-${iss.id}`}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-black text-slate-900">{iss.label}</span>
                              <span
                                className={`px-2 py-0.5 rounded-lg border text-[11px] font-black ${
                                  RULE_BADGE_CLASS[iss.ruleCode]
                                }`}
                              >
                                {RULE_LABELS[iss.ruleCode]}
                              </span>
                            </div>
                            <p className="text-slate-600 font-medium">{iss.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
