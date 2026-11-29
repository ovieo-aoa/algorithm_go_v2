import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play,
  RotateCcw,
  RefreshCw,
  TerminalSquare,
  Cpu,
  ChevronLeft,
  Banknote,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  Sparkles,
  CheckCircle2
} from 'lucide-react';
import Editor from '@monaco-editor/react';
import { useAuth } from '../context/AuthContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

const LIVE_PRESETS = [
  {
    id: 'basic',
    label: 'Standard ($38)',
    isTwist: false,
    target: 38,
    drawer: [20, 10, 10, 5, 1, 1, 1, 1]
  },
  {
    id: 'scarce_20',
    label: 'Low $20s ($45)',
    isTwist: false,
    target: 45,
    drawer: [20, 10, 10, 10, 5, 1, 1]
  },
  {
    id: 'twist_60',
    label: 'Twist: $60 Trap',
    isTwist: true,
    target: 60,
    drawer: [50, 20, 20, 20]
  },
  {
    id: 'twist_65',
    label: 'Twist: $65 Trap',
    isTwist: true,
    target: 65,
    drawer: [50, 20, 20, 20, 5]
  }
];

const PYTHON_DSL_PRELUDE = `
_dispensed = []
_dispense_error = None
_action_count = 0
_MAX_ACTIONS = 200

def _subset_sum_possible(amount, bills):
    if amount == 0:
        return True
    if amount < 0:
        return False
    dp = [False] * (amount + 1)
    dp[0] = True
    for bill in bills:
        if bill <= amount:
            for s in range(amount, bill - 1, -1):
                if dp[s - bill]:
                    dp[s] = True
    return dp[amount]

def has_note(note):
    """Returns True if at least one bill of value 'note' is still in the drawer."""
    return note in drawer

def count_note(note):
    """Returns how many bills of value 'note' are left in the drawer."""
    return drawer.count(note)

def can_make(amount):
    """Returns True if 'amount' can be made using the bills currently left in drawer."""
    return _subset_sum_possible(amount, drawer)

def can_dispense(note):
    """Returns True if 'note' is in the drawer, fits in remaining, and leaves a solvable remainder."""
    if note not in drawer or note > remaining:
        return False
    temp = list(drawer)
    temp.remove(note)
    return _subset_sum_possible(remaining - note, temp)

def dispense(note):
    """Hands out one bill of value 'note' from the drawer and reduces remaining."""
    global remaining, _dispense_error, _action_count
    if _dispense_error is not None:
        return
    _action_count += 1
    if _action_count > _MAX_ACTIONS:
        _dispense_error = "Infinite loop detected! Too many dispense/put_back actions (>200)."
        return
    if not isinstance(note, int) or isinstance(note, bool):
        _dispense_error = f"Invalid bill value ({note!r}). Must be an integer."
        return
    if note not in drawer:
        _dispense_error = f"No \${note} bill left in the drawer!"
        return
    if note > remaining:
        _dispense_error = f"Overpaid! Tried to dispense \${note} when only \${remaining} remained."
        return
    drawer.remove(note)
    _dispensed.append(note)
    remaining -= note

def put_back(note):
    """Returns a previously dispensed bill back into the drawer and adds it back to remaining."""
    global remaining, _dispense_error, _action_count
    if _dispense_error is not None:
        return
    _action_count += 1
    if _action_count > _MAX_ACTIONS:
        _dispense_error = "Infinite loop detected! Too many dispense/put_back actions (>200)."
        return
    if note not in _dispensed:
        _dispense_error = f"Cannot put back \${note} — you haven't dispensed one!"
        return
    _dispensed.remove(note)
    drawer.append(note)
    drawer.sort(reverse=True)
    remaining += note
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
    const { mode, code, prelude, target, drawer } = e.data;

    try {
      const py = await ensurePyodide();

      if (mode === 'init') {
        self.postMessage({ mode: 'ready' });
        return;
      }

      py.globals.set("js_prelude", prelude);
      py.globals.set("js_user_code", code);
      py.globals.set("js_mode", mode);
      py.globals.set("js_target", target || 0);
      py.globals.set("js_drawer", drawer || []);

      const rawResult = await py.runPythonAsync(\`
import io
import sys
import json
import time

VERIFICATION_CASES = [
    # Rounds 1-12: Standard Till (Greedy works)
    {"name": "Exact Bill", "target": 20, "drawer": [50, 20, 10, 5, 1], "twist": False},
    {"name": "Simple Change", "target": 16, "drawer": [20, 10, 5, 1, 1], "twist": False},
    {"name": "Mixed Bills", "target": 38, "drawer": [20, 10, 10, 5, 1, 1, 1], "twist": False},
    {"name": "Big Payout", "target": 87, "drawer": [50, 20, 20, 10, 5, 1, 1], "twist": False},
    {"name": "Out of $20s", "target": 45, "drawer": [20, 10, 10, 10, 5, 1], "twist": False},
    {"name": "Out of $50s", "target": 90, "drawer": [20, 20, 20, 20, 10, 5], "twist": False},
    {"name": "Single $1s Stack", "target": 9, "drawer": [5, 1, 1, 1, 1, 1], "twist": False},
    {"name": "Two $20s + $10", "target": 50, "drawer": [20, 20, 10, 10, 5], "twist": False},
    {"name": "No $5 Bill", "target": 18, "drawer": [10, 10, 1, 1, 1, 1, 1, 1, 1, 1], "twist": False},
    {"name": "Exact $73", "target": 73, "drawer": [50, 20, 10, 5, 1, 1, 1], "twist": False},
    {"name": "Sparse Till", "target": 34, "drawer": [20, 10, 1, 1, 1, 1], "twist": False},
    {"name": "Full Register", "target": 99, "drawer": [50, 20, 20, 5, 1, 1, 1, 1], "twist": False},
    # Rounds 13-16: Low-Change Twists
    {"name": "Twist 1: $60 Trap", "target": 60, "drawer": [50, 20, 20, 20], "twist": True},
    {"name": "Twist 2: $30 Quarter Trap", "target": 30, "drawer": [25, 10, 10, 10], "twist": True},
    {"name": "Twist 3: $80 Trap", "target": 80, "drawer": [50, 20, 20, 20, 20], "twist": True},
    {"name": "Twist 4: $65 Trap", "target": 65, "drawer": [50, 20, 20, 20, 5], "twist": True},
]

def _optimal_change(target_amt, avail_bills):
    dp = [None] * (target_amt + 1)
    dp[0] = []
    for bill in sorted(avail_bills, reverse=True):
        for s in range(target_amt, bill - 1, -1):
            if dp[s - bill] is not None:
                cand = dp[s - bill] + [bill]
                if dp[s] is None or len(cand) < len(dp[s]):
                    dp[s] = cand
    return dp[target_amt]

def _execute_case(target_amt, init_drawer, compiled_code):
    d_copy = sorted(list(init_drawer), reverse=True)
    env = {
        "target": target_amt,
        "remaining": target_amt,
        "drawer": d_copy,
        "notes": sorted(set(d_copy), reverse=True)
    }
    exec(js_prelude, env)
    exec(compiled_code, env)

    if env.get("_dispense_error"):
        return None, env["_dispense_error"], env.get("_dispensed", [])

    dispensed = env.get("_dispensed", [])
    rem = env.get("remaining", target_amt)
    if rem != 0:
        return None, f"Short-changed! Dispensed \${sum(dispensed)} out of \${target_amt} (\${rem} still remaining).", dispensed

    return dispensed, None, dispensed

def _format_snapshot(target_amt, init_drawer, bot_bills, opt_bills):
    d_str = ", ".join(f"\${b}" for b in sorted(init_drawer, reverse=True))
    b_str = ", ".join(f"\${b}" for b in bot_bills) if bot_bills else "none"
    o_str = ", ".join(f"\${b}" for b in opt_bills) if opt_bills else "none"
    return (
        f"Target:   \${target_amt}\\n"
        f"Register: [{d_str}]\\n"
        f"Your Bot: [{b_str}] ({len(bot_bills)} bills)\\n"
        f"Optimal:  [{o_str}] ({len(opt_bills)} bills)"
    )

def _run():
    try:
        compiled = compile(js_user_code, "<bot_logic.py>", "exec")
    except Exception as exc:
        return json.dumps({
            "mode": "error",
            "passed": False,
            "message": f"Syntax error: {type(exc).__name__}: {exc}"
        })

    if js_mode == "single_case":
        t_amt = int(js_target)
        init_d = list(js_drawer.to_py())
        opt = _optimal_change(t_amt, init_d) or []

        old_stdout = sys.stdout
        sys.stdout = buf = io.StringIO()
        try:
            dispensed, err, partial = _execute_case(t_amt, init_d, compiled)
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

        return json.dumps({
            "mode": "single_case",
            "dispensed": partial,
            "optimal": opt,
            "error": err,
            "stdout": buf.getvalue()
        })

    t0 = time.perf_counter()
    total = len(VERIFICATION_CASES)
    devnull = io.StringIO()

    for idx, case in enumerate(VERIFICATION_CASES):
        t_amt = case["target"]
        init_d = case["drawer"]
        opt = _optimal_change(t_amt, init_d)

        old_stdout = sys.stdout
        sys.stdout = devnull
        try:
            dispensed, err, partial = _execute_case(t_amt, init_d, compiled)
        except Exception as exc:
            sys.stdout = old_stdout
            return json.dumps({
                "mode": "verify",
                "passed": False,
                "message": f"Crash on Round #{idx + 1}/{total} ({case['name']}): {type(exc).__name__}: {exc}",
                "snapshot": _format_snapshot(t_amt, init_d, partial, opt)
            })
        finally:
            sys.stdout = old_stdout

        if err:
            return json.dumps({
                "mode": "verify",
                "passed": False,
                "message": f"Failed Round #{idx + 1}/{total} ({case['name']}): {err}",
                "snapshot": _format_snapshot(t_amt, init_d, partial, opt)
            })

        if len(dispensed) > len(opt):
            return json.dumps({
                "mode": "verify",
                "passed": False,
                "message": f"Suboptimal on Round #{idx + 1}/{total} ({case['name']}): Used {len(dispensed)} bills instead of {len(opt)}.",
                "snapshot": _format_snapshot(t_amt, init_d, dispensed, opt)
            })

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return json.dumps({
        "mode": "verify",
        "passed": True,
        "elapsed": elapsed_ms,
        "message": f"Passed all {total}/{total} register rounds (including all 4 Low-Change Twists)!"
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

const STARTER_CODE = `# GOAL: Dispense exact change equal to 'target' using the fewest bills.
#
# BUILT-IN VARIABLES:
#   target    -> Total dollar amount the customer needs (e.g. 38)
#   remaining -> Amount still left to dispense (starts equal to target)
#   notes     -> Bill values in the register from biggest to smallest (e.g. [50, 20, 10, 5, 1])
#   drawer    -> Every physical bill currently in the cash register
#
# BUILT-IN COMMANDS:
#   dispense(note)      -> Hand out one bill and subtract it from remaining
#   put_back(note)      -> Return a dispensed bill back into the drawer
#   has_note(note)      -> True if at least one of that bill is in the drawer
#   count_note(note)    -> Number of that bill left in the drawer
#   can_dispense(note)  -> True if dispensing 'note' won't trap the remaining amount
#   can_make(amount)    -> True if 'amount' can still be made from the drawer

# Starter Strategy (Incomplete! Only checks $20 and $10 once — finish the loop!):
if remaining >= 20 and has_note(20):
    dispense(20)

if remaining >= 10 and has_note(10):
    dispense(10)
`;

const INITIAL_LOGS = [
  {
    type: 'info',
    text: 'Telepath ready. Write your cash register algorithm and press RUN ALGORITHM.'
  }
];

export default function ChangeMakerArena() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.id || 'guest';
  const storageKey = (field) => `algo_cm_dsl_v2_${uid}_${field}`;

  const [code, setCode] = useState(() => localStorage.getItem(storageKey('code')) || STARTER_CODE);
  const [logs, setLogs] = useState(() => {
    const saved = localStorage.getItem(storageKey('logs'));
    return saved ? JSON.parse(saved) : INITIAL_LOGS;
  });
  const [selectedPresetId, setSelectedPresetId] = useState(LIVE_PRESETS[0].id);
  const [liveResult, setLiveResult] = useState(null);

  const [pyReady, setPyReady] = useState(false);
  const [runningLive, setRunningLive] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [confirmResetCode, setConfirmResetCode] = useState(false);
  const workerRef = useRef(null);
  const hasAutoPreviewedRef = useRef(false);

  const activePreset =
    LIVE_PRESETS.find((p) => p.id === selectedPresetId) || LIVE_PRESETS[0];

  useEffect(() => {
    localStorage.setItem(storageKey('code'), code);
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

  const runLiveRegisterTest = useCallback(
    (presetObj, { clearConsole = false } = {}) => {
      hasAutoPreviewedRef.current = true;
      const w = workerRef.current || initWorker();
      setRunningLive(true);

      if (clearConsole) {
        clearLogs();
        addLog('info', `Testing live register preset: ${presetObj.label}...`);
      }

      const timeoutMs = pyReady ? 10000 : 25000;
      const timer = setTimeout(() => {
        addLog('error', 'Timeout (>10s) on live register test. Check for infinite loops.');
        setRunningLive(false);
        initWorker();
      }, timeoutMs);

      w.onmessage = (e) => {
        if (e.data.mode === 'ready') {
          setPyReady(true);
          return;
        }
        clearTimeout(timer);
        setPyReady(true);
        setRunningLive(false);
        logStdout(e.data.stdout);

        if (e.data.mode === 'error') {
          addLog('error', e.data.message);
          setLiveResult({
            dispensed: [],
            optimal: [],
            error: e.data.message
          });
          return;
        }

        if (e.data.mode === 'single_case') {
          setLiveResult({
            dispensed: e.data.dispensed || [],
            optimal: e.data.optimal || [],
            error: e.data.error || null
          });
        }
      };

      w.postMessage({
        mode: 'single_case',
        code,
        prelude: PYTHON_DSL_PRELUDE,
        target: presetObj.target,
        drawer: presetObj.drawer
      });
    },
    [code, initWorker, pyReady, addLog]
  );

  useEffect(() => {
    if (pyReady && !hasAutoPreviewedRef.current && !verifying && !runningLive) {
      hasAutoPreviewedRef.current = true;
      runLiveRegisterTest(activePreset, { clearConsole: false });
    }
  }, [pyReady, verifying, runningLive, activePreset, runLiveRegisterTest]);

  const saveVerifiedProgress = async (elapsedMs) => {
    if (!isSupabaseConfigured || !user || user.id === 'demo-id') return;

    const { data: existing } = await supabase
      .from('user_progress')
      .select('best_execution_ms')
      .eq('user_id', user.id)
      .eq('game_id', 'change-maker')
      .maybeSingle();

    const fastest =
      existing?.best_execution_ms != null && elapsedMs != null
        ? Math.min(existing.best_execution_ms, elapsedMs)
        : elapsedMs ?? existing?.best_execution_ms ?? null;

    const { error } = await supabase.from('user_progress').upsert(
      {
        user_id: user.id,
        game_id: 'change-maker',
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
    if (verifying || runningLive) return;
    hasAutoPreviewedRef.current = true;
    const w = workerRef.current || initWorker();
    setVerifying(true);
    clearLogs();
    addLog(
      'info',
      pyReady
        ? 'Running 16-round cash register verification (12 Standard + 4 Low-Change Twists)...'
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
      runLiveRegisterTest(activePreset, { clearConsole: false });
    };

    w.postMessage({
      mode: 'verify',
      code,
      prelude: PYTHON_DSL_PRELUDE
    });
  };

  const handleSelectPreset = (preset) => {
    setSelectedPresetId(preset.id);
    if (!verifying && !runningLive) {
      runLiveRegisterTest(preset, { clearConsole: true });
    }
  };

  const handleResetCode = () => {
    if (!confirmResetCode) {
      setConfirmResetCode(true);
      return;
    }
    setCode(STARTER_CODE);
    setLiveResult(null);
    setConfirmResetCode(false);
    addLog('info', 'Editor restored to Python starter template.');
  };

  const controlsLocked = verifying || runningLive;

  const remainingDrawerBills = React.useMemo(() => {
    const copy = [...activePreset.drawer];
    if (liveResult?.dispensed) {
      for (const bill of liveResult.dispensed) {
        const idx = copy.indexOf(bill);
        if (idx !== -1) copy.splice(idx, 1);
      }
    }
    return copy;
  }, [activePreset, liveResult]);

  const dispensedTotal = liveResult?.dispensed
    ? liveResult.dispensed.reduce((acc, b) => acc + b, 0)
    : 0;

  const isLiveSuccess =
    liveResult &&
    !liveResult.error &&
    dispensedTotal === activePreset.target &&
    liveResult.dispensed.length <= liveResult.optimal.length;

  return (
    <div className="min-h-screen w-full bg-stone-950 text-stone-100 flex flex-col font-sans">
      {/* Header */}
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
            Change Maker Engine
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
        {/* Left: Code Editor & Telepath Console */}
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

        {/* Right: Live Cash Register Arena */}
        <section className="lg:col-span-5 bg-stone-950 flex flex-col items-center justify-center p-6 sm:p-8 space-y-6 overflow-y-auto">
          <div className="text-center space-y-1.5">
            <h2 className="text-3xl font-extrabold uppercase tracking-tight">Live Cash Register</h2>
            <p className="text-stone-400 text-sm">
              Test your bot on standard tills or low-change traps
            </p>
          </div>

          {/* Preset Scenario Selector */}
          <div className="w-full max-w-md grid grid-cols-2 gap-2 bg-stone-900 border border-stone-800 p-2 rounded-2xl">
            {LIVE_PRESETS.map((preset) => {
              const active = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  disabled={controlsLocked}
                  onClick={() => handleSelectPreset(preset)}
                  className={`px-3 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                    active
                      ? 'bg-orange-600 text-white shadow'
                      : 'text-stone-400 hover:text-white hover:bg-stone-800/70'
                  }`}
                >
                  {preset.isTwist && <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Register Display Card */}
          <div className="w-full max-w-md rounded-3xl bg-stone-900 border border-stone-800 p-6 shadow-2xl space-y-6">
            {/* Target vs Dispensed Readout */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-4 rounded-2xl bg-stone-950 border border-stone-800">
                <span className="block text-[11px] font-mono uppercase tracking-wider text-stone-500">
                  Target Change
                </span>
                <span className="text-3xl font-black text-orange-400">
                  ${activePreset.target}
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-stone-950 border border-stone-800">
                <span className="block text-[11px] font-mono uppercase tracking-wider text-stone-500">
                  Bot Dispensed
                </span>
                <span
                  className={`text-3xl font-black ${
                    !liveResult
                      ? 'text-stone-500'
                      : isLiveSuccess
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  ${dispensedTotal}
                </span>
              </div>
            </div>

            {/* Cash Drawer Stock */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-mono text-stone-400">
                <span className="uppercase tracking-wider font-bold">Cash Drawer Stock</span>
                <span>{remainingDrawerBills.length} bills left</span>
              </div>
              <div className="flex flex-wrap gap-2 p-3.5 rounded-2xl bg-stone-950 border border-stone-800 min-h-[60px]">
                {activePreset.drawer.map((bill, idx) => {
                  const usedCount =
                    liveResult?.dispensed?.filter((b) => b === bill).length || 0;
                  const sameBillIndexBefore = activePreset.drawer
                    .slice(0, idx)
                    .filter((b) => b === bill).length;
                  const isUsed = sameBillIndexBefore < usedCount;

                  return (
                    <span
                      key={idx}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-mono text-sm font-bold border transition ${
                        isUsed
                          ? 'bg-stone-900/40 border-stone-800 text-stone-600 line-through'
                          : 'bg-emerald-950/60 border-emerald-600/40 text-emerald-300'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />${bill}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Counter Comparison: Bot vs Optimal */}
            <div className="space-y-3 pt-1 border-t border-stone-800">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-stone-300 font-bold uppercase">Your Bot Payout</span>
                  {liveResult && (
                    <span className="text-stone-400">
                      {liveResult.dispensed.length} bill
                      {liveResult.dispensed.length === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 min-h-[42px] p-3 rounded-xl bg-stone-950 border border-stone-800">
                  {!liveResult ? (
                    <span className="text-xs text-stone-500 font-mono">
                      Loading live register preview...
                    </span>
                  ) : liveResult.dispensed.length === 0 ? (
                    <span className="text-xs text-rose-400 font-mono">No bills dispensed</span>
                  ) : (
                    liveResult.dispensed.map((b, i) => (
                      <span
                        key={i}
                        className="px-2.5 py-1 rounded-md bg-orange-500/20 border border-orange-500/40 text-orange-300 font-mono text-xs font-bold"
                      >
                        ${b}
                      </span>
                    ))
                  )}
                </div>
              </div>

              {liveResult && liveResult.optimal.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-emerald-400 font-bold uppercase flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Optimal Payout
                    </span>
                    <span className="text-emerald-400">
                      {liveResult.optimal.length} bill
                      {liveResult.optimal.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-stone-950 border border-emerald-900/50">
                    {liveResult.optimal.map((b, i) => (
                      <span
                        key={i}
                        className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-xs font-bold"
                      >
                        ${b}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {liveResult?.error && (
                <p className="text-xs font-mono text-rose-400 bg-rose-950/50 border border-rose-500/30 rounded-xl p-3">
                  {liveResult.error}
                </p>
              )}
            </div>
          </div>

          <button
            disabled={controlsLocked}
            onClick={() => runLiveRegisterTest(activePreset, { clearConsole: true })}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 font-bold text-sm transition disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4 text-orange-400" /> Test Register Now
          </button>
        </section>
      </main>
    </div>
  );
}
