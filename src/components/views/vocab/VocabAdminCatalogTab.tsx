import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Database,
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  RefreshCw,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  ClipboardPaste,
  Save,
  X,
  Layers,
  BookOpen,
  ShieldAlert,
  Link2,
  Unlink,
  FileSpreadsheet,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import {
  MAX_WORDS_PER_CATALOG_SET,
  VOCAB_PATH_GROUP_META,
  VOCAB_PATH_GROUP_ORDER,
  VocabCatalogPath,
  VocabCatalogSet,
  VocabCatalogSheetRow,
  VocabPathGroup,
  VocabPathLevel,
} from '../../../types/vocabCatalog';
import {
  fetchAdminVocabCatalog,
  saveVocabPath,
  deleteVocabPath,
  toggleVocabPathPublished,
  reorderVocabPathSets,
  saveVocabSet,
  deleteVocabSet,
  toggleVocabSetPublished,
  migrateOfficial15TopicsToFirestore,
} from '../../../services/vocabCatalogService';
import {
  buildStableCatalogItems,
  generateSafeCatalogId,
  itemsToCatalogSheetRows,
  parseGoogleSheetsVocabTsv,
  validateCatalogSheetRows,
} from '../../../utils/vocabSheetParser';

export interface VocabAdminCatalogTabProps {
  onCatalogMutated?: () => void;
}

const ISSUE_LABELS: Record<string, string> = {
  missing_word: 'Thiếu từ',
  missing_meaning: 'Thiếu nghĩa',
  duplicate_word: 'Trùng từ',
  exceeds_limit: `Vượt ${MAX_WORDS_PER_CATALOG_SET} từ`,
};

export const VocabAdminCatalogTab: React.FC<VocabAdminCatalogTabProps> = ({
  onCatalogMutated,
}) => {
  const { isAdmin } = useAuth();

  const [version, setVersion] = useState<number>(0);
  const [updatedAt, setUpdatedAt] = useState<number>(0);
  const [paths, setPaths] = useState<VocabCatalogPath[]>([]);
  const [sets, setSets] = useState<VocabCatalogSet[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);

  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Inline confirmation states (avoid window.confirm in iframe)
  const [confirmMigrate, setConfirmMigrate] = useState<boolean>(false);
  const [confirmDeletePathId, setConfirmDeletePathId] = useState<string | null>(null);
  const [confirmDeleteSetId, setConfirmDeleteSetId] = useState<string | null>(null);

  // Path Editor Modal State
  const [editingPath, setEditingPath] = useState<VocabCatalogPath | null>(null);
  const [isNewPath, setIsNewPath] = useState<boolean>(false);

  // Set Editor Modal State
  const [editingSet, setEditingSet] = useState<VocabCatalogSet | null>(null);
  const [isNewSet, setIsNewSet] = useState<boolean>(false);
  const [setAttachPathId, setSetAttachPathId] = useState<string>('');
  const [sheetRawText, setSheetRawText] = useState<string>('');
  const [skipHeaderRow, setSkipHeaderRow] = useState<boolean>(false);
  const [pasteMode, setPasteMode] = useState<'replace' | 'append'>('replace');
  const [sheetRows, setSheetRows] = useState<VocabCatalogSheetRow[]>([]);

  // Attach existing set to selected path
  const [existingSetToAttach, setExistingSetToAttach] = useState<string>('');

  const showBanner = useCallback((type: 'success' | 'error', message: string) => {
    setStatusBanner({ type, message });
  }, []);

  const loadCatalog = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoading(true);
    try {
      const data = await fetchAdminVocabCatalog();
      setVersion(data.version);
      setUpdatedAt(data.updatedAt);
      setPaths(data.paths);
      setSets(data.sets);
      setSelectedPathId((prev) => {
        if (prev && data.paths.some((p) => p.id === prev)) return prev;
        return data.paths[0]?.id || null;
      });
    } catch (err: any) {
      showBanner('error', `Không tải được kho từ vựng hệ thống: ${err?.message || 'Lỗi kết nối'}`);
    } finally {
      setIsLoading(false);
    }
  }, [isAdmin, showBanner]);

  useEffect(() => {
    if (isAdmin) {
      loadCatalog();
    }
  }, [isAdmin, loadCatalog]);

  const setById = useMemo(() => {
    const map = new Map<string, VocabCatalogSet>();
    sets.forEach((s) => map.set(s.id, s));
    return map;
  }, [sets]);

  const selectedPath = useMemo(
    () => paths.find((p) => p.id === selectedPathId) || null,
    [paths, selectedPathId]
  );

  const selectedPathSets = useMemo(() => {
    if (!selectedPath) return [];
    return selectedPath.setIds
      .map((id) => setById.get(id))
      .filter((s): s is VocabCatalogSet => Boolean(s));
  }, [selectedPath, setById]);

  const attachableSets = useMemo(() => {
    if (!selectedPath) return [];
    const currentIds = new Set(selectedPath.setIds);
    return sets.filter((s) => !currentIds.has(s.id));
  }, [selectedPath, sets]);

  const orphanedSets = useMemo(() => {
    const referenced = new Set<string>();
    paths.forEach((p) => p.setIds.forEach((id) => referenced.add(id)));
    return sets.filter((s) => !referenced.has(s.id));
  }, [paths, sets]);

  const sheetStats = useMemo(() => {
    let errorCount = 0;
    let duplicateCount = 0;
    let missingMeaningCount = 0;
    let missingWordCount = 0;
    let overLimitCount = 0;

    sheetRows.forEach((r) => {
      if (r.issues.length > 0) errorCount++;
      if (r.issues.includes('duplicate_word')) duplicateCount++;
      if (r.issues.includes('missing_meaning')) missingMeaningCount++;
      if (r.issues.includes('missing_word')) missingWordCount++;
      if (r.issues.includes('exceeds_limit')) overLimitCount++;
    });

    return {
      total: sheetRows.length,
      valid: sheetRows.length - errorCount,
      errorCount,
      duplicateCount,
      missingMeaningCount,
      missingWordCount,
      overLimitCount,
    };
  }, [sheetRows]);

  // Strict admin-only gate
  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border-2 border-rose-200 dark:border-rose-800 rounded-3xl p-8 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
        <h3 className="text-lg font-black text-slate-900 dark:text-white">
          Chỉ quản trị viên mới được truy cập
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Khu vực quản trị Kho từ vựng hệ thống chỉ dành cho tài khoản Admin.
        </p>
      </div>
    );
  }

  // --- Migration Handler ---
  const handleMigrate15Topics = async () => {
    setIsBusy(true);
    setConfirmMigrate(false);
    try {
      const res = await migrateOfficial15TopicsToFirestore();
      if (res.ok) {
        showBanner(
          'success',
          `Đã chuyển ${res.setsCount} chủ đề (${res.totalWords} từ) và ${res.pathsCount} lộ trình lên Firestore với đúng ID hiện có (catalog v${res.version}).`
        );
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Chuyển 15 chủ đề thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Path CRUD ---
  const handleOpenCreatePath = () => {
    setIsNewPath(true);
    setEditingPath({
      id: '',
      title: '',
      description: '',
      group: 'topic',
      level: 'B1',
      difficulty: 2,
      order: paths.length,
      setIds: [],
      published: false,
      updatedAt: Date.now(),
    });
  };

  const handleOpenEditPath = (path: VocabCatalogPath) => {
    setIsNewPath(false);
    setEditingPath({ ...path });
  };

  const handleSavePath = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPath) return;
    if (!editingPath.title.trim()) {
      showBanner('error', 'Vui lòng nhập tên lộ trình.');
      return;
    }

    setIsBusy(true);
    try {
      const finalId = isNewPath
        ? generateSafeCatalogId('path', editingPath.title)
        : editingPath.id;
      const res = await saveVocabPath({
        ...editingPath,
        id: finalId,
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setEditingPath(null);
        showBanner(
          'success',
          `${isNewPath ? 'Đã tạo' : 'Đã cập nhật'} lộ trình "${editingPath.title.trim()}" (catalog v${res.version}).`
        );
        await loadCatalog();
        setSelectedPathId(finalId);
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Lưu lộ trình thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeletePath = async (pathId: string) => {
    setIsBusy(true);
    setConfirmDeletePathId(null);
    try {
      const res = await deleteVocabPath(pathId);
      if (res.ok) {
        showBanner('success', `Đã xóa lộ trình (catalog v${res.version}).`);
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Xóa lộ trình thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleTogglePathPublished = async (path: VocabCatalogPath) => {
    setIsBusy(true);
    try {
      const nextPub = !path.published;
      const res = await toggleVocabPathPublished(path, nextPub);
      if (res.ok) {
        showBanner(
          'success',
          `Đã ${nextPub ? 'xuất bản' : 'ẩn'} lộ trình "${path.title}" (catalog v${res.version}).`
        );
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Cập nhật trạng thái lộ trình thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Reorder Sets inside Path ---
  const handleMoveSetInPath = async (index: number, direction: -1 | 1) => {
    if (!selectedPath) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedPath.setIds.length) return;

    const nextIds = [...selectedPath.setIds];
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIdx, 0, moved);

    // Optimistic UI update
    setPaths((prev) =>
      prev.map((p) => (p.id === selectedPath.id ? { ...p, setIds: nextIds } : p))
    );

    setIsBusy(true);
    try {
      const res = await reorderVocabPathSets(selectedPath, nextIds, sets);
      if (res.ok) {
        showBanner('success', `Đã cập nhật thứ tự bộ từ (catalog v${res.version}).`);
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Không thể đổi thứ tự bộ từ.');
        await loadCatalog();
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleAttachExistingSet = async () => {
    if (!selectedPath || !existingSetToAttach) return;
    if (selectedPath.setIds.includes(existingSetToAttach)) return;
    setIsBusy(true);
    try {
      const res = await saveVocabPath({
        ...selectedPath,
        setIds: [...selectedPath.setIds, existingSetToAttach],
        updatedAt: Date.now(),
      });
      if (res.ok) {
        setExistingSetToAttach('');
        showBanner('success', `Đã gắn bộ từ vào lộ trình (catalog v${res.version}).`);
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Không thể gắn bộ từ.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDetachSetFromPath = async (setId: string) => {
    if (!selectedPath) return;
    setIsBusy(true);
    try {
      const res = await saveVocabPath({
        ...selectedPath,
        setIds: selectedPath.setIds.filter((id) => id !== setId),
        updatedAt: Date.now(),
      });
      if (res.ok) {
        showBanner('success', `Đã gỡ bộ từ khỏi lộ trình (catalog v${res.version}).`);
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Không thể gỡ bộ từ khỏi lộ trình.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Set CRUD & Google Sheets Paste ---
  const handleOpenCreateSet = (pathId: string) => {
    const parent = paths.find((p) => p.id === pathId);
    setIsNewSet(true);
    setSetAttachPathId(pathId);
    setEditingSet({
      id: '',
      title: '',
      description: '',
      pathId,
      order: parent ? parent.setIds.length : 0,
      items: [],
      wordCount: 0,
      published: false,
      updatedAt: Date.now(),
    });
    setSheetRawText('');
    setSkipHeaderRow(false);
    setPasteMode('replace');
    setSheetRows([]);
  };

  const handleOpenEditSet = (setItem: VocabCatalogSet) => {
    setIsNewSet(false);
    setSetAttachPathId(setItem.pathId || selectedPath?.id || '');
    setEditingSet({ ...setItem });
    setSheetRawText('');
    setSkipHeaderRow(false);
    setPasteMode('replace');
    setSheetRows(itemsToCatalogSheetRows(setItem.items || []));
  };

  const handleParsePastedSheet = () => {
    if (!sheetRawText.trim()) {
      showBanner('error', 'Vui lòng dán dữ liệu copy từ Google Sheets trước khi phân tích.');
      return;
    }
    const parsed = parseGoogleSheetsVocabTsv(sheetRawText, {
      skipHeader: skipHeaderRow,
      delimiter: '\t',
    });

    if (pasteMode === 'append' && sheetRows.length > 0) {
      const combined = validateCatalogSheetRows([
        ...sheetRows.map(({ issues: _issues, ...rest }) => rest),
        ...parsed.map(({ issues: _issues, ...rest }) => rest),
      ]);
      setSheetRows(combined);
    } else {
      setSheetRows(parsed);
    }
  };

  const handleUpdateSheetRowField = (
    rowId: string,
    field: keyof Omit<VocabCatalogSheetRow, 'rowId' | 'sourceRowIndex' | 'existingItemId' | 'issues'>,
    value: string
  ) => {
    setSheetRows((prev) => {
      const updated = prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const { issues: _issues, ...rest } = r;
        return {
          ...rest,
          [field]: value,
        };
      });
      return validateCatalogSheetRows(updated);
    });
  };

  const handleDeleteSheetRow = (rowId: string) => {
    setSheetRows((prev) => {
      const remaining = prev
        .filter((r) => r.rowId !== rowId)
        .map(({ issues: _issues, ...rest }) => rest);
      return validateCatalogSheetRows(remaining);
    });
  };

  const handleAddEmptySheetRow = () => {
    setSheetRows((prev) => {
      const base = prev.map(({ issues: _issues, ...rest }) => rest);
      base.push({
        rowId: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sourceRowIndex: base.length + 1,
        word: '',
        meaningVi: '',
        phonetic: '',
        partOfSpeech: 'n',
        exampleEn: '',
        exampleVi: '',
      });
      return validateCatalogSheetRows(base);
    });
  };

  const handleRemoveErrorRows = () => {
    setSheetRows((prev) => {
      const clean = prev
        .filter((r) => r.issues.length === 0)
        .map(({ issues: _issues, ...rest }) => rest);
      return validateCatalogSheetRows(clean);
    });
  };

  const handleSaveSet = async () => {
    if (!editingSet) return;
    if (!editingSet.title.trim()) {
      showBanner('error', 'Vui lòng nhập tên bộ từ.');
      return;
    }
    if (sheetRows.length > MAX_WORDS_PER_CATALOG_SET) {
      showBanner(
        'error',
        `Mỗi bộ từ tối đa ${MAX_WORDS_PER_CATALOG_SET} từ (hiện có ${sheetRows.length} dòng).`
      );
      return;
    }
    if (sheetStats.errorCount > 0) {
      showBanner(
        'error',
        `Còn ${sheetStats.errorCount} dòng lỗi (thiếu từ/nghĩa hoặc trùng từ). Hãy sửa hoặc bấm "Bỏ dòng lỗi" trước khi lưu.`
      );
      return;
    }

    setIsBusy(true);
    try {
      const finalSetId = isNewSet
        ? generateSafeCatalogId('set', editingSet.title)
        : editingSet.id;
      const attachPath = paths.find((p) => p.id === setAttachPathId);
      const stableItems = buildStableCatalogItems(
        finalSetId,
        editingSet.title.trim(),
        sheetRows,
        {
          level: attachPath?.level || 'B1',
          existingItems: editingSet.items,
        }
      );

      const res = await saveVocabSet(
        {
          ...editingSet,
          id: finalSetId,
          pathId: setAttachPathId || editingSet.pathId || '',
          items: stableItems,
          wordCount: stableItems.length,
          updatedAt: Date.now(),
        },
        {
          attachToPath: isNewSet ? attachPath : undefined,
        }
      );

      if (res.ok) {
        setEditingSet(null);
        showBanner(
          'success',
          `${isNewSet ? 'Đã tạo' : 'Đã lưu'} bộ từ "${editingSet.title.trim()}" (${stableItems.length} từ, catalog v${res.version}).`
        );
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Lưu bộ từ thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleSetPublished = async (setItem: VocabCatalogSet) => {
    setIsBusy(true);
    try {
      const nextPub = !setItem.published;
      const res = await toggleVocabSetPublished(setItem, nextPub);
      if (res.ok) {
        showBanner(
          'success',
          `Đã ${nextPub ? 'xuất bản' : 'ẩn'} bộ từ "${setItem.title}" (catalog v${res.version}).`
        );
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Cập nhật trạng thái bộ từ thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteSet = async (setId: string) => {
    setIsBusy(true);
    setConfirmDeleteSetId(null);
    try {
      const res = await deleteVocabSet(setId, paths);
      if (res.ok) {
        showBanner('success', `Đã xóa bộ từ (catalog v${res.version}).`);
        await loadCatalog();
        onCatalogMutated?.();
      } else {
        showBanner('error', res.error || 'Xóa bộ từ thất bại.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Admin Control Header */}
      <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-indigo-100 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <Database className="w-5 h-5" />
            </div>
            <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
              Kho từ vựng hệ thống
            </h2>
            <span className="px-2.5 py-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-black text-slate-700 dark:text-slate-200">
              v{version}
            </span>
          </div>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Quản lý lộ trình (`vocab_paths`) và bộ từ (`vocab_sets`, tối đa {MAX_WORDS_PER_CATALOG_SET}{' '}
            từ/bộ) trên Firestore. Hiện có{' '}
            <strong className="text-slate-800 dark:text-slate-200">{paths.length} lộ trình</strong> •{' '}
            <strong className="text-slate-800 dark:text-slate-200">{sets.length} bộ từ</strong>
            {updatedAt > 0 && (
              <> • Cập nhật {new Date(updatedAt).toLocaleString('vi-VN')}</>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setConfirmMigrate(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-amber-100 dark:bg-amber-950/50 hover:bg-amber-200/80 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 border-2 border-amber-300 dark:border-amber-700 text-xs font-black transition-all cursor-pointer disabled:opacity-50"
          >
            <UploadCloud className="w-4 h-4" />
            Chuyển 15 chủ đề hiện có lên Firestore
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={handleOpenCreatePath}
            className="btn-duo-green inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-black cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Tạo lộ trình
          </button>

          <button
            type="button"
            disabled={isLoading || isBusy}
            onClick={loadCatalog}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-2 border-slate-200 dark:border-slate-700 text-xs font-black cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
        </div>
      </div>

      {/* Inline Migration Confirmation Box */}
      {confirmMigrate && (
        <div className="rounded-3xl bg-amber-50 dark:bg-amber-950/40 border-2 border-amber-300 dark:border-amber-700 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-black text-amber-900 dark:text-amber-200">
              Xác nhận chuyển 15 chủ đề mặc định lên Firestore?
            </h3>
            <p className="text-xs font-semibold text-amber-800/90 dark:text-amber-300/90">
              Hệ thống sẽ ghi 15 bộ từ (`deck_official_topic_01` → `deck_official_topic_15`) với{' '}
              <strong>đúng ID bộ và ID từ hiện có</strong> để học viên giữ nguyên 100% tiến độ SRS,
              đồng thời tạo 4 lộ trình mặc định và tăng `settings/vocab_catalog.version`.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmMigrate(false)}
              className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleMigrate15Topics}
              className="btn-duo-green px-4 py-2 rounded-xl text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {isBusy ? 'Đang chuyển...' : 'Xác nhận chuyển'}
            </button>
          </div>
        </div>
      )}

      {/* Status Notification Banner */}
      {statusBanner && (
        <div
          className={`rounded-2xl p-3.5 border-2 flex items-center justify-between gap-3 text-xs font-bold ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <span>{statusBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Workspace: Paths (Left) & Sets in Selected Path (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Roadmaps List */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#58CC02]" />
              Danh sách lộ trình ({paths.length})
            </h3>
          </div>

          {isLoading ? (
            <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700 rounded-3xl p-8 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
              Đang tải dữ liệu từ Firestore...
            </div>
          ) : paths.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-3xl p-6 text-center space-y-3">
              <p className="text-sm font-black text-slate-800 dark:text-slate-100">
                Chưa có lộ trình nào trên Firestore
              </p>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Bấm <strong>"Chuyển 15 chủ đề hiện có lên Firestore"</strong> để khởi tạo nhanh từ bộ
                chuẩn, hoặc tạo lộ trình mới.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {paths.map((path) => {
                const isSelected = path.id === selectedPathId;
                const pathWordCount = path.setIds.reduce(
                  (sum, sid) => sum + (setById.get(sid)?.wordCount || 0),
                  0
                );

                return (
                  <div
                    key={path.id}
                    onClick={() => setSelectedPathId(path.id)}
                    className={`rounded-3xl p-4 border-2 border-b-4 transition-all cursor-pointer space-y-3 ${
                      isSelected
                        ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-[#58CC02] border-b-[#46A302]'
                        : 'bg-white dark:bg-slate-900 border-[#E5E5E5] dark:border-slate-700 border-b-[#CECECE] dark:border-b-slate-800 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-[11px] font-black">
                            {path.level}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold">
                            {VOCAB_PATH_GROUP_META[path.group]?.label || path.group}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
                            Độ khó {path.difficulty}/5
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-black ${
                              path.published
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {path.published ? 'Đang xuất bản' : 'Đang ẩn'}
                          </span>
                        </div>
                        <h4 className="text-sm font-black text-slate-900 dark:text-white truncate">
                          {path.title}
                        </h4>
                        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 line-clamp-2">
                          {path.description || 'Chưa có mô tả'}
                        </p>
                        <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          {path.setIds.length} bộ • {pathWordCount} từ • Thứ tự #{path.order}
                        </div>
                      </div>
                    </div>

                    {/* Path Actions */}
                    <div
                      className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/80 dark:border-slate-700/80"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTogglePathPublished(path)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-black border cursor-pointer disabled:opacity-50 ${
                          path.published
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200'
                            : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700 hover:bg-emerald-200'
                        }`}
                      >
                        {path.published ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            Ẩn
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            Xuất bản
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleOpenEditPath(path)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-black bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Sửa
                      </button>

                      {confirmDeletePathId === path.id ? (
                        <div className="inline-flex items-center gap-1 ml-auto">
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePathId(null)}
                            className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeletePath(path.id)}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer"
                          >
                            Xác nhận xóa
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeletePathId(path.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-black bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 cursor-pointer ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Xóa
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Orphaned Sets Section (if any exist outside paths) */}
          {orphanedSets.length > 0 && (
            <div className="bg-slate-50 dark:bg-slate-900/70 border-2 border-slate-200 dark:border-slate-700 rounded-3xl p-4 space-y-2.5">
              <h4 className="text-xs font-black text-slate-700 dark:text-slate-200">
                Bộ từ chưa gắn vào lộ trình ({orphanedSets.length})
              </h4>
              <div className="space-y-2">
                {orphanedSets.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 bg-white dark:bg-slate-800 p-2.5 rounded-2xl border border-slate-200 dark:border-slate-700"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {s.title}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {s.wordCount} từ • {s.published ? 'Xuất bản' : 'Đang ẩn'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenEditSet(s)}
                        className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Sửa
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteSet(s.id)}
                        className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-[11px] font-bold text-rose-600 dark:text-rose-300 cursor-pointer"
                      >
                        Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Ordered Sets inside Selected Path */}
        <div className="lg:col-span-7 space-y-3">
          {!selectedPath ? (
            <div className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700 rounded-3xl p-8 text-center text-sm font-bold text-slate-500 dark:text-slate-400">
              Chọn một lộ trình bên trái để quản lý các bộ từ và thứ tự học.
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 border-b-4 border-b-[#CECECE] dark:border-b-slate-800 rounded-3xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#1CB0F6] shrink-0" />
                    <h3 className="text-base font-black text-slate-900 dark:text-white truncate">
                      Bộ từ trong: {selectedPath.title}
                    </h3>
                  </div>
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Dùng nút Lên / Xuống để sắp xếp thứ tự học của các bộ trong lộ trình.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleOpenCreateSet(selectedPath.id)}
                  className="btn-duo-blue inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-black shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  Tạo bộ từ mới
                </button>
              </div>

              {/* Attach Existing Set Picker */}
              {attachableSets.length > 0 && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-50 dark:bg-slate-800/70 p-3 rounded-2xl border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                    <Link2 className="w-4 h-4 text-sky-500" />
                    Gắn bộ có sẵn:
                  </div>
                  <select
                    value={existingSetToAttach}
                    onChange={(e) => setExistingSetToAttach(e.target.value)}
                    className="flex-1 text-xs font-bold px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100"
                  >
                    <option value="">-- Chọn bộ từ đã tồn tại --</option>
                    {attachableSets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} ({s.wordCount} từ)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!existingSetToAttach || isBusy}
                    onClick={handleAttachExistingSet}
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Gắn vào lộ trình
                  </button>
                </div>
              )}

              {/* Ordered Sets List */}
              {selectedPathSets.length === 0 ? (
                <div className="p-8 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 text-center space-y-2">
                  <p className="text-sm font-black text-slate-700 dark:text-slate-200">
                    Lộ trình này chưa có bộ từ nào
                  </p>
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Bấm "Tạo bộ từ mới" để dán dữ liệu từ Google Sheets hoặc gắn bộ từ đã có.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {selectedPathSets.map((setItem, idx) => (
                    <div
                      key={setItem.id}
                      className="rounded-2xl p-3.5 bg-slate-50/80 dark:bg-slate-800/60 border-2 border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {/* Up/Down Reorder Controls */}
                        <div className="flex flex-col items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0 || isBusy}
                            onClick={() => handleMoveSetInPath(idx, -1)}
                            title="Di chuyển lên"
                            aria-label="Di chuyển lên"
                            className="p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                            #{idx + 1}
                          </span>
                          <button
                            type="button"
                            disabled={idx === selectedPathSets.length - 1 || isBusy}
                            onClick={() => handleMoveSetInPath(idx, 1)}
                            title="Di chuyển xuống"
                            aria-label="Di chuyển xuống"
                            className="p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="text-sm font-black text-slate-900 dark:text-white truncate">
                              {setItem.title}
                            </h4>
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${
                                setItem.published
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {setItem.published ? 'Xuất bản' : 'Đang ẩn'}
                            </span>
                          </div>
                          {setItem.description && (
                            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 line-clamp-1">
                              {setItem.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            <span className="text-slate-700 dark:text-slate-200">
                              {setItem.wordCount}/{MAX_WORDS_PER_CATALOG_SET} từ
                            </span>
                            <span>•</span>
                            <span className="font-mono text-[10px] bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                              {setItem.id}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Set Actions */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleSetPublished(setItem)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-black border cursor-pointer disabled:opacity-50 ${
                            setItem.published
                              ? 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                              : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                          }`}
                        >
                          {setItem.published ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              Ẩn
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              Xuất bản
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenEditSet(setItem)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-black bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 cursor-pointer"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          Sửa / Dán Sheets
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDetachSetFromPath(setItem.id)}
                          title="Gỡ bộ từ khỏi lộ trình này (không xóa bộ từ)"
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] font-black bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                        </button>

                        {confirmDeleteSetId === setItem.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSetId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteSet(setItem.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer"
                            >
                              Xóa hẳn
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteSetId(setItem.id)}
                            title="Xóa hẳn bộ từ"
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] font-black bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Modal: Create / Edit Roadmap (vocab_paths) */}
      {editingPath && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <form
            onSubmit={handleSavePath}
            className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                {isNewPath ? 'Tạo lộ trình từ vựng mới' : 'Chỉnh sửa lộ trình từ vựng'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPath(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                  Tên lộ trình *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={editingPath.title}
                  onChange={(e) =>
                    setEditingPath({ ...editingPath, title: e.target.value })
                  }
                  placeholder="VD: Lộ trình Từ vựng VSTEP B2 Học thuật"
                  className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white focus:outline-hidden focus:border-[#58CC02]"
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                  Mô tả ngắn
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={editingPath.description}
                  onChange={(e) =>
                    setEditingPath({ ...editingPath, description: e.target.value })
                  }
                  placeholder="Mô tả mục tiêu và đối tượng của lộ trình..."
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:border-[#58CC02]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                    Nhóm
                  </label>
                  <select
                    value={editingPath.group}
                    onChange={(e) =>
                      setEditingPath({
                        ...editingPath,
                        group: e.target.value as VocabPathGroup,
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    {VOCAB_PATH_GROUP_ORDER.map((g) => (
                      <option key={g} value={g}>
                        {VOCAB_PATH_GROUP_META[g].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                    Trình độ
                  </label>
                  <select
                    value={editingPath.level}
                    onChange={(e) =>
                      setEditingPath({
                        ...editingPath,
                        level: e.target.value as VocabPathLevel,
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="B1">B1</option>
                    <option value="B2">B2</option>
                    <option value="C1">C1</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                    Độ khó (1-5)
                  </label>
                  <select
                    value={editingPath.difficulty}
                    onChange={(e) =>
                      setEditingPath({
                        ...editingPath,
                        difficulty: Number(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    {[1, 2, 3, 4, 5].map((d) => (
                      <option key={d} value={d}>
                        {d}/5
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                    Thứ tự
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={editingPath.order}
                    onChange={(e) =>
                      setEditingPath({
                        ...editingPath,
                        order: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editingPath.published}
                  onChange={(e) =>
                    setEditingPath({ ...editingPath, published: e.target.checked })
                  }
                  className="w-4 h-4 rounded accent-[#58CC02]"
                />
                Xuất bản ngay cho học viên
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setEditingPath(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="btn-duo-green inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-black cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {isBusy ? 'Đang lưu...' : 'Lưu lộ trình'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Create / Edit Vocab Set + Google Sheets Tab-Separated Import */}
      {editingSet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border-2 border-[#E5E5E5] dark:border-slate-700 rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-700 shrink-0">
              <div>
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  {isNewSet ? 'Tạo bộ từ hệ thống mới' : `Chỉnh sửa bộ từ: ${editingSet.title}`}
                </h3>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {isNewSet
                    ? 'ID từ sẽ tự sinh ổn định theo mẫu ${setId}_${slug(từ)} để giữ tiến độ SRS khi nhập lại.'
                    : `Set ID cố định: ${editingSet.id} • Giữ nguyên ID từ cũ để bảo toàn tiến độ học viên.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingSet(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Set Metadata */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                    Tên bộ từ *
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={editingSet.title}
                    onChange={(e) =>
                      setEditingSet({ ...editingSet, title: e.target.value })
                    }
                    placeholder="VD: 01 Personal Identification"
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white focus:outline-hidden focus:border-[#58CC02]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1">
                    Mô tả ngắn
                  </label>
                  <input
                    type="text"
                    maxLength={1000}
                    value={editingSet.description}
                    onChange={(e) =>
                      setEditingSet({ ...editingSet, description: e.target.value })
                    }
                    placeholder="Mô tả nội dung bộ từ..."
                    className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:border-[#58CC02]"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingSet.published}
                  onChange={(e) =>
                    setEditingSet({ ...editingSet, published: e.target.checked })
                  }
                  className="w-4 h-4 rounded accent-[#58CC02]"
                />
                Xuất bản bộ từ này cho học viên
              </label>

              {/* Google Sheets Paste Area */}
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/70 border-2 border-slate-200 dark:border-slate-700 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ClipboardPaste className="w-4 h-4 text-[#1CB0F6]" />
                    <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                      Dán dữ liệu từ Google Sheets (phân cách bằng Tab)
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    Thứ tự cột: Từ → Nghĩa → IPA → Loại từ (n/v/adj/adv/phr) → Ví dụ EN → Dịch ví dụ
                  </span>
                </div>

                <textarea
                  rows={5}
                  value={sheetRawText}
                  onChange={(e) => setSheetRawText(e.target.value)}
                  placeholder={
                    'receipt\thóa đơn, biên lai\t/rɪˈsiːt/\tn\tKeep your receipt carefully.\tHãy giữ biên lai cẩn thận.\nborrow\tmượn\t/ˈbɒr.əʊ/\tv\tCan I borrow your pen?\tTôi mượn bút bạn được không?'
                  }
                  className="w-full px-3 py-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-[#1CB0F6]"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs font-bold text-slate-700 dark:text-slate-200">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipHeaderRow}
                        onChange={(e) => setSkipHeaderRow(e.target.checked)}
                        className="accent-[#1CB0F6]"
                      />
                      Bỏ dòng tiêu đề đầu
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="pasteMode"
                        checked={pasteMode === 'replace'}
                        onChange={() => setPasteMode('replace')}
                        className="accent-[#1CB0F6]"
                      />
                      Thay toàn bộ bảng
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="pasteMode"
                        checked={pasteMode === 'append'}
                        onChange={() => setPasteMode('append')}
                        className="accent-[#1CB0F6]"
                      />
                      Nối thêm vào cuối
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddEmptySheetRow}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                    >
                      + Thêm dòng
                    </button>
                    <button
                      type="button"
                      onClick={handleParsePastedSheet}
                      className="btn-duo-blue inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-black cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Phân tích & Xem trước
                    </button>
                  </div>
                </div>
              </div>

              {/* Validation Summary & Preview Table */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-black">
                    <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100">
                      Tổng: {sheetStats.total}/{MAX_WORDS_PER_CATALOG_SET} từ
                    </span>
                    <span className="px-2.5 py-1 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                      Hợp lệ: {sheetStats.valid}
                    </span>
                    {sheetStats.errorCount > 0 && (
                      <span className="px-2.5 py-1 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                        Lỗi: {sheetStats.errorCount} dòng
                        {sheetStats.missingMeaningCount > 0 &&
                          ` (${sheetStats.missingMeaningCount} thiếu nghĩa)`}
                        {sheetStats.duplicateCount > 0 &&
                          ` (${sheetStats.duplicateCount} trùng từ)`}
                      </span>
                    )}
                  </div>

                  {sheetStats.errorCount > 0 && (
                    <button
                      type="button"
                      onClick={handleRemoveErrorRows}
                      className="px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer"
                    >
                      Loại bỏ {sheetStats.errorCount} dòng lỗi
                    </button>
                  )}
                </div>

                {sheetRows.length === 0 ? (
                  <div className="p-6 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
                    Chưa có từ nào trong bảng xem trước. Hãy dán từ Google Sheets ở trên rồi bấm "Phân tích & Xem trước".
                  </div>
                ) : (
                  <div className="border-2 border-slate-200 dark:border-slate-700 rounded-2xl overflow-x-auto max-h-80">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-100 dark:bg-slate-800 sticky top-0 z-10 text-[11px] font-black text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="px-2.5 py-2 w-10">#</th>
                          <th className="px-2.5 py-2 min-w-[130px]">Từ *</th>
                          <th className="px-2.5 py-2 min-w-[160px]">Nghĩa *</th>
                          <th className="px-2.5 py-2 min-w-[110px]">IPA</th>
                          <th className="px-2.5 py-2 w-24">Loại từ</th>
                          <th className="px-2.5 py-2 min-w-[180px]">Ví dụ EN</th>
                          <th className="px-2.5 py-2 min-w-[180px]">Dịch ví dụ</th>
                          <th className="px-2.5 py-2 min-w-[120px]">Trạng thái</th>
                          <th className="px-2 py-2 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                        {sheetRows.map((row, idx) => {
                          const hasErr = row.issues.length > 0;
                          return (
                            <tr
                              key={row.rowId}
                              className={
                                hasErr
                                  ? 'bg-rose-50/90 dark:bg-rose-950/35'
                                  : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              }
                            >
                              <td className="px-2.5 py-1.5 font-bold text-slate-400">{idx + 1}</td>
                              <td className="px-1.5 py-1.5">
                                <input
                                  type="text"
                                  value={row.word}
                                  onChange={(e) =>
                                    handleUpdateSheetRowField(row.rowId, 'word', e.target.value)
                                  }
                                  className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold text-slate-900 dark:text-white"
                                />
                              </td>
                              <td className="px-1.5 py-1.5">
                                <input
                                  type="text"
                                  value={row.meaningVi}
                                  onChange={(e) =>
                                    handleUpdateSheetRowField(
                                      row.rowId,
                                      'meaningVi',
                                      e.target.value
                                    )
                                  }
                                  className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-semibold text-slate-900 dark:text-white"
                                />
                              </td>
                              <td className="px-1.5 py-1.5">
                                <input
                                  type="text"
                                  value={row.phonetic}
                                  onChange={(e) =>
                                    handleUpdateSheetRowField(
                                      row.rowId,
                                      'phonetic',
                                      e.target.value
                                    )
                                  }
                                  className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                                />
                              </td>
                              <td className="px-1.5 py-1.5">
                                <select
                                  value={row.partOfSpeech}
                                  onChange={(e) =>
                                    handleUpdateSheetRowField(
                                      row.rowId,
                                      'partOfSpeech',
                                      e.target.value
                                    )
                                  }
                                  className="w-full px-1.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-bold text-slate-800 dark:text-slate-100"
                                >
                                  <option value="n">n</option>
                                  <option value="v">v</option>
                                  <option value="adj">adj</option>
                                  <option value="adv">adv</option>
                                  <option value="phr">phr</option>
                                </select>
                              </td>
                              <td className="px-1.5 py-1.5">
                                <input
                                  type="text"
                                  value={row.exampleEn}
                                  onChange={(e) =>
                                    handleUpdateSheetRowField(
                                      row.rowId,
                                      'exampleEn',
                                      e.target.value
                                    )
                                  }
                                  className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
                                />
                              </td>
                              <td className="px-1.5 py-1.5">
                                <input
                                  type="text"
                                  value={row.exampleVi}
                                  onChange={(e) =>
                                    handleUpdateSheetRowField(
                                      row.rowId,
                                      'exampleVi',
                                      e.target.value
                                    )
                                  }
                                  className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                {hasErr ? (
                                  <div className="flex flex-wrap gap-1">
                                    {row.issues.map((code) => (
                                      <span
                                        key={code}
                                        className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black"
                                      >
                                        {ISSUE_LABELS[code] || code}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-black text-[11px]">
                                    Hợp lệ
                                  </span>
                                )}
                              </td>
                              <td className="px-1.5 py-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSheetRow(row.rowId)}
                                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                                  aria-label="Xóa dòng"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 shrink-0">
              <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                {sheetStats.errorCount > 0 ? (
                  <span className="text-rose-600 dark:text-rose-400">
                    Cần sửa hoặc loại bỏ {sheetStats.errorCount} dòng lỗi trước khi lưu.
                  </span>
                ) : (
                  <span>Sẵn sàng lưu {sheetStats.total} từ lên Firestore.</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSet(null)}
                  className="px-4 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={
                    isBusy ||
                    !editingSet.title.trim() ||
                    sheetStats.errorCount > 0 ||
                    sheetStats.total > MAX_WORDS_PER_CATALOG_SET
                  }
                  onClick={handleSaveSet}
                  className="btn-duo-green inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-black cursor-pointer disabled:opacity-40"
                >
                  <Save className="w-4 h-4" />
                  {isBusy ? 'Đang lưu...' : 'Lưu bộ từ'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
