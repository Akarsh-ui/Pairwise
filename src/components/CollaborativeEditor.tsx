import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as MonacoNS from 'monaco-editor';
import * as Y from 'yjs';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import type { Socket } from 'socket.io-client';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Plus,
  Copy,
  Check,
  Undo2,
  Redo2,
  Maximize2,
  Minimize2,
  Lock,
  Code2,
  ShieldCheck,
  RotateCcw,
  Play,
  Loader2,
  Terminal,
  Trash2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  History,
  CheckCircle2,
  XCircle,
  Clock,
  Keyboard,
} from 'lucide-react';
import {
  LANGUAGE_CATALOG,
  SELECTABLE_LANGUAGES,
  inferLanguageFromFilename,
  isExecutableLanguage,
  normalizeLanguage,
  type ExecutableLanguage,
  type SupportedLanguage,
} from '../lib/languages';
import { formatTimeShort } from '../lib/format';
import type {
  CodeDocumentMeta,
  CodeExecutionResult,
  CodeExecutionStartedEvent,
  UserRole,
} from '../lib/types';

export type SyncState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

interface AwarenessUserMeta {
  userId: number;
  name: string;
  role: UserRole;
  color: string;
}

interface AwarenessCursorMeta {
  filename: string;
  anchor: ReturnType<typeof Y.relativePositionToJSON>;
  head: ReturnType<typeof Y.relativePositionToJSON>;
  updatedAt: number;
}

interface AwarenessStatePayload {
  user?: AwarenessUserMeta;
  cursor?: AwarenessCursorMeta | null;
}

type ConsoleTab = 'output' | 'errors' | 'history';

interface CollaborativeEditorProps {
  socket: Socket | null;
  roomJoined: boolean;
  publicId: string;
  documents: CodeDocumentMeta[];
  activeFilename: string;
  onSelectFile: (filename: string) => void;
  onCreateFile: (filename: string, language: SupportedLanguage) => Promise<void>;
  onLanguageChange: (filename: string, language: SupportedLanguage) => void;
  onAuthoritativePermission?: (sharedCodingEnabled: boolean) => void;
  userId: number;
  userName: string;
  userRole: UserRole;
  sessionStatus: string;
  sharedCodingEnabled: boolean;
  syncState: SyncState;
  onSyncStateChange: (state: SyncState) => void;
  executions: CodeExecutionResult[];
  activeRuns: CodeExecutionStartedEvent[];
  onRunCode: (params: {
    filename: string;
    language: ExecutableLanguage;
    sourceCode: string;
    stdin?: string;
  }) => Promise<void>;
  onClearOutput: () => void;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getStatusMeta(status: CodeExecutionResult['status']) {
  switch (status) {
    case 'success':
      return {
        label: 'Success',
        tone: 'bg-[#B9E84B]/20 text-[#B9E84B] border-[#B9E84B]/40',
        dot: 'bg-[#B9E84B]',
        Icon: CheckCircle2,
      };
    case 'compile_error':
      return {
        label: 'Compile error',
        tone: 'bg-[#FF7139]/20 text-[#FF9A70] border-[#FF7139]/45',
        dot: 'bg-[#FF7139]',
        Icon: XCircle,
      };
    case 'runtime_error':
      return {
        label: 'Runtime error',
        tone: 'bg-[#FF7139]/20 text-[#FF9A70] border-[#FF7139]/45',
        dot: 'bg-[#FF7139]',
        Icon: AlertTriangle,
      };
    case 'timeout':
      return {
        label: 'Timed out',
        tone: 'bg-[#FFD447]/20 text-[#FFD447] border-[#FFD447]/45',
        dot: 'bg-[#FFD447]',
        Icon: Clock,
      };
    default:
      return {
        label: 'Error',
        tone: 'bg-[#FF7139]/20 text-[#FF9A70] border-[#FF7139]/45',
        dot: 'bg-[#FF7139]',
        Icon: XCircle,
      };
  }
}

export function CollaborativeEditor({
  socket,
  roomJoined,
  publicId,
  documents,
  activeFilename,
  onSelectFile,
  onCreateFile,
  onLanguageChange,
  onAuthoritativePermission,
  userId,
  userName,
  userRole,
  sessionStatus,
  sharedCodingEnabled,
  syncState,
  onSyncStateChange,
  executions,
  activeRuns,
  onRunCode,
  onClearOutput,
}: CollaborativeEditorProps) {
  const activeDoc =
    documents.find((d) => d.filename === activeFilename) ?? documents[0];
  const currentFilename = activeDoc?.filename ?? 'main.js';
  const currentLanguage: SupportedLanguage = normalizeLanguage(activeDoc?.language);
  const currentLangMeta = LANGUAGE_CATALOG[currentLanguage];
  const canExecuteCurrentLang = isExecutableLanguage(currentLanguage);

  const isMentor = userRole === 'mentor';
  const isLive = sessionStatus === 'live';
  const canEdit = isLive && (isMentor || sharedCodingEnabled);
  const myColor = isMentor ? '#3765F5' : '#FF7139';

  const editorRef = useRef<MonacoNS.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof MonacoNS | null>(null);
  const yDocsRef = useRef<Map<string, Y.Doc>>(new Map());
  const awarenessMapRef = useRef<Map<string, Awareness>>(new Map());
  const syncedDocsRef = useRef<Set<string>>(new Set());
  const pendingUpdatesRef = useRef<Map<string, Uint8Array[]>>(new Map());
  const activeYDocRef = useRef<Y.Doc | null>(null);
  const activeAwarenessRef = useRef<Awareness | null>(null);
  const applyingRemoteRef = useRef(false);
  const editorDisposedRef = useRef(false);
  const cursorThrottleRef = useRef<number>(0);
  const renderRafRef = useRef<number | null>(null);
  const cursorWidgetsRef = useRef<Map<number, MonacoNS.editor.IContentWidget>>(
    new Map(),
  );
  const decorationsRef = useRef<MonacoNS.editor.IEditorDecorationsCollection | null>(
    null,
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const resizingRef = useRef<{ startY: number; startHeight: number } | null>(null);

  // Latest refs so Monaco / Yjs callbacks never read stale closures
  const socketRef = useRef(socket);
  socketRef.current = socket;
  const roomJoinedRef = useRef(roomJoined);
  roomJoinedRef.current = roomJoined;
  const publicIdRef = useRef(publicId);
  publicIdRef.current = publicId;
  const filenameRef = useRef(currentFilename);
  filenameRef.current = currentFilename;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const userNameRef = useRef(userName);
  userNameRef.current = userName;
  const userRoleRef = useRef(userRole);
  userRoleRef.current = userRole;
  const myColorRef = useRef(myColor);
  myColorRef.current = myColor;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const onSyncStateChangeRef = useRef(onSyncStateChange);
  onSyncStateChangeRef.current = onSyncStateChange;
  const onAuthPermRef = useRef(onAuthoritativePermission);
  onAuthPermRef.current = onAuthoritativePermission;
  const activeDocContentRef = useRef(activeDoc?.content ?? '');
  activeDocContentRef.current = activeDoc?.content ?? '';
  const currentMonacoLangRef = useRef(currentLangMeta.monacoId);
  currentMonacoLangRef.current = currentLangMeta.monacoId;

  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showNewFile, setShowNewFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileLang, setNewFileLang] = useState<SupportedLanguage>(currentLanguage);
  const [fileError, setFileError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [editorMounted, setEditorMounted] = useState(false);

  // Output console state
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleHeight, setConsoleHeight] = useState(210);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('output');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [showStdin, setShowStdin] = useState(false);
  const [stdinValue, setStdinValue] = useState('');
  const [runningLocal, setRunningLocal] = useState(false);
  const prevExecCountRef = useRef(executions.length);
  const prevActiveRunCountRef = useRef(activeRuns.length);

  const selectedRun = useMemo(() => {
    if (executions.length === 0) return null;
    if (selectedRunId) {
      const found = executions.find((r) => r.id === selectedRunId);
      if (found) return found;
    }
    return executions[executions.length - 1] ?? null;
  }, [executions, selectedRunId]);

  const latestRun = executions.length > 0 ? executions[executions.length - 1]! : null;
  const isRemoteRunActive = activeRuns.some((r) => r.runBy.userId !== userId);
  const isAnyRunActive = runningLocal || activeRuns.length > 0;
  const hasLatestError = Boolean(
    selectedRun &&
      (selectedRun.status !== 'success' ||
        selectedRun.stderr.trim() ||
        selectedRun.compileError.trim()),
  );

  // Auto-open console when a new run starts or completes (from either participant)
  useEffect(() => {
    if (activeRuns.length > prevActiveRunCountRef.current) {
      setConsoleOpen(true);
      setConsoleTab('output');
    }
    prevActiveRunCountRef.current = activeRuns.length;
  }, [activeRuns.length]);

  useEffect(() => {
    if (executions.length > prevExecCountRef.current) {
      const newest = executions[executions.length - 1];
      if (newest) {
        setSelectedRunId(newest.id);
        setConsoleOpen(true);
        if (
          newest.status === 'compile_error' &&
          !newest.stdout.trim() &&
          newest.compileError.trim()
        ) {
          setConsoleTab('errors');
        } else {
          setConsoleTab('output');
        }
      }
    }
    prevExecCountRef.current = executions.length;
  }, [executions]);

  // Reflow Monaco cleanly whenever editor host size or console height/visibility changes
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editorDisposedRef.current) return;
    const id = window.requestAnimationFrame(() => {
      if (!editorDisposedRef.current) {
        editor.layout();
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [consoleOpen, consoleHeight, isFullscreen, canEdit, syncError, showNewFile]);

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!editorDisposedRef.current) {
        editorRef.current?.layout();
      }
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Drag-resize handler for output console splitter
  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!resizingRef.current) return;
      const deltaY = resizingRef.current.startY - e.clientY;
      const maxH = Math.max(
        220,
        Math.min(460, (containerRef.current?.clientHeight ?? 620) - 180),
      );
      const next = Math.max(116, Math.min(maxH, resizingRef.current.startHeight + deltaY));
      setConsoleHeight(next);
    };
    const handleUp = () => {
      resizingRef.current = null;
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, []);

  const definePairwiseTheme = useCallback((monaco: typeof MonacoNS) => {
    monaco.editor.defineTheme('pairwise-black', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '7A8094', fontStyle: 'italic' },
        { token: 'keyword', foreground: '6C95FF', fontStyle: 'bold' },
        { token: 'string', foreground: 'B9E84B' },
        { token: 'number', foreground: 'FFD447' },
        { token: 'type', foreground: 'C7B8FF' },
        { token: 'function', foreground: 'FF9A70' },
        { token: 'tag', foreground: 'FF7139' },
        { token: 'attribute.name', foreground: 'FFD447' },
        { token: 'attribute.value', foreground: 'B9E84B' },
        { token: 'identifier', foreground: 'F4F4F0' },
      ],
      colors: {
        'editor.background': '#17181D',
        'editor.foreground': '#F4F4F0',
        'editorLineNumber.foreground': '#595E70',
        'editorLineNumber.activeForeground': '#FFD447',
        'editor.lineHighlightBackground': '#20222A',
        'editor.selectionBackground': '#3765F548',
        'editor.inactiveSelectionBackground': '#3765F528',
        'editorCursor.foreground': '#FF7139',
      },
    });
  }, []);

  const setModelValueSafely = useCallback((nextValue: string) => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || editorDisposedRef.current) return;
    const model = editor.getModel();
    if (!model || model.isDisposed()) return;
    if (model.getEOL() !== '\n') {
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
    }
    const normalized = nextValue.replace(/\r\n/g, '\n');
    if (model.getValue() === normalized) return;

    applyingRemoteRef.current = true;
    try {
      const pos = editor.getPosition();
      const range = model.getFullModelRange();
      model.applyEdits([
        {
          range,
          text: normalized,
          forceMoveMarkers: true,
        },
      ]);
      if (pos) {
        const maxLine = model.getLineCount();
        const line = Math.min(Math.max(1, pos.lineNumber), maxLine);
        const col = Math.min(Math.max(1, pos.column), model.getLineMaxColumn(line));
        editor.setPosition({ lineNumber: line, column: col });
      }
    } catch (err) {
      console.warn('[pairwise:editor] failed to paint model value:', err);
    } finally {
      applyingRemoteRef.current = false;
    }
  }, []);

  const syncModelFromDoc = useCallback(
    (yDoc: Y.Doc) => {
      const nextValue = yDoc.getText('content').toString();
      setModelValueSafely(nextValue);
    },
    [setModelValueSafely],
  );

  // Compute and paint Yjs Awareness remote cursors + selections using RelativePosition
  const clearRemoteCursorVisuals = useCallback(() => {
    const editor = editorRef.current;
    if (editor && !editorDisposedRef.current) {
      for (const [, widget] of cursorWidgetsRef.current) {
        try {
          editor.removeContentWidget(widget);
        } catch {
          // Ignore if already detached
        }
      }
    }
    cursorWidgetsRef.current.clear();
    try {
      decorationsRef.current?.set([]);
    } catch {
      // Ignore disposed collection
    }
  }, []);

  const renderAwarenessCursors = useCallback(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const yDoc = activeYDocRef.current;
    const awareness = activeAwarenessRef.current;
    if (!editor || !monaco || !yDoc || !awareness || editorDisposedRef.current) {
      return;
    }
    const model = editor.getModel();
    if (!model || model.isDisposed()) return;

    const yText = yDoc.getText('content');
    const docLength = yText.length;
    const activeFile = filenameRef.current;
    const myUserId = userIdRef.current;
    const localSel = editor.getSelection();
    const localPos = localSel
      ? { lineNumber: localSel.positionLineNumber, column: localSel.positionColumn }
      : editor.getPosition();

    // Deduplicate remote states by userId (keep most recent updatedAt)
    const latestByUser = new Map<
      number,
      { user: AwarenessUserMeta; cursor: AwarenessCursorMeta }
    >();

    for (const [clientId, rawState] of awareness.getStates().entries()) {
      if (clientId === yDoc.clientID) continue;
      const state = rawState as AwarenessStatePayload | null | undefined;
      if (!state?.user || !state?.cursor) continue;
      if (state.user.userId === myUserId) continue;
      if (state.cursor.filename !== activeFile) continue;

      const existing = latestByUser.get(state.user.userId);
      if (!existing || state.cursor.updatedAt >= existing.cursor.updatedAt) {
        latestByUser.set(state.user.userId, {
          user: state.user,
          cursor: state.cursor,
        });
      }
    }

    try {
      for (const [, widget] of cursorWidgetsRef.current) {
        editor.removeContentWidget(widget);
      }
      cursorWidgetsRef.current.clear();

      const decorations: MonacoNS.editor.IModelDeltaDecoration[] = [];
      const placedLabels: Array<{ lineNumber: number; column: number }> = [];
      if (localPos) {
        placedLabels.push({
          lineNumber: localPos.lineNumber,
          column: localPos.column,
        });
      }

      for (const [peerUserId, entry] of latestByUser.entries()) {
        const { user, cursor } = entry;
        let anchorIndex = -1;
        let headIndex = -1;

        try {
          const anchorRel = Y.createRelativePositionFromJSON(cursor.anchor);
          const headRel = Y.createRelativePositionFromJSON(cursor.head);
          const anchorAbs = Y.createAbsolutePositionFromRelativePosition(
            anchorRel,
            yDoc,
          );
          const headAbs = Y.createAbsolutePositionFromRelativePosition(
            headRel,
            yDoc,
          );
          if (headAbs && headAbs.type === yText) {
            headIndex = Math.max(0, Math.min(headAbs.index, docLength));
          }
          if (anchorAbs && anchorAbs.type === yText) {
            anchorIndex = Math.max(0, Math.min(anchorAbs.index, docLength));
          }
        } catch {
          continue;
        }

        if (headIndex < 0) continue;
        if (anchorIndex < 0) anchorIndex = headIndex;

        const maxLen = model.getValueLength();
        const clampedHead = Math.min(headIndex, maxLen);
        const clampedAnchor = Math.min(anchorIndex, maxLen);
        const headPos = model.getPositionAt(clampedHead);
        const anchorPos = model.getPositionAt(clampedAnchor);

        const roleKey = user.role === 'mentor' ? 'mentor' : 'student';
        const roleLabel = user.role === 'mentor' ? 'Mentor' : 'Student';
        const tooltipLabel = `${user.name} (${roleLabel})`;

        // Selection highlight (when non-collapsed)
        if (clampedAnchor !== clampedHead) {
          const start =
            clampedAnchor < clampedHead ? anchorPos : headPos;
          const end =
            clampedAnchor < clampedHead ? headPos : anchorPos;
          decorations.push({
            range: new monaco.Range(
              start.lineNumber,
              start.column,
              end.lineNumber,
              end.column,
            ),
            options: {
              className: `pairwise-remote-selection-${roleKey}`,
              stickiness:
                monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
              hoverMessage: { value: tooltipLabel },
            },
          });
        }

        // Caret indicator bar
        decorations.push({
          range: new monaco.Range(
            headPos.lineNumber,
            headPos.column,
            headPos.lineNumber,
            headPos.column,
          ),
          options: {
            className: `pairwise-remote-caret-${roleKey}`,
            stickiness:
              monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            hoverMessage: { value: tooltipLabel },
          },
        });

        // Smart label-only offset so Mentor & Student badges never stack on top of each other
        const collides = placedLabels.some(
          (p) =>
            Math.abs(p.lineNumber - headPos.lineNumber) <= 1 &&
            Math.abs(p.column - headPos.column) <= 12,
        );
        const collidesSameLine = placedLabels.some(
          (p) =>
            p.lineNumber === headPos.lineNumber &&
            Math.abs(p.column - headPos.column) <= 12,
        );

        let offsetClass = '';
        let preference = [
          monaco.editor.ContentWidgetPositionPreference.ABOVE,
          monaco.editor.ContentWidgetPositionPreference.BELOW,
        ];
        if (collides) {
          if (headPos.lineNumber <= 1) {
            offsetClass = collidesSameLine
              ? 'pairwise-remote-cursor-label--offset-down'
              : 'pairwise-remote-cursor-label--offset-right';
            preference = [
              monaco.editor.ContentWidgetPositionPreference.BELOW,
              monaco.editor.ContentWidgetPositionPreference.EXACT,
            ];
          } else {
            offsetClass = collidesSameLine
              ? 'pairwise-remote-cursor-label--offset-up'
              : 'pairwise-remote-cursor-label--offset-right';
            preference = [
              monaco.editor.ContentWidgetPositionPreference.ABOVE,
              monaco.editor.ContentWidgetPositionPreference.BELOW,
            ];
          }
        }
        placedLabels.push({
          lineNumber: headPos.lineNumber,
          column: headPos.column,
        });

        const widgetId = `pairwise-awareness-cursor-${peerUserId}`;
        const domNode = document.createElement('div');
        domNode.className = `pairwise-remote-cursor-label pairwise-remote-cursor-label--${roleKey}${
          offsetClass ? ` ${offsetClass}` : ''
        }`;
        domNode.textContent = roleLabel;
        domNode.title = tooltipLabel;

        const widget: MonacoNS.editor.IContentWidget = {
          getId: () => widgetId,
          getDomNode: () => domNode,
          getPosition: () => ({
            position: {
              lineNumber: headPos.lineNumber,
              column: headPos.column,
            },
            preference,
          }),
          allowEditorOverflow: true,
        };
        editor.addContentWidget(widget);
        cursorWidgetsRef.current.set(peerUserId, widget);
      }

      decorationsRef.current?.set(decorations);
    } catch (err) {
      console.warn('[pairwise:editor] awareness cursor render skipped:', err);
    }
  }, []);

  const scheduleCursorRender = useCallback(() => {
    if (renderRafRef.current !== null) return;
    renderRafRef.current = window.requestAnimationFrame(() => {
      renderRafRef.current = null;
      renderAwarenessCursors();
    });
  }, [renderAwarenessCursors]);

  const publishLocalAwareness = useCallback(
    (force = false) => {
      const editor = editorRef.current;
      const yDoc = activeYDocRef.current;
      const awareness = activeAwarenessRef.current;
      if (!editor || !yDoc || !awareness || editorDisposedRef.current) return;
      const model = editor.getModel();
      if (!model || model.isDisposed()) return;

      const now = Date.now();
      if (!force && now - cursorThrottleRef.current < 45) return;
      cursorThrottleRef.current = now;

      const sel = editor.getSelection();
      const yText = yDoc.getText('content');
      const docLen = yText.length;

      let cursor: AwarenessCursorMeta | null = null;
      if (sel) {
        const anchorIdx = Math.max(
          0,
          Math.min(
            model.getOffsetAt({
              lineNumber: sel.selectionStartLineNumber,
              column: sel.selectionStartColumn,
            }),
            docLen,
          ),
        );
        const headIdx = Math.max(
          0,
          Math.min(
            model.getOffsetAt({
              lineNumber: sel.positionLineNumber,
              column: sel.positionColumn,
            }),
            docLen,
          ),
        );
        const anchorRel = Y.createRelativePositionFromTypeIndex(yText, anchorIdx);
        const headRel = Y.createRelativePositionFromTypeIndex(yText, headIdx);
        cursor = {
          filename: filenameRef.current,
          anchor: Y.relativePositionToJSON(anchorRel),
          head: Y.relativePositionToJSON(headRel),
          updatedAt: now,
        };
      }

      const nextState: AwarenessStatePayload = {
        user: {
          userId: userIdRef.current,
          name: userNameRef.current,
          role: userRoleRef.current,
          color: myColorRef.current,
        },
        cursor,
      };
      awareness.setLocalState(nextState);
    },
    [],
  );

  const editorOptions = useMemo<MonacoNS.editor.IStandaloneEditorConstructionOptions>(
    () => ({
      readOnly: !canEdit,
      fontSize: 14,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
      lineHeight: 24,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      tabSize: 2,
      insertSpaces: true,
      wordWrap: 'on',
      renderLineHighlight: 'line',
      padding: { top: 18, bottom: 16 },
      smoothScrolling: true,
    }),
    [canEdit],
  );

  // Immediately enforce readOnly on the live Monaco instance whenever permission changes
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editorDisposedRef.current) return;
    try {
      editor.updateOptions({ readOnly: !canEdit });
    } catch (err) {
      console.warn('[pairwise:editor] failed to update readOnly option:', err);
    }
  }, [canEdit, editorMounted]);

  // Keep Monaco model language aligned with the active document language
  // without resetting code, Y.Doc, awareness cursors, or remounting the editor.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || editorDisposedRef.current) return;
    const model = editor.getModel();
    if (!model || model.isDisposed()) return;
    try {
      const targetLang = currentLangMeta.monacoId;
      if (model.getLanguageId() !== targetLang) {
        monaco.editor.setModelLanguage(model, targetLang);
      }
      scheduleCursorRender();
    } catch (err) {
      console.warn('[pairwise:editor] failed to update language:', err);
    }
  }, [currentLangMeta.monacoId, currentFilename, editorMounted, scheduleCursorRender]);

  // Clean up all cached Y.Docs & Awareness instances only when leaving the session
  useEffect(() => {
    const docsMap = yDocsRef.current;
    const awarenessMap = awarenessMapRef.current;
    const syncedSet = syncedDocsRef.current;
    const pendingMap = pendingUpdatesRef.current;
    return () => {
      if (renderRafRef.current !== null) {
        window.cancelAnimationFrame(renderRafRef.current);
        renderRafRef.current = null;
      }
      for (const [docKey, awareness] of awarenessMap.entries()) {
        const yDoc = docsMap.get(docKey);
        if (yDoc) {
          try {
            removeAwarenessStates(awareness, [yDoc.clientID], 'local');
          } catch {
            // Ignore cleanup errors
          }
        }
        awareness.destroy();
      }
      awarenessMap.clear();
      for (const doc of docsMap.values()) {
        doc.destroy();
      }
      docsMap.clear();
      syncedSet.clear();
      pendingMap.clear();
      activeYDocRef.current = null;
      activeAwarenessRef.current = null;
    };
  }, [publicId]);

  // Destroy cached docs and awareness states if session ends or is cancelled
  useEffect(() => {
    if (sessionStatus !== 'ended' && sessionStatus !== 'cancelled') return;
    clearRemoteCursorVisuals();
    for (const awareness of awarenessMapRef.current.values()) {
      awareness.destroy();
    }
    awarenessMapRef.current.clear();
    for (const doc of yDocsRef.current.values()) {
      doc.destroy();
    }
    yDocsRef.current.clear();
    syncedDocsRef.current.clear();
    pendingUpdatesRef.current.clear();
    activeYDocRef.current = null;
    activeAwarenessRef.current = null;
  }, [sessionStatus, clearRemoteCursorVisuals]);

  const handleMount: OnMount = (editor, monaco) => {
    editorDisposedRef.current = false;
    editorRef.current = editor;
    monacoRef.current = monaco;
    definePairwiseTheme(monaco);
    monaco.editor.setTheme('pairwise-black');
    decorationsRef.current = editor.createDecorationsCollection([]);

    const model = editor.getModel();
    if (model && !model.isDisposed()) {
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      const desiredLang = currentMonacoLangRef.current;
      if (desiredLang && model.getLanguageId() !== desiredLang) {
        try {
          monaco.editor.setModelLanguage(model, desiredLang);
        } catch (err) {
          console.warn('[pairwise:editor] failed to apply initial language:', err);
        }
      }
    }

    editor.updateOptions({ readOnly: !canEditRef.current });

    editor.onDidDispose(() => {
      editorDisposedRef.current = true;
      decorationsRef.current = null;
      cursorWidgetsRef.current.clear();
    });

    editor.onDidChangeModelContent((event) => {
      if (applyingRemoteRef.current || event.isFlush) return;
      const activeDocKey = `${publicIdRef.current}:${filenameRef.current}`;
      const yDoc = activeYDocRef.current;
      if (!canEditRef.current) {
        if (yDoc && syncedDocsRef.current.has(activeDocKey)) {
          syncModelFromDoc(yDoc);
        }
        return;
      }
      if (!yDoc || !syncedDocsRef.current.has(activeDocKey)) {
        return;
      }
      const yText = yDoc.getText('content');

      yDoc.transact(() => {
        const sorted = [...event.changes].sort(
          (a, b) => b.rangeOffset - a.rangeOffset,
        );
        for (const ch of sorted) {
          if (ch.rangeLength > 0) {
            yText.delete(ch.rangeOffset, ch.rangeLength);
          }
          if (ch.text.length > 0) {
            yText.insert(ch.rangeOffset, ch.text.replace(/\r\n/g, '\n'));
          }
        }
      }, 'local-edit');

      publishLocalAwareness(false);
      scheduleCursorRender();
    });

    editor.onDidChangeCursorSelection(() => {
      publishLocalAwareness(false);
      scheduleCursorRender();
    });

    editor.onDidScrollChange(() => {
      scheduleCursorRender();
    });

    editor.onDidLayoutChange(() => {
      scheduleCursorRender();
    });

    const mountDocKey = `${publicIdRef.current}:${filenameRef.current}`;
    if (activeYDocRef.current && syncedDocsRef.current.has(mountDocKey)) {
      syncModelFromDoc(activeYDocRef.current);
    } else if (activeDocContentRef.current) {
      setModelValueSafely(activeDocContentRef.current);
    }
    setEditorMounted(true);
    publishLocalAwareness(true);
    scheduleCursorRender();
  };

  const emitCodeUpdateWithAck = useCallback(
    (
      yDoc: Y.Doc,
      targetFilename: string,
      updateBytes: Uint8Array,
      queueOnOffline = true,
    ) => {
      const targetDocKey = `${publicIdRef.current}:${targetFilename}`;
      const sock = socketRef.current;
      if (!sock?.connected || !roomJoinedRef.current) {
        if (queueOnOffline) {
          const queue = pendingUpdatesRef.current.get(targetDocKey) ?? [];
          queue.push(updateBytes);
          pendingUpdatesRef.current.set(targetDocKey, queue);
        }
        setSyncError('Connection interrupted. Changes will sync when reconnected.');
        onSyncStateChangeRef.current('reconnecting');
        return;
      }

      let ackSettled = false;
      const timeoutId = window.setTimeout(() => {
        if (ackSettled) return;
        ackSettled = true;
        console.warn('[pairwise:editor] code:update ack timed out', {
          publicId: publicIdRef.current,
          filename: targetFilename,
        });
        const queue = pendingUpdatesRef.current.get(targetDocKey) ?? [];
        queue.push(updateBytes);
        pendingUpdatesRef.current.set(targetDocKey, queue);
        setSyncError('Code update timed out. Retrying on next sync.');
        onSyncStateChangeRef.current('reconnecting');
      }, 6000);

      sock.emit(
        'code:update',
        {
          publicId: publicIdRef.current,
          filename: targetFilename,
          updateBase64: uint8ToBase64(updateBytes),
        },
        (res?: { ok: boolean; code?: string; error?: string }) => {
          if (ackSettled) return;
          ackSettled = true;
          window.clearTimeout(timeoutId);

          if (!res?.ok) {
            if (res?.code === 'EDITING_DISABLED') {
              pendingUpdatesRef.current.delete(targetDocKey);
              onAuthPermRef.current?.(false);
              setSyncError('Shared coding is paused by your mentor.');
              if (activeYDocRef.current === yDoc) {
                requestSyncRef.current(yDoc, targetFilename);
              }
              return;
            }
            if (res?.code === 'DOC_NOT_FOUND' || res?.code === 'FORBIDDEN') {
              pendingUpdatesRef.current.delete(targetDocKey);
            }
            setSyncError(
              res?.error || `Could not save your edit (${res?.code || 'ERROR'}).`,
            );
            onSyncStateChangeRef.current('error');
            return;
          }

          setSyncError(null);
          onSyncStateChangeRef.current('connected');
        },
      );
    },
    [],
  );

  const requestAuthoritativeSync = useCallback(
    (yDoc: Y.Doc, targetFilename: string) => {
      const targetDocKey = `${publicIdRef.current}:${targetFilename}`;
      const sock = socketRef.current;
      if (!sock?.connected || !roomJoinedRef.current) {
        onSyncStateChangeRef.current(
          sock?.connected ? 'connecting' : 'reconnecting',
        );
        return;
      }

      let ackSettled = false;
      const timeoutId = window.setTimeout(() => {
        if (ackSettled || activeYDocRef.current !== yDoc) return;
        ackSettled = true;
        setSyncError('Sync timed out while loading the latest document.');
        onSyncStateChangeRef.current('error');
      }, 6000);

      sock.emit(
        'code:sync-request',
        { publicId: publicIdRef.current, filename: targetFilename },
        (res?: {
          ok: boolean;
          code?: string;
          stateBase64?: string;
          sharedCodingEnabled?: boolean;
          error?: string;
        }) => {
          if (ackSettled) return;
          ackSettled = true;
          window.clearTimeout(timeoutId);

          if (activeYDocRef.current !== yDoc) return;
          if (!res?.ok) {
            setSyncError(
              res?.error || `Could not load the latest code (${res?.code || 'ERROR'}).`,
            );
            onSyncStateChangeRef.current('error');
            return;
          }

          if (typeof res.sharedCodingEnabled === 'boolean') {
            onAuthPermRef.current?.(res.sharedCodingEnabled);
          }

          try {
            if (res.stateBase64) {
              const bytes = base64ToUint8(res.stateBase64);
              Y.applyUpdate(yDoc, bytes, 'remote-init');
            }
            syncedDocsRef.current.add(targetDocKey);
            syncModelFromDoc(yDoc);
            setSyncError(null);
            onSyncStateChangeRef.current('connected');

            // Flush any edits buffered while temporarily disconnected
            const queued = pendingUpdatesRef.current.get(targetDocKey);
            if (queued && queued.length > 0) {
              pendingUpdatesRef.current.delete(targetDocKey);
              if (canEditRef.current) {
                const merged =
                  queued.length === 1 ? queued[0]! : Y.mergeUpdates(queued);
                emitCodeUpdateWithAck(yDoc, targetFilename, merged, true);
              }
            }

            // Re-sync awareness after document state is hydrated so RelativePositions resolve cleanly
            publishLocalAwareness(true);
            scheduleCursorRender();
          } catch (err) {
            console.error('[pairwise:editor] failed to apply initial Yjs state:', err);
            setSyncError('Could not read live document state.');
            onSyncStateChangeRef.current('error');
          }
        },
      );
    },
    [
      syncModelFromDoc,
      emitCodeUpdateWithAck,
      publishLocalAwareness,
      scheduleCursorRender,
    ],
  );

  const requestSyncRef = useRef(requestAuthoritativeSync);
  requestSyncRef.current = requestAuthoritativeSync;

  // Bind active filename's persistent Y.Doc + Yjs Awareness instance.
  // Never depends on sharedCodingEnabled, sessionStatus, executions, or onSyncStateChange!
  useEffect(() => {
    if (!publicId || !currentFilename) return;

    const docKey = `${publicId}:${currentFilename}`;
    let yDoc = yDocsRef.current.get(docKey);
    if (!yDoc) {
      yDoc = new Y.Doc();
      yDocsRef.current.set(docKey, yDoc);
    }

    let awareness = awarenessMapRef.current.get(docKey);
    if (!awareness) {
      awareness = new Awareness(yDoc);
      awarenessMapRef.current.set(docKey, awareness);
    }

    activeYDocRef.current = yDoc;
    activeAwarenessRef.current = awareness;
    const yText = yDoc.getText('content');

    if (editorRef.current && !editorDisposedRef.current) {
      if (syncedDocsRef.current.has(docKey)) {
        syncModelFromDoc(yDoc);
      } else if (activeDocContentRef.current) {
        setModelValueSafely(activeDocContentRef.current);
      }
    }

    const handleYTextObserve = (
      event: Y.YTextEvent,
      transaction: Y.Transaction,
    ) => {
      if (
        transaction.origin === 'local-edit' ||
        transaction.origin === 'remote-init'
      ) {
        return;
      }
      if (activeYDocRef.current !== yDoc) return;
      const editor = editorRef.current;
      const monaco = monacoRef.current;
      if (!editor || !monaco || editorDisposedRef.current) return;
      const model = editor.getModel();
      if (!model || model.isDisposed()) return;

      applyingRemoteRef.current = true;
      try {
        let index = 0;
        const edits: MonacoNS.editor.IIdentifiedSingleEditOperation[] = [];
        for (const op of event.delta) {
          if (typeof op.retain === 'number') {
            index += op.retain;
          } else if (typeof op.insert === 'string') {
            const pos = model.getPositionAt(index);
            edits.push({
              range: new monaco.Range(
                pos.lineNumber,
                pos.column,
                pos.lineNumber,
                pos.column,
              ),
              text: op.insert.replace(/\r\n/g, '\n'),
              forceMoveMarkers: true,
            });
          } else if (typeof op.delete === 'number') {
            const start = model.getPositionAt(index);
            const end = model.getPositionAt(index + op.delete);
            edits.push({
              range: new monaco.Range(
                start.lineNumber,
                start.column,
                end.lineNumber,
                end.column,
              ),
              text: '',
              forceMoveMarkers: true,
            });
            index += op.delete;
          }
        }
        if (edits.length > 0) {
          model.applyEdits(edits);
        }
        if (model.getValue() !== yText.toString()) {
          syncModelFromDoc(yDoc!);
        }
      } catch (err) {
        console.warn('[pairwise:editor] delta apply fell back to full sync:', err);
        syncModelFromDoc(yDoc!);
      } finally {
        applyingRemoteRef.current = false;
      }
      scheduleCursorRender();
    };

    const handleAfterTransaction = () => {
      scheduleCursorRender();
    };

    const handleLocalUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin !== 'local-edit') return;
      emitCodeUpdateWithAck(yDoc!, currentFilename, update, true);
    };

    const handleRemoteUpdate = (payload: {
      publicId: string;
      filename: string;
      updateBase64: string;
      fromUserId: number;
    }) => {
      if (payload.publicId !== publicId) return;
      if (payload.filename !== currentFilename) return;
      if (payload.fromUserId === userId) return;
      try {
        const bytes = base64ToUint8(payload.updateBase64);
        Y.applyUpdate(yDoc!, bytes, 'remote');
        if (!syncedDocsRef.current.has(docKey)) {
          requestSyncRef.current(yDoc!, currentFilename);
        }
        setSyncError(null);
        scheduleCursorRender();
      } catch (err) {
        console.warn('[pairwise:editor] failed to apply remote code:update:', err);
      }
    };

    const handleAwarenessUpdate = (
      changes: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      if (origin === 'local') {
        const changedIds = [
          ...changes.added,
          ...changes.updated,
          ...changes.removed,
        ];
        const sock = socketRef.current;
        if (sock?.connected && roomJoinedRef.current && changedIds.length > 0) {
          try {
            const bytes = encodeAwarenessUpdate(awareness!, changedIds);
            sock.emit('code:awareness', {
              publicId,
              filename: currentFilename,
              updateBase64: uint8ToBase64(bytes),
              clientIds: changedIds,
            });
          } catch (err) {
            console.warn('[pairwise:editor] failed to encode awareness update:', err);
          }
        }
      }
      scheduleCursorRender();
    };

    const handleRemoteAwareness = (payload: {
      publicId: string;
      filename: string;
      userId: number;
      updateBase64: string;
    }) => {
      if (payload.publicId !== publicId) return;
      if (payload.filename !== currentFilename) return;
      if (payload.userId === userId) return;
      try {
        const bytes = base64ToUint8(payload.updateBase64);
        applyAwarenessUpdate(awareness!, bytes, 'remote');
      } catch (err) {
        console.warn('[pairwise:editor] failed to apply remote awareness:', err);
      }
    };

    const handleRemoteAwarenessRemove = (payload: {
      publicId: string;
      userId?: number;
      clientIds?: number[];
    }) => {
      if (payload.publicId !== publicId) return;
      const toRemove = new Set<number>();
      if (Array.isArray(payload.clientIds)) {
        for (const cid of payload.clientIds) {
          if (typeof cid === 'number' && cid !== yDoc!.clientID) {
            toRemove.add(cid);
          }
        }
      }
      if (typeof payload.userId === 'number' && payload.userId !== userId) {
        for (const [cid, st] of awareness!.getStates().entries()) {
          if (
            cid !== yDoc!.clientID &&
            (st as AwarenessStatePayload | null)?.user?.userId === payload.userId
          ) {
            toRemove.add(cid);
          }
        }
      }
      if (toRemove.size > 0) {
        removeAwarenessStates(awareness!, Array.from(toRemove), 'remote');
      }
    };

    yText.observe(handleYTextObserve);
    yDoc.on('afterTransaction', handleAfterTransaction);
    yDoc.on('update', handleLocalUpdate);
    awareness.on('update', handleAwarenessUpdate);

    if (socket) {
      socket.on('code:update', handleRemoteUpdate);
      socket.on('code:awareness', handleRemoteAwareness);
      socket.on('code:awareness-remove', handleRemoteAwarenessRemove);
    }

    if (socket?.connected && roomJoined) {
      requestAuthoritativeSync(yDoc, currentFilename);
      socket.emit(
        'code:awareness-sync-request',
        { publicId, filename: currentFilename },
        (res?: {
          ok: boolean;
          updates?: Array<{
            userId: number;
            filename: string;
            updateBase64: string;
            clientIds: number[];
          }>;
        }) => {
          if (!res?.ok || !Array.isArray(res.updates)) return;
          if (activeAwarenessRef.current !== awareness) return;
          for (const entry of res.updates) {
            if (entry.userId === userId || entry.filename !== currentFilename) continue;
            try {
              const bytes = base64ToUint8(entry.updateBase64);
              applyAwarenessUpdate(awareness!, bytes, 'remote');
            } catch {
              // Ignore malformed stale awareness frame
            }
          }
          publishLocalAwareness(true);
          scheduleCursorRender();
        },
      );
    } else {
      scheduleCursorRender();
    }

    return () => {
      if (socket) {
        socket.off('code:update', handleRemoteUpdate);
        socket.off('code:awareness', handleRemoteAwareness);
        socket.off('code:awareness-remove', handleRemoteAwarenessRemove);
      }
      yText.unobserve(handleYTextObserve);
      yDoc!.off('afterTransaction', handleAfterTransaction);
      yDoc!.off('update', handleLocalUpdate);
      awareness!.off('update', handleAwarenessUpdate);
      clearRemoteCursorVisuals();
    };
  }, [
    socket,
    roomJoined,
    publicId,
    currentFilename,
    userId,
    requestAuthoritativeSync,
    emitCodeUpdateWithAck,
    syncModelFromDoc,
    setModelValueSafely,
    publishLocalAwareness,
    scheduleCursorRender,
    clearRemoteCursorVisuals,
  ]);

  // Re-publish user metadata if display name updates while mounted
  useEffect(() => {
    if (editorMounted && roomJoined) {
      publishLocalAwareness(true);
    }
  }, [editorMounted, roomJoined, userName, publishLocalAwareness]);

  async function handleRunClick() {
    if (!isLive || !canExecuteCurrentLang || runningLocal) return;
    const sourceCode =
      editorRef.current?.getValue() ??
      activeYDocRef.current?.getText('content').toString() ??
      '';
    setConsoleOpen(true);
    setConsoleTab('output');
    setRunningLocal(true);
    try {
      await onRunCode({
        filename: currentFilename,
        language: currentLanguage as ExecutableLanguage,
        sourceCode,
        stdin: showStdin && stdinValue.length > 0 ? stdinValue : undefined,
      });
    } finally {
      setRunningLocal(false);
    }
  }

  async function handleCopyCode() {
    const val = editorRef.current?.getValue() ?? '';
    await navigator.clipboard.writeText(val).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function handleToggleFullscreen() {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => undefined);
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
      setIsFullscreen(false);
    }
  }

  function handleRetrySync() {
    const yDoc = activeYDocRef.current;
    if (!yDoc) return;
    setSyncError(null);
    onSyncStateChange('connecting');
    requestAuthoritativeSync(yDoc, currentFilename);
  }

  async function handleSubmitNewFile(e: React.FormEvent) {
    e.preventDefault();
    setFileError(null);
    const trimmed = newFileName.trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
      setFileError('Use letters, numbers, dots, underscores, or hyphens.');
      return;
    }
    const inferred = trimmed.includes('.')
      ? inferLanguageFromFilename(trimmed)
      : newFileLang;
    try {
      await onCreateFile(trimmed, inferred);
      setNewFileName('');
      setShowNewFile(false);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Could not create file.');
    }
  }

  const syncLabel =
    syncState === 'connected'
      ? 'Collaborating live'
      : syncState === 'connecting'
        ? 'Connecting...'
        : syncState === 'reconnecting'
          ? 'Reconnecting...'
          : syncState === 'error'
            ? 'Sync error'
            : 'Offline';

  const syncDotClass =
    syncState === 'connected'
      ? 'bg-[#B9E84B]'
      : syncState === 'connecting' || syncState === 'reconnecting'
        ? 'bg-[#FFD447]'
        : 'bg-[#FF7139]';

  const selectedStatusMeta = selectedRun ? getStatusMeta(selectedRun.status) : null;

  return (
    <div
      ref={containerRef}
      className="flex flex-col h-full min-h-[380px] rounded-2xl overflow-hidden bg-[#17181D] border border-[#17181D]/15 shadow-[0_12px_32px_-16px_rgba(23,24,29,0.5)]"
    >
      {/* Editor Top Bar */}
      <div className="h-11 bg-[#22242C] border-b border-white/10 px-3 flex items-center justify-between gap-2 overflow-x-auto shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          {documents.map((doc) => {
            const active = doc.filename === currentFilename;
            return (
              <button
                key={doc.filename}
                type="button"
                onClick={() => onSelectFile(doc.filename)}
                className={`relative inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#17181D] text-[#FAFAF7] font-semibold'
                    : 'text-[#A0A5B8] hover:text-white hover:bg-white/5'
                }`}
              >
                <Code2
                  className={`h-3.5 w-3.5 ${
                    active ? 'text-[#FF7139]' : 'text-[#6C95FF]'
                  }`}
                />
                <span>{doc.filename}</span>
                {active && (
                  <motion.span
                    layoutId="pairwise-active-file"
                    className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-[#FF7139]"
                  />
                )}
              </button>
            );
          })}

          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setNewFileLang(currentLanguage);
                setShowNewFile((v) => !v);
              }}
              title="New file"
              aria-label="New file"
              className="p-1.5 text-[#A0A5B8] hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative flex items-center">
            <span
              className="absolute left-2 px-1 py-0.5 text-[9px] font-bold rounded leading-none pointer-events-none"
              style={{
                backgroundColor: currentLangMeta.accent,
                color: currentLangMeta.textOnAccent,
              }}
            >
              {currentLangMeta.shortLabel}
            </span>
            <select
              aria-label="Select coding language"
              value={currentLanguage}
              disabled={!canEdit}
              onChange={(e) =>
                onLanguageChange(
                  currentFilename,
                  normalizeLanguage(e.target.value),
                )
              }
              className="pl-9 pr-2.5 py-1 text-xs font-medium bg-[#17181D] text-[#FAFAF7] border border-white/15 rounded-lg focus:outline-none focus:border-[#FFD447] disabled:opacity-55 cursor-pointer"
            >
              {SELECTABLE_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {LANGUAGE_CATALOG[lang].label}
                </option>
              ))}
              {!canExecuteCurrentLang && (
                <option value={currentLanguage}>
                  {LANGUAGE_CATALOG[currentLanguage].label} (Legacy)
                </option>
              )}
            </select>
          </div>

          {/* Primary Run Code Action — usable by BOTH mentor & student during live sessions */}
          <button
            type="button"
            onClick={() => void handleRunClick()}
            disabled={!isLive || !canExecuteCurrentLang || runningLocal}
            title={
              !isLive
                ? 'Start the meeting to run code'
                : !canExecuteCurrentLang
                  ? 'Select one of the 8 executable languages to run'
                  : `Run ${currentLangMeta.label} code (${currentLangMeta.runtimeLabel ?? 'sandbox'})`
            }
            aria-label="Run Code"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[#B9E84B] text-[#17181D] rounded-lg hover:bg-[#c8f263] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            {runningLocal ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3 w-3 fill-current" />
            )}
            <span>{runningLocal ? 'Running...' : 'Run Code'}</span>
          </button>

          <button
            type="button"
            onClick={() => setConsoleOpen((v) => !v)}
            title={consoleOpen ? 'Hide output console' : 'Show output console'}
            aria-label="Toggle output console"
            className={`relative p-1.5 rounded-lg transition-colors cursor-pointer ${
              consoleOpen
                ? 'bg-white/15 text-[#FAFAF7]'
                : 'text-[#A0A5B8] hover:text-white hover:bg-white/10'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            {(isRemoteRunActive || (!consoleOpen && hasLatestError)) && (
              <span
                className={`absolute top-1 right-1 h-1.5 w-1.5 rounded-full ${
                  isRemoteRunActive ? 'bg-[#B9E84B] animate-pulse' : 'bg-[#FF7139]'
                }`}
              />
            )}
          </button>

          <div className="h-4 w-px bg-white/10 mx-0.5" />

          <button
            type="button"
            onClick={() => editorRef.current?.trigger('toolbar', 'undo', null)}
            disabled={!canEdit}
            title="Undo"
            aria-label="Undo"
            className="p-1.5 text-[#A0A5B8] hover:text-white hover:bg-white/10 rounded-lg disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => editorRef.current?.trigger('toolbar', 'redo', null)}
            disabled={!canEdit}
            title="Redo"
            aria-label="Redo"
            className="p-1.5 text-[#A0A5B8] hover:text-white hover:bg-white/10 rounded-lg disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleCopyCode}
            title="Copy code"
            aria-label="Copy code"
            className="p-1.5 text-[#A0A5B8] hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#B9E84B]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen editor'}
            aria-label="Toggle fullscreen editor"
            className="p-1.5 text-[#A0A5B8] hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Inline New File Bar */}
      <AnimatePresence initial={false}>
        {showNewFile && (
          <motion.form
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            onSubmit={handleSubmitNewFile}
            className="overflow-hidden bg-[#282B35] border-b border-white/10 shrink-0"
          >
            <div className="px-3 py-2 flex flex-wrap items-center gap-2">
              <input
                type="text"
                autoFocus
                value={newFileName}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewFileName(val);
                  if (val.includes('.')) {
                    setNewFileLang(inferLanguageFromFilename(val));
                  }
                }}
                placeholder="solution.py, app.cpp, Main.java, main.go..."
                className="px-2.5 py-1 text-xs bg-[#17181D] text-white border border-white/15 rounded-lg focus:outline-none focus:border-[#FFD447] min-w-[210px]"
              />
              <select
                aria-label="New file language"
                value={newFileLang}
                onChange={(e) => setNewFileLang(normalizeLanguage(e.target.value))}
                className="px-2 py-1 text-xs bg-[#17181D] text-[#FAFAF7] border border-white/15 rounded-lg focus:outline-none"
              >
                {SELECTABLE_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {LANGUAGE_CATALOG[lang].label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3 py-1 text-xs font-semibold bg-[#FF7139] text-white rounded-lg hover:bg-[#E2541C] transition-colors cursor-pointer"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewFile(false);
                  setFileError(null);
                }}
                className="px-2 py-1 text-xs text-[#A0A5B8] hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              {fileError && (
                <span className="text-[11px] text-[#FFD447]">{fileError}</span>
              )}
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Read-only / Waiting Notice (non-overlapping fixed strip) */}
      <AnimatePresence initial={false}>
        {!canEdit && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden bg-[#1F2438] border-b border-[#3765F5]/35 shrink-0"
          >
            <div className="px-4 py-2 flex items-center justify-between gap-3 text-xs text-[#E4E7F5]">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="h-3.5 w-3.5 text-[#FFD447] shrink-0" />
                <span className="truncate">
                  {sessionStatus === 'ended' || sessionStatus === 'cancelled'
                    ? 'Meeting ended — code was cleared for privacy.'
                    : sessionStatus !== 'live'
                      ? isMentor
                        ? 'Start the meeting to begin live coding and video.'
                        : 'Waiting for your mentor to start the session.'
                      : 'Waiting for mentor to enable editing. You can still click Run Code.'}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[#FFD447] shrink-0">
                View only
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Inline Sync Error Bar */}
      <AnimatePresence initial={false}>
        {syncError && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden bg-[#3B1E1B] border-b border-[#FF7139]/50 shrink-0"
          >
            <div className="px-4 py-1.5 flex items-center justify-between gap-3 text-xs text-[#FFE5DF]">
              <span className="truncate">{syncError}</span>
              <button
                type="button"
                onClick={handleRetrySync}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-[#FF7139] text-white rounded hover:bg-[#E2541C] shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Code Editor Surface */}
      <div ref={editorHostRef} className="flex-1 min-h-[160px] relative">
        <Editor
          height="100%"
          defaultLanguage={currentLangMeta.monacoId}
          theme="pairwise-black"
          defaultValue=""
          onMount={handleMount}
          options={editorOptions}
        />
      </div>

      {/* Collapsible, Vertically Resizable Shared Output Console */}
      {consoleOpen && (
        <div
          className="shrink-0 bg-[#121318] border-t border-white/12 flex flex-col"
          style={{ height: `${consoleHeight}px` }}
        >
          {/* Splitter handle */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize output console"
            onPointerDown={(e) => {
              e.preventDefault();
              resizingRef.current = {
                startY: e.clientY,
                startHeight: consoleHeight,
              };
              document.body.style.userSelect = 'none';
            }}
            className="h-2 w-full bg-[#1C1E26] hover:bg-[#3765F5]/45 transition-colors cursor-row-resize flex items-center justify-center shrink-0"
          >
            <span className="h-0.5 w-10 rounded-full bg-white/25" />
          </div>

          {/* Console Toolbar */}
          <div className="h-9 px-3 bg-[#1C1E26] border-b border-white/10 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
            <div className="flex items-center gap-1 shrink-0">
              {(
                [
                  { id: 'output', label: 'Output', Icon: Terminal },
                  { id: 'errors', label: 'Errors', Icon: AlertTriangle },
                  { id: 'history', label: `History (${executions.length})`, Icon: History },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = consoleTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setConsoleTab(id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#121318] text-[#FAFAF7]'
                        : 'text-[#A0A5B8] hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Icon
                      className={`h-3 w-3 ${
                        id === 'errors' && hasLatestError
                          ? 'text-[#FF7139]'
                          : active
                            ? 'text-[#B9E84B]'
                            : ''
                      }`}
                    />
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowStdin((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  showStdin
                    ? 'bg-[#3765F5]/25 text-[#AFC2FF]'
                    : 'text-[#A0A5B8] hover:text-white hover:bg-white/5'
                }`}
              >
                <Keyboard className="h-3 w-3" />
                stdin
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedRunId(null);
                  onClearOutput();
                }}
                disabled={executions.length === 0}
                title="Clear console output"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#A0A5B8] hover:text-white hover:bg-white/5 rounded-md disabled:opacity-35 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3 w-3" />
                Clear Output
              </button>
              <button
                type="button"
                onClick={() => setConsoleOpen(false)}
                aria-label="Collapse output console"
                className="p-1 text-[#A0A5B8] hover:text-white hover:bg-white/5 rounded-md transition-colors cursor-pointer"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Optional stdin editor */}
          {showStdin && (
            <div className="px-3 py-2 bg-[#161820] border-b border-white/10 shrink-0">
              <div className="flex items-center justify-between text-[10px] text-[#A0A5B8] mb-1">
                <span>Standard Input (sent with your next Run Code click)</span>
                {stdinValue && (
                  <button
                    type="button"
                    onClick={() => setStdinValue('')}
                    className="text-[#FFD447] hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={stdinValue}
                onChange={(e) => setStdinValue(e.target.value)}
                placeholder="Optional input lines for scanf / input() / stdin..."
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0F1015] text-[#F4F4F0] border border-white/15 rounded-lg focus:outline-none focus:border-[#3765F5] resize-none"
              />
            </div>
          )}

          {/* Active Execution Banner */}
          {activeRuns.length > 0 && (
            <div className="px-3 py-1.5 bg-[#1F2438] border-b border-[#3765F5]/35 flex flex-wrap items-center gap-2 text-[11px] text-[#DCE4FF] shrink-0">
              <Loader2 className="h-3 w-3 animate-spin text-[#B9E84B] shrink-0" />
              {activeRuns.map((run) => (
                <span key={run.id} className="inline-flex items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                      run.runBy.role === 'mentor'
                        ? 'bg-[#3765F5] text-white'
                        : 'bg-[#FF7139] text-[#17181D]'
                    }`}
                  >
                    {run.runBy.role === 'mentor' ? 'Mentor' : 'Student'}
                  </span>
                  <span>
                    {run.runBy.name} is running{' '}
                    <strong>{LANGUAGE_CATALOG[run.language]?.label ?? run.language}</strong>
                    {' '}({run.filename})...
                  </span>
                </span>
              ))}
            </div>
          )}

          {/* Console Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 font-mono text-xs text-[#E8EAEF] pairwise-scroll">
            {consoleTab === 'history' ? (
              executions.length === 0 ? (
                <p className="font-sans text-xs text-[#8D93A8]">
                  No executions yet in this session.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {[...executions].reverse().map((item) => {
                    const meta = getStatusMeta(item.status);
                    const isSelected = selectedRun?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedRunId(item.id);
                          setConsoleTab(
                            item.status === 'compile_error' && !item.stdout.trim()
                              ? 'errors'
                              : 'output',
                          );
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex flex-wrap items-center justify-between gap-2 cursor-pointer ${
                          isSelected
                            ? 'bg-[#222531] border-[#3765F5]/65'
                            : 'bg-[#171920] border-white/8 hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 font-sans">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${meta.dot}`} />
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold rounded shrink-0 ${
                              item.runBy.role === 'mentor'
                                ? 'bg-[#3765F5] text-white'
                                : 'bg-[#FF7139] text-[#17181D]'
                            }`}
                          >
                            {item.runBy.role === 'mentor' ? 'Mentor' : 'Student'}
                          </span>
                          <span className="text-[11px] font-semibold text-[#FAFAF7] truncate">
                            {item.runBy.name}
                          </span>
                          <span className="text-[11px] text-[#A0A5B8] truncate">
                            {LANGUAGE_CATALOG[item.language]?.label ?? item.language} ·{' '}
                            {item.filename}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 text-[10px] text-[#A0A5B8] tabular-nums shrink-0">
                          <span>{meta.label}</span>
                          <span>{item.executionTimeMs} ms</span>
                          <span>{formatTimeShort(item.createdAt)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            ) : !selectedRun ? (
              <div className="h-full flex flex-col items-center justify-center text-center font-sans py-4">
                <p className="text-xs font-semibold text-[#D6D9E3]">
                  Ready to execute {currentLangMeta.label}
                </p>
                <p className="text-[11px] text-[#8D93A8] mt-1 max-w-sm">
                  Click Run Code above to run in an isolated sandbox. Output syncs
                  live with both participants and clears when the session ends.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* Metadata strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10 font-sans text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedStatusMeta && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-semibold ${selectedStatusMeta.tone}`}
                      >
                        <selectedStatusMeta.Icon className="h-3 w-3" />
                        {selectedStatusMeta.label}
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                        selectedRun.runBy.role === 'mentor'
                          ? 'bg-[#3765F5] text-white'
                          : 'bg-[#FF7139] text-[#17181D]'
                      }`}
                    >
                      {selectedRun.runBy.role === 'mentor' ? 'Mentor' : 'Student'}
                    </span>
                    <span className="text-[#E4E7F5] font-medium">
                      {selectedRun.runBy.name}
                    </span>
                    <span className="text-[#8D93A8]">
                      {LANGUAGE_CATALOG[selectedRun.language]?.label ?? selectedRun.language}
                      {' · '}
                      {selectedRun.filename}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 font-mono text-[10px] text-[#A0A5B8] tabular-nums">
                    {selectedRun.exitCode !== null && (
                      <span>exit {selectedRun.exitCode}</span>
                    )}
                    <span>{selectedRun.executionTimeMs} ms</span>
                    {selectedRun.truncated && (
                      <span className="text-[#FFD447]">truncated</span>
                    )}
                    {latestRun && selectedRun.id !== latestRun.id && (
                      <button
                        type="button"
                        onClick={() => setSelectedRunId(latestRun.id)}
                        className="font-sans text-[#6C95FF] hover:underline cursor-pointer"
                      >
                        View latest
                      </button>
                    )}
                  </div>
                </div>

                {consoleTab === 'output' ? (
                  <>
                    {selectedRun.stdout ? (
                      <pre className="whitespace-pre-wrap break-words leading-relaxed text-[#F4F4F0]">
                        {selectedRun.stdout}
                      </pre>
                    ) : (
                      <p className="font-sans text-xs text-[#8D93A8]">
                        {selectedRun.compileError || selectedRun.stderr
                          ? 'No standard output produced. Check the error output below.'
                          : 'Program finished with no output.'}
                      </p>
                    )}

                    {(selectedRun.compileError || selectedRun.stderr) && (
                      <div className="pt-2 border-t border-white/10">
                        <div className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[#FF9A70] mb-1">
                          {selectedRun.compileError ? 'Compiler Error' : 'stderr'}
                        </div>
                        <pre className="whitespace-pre-wrap break-words leading-relaxed text-[#FFB4A0]">
                          {selectedRun.compileError || selectedRun.stderr}
                        </pre>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-2.5">
                    {!selectedRun.compileError && !selectedRun.stderr ? (
                      <p className="font-sans text-xs text-[#B9E84B]">
                        No compilation or runtime errors reported for this run.
                      </p>
                    ) : (
                      <>
                        {selectedRun.compileError && (
                          <div>
                            <div className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[#FF9A70] mb-1">
                              Compilation Output
                            </div>
                            <pre className="whitespace-pre-wrap break-words leading-relaxed text-[#FFB4A0]">
                              {selectedRun.compileError}
                            </pre>
                          </div>
                        )}
                        {selectedRun.stderr && (
                          <div>
                            <div className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[#FFD447] mb-1">
                              Standard Error (stderr)
                            </div>
                            <pre className="whitespace-pre-wrap break-words leading-relaxed text-[#FFE39A]">
                              {selectedRun.stderr}
                            </pre>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fixed Bottom Status Bar (never overlaps code or console) */}
      <div className="h-8 bg-[#22242C] border-t border-white/10 px-3 flex items-center justify-between gap-3 text-[11px] text-[#A0A5B8] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className={`h-1.5 w-1.5 rounded-full ${syncDotClass}`} />
            {syncLabel}
          </span>
          {syncState === 'error' && (
            <button
              type="button"
              onClick={handleRetrySync}
              className="text-[#FFD447] hover:underline font-semibold cursor-pointer whitespace-nowrap"
            >
              Retry sync
            </button>
          )}
          <button
            type="button"
            onClick={() => setConsoleOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[#C6CBE0] hover:text-white cursor-pointer whitespace-nowrap"
          >
            {consoleOpen ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronUp className="h-3 w-3" />
            )}
            Console{isAnyRunActive ? ' · running' : executions.length > 0 ? ` · ${executions.length}` : ''}
          </button>
          <span className="hidden xl:inline-flex items-center gap-1 text-[#C6CBE0] truncate">
            <ShieldCheck className="h-3 w-3 text-[#C7B8FF] shrink-0" />
            Private session — cleared on end
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
          <span>{currentLangMeta.label}</span>
          <span className={canEdit ? 'text-[#B9E84B]' : 'text-[#A0A5B8]'}>
            {canEdit
              ? isMentor
                ? 'Editing live'
                : 'Collaborative editing enabled'
              : 'Locked'}
          </span>
        </div>
      </div>
    </div>
  );
}
