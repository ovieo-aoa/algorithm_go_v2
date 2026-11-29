import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play,
  RotateCcw,
  RefreshCw,
  TerminalSquare,
  Cpu,
  ChevronLeft,
  ShieldCheck,
  AlertTriangle,
  Loader2
} from 'lucide-react';
import Editor from '@monaco-editor/react';
import { useAuth } from '../context/AuthContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

const WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

function checkWinner(board) {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] !== ' ' && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }
  return board.includes(' ') ? null : 'DRAW';
}

const PYTHON_DSL_PRELUDE = `
import random

_chosen_box = None
_move_error = None

_WIN_LINES = [
    (0, 1, 2), (3, 4, 5), (6, 7, 8),
    (0, 3, 6), (1, 4, 7), (2, 5, 8),
    (0, 4, 8), (2, 4, 6)
]

def _valid_box(box):
    return isinstance(box, int) and not isinstance(box, bool) and 1 <= box <= 9

def is_empty(box):
    """Returns True if box 1..9 is empty."""
    return _valid_box(box) and board[box - 1] == ' '

def has_piece(box, player):
    """Returns True if box 1..9 contains player's mark ('X' or 'O')."""
    return _valid_box(box) and board[box - 1] == player

def empty_boxes():
    """Returns a list of all empty box numbers (1..9)."""
    return [i + 1 for i, cell in enumerate(board) if cell == ' ']

def winning_box(player):
    """Returns a box 1..9 that gives 'player' 3-in-a-row immediately, or None."""
    for a, b, c in _WIN_LINES:
        vals = [board[a], board[b], board[c]]
        if vals.count(player) == 2 and vals.count(' ') == 1:
            for idx in (a, b, c):
                if board[idx] == ' ':
                    return idx + 1
    return None

def fork_box(player):
    """Returns a box 1..9 that creates 2+ winning threats at once, or None."""
    for box in empty_boxes():
        temp = list(board)
        temp[box - 1] = player
        threats = 0
        for a, b, c in _WIN_LINES:
            vals = [temp[a], temp[b], temp[c]]
            if vals.count(player) == 2 and vals.count(' ') == 1:
                threats += 1
        if threats >= 2:
            return box
    return None

def play(box):
    """Places your mark in box 1..9."""
    global _chosen_box, _move_error
    if _chosen_box is not None or _move_error is not None:
        return
    if not _valid_box(box):
        _move_error = f"Invalid box ({box!r}). Must be an integer from 1 to 9."
        return
    if board[box - 1] != ' ':
        _move_error = f"Illegal move: box {box} is already occupied by '{board[box - 1]}'."
        return
    _chosen_box = box

def play_any(boxes):
    """Plays the first empty box from a list of preferred boxes (e.g. [5, 1, 3, 7, 9])."""
    for box in boxes:
        if is_empty(box):
            play(box)
            return

def play_random():
    """Plays a random empty box."""
    avail = empty_boxes()
    if avail:
        play(random.choice(avail))
`;

const WORKER_SCRIPT = `
  importScripts("https://cdn.jsdelivr.net/pyodide/v0.27.5/full/pyodide.js");

  let pyodideReadyPromise = null;
  let taskQueue = Promise.resolve();

  function ensurePyodide() {
    if (!pyodideReadyPromise) {
      pyodideReadyPromise = loadPyodide({
        indexURL: "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/"
      });
    }
    return pyodideReadyPromise;
  }

  async function processMessage(e) {
    const { mode, board, player, code, prelude } = e.data;

    try {
      const py = await ensurePyodide();

      if (mode === 'init') {
        self.postMessage({ mode: 'ready' });
        return;
      }

      py.globals.set("js_board", board || []);
      py.globals.set("js_player", player || "X");
      py.globals.set("js_prelude", prelude);
      py.globals.set("js_user_code", code);
      py.globals.set("js_mode", mode);

      const rawResult = await py.runPythonAsync(\`
import io
import sys
import json
import time

WIN_LINES = [
    (0, 1, 2), (3, 4, 5), (6, 7, 8),
    (0, 3, 6), (1, 4, 7), (2, 5, 8),
    (0, 4, 8), (2, 4, 6)
]

def _check_win(b):
    for a, c, d in WIN_LINES:
        if b[a] != ' ' and b[a] == b[c] == b[d]:
            return b[a]
    return None if ' ' in b else 'DRAW'

_MM_CACHE = {}
def _minimax(b, is_max, ai_mark, human_mark):
    key = (tuple(b), is_max, ai_mark)
    if key in _MM_CACHE:
        return _MM_CACHE[key]
    w = _check_win(b)
    if w == ai_mark:
        return 10
    if w == human_mark:
        return -10
    if w == 'DRAW':
        return 0
    if is_max:
        best = -99
        for i in range(9):
            if b[i] == ' ':
                b[i] = ai_mark
                best = max(best, _minimax(b, False, ai_mark, human_mark))
                b[i] = ' '
        _MM_CACHE[key] = best
        return best
    else:
        best = 99
        for i in range(9):
            if b[i] == ' ':
                b[i] = human_mark
                best = min(best, _minimax(b, True, ai_mark, human_mark))
                b[i] = ' '
        _MM_CACHE[key] = best
        return best

def _optimal_opponent_move(b, ai_mark, human_mark, style="center_first"):
    for mark in (ai_mark, human_mark):
        for a, c, d in WIN_LINES:
            vals = [b[a], b[c], b[d]]
            if vals.count(mark) == 2 and vals.count(' ') == 1:
                for idx in (a, c, d):
                    if b[idx] == ' ':
                        return idx

    order = [4, 0, 2, 6, 8, 1, 3, 5, 7] if style == "center_first" else [0, 2, 6, 8, 4, 1, 3, 5, 7]
    best_score = -99
    best_idx = None
    for idx in order:
        if b[idx] == ' ':
            b[idx] = ai_mark
            score = _minimax(b, False, ai_mark, human_mark)
            b[idx] = ' '
            if score > best_score:
                best_score = score
                best_idx = idx
    return best_idx

def _execute_turn(b, mark, compiled_code):
    opp = 'O' if mark == 'X' else 'X'
    turn_num = b.count(mark) + 1
    env = {
        "board": list(b),
        "me": mark,
        "opponent": opp,
        "my_turn": turn_num
    }
    exec(js_prelude, env)
    exec(compiled_code, env)

    if env.get("_move_error"):
        return None, env["_move_error"]

    box = env.get("_chosen_box")
    if box is None:
        return None, "Your code finished without calling play(box)!"
    return box - 1, None

def _format_board_snapshot(b):
    rows = []
    for r in range(3):
        cells = []
        for c in range(3):
            idx = r * 3 + c
            cells.append(b[idx] if b[idx] != ' ' else str(idx + 1))
        rows.append(" " + " | ".join(cells) + " ")
    sep = chr(10) + "---+---+---" + chr(10)
    return sep.join(rows)

def _run():
    try:
        compiled = compile(js_user_code, "<bot_logic.py>", "exec")
    except Exception as exc:
        return json.dumps({
            "mode": "error",
            "passed": False,
            "message": f"Syntax error: {type(exc).__name__}: {exc}"
        })

    if js_mode == "single_move":
        b = list(js_board.to_py())
        mark = str(js_player)
        old_stdout = sys.stdout
        sys.stdout = buf = io.StringIO()
        try:
            idx, err = _execute_turn(b, mark, compiled)
        except Exception as exc:
            sys.stdout = old_stdout
            return json.dumps({
                "mode": "error",
                "passed": False,
                "message": f"Runtime error: {type(exc).__name__}: {exc}",
                "stdout": buf.getvalue()
            })
        finally:
            sys.stdout = old_stdout

        if err:
            return json.dumps({
                "mode": "error",
                "passed": False,
                "message": err,
                "stdout": buf.getvalue()
            })
        return json.dumps({
            "mode": "single_move",
            "move": idx,
            "stdout": buf.getvalue()
        })

    matches = []
    for style in ("center_first", "corner_first"):
        matches.append(("X", None, style))
    for opening in range(9):
        matches.append(("O", opening, "center_first"))
    for opening in (0, 2, 4, 6, 8):
        matches.append(("O", opening, "corner_first"))

    t0 = time.perf_counter()
    total = len(matches)
    devnull = io.StringIO()

    for m_idx, (bot_mark, opening_idx, style) in enumerate(matches):
        opp_mark = 'O' if bot_mark == 'X' else 'X'
        b = [' '] * 9
        turn = 'X'
        if opening_idx is not None:
            b[opening_idx] = 'X'
            turn = 'O'

        while True:
            w = _check_win(b)
            if w is not None:
                if w == opp_mark:
                    return json.dumps({
                        "mode": "verify",
                        "passed": False,
                        "message": f"Defeated in Match #{m_idx + 1}/{total} (playing as {bot_mark}):",
                        "snapshot": _format_board_snapshot(b)
                    })
                break

            if turn == bot_mark:
                old_stdout = sys.stdout
                sys.stdout = devnull
                try:
                    idx, err = _execute_turn(b, bot_mark, compiled)
                except Exception as exc:
                    sys.stdout = old_stdout
                    return json.dumps({
                        "mode": "verify",
                        "passed": False,
                        "message": f"Crash in Match #{m_idx + 1}/{total}: {type(exc).__name__}: {exc}",
                        "snapshot": _format_board_snapshot(b)
                    })
                finally:
                    sys.stdout = old_stdout

                if err:
                    return json.dumps({
                        "mode": "verify",
                        "passed": False,
                        "message": f"Illegal move in Match #{m_idx + 1}/{total}: {err}",
                        "snapshot": _format_board_snapshot(b)
                    })
                b[idx] = bot_mark
                turn = opp_mark
            else:
                opp_idx = _optimal_opponent_move(b, opp_mark, bot_mark, style)
                b[opp_idx] = opp_mark
                turn = bot_mark

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return json.dumps({
        "mode": "verify",
        "passed": True,
        "elapsed": elapsed_ms,
        "message": f"Undefeated across all {total}/{total} verification matches!"
    })

_run()
      \`);

      self.postMessage(JSON.parse(rawResult));
    } catch (err) {
      self.postMessage({
        mode: 'error',
        passed: false,
        message: 'Python Engine Error: ' + err.message
      });
    }
  }

  self.onmessage = function(e) {
    taskQueue = taskQueue.then(() => processMessage(e)).catch(() => {});
  };
`;

const STARTER_CODE = `# GOAL: Never lose a single match across all 16 verification games!
# Boxes are numbered 1 to 9 (1 = top-left, 5 = center, 9 = bottom-right).
#
# BUILT-IN VARIABLES:
#   me        -> Your symbol ('X' or 'O')
#   opponent  -> Opponent's symbol ('O' or 'X')
#   my_turn   -> Your turn number (1, 2, 3...)
#   board     -> List of 9 cells ('X', 'O', or ' ')
#
# BUILT-IN COMMANDS:
#   play(box)           -> Place your mark in box 1..9
#   play_any(boxes)     -> Play the first empty box from a list (e.g. [5, 1, 3, 7, 9])
#   play_random()       -> Play any random empty box
#   winning_box(player) -> Returns box 1..9 that completes 3-in-a-row, or None
#   fork_box(player)    -> Returns box 1..9 that creates 2+ threats at once, or None
#   is_empty(box)       -> True if box 1..9 is empty

# Starter Strategy (Incomplete! Takes wins and center, but forgets to block!):
if winning_box(me) is not None:
    play(winning_box(me))

if is_empty(5):
    play(5)

play_random()
`;

const INITIAL_LOGS = [
  {
    type: 'info',
    text: 'Telepath ready. Write your Tic-Tac-Toe strategy and press RUN ALGORITHM.'
  }
];

export default function TicTacToeArena() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.id || 'guest';
  const storageKey = (field) => `algo_ttt_dsl_v3_${uid}_${field}`;

  const [code, setCode] = useState(() => localStorage.getItem(storageKey('code')) || STARTER_CODE);
  const [logs, setLogs] = useState(() => {
    const saved = localStorage.getItem(storageKey('logs'));
    return saved ? JSON.parse(saved) : INITIAL_LOGS;
  });
  const [board, setBoard] = useState(Array(9).fill(' '));
  const [userMark, setUserMark] = useState('X');
  const [statusText, setStatusText] = useState('Your turn! Click any box (1–9)');

  const [pyReady, setPyReady] = useState(false);
  const [botThinking, setBotThinking] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [confirmResetCode, setConfirmResetCode] = useState(false);
  const workerRef = useRef(null);

  const botMark = userMark === 'X' ? 'O' : 'X';

  useEffect(() => {
    if (code === STARTER_CODE) {
      localStorage.removeItem(storageKey('code'));
    } else {
      localStorage.setItem(storageKey('code'), code);
    }
  }, [code, uid]);

  useEffect(() => {
    localStorage.setItem(storageKey('logs'), JSON.stringify(logs));
  }, [logs, uid]);

  const addLog = useCallback((type, text, snapshot = null) => {
    setLogs((prev) => [...prev, { type, text, snapshot }]);
  }, []);
  const clearLogs = () => setLogs([]);

  const initWorker = useCallback(() => {
    workerRef.current?.terminate();
    setPyReady(false);
    const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const w = new Worker(url);
    URL.revokeObjectURL(url);

    w.onmessage = (e) => {
      if (e.data.mode === 'ready') {
        setPyReady(true);
      }
    };
    w.postMessage({ mode: 'init' });
    workerRef.current = w;
    return w;
  }, []);

  useEffect(() => {
    initWorker();
    return () => workerRef.current?.terminate();
  }, [initWorker]);

  useEffect(() => {
    if (!confirmResetCode) return;
    const t = setTimeout(() => setConfirmResetCode(false), 3000);
    return () => clearTimeout(t);
  }, [confirmResetCode]);

  const logStdout = (stdout) => {
    if (!stdout) return;
    stdout
      .split('\n')
      .filter((line) => line.trim() !== '')
      .forEach((line) => addLog('stdout', `[print] ${line}`));
  };

  const triggerBotMove = useCallback(
    (currentBoard, markForBot) => {
      const w = workerRef.current || initWorker();
      setBotThinking(true);
      setStatusText(`Bot (${markForBot}) is thinking...`);

      const timeoutMs = pyReady ? 10000 : 25000;
      const timer = setTimeout(() => {
        addLog('error', 'Timeout (>10s) on live board. Check for infinite loops.');
        setBotThinking(false);
        setStatusText('Bot timed out.');
        initWorker();
      }, timeoutMs);

      w.onmessage = (e) => {
        if (e.data.mode === 'ready') {
          setPyReady(true);
          return;
        }
        clearTimeout(timer);
        setPyReady(true);
        setBotThinking(false);
        logStdout(e.data.stdout);

        if (e.data.mode === 'error') {
          addLog('error', e.data.message);
          setStatusText('Bot error — check Telepath Console');
          return;
        }

        if (e.data.mode === 'single_move') {
          const next = [...currentBoard];
          next[e.data.move] = markForBot;
          setBoard(next);

          const winner = checkWinner(next);
          if (winner === markForBot) {
            setStatusText(`Bot (${markForBot}) wins!`);
          } else if (winner === 'DRAW') {
            setStatusText("It's a draw!");
          } else {
            setStatusText(`Your turn (${markForBot === 'X' ? 'O' : 'X'})!`);
          }
        }
      };

      w.postMessage({
        mode: 'single_move',
        board: currentBoard,
        player: markForBot,
        code,
        prelude: PYTHON_DSL_PRELUDE
      });
    },
    [code, initWorker, pyReady, addLog]
  );

  const handleCellClick = (idx) => {
    if (botThinking || verifying || checkWinner(board) || board[idx] !== ' ') return;
    const next = [...board];
    next[idx] = userMark;
    setBoard(next);

    const winner = checkWinner(next);
    if (winner === userMark) {
      setStatusText(`You (${userMark}) win!`);
      return;
    }
    if (winner === 'DRAW') {
      setStatusText("It's a draw!");
      return;
    }

    triggerBotMove(next, botMark);
  };

  const resetLiveBoard = (nextUserMark = userMark) => {
    if (botThinking || verifying) return;
    const fresh = Array(9).fill(' ');
    setBoard(fresh);
    if (nextUserMark === 'O') {
      triggerBotMove(fresh, 'X');
    } else {
      setStatusText('Your turn (X)! Click any box (1–9)');
    }
  };

  const handleSwitchSide = (selectedUserMark) => {
    if (selectedUserMark === userMark || botThinking || verifying) return;
    setUserMark(selectedUserMark);
    resetLiveBoard(selectedUserMark);
  };

  const saveVerifiedProgress = async (elapsedMs) => {
    if (!isSupabaseConfigured || !user || user.id === 'demo-id') return;

    const { data: existing } = await supabase
      .from('user_progress')
      .select('best_execution_ms')
      .eq('user_id', user.id)
      .eq('game_id', 'tic-tac-toe')
      .maybeSingle();

    const fastest =
      existing?.best_execution_ms != null && elapsedMs != null
        ? Math.min(existing.best_execution_ms, elapsedMs)
        : elapsedMs ?? existing?.best_execution_ms ?? null;

    const { error } = await supabase.from('user_progress').upsert(
      {
        user_id: user.id,
        game_id: 'tic-tac-toe',
        is_solved: true,
        best_execution_ms: fastest,
        last_submitted_code: code,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'user_id,game_id' }
    );

    if (error) {
      addLog('error', `Cloud save warning: ${error.message}`);
    }
  };

  const handleRun = () => {
    if (verifying || botThinking) return;
    const w = workerRef.current || initWorker();
    setVerifying(true);
    clearLogs();
    addLog(
      'info',
      pyReady
        ? 'Running 16-match undefeated verification suite...'
        : 'Downloading Python 3 runtime (first run only) & running verification...'
    );

    const timeoutMs = pyReady ? 20000 : 35000;
    const timer = setTimeout(() => {
      addLog('error', 'Verification timed out (>20s). Check for infinite loops in your code.');
      setVerifying(false);
      initWorker();
    }, timeoutMs);

    w.onmessage = async (e) => {
      if (e.data.mode === 'ready') {
        setPyReady(true);
        return;
      }
      clearTimeout(timer);
      setPyReady(true);

      const { passed, message, elapsed, snapshot } = e.data;
      const speedSuffix = passed && elapsed != null ? ` (${elapsed.toFixed(1)} ms)` : '';
      addLog(passed ? 'success' : 'error', `${message}${speedSuffix}`, snapshot || null);

      if (passed) {
        await saveVerifiedProgress(elapsed);
      }

      setVerifying(false);
    };

    w.postMessage({
      mode: 'verify',
      code,
      prelude: PYTHON_DSL_PRELUDE
    });
  };

  const handleResetCode = () => {
    if (!confirmResetCode) {
      setConfirmResetCode(true);
      return;
    }
    localStorage.removeItem(storageKey('code'));
    setCode(STARTER_CODE);
    setConfirmResetCode(false);
    addLog('info', 'Editor restored to Python starter template.');
  };

  const controlsLocked = verifying || botThinking;

  return (
    <div className="min-h-screen w-full bg-stone-950 text-stone-100 flex flex-col font-sans">
      <header className="h-16 bg-gradient-to-r from-orange-600 to-amber-600 flex items-center justify-between px-6 shadow-lg z-10">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/dashboard')}
            className="p-2 bg-black/20 hover:bg-black/30 rounded-lg transition"
            title="Back to Dashboard"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <h1 className="text-xl sm:text-2xl font-extrabold uppercase tracking-tight">
            Tic-Tac-Toe Engine
          </h1>
        </div>
        <button
          onClick={handleRun}
          disabled={controlsLocked}
          className={`flex items-center gap-2 px-5 sm:px-6 py-2.5 rounded-xl font-bold transition shadow-xl ${
            controlsLocked
              ? 'bg-stone-800 text-stone-400 cursor-wait'
              : 'bg-stone-950 hover:bg-stone-900 text-orange-400'
          }`}
        >
          <Play className="w-4 h-4 fill-current" />
          {verifying ? 'VERIFYING...' : 'RUN ALGORITHM'}
        </button>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        <section className="lg:col-span-7 flex flex-col border-r border-stone-800">
          <div className="h-11 bg-stone-900 border-b border-stone-800 flex items-center justify-between px-4 text-stone-400 font-mono text-xs sm:text-sm z-10">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-orange-500" />
              <span>bot_logic.py</span>
              <span
                className={`ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] ${
                  pyReady
                    ? 'bg-emerald-950/80 text-emerald-400 border border-emerald-700/50'
                    : 'bg-amber-950/80 text-amber-300 border border-amber-700/50'
                }`}
              >
                {!pyReady && <Loader2 className="w-3 h-3 animate-spin" />}
                {pyReady ? 'Python 3 Ready' : 'Loading Python...'}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <button
                onClick={handleResetCode}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono transition ${
                  confirmResetCode
                    ? 'bg-rose-600 text-white font-bold'
                    : 'bg-stone-800 hover:bg-stone-700 text-stone-300'
                }`}
                title="Restore Python starter code"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {confirmResetCode ? 'Click to Confirm' : 'Reset Code'}
              </button>

              <div className="hidden sm:flex items-center gap-1.5 text-xs">
                {isSupabaseConfigured ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                )}
                <span className={isSupabaseConfigured ? 'text-emerald-500' : 'text-amber-500'}>
                  {isSupabaseConfigured ? 'Cloud Sync' : 'Demo Mode'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-[380px] relative bg-[#1e1e1e]">
            <Editor
              height="100%"
              defaultLanguage="python"
              theme="vs-dark"
              value={code}
              onChange={(val) => setCode(val || '')}
              options={{
                minimap: { enabled: false },
                fontSize: 15,
                fontFamily: '"Fira Code", monospace',
                padding: { top: 16 },
                scrollBeyondLastLine: false,
                wordWrap: 'on',
                tabSize: 4,
                insertSpaces: true
              }}
            />
          </div>

          <div className="h-[260px] bg-black border-t-2 border-orange-500/40 flex flex-col z-10 shrink-0">
            <div className="h-10 bg-stone-900 border-b border-stone-800 flex items-center justify-between px-4">
              <div className="flex items-center gap-2">
                <TerminalSquare className="w-4 h-4 text-orange-500" />
                <span className="text-xs font-mono uppercase tracking-wider text-stone-300 font-bold">
                  Telepath Console
                </span>
              </div>
              <button
                onClick={clearLogs}
                className="text-xs font-mono text-stone-500 hover:text-stone-300 transition"
              >
                Clear
              </button>
            </div>
            <div className="p-4 font-mono text-sm space-y-3 overflow-y-auto flex-1">
              {logs.map((log, i) => (
                <div key={i} className="space-y-2">
                  <p
                    className={
                      log.type === 'success'
                        ? 'text-emerald-400 font-bold'
                        : log.type === 'error'
                        ? 'text-rose-400 font-bold'
                        : log.type === 'stdout'
                        ? 'text-sky-300'
                        : 'text-stone-400'
                    }
                  >
                    {log.text}
                  </p>
                  {log.snapshot && (
                    <pre className="inline-block bg-stone-900/90 border border-rose-500/40 rounded-lg px-4 py-2.5 text-xs text-stone-200 leading-relaxed">
                      {log.snapshot}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-stone-950 flex flex-col items-center justify-center p-8 space-y-6">
          <div className="text-center space-y-2">
            <h2 className="text-3xl font-extrabold uppercase tracking-tight">Live Test Arena</h2>
            <p className="text-stone-400 text-sm">{statusText}</p>
          </div>

          <div className="flex items-center gap-2 bg-stone-900 border border-stone-800 p-1.5 rounded-xl">
            <button
              disabled={controlsLocked}
              onClick={() => handleSwitchSide('X')}
              className={`px-4 py-2 rounded-lg font-bold text-sm transition disabled:opacity-50 ${
                userMark === 'X'
                  ? 'bg-orange-600 text-white shadow'
                  : 'text-stone-400 hover:text-white'
              }`}
            >
              Play as X (First)
            </button>
            <button
              disabled={controlsLocked}
              onClick={() => handleSwitchSide('O')}
              className={`px-4 py-2 rounded-lg font-bold text-sm transition disabled:opacity-50 ${
                userMark === 'O'
                  ? 'bg-orange-600 text-white shadow'
                  : 'text-stone-400 hover:text-white'
              }`}
            >
              Play as O (Second)
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3 bg-stone-900 p-4 rounded-3xl border border-stone-800 shadow-2xl">
            {board.map((cell, i) => (
              <button
                key={i}
                onClick={() => handleCellClick(i)}
                disabled={controlsLocked || cell !== ' ' || Boolean(checkWinner(board))}
                className="relative w-24 h-24 sm:w-28 sm:h-28 bg-stone-950 hover:bg-stone-800/80 border border-stone-800 rounded-2xl flex items-center justify-center text-5xl font-black transition disabled:cursor-default"
              >
                <span className="absolute top-2 left-2.5 text-xs font-mono font-normal text-stone-600 select-none">
                  {i + 1}
                </span>
                <span className={cell === 'X' ? 'text-orange-500' : 'text-amber-400'}>
                  {cell === ' ' ? '' : cell}
                </span>
              </button>
            ))}
          </div>

          <button
            disabled={controlsLocked}
            onClick={() => resetLiveBoard()}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 font-bold text-sm transition disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4 text-orange-400" /> Reset Live Board
          </button>
        </section>
      </main>
    </div>
  );
}
