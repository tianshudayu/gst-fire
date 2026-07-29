"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ScenarioId = "smoke" | "manual";
type Phase =
  | "idle"
  | "alarming"
  | "silenced"
  | "located"
  | "feedback"
  | "verified"
  | "complete";
type TrainingMode = "practice" | "exam";

type LogItem = {
  id: number;
  time: string;
  kind: "alarm" | "action" | "feedback" | "error" | "system";
  message: string;
};

const scenarios = {
  smoke: {
    id: "smoke" as const,
    eyebrow: "场景 01",
    name: "烟感探测器火警",
    location: "3 层西区走廊",
    device: "030112",
    loop: "03 回路",
    type: "点型光电感烟探测器",
    detail: "模拟烟感报警后的标准处置闭环",
  },
  manual: {
    id: "manual" as const,
    eyebrow: "场景 02",
    name: "手动报警按钮火警",
    location: "B1 车库东区",
    device: "020087",
    loop: "02 回路",
    type: "手动火灾报警按钮",
    detail: "模拟人工按下手报后的联动处置",
  },
};

const phaseOrder: Record<Phase, number> = {
  idle: 0,
  alarming: 1,
  silenced: 2,
  located: 3,
  feedback: 4,
  verified: 5,
  complete: 6,
};

const steps = [
  { phase: 1, label: "识别火警", hint: "确认火警灯、报警数量与首警位置" },
  { phase: 2, label: "按下消音", hint: "停止控制器声响，保留火警状态" },
  { phase: 3, label: "查警确认", hint: "查看设备类型、回路地址和位置" },
  { phase: 4, label: "启动联动", hint: "启动对应消防设备并等待反馈" },
  { phase: 5, label: "确认反馈", hint: "核对启动灯与反馈信息" },
  { phase: 6, label: "系统复位", hint: "处置完成后恢复正常监视" },
];

const indicatorGroups = [
  { label: "火警", tone: "red", activeAt: 1, offAt: 6 },
  { label: "启动", tone: "red", activeAt: 4, offAt: 6 },
  { label: "反馈", tone: "red", activeAt: 4, offAt: 6 },
  { label: "监管", tone: "amber", activeAt: 99 },
  { label: "故障", tone: "amber", activeAt: 99 },
  { label: "屏蔽", tone: "amber", activeAt: 99 },
  { label: "系统故障", tone: "amber", activeAt: 99 },
  { label: "主电工作", tone: "green", activeAt: 0 },
  { label: "备电工作", tone: "green", activeAt: 99 },
  { label: "自动允许", tone: "green", activeAt: 0 },
];

const linkageDevices = [
  { name: "排烟风机", code: "03-01", target: true },
  { name: "消防水泵", code: "01-02", target: false },
  { name: "声光警报", code: "03-05", target: true },
  { name: "防火卷帘", code: "03-08", target: false },
];

function formatClock(date: Date) {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function formatElapsed(total: number) {
  const minutes = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (total % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export default function Home() {
  const [scenarioId, setScenarioId] = useState<ScenarioId>("smoke");
  const [phase, setPhase] = useState<Phase>("idle");
  const [mode, setMode] = useState<TrainingMode>("practice");
  const [score, setScore] = useState(100);
  const [mistakes, setMistakes] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [clock, setClock] = useState("--:--:--");
  const [soundOn, setSoundOn] = useState(true);
  const [screenPage, setScreenPage] = useState<"alarm" | "status">("alarm");
  const [logs, setLogs] = useState<LogItem[]>([
    {
      id: 1,
      time: "--:--:--",
      kind: "system",
      message: "系统处于正常监视状态",
    },
  ]);
  const [bestScore, setBestScore] = useState<number | null>(null);
  const logId = useRef(2);
  const audioContext = useRef<AudioContext | null>(null);

  const scenario = scenarios[scenarioId];
  const progress = phaseOrder[phase];
  const running = phase !== "idle" && phase !== "complete";
  const alarmActive = progress >= 1 && progress < 6;
  const linkageActive = progress >= 4 && progress < 6;
  const muted = progress >= 2 || !alarmActive;

  const addLog = (
    message: string,
    kind: LogItem["kind"] = "action",
  ) => {
    setLogs((current) => [
      {
        id: logId.current++,
        time: formatClock(new Date()),
        kind,
        message,
      },
      ...current,
    ].slice(0, 12));
  };

  const penalize = (message: string, penalty = 8) => {
    if (!running) return;
    setMistakes((value) => value + 1);
    setScore((value) => Math.max(0, value - penalty));
    addLog(`${message}（-${penalty} 分）`, "error");
  };

  const playAlarmPulse = useCallback(() => {
    if (!soundOn || typeof window === "undefined") return;
    try {
      const context =
        audioContext.current ??
        new window.AudioContext();
      audioContext.current = context;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "square";
      oscillator.frequency.setValueAtTime(920, context.currentTime);
      gain.gain.setValueAtTime(0.035, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        context.currentTime + 0.14,
      );
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.14);
    } catch {
      // Browsers can block audio until the user interacts; the visual alarm
      // remains fully functional.
    }
  }, [soundOn]);

  useEffect(() => {
    const tick = () => setClock(formatClock(new Date()));
    const firstTick = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(firstTick);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(
      () => setElapsed((value) => value + 1),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (!alarmActive || !soundOn || !["alarming"].includes(phase)) return;
    playAlarmPulse();
    const timer = window.setInterval(playAlarmPulse, 850);
    return () => window.clearInterval(timer);
  }, [alarmActive, phase, soundOn, playAlarmPulse]);

  const guidance = useMemo(() => {
    if (mode === "exam" && running) {
      return "考核模式已隐藏操作提示，请根据面板状态独立处置。";
    }
    const messages: Record<Phase, string> = {
      idle: "选择一个场景，点击“开始训练”后观察控制器变化。",
      alarming: "控制器已报火警。先核对火警灯和报警点，然后按“消音”。",
      silenced: "声响已停止，火警灯仍保持。点击液晶屏下方“查警确认”。",
      located: "已确认报警点。启动与当前区域对应的“排烟风机”。",
      feedback: "设备已启动并返回反馈信号，点击“确认反馈”。",
      verified: "反馈核对完成。确认现场处置结束后按“复位”。",
      complete: "本轮处置完成。可以查看复盘或更换场景再次训练。",
    };
    return messages[phase];
  }, [mode, phase, running]);

  const startScenario = () => {
    setScore(100);
    setMistakes(0);
    setElapsed(0);
    setScreenPage("alarm");
    setLogs([]);
    logId.current = 1;
    setPhase("alarming");
    addLog(
      `火警：${scenario.location} ${scenario.type}（${scenario.device}）`,
      "alarm",
    );
    playAlarmPulse();
  };

  const handleSilence = () => {
    if (phase === "alarming") {
      setPhase("silenced");
      addLog("控制器消音，火警状态保持", "action");
      return;
    }
    if (!running) return;
    penalize(phaseOrder[phase] > 1 ? "重复执行消音" : "当前无声报警", 5);
  };

  const handleLocate = () => {
    if (phase === "silenced") {
      setPhase("located");
      setScreenPage("alarm");
      addLog(`已确认首警：${scenario.location}`, "action");
      return;
    }
    if (!running) return;
    penalize("查警顺序不正确，请先完成消音", 8);
  };

  const handleLinkage = (deviceName: string, isTarget: boolean) => {
    if (!running) return;
    if (!isTarget) {
      penalize(`误启动“${deviceName}”`, 15);
      return;
    }
    if (phase === "located") {
      setPhase("feedback");
      addLog(`${deviceName}启动命令已发出`, "action");
      window.setTimeout(() => {
        addLog(`${deviceName}运行反馈：已启动`, "feedback");
      }, 450);
      return;
    }
    if (phaseOrder[phase] < 3) {
      penalize(`未确认火警即启动“${deviceName}”`, 12);
    } else {
      penalize(`重复启动“${deviceName}”`, 6);
    }
  };

  const handleFeedback = () => {
    if (phase === "feedback") {
      setPhase("verified");
      addLog("已核对启动灯与设备反馈", "feedback");
      return;
    }
    if (!running) return;
    penalize("当前没有待确认的联动反馈", 8);
  };

  const handleReset = () => {
    if (phase === "verified") {
      const timePenalty = elapsed > 90 ? Math.min(10, Math.ceil((elapsed - 90) / 15)) : 0;
      const finalScore = Math.max(0, score - timePenalty);
      if (timePenalty) {
        setScore(finalScore);
        addLog(`处置用时较长（-${timePenalty} 分）`, "error");
      }
      setBestScore((value) => Math.max(value ?? 0, finalScore));
      setPhase("complete");
      addLog("控制器复位完成，恢复正常监视", "system");
      return;
    }
    if (!running) return;
    penalize("火警处置未完成，禁止提前复位", 20);
  };

  const statusCopy =
    phase === "idle"
      ? "系统运行正常"
      : phase === "complete"
        ? "复位完成 · 正常监视"
        : alarmActive
          ? muted
            ? "火警 · 已消音"
            : "火警 · 声报警"
          : "系统运行正常";

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div>
            <p className="brand-kicker">消防设施操作训练</p>
            <h1>海湾火灾报警控制器</h1>
          </div>
          <span className="version-badge">MVP · v0.1</span>
        </div>

        <div className="topbar-actions">
          <div className="mode-switch" aria-label="训练模式">
            <button
              className={mode === "practice" ? "active" : ""}
              onClick={() => !running && setMode("practice")}
              disabled={running}
            >
              练习模式
            </button>
            <button
              className={mode === "exam" ? "active" : ""}
              onClick={() => !running && setMode("exam")}
              disabled={running}
            >
              考核模式
            </button>
          </div>
          <button
            className={`sound-toggle ${soundOn ? "active" : ""}`}
            onClick={() => setSoundOn((value) => !value)}
            aria-label={soundOn ? "关闭报警音效" : "开启报警音效"}
            title={soundOn ? "关闭报警音效" : "开启报警音效"}
          >
            <span aria-hidden="true">{soundOn ? "◖))" : "◖×"}</span>
          </button>
        </div>
      </header>

      <section className="workspace">
        <aside className="left-rail">
          <div className="section-heading">
            <div>
              <span>TRAINING TASK</span>
              <h2>实操任务</h2>
            </div>
            <span className={`live-dot ${running ? "running" : ""}`}>
              {running ? "进行中" : "待开始"}
            </span>
          </div>

          <div className="scenario-list">
            {(Object.values(scenarios) as (typeof scenarios)[ScenarioId][]).map(
              (item) => (
                <button
                  key={item.id}
                  className={`scenario-card ${
                    scenarioId === item.id ? "selected" : ""
                  }`}
                  onClick={() => setScenarioId(item.id)}
                  disabled={running}
                >
                  <span className="scenario-index">{item.eyebrow}</span>
                  <strong>{item.name}</strong>
                  <small>{item.location}</small>
                  <span className="scenario-detail">{item.detail}</span>
                  <i aria-hidden="true">→</i>
                </button>
              ),
            )}
          </div>

          <button
            className="start-button"
            onClick={startScenario}
            disabled={running}
          >
            <span aria-hidden="true">{phase === "complete" ? "↻" : "▶"}</span>
            {phase === "complete" ? "再练一次" : "开始训练"}
          </button>

          <div className="step-card">
            <div className="step-card-title">
              <span>操作流程</span>
              <strong>{Math.min(progress, 6)} / 6</strong>
            </div>
            <ol className="steps">
              {steps.map((step, index) => {
                const done = progress > step.phase || phase === "complete";
                const current =
                  progress === step.phase && phase !== "complete";
                return (
                  <li
                    key={step.label}
                    className={`${done ? "done" : ""} ${
                      current ? "current" : ""
                    }`}
                  >
                    <span className="step-marker">
                      {done ? "✓" : index + 1}
                    </span>
                    <div>
                      <strong>{step.label}</strong>
                      {mode === "practice" && <small>{step.hint}</small>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </aside>

        <section className="simulator-column">
          <div className="simulator-meta">
            <div>
              <span className={`status-chip ${alarmActive ? "alarm" : ""}`}>
                <i aria-hidden="true" />
                {statusCopy}
              </span>
              <span className="model-copy">仿真型号 JB-QG/T-GST5000H</span>
            </div>
            <span className="clock">{clock}</span>
          </div>

          <div
            className={`controller ${alarmActive ? "alarm-state" : ""}`}
            aria-label="火灾报警控制器仿真面板"
          >
            <div className="controller-top">
              <div className="gst-logo">
                <div className="gst-symbol" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                <div>
                  <strong>GST</strong>
                  <small>海湾</small>
                </div>
              </div>
              <div className="controller-name">
                <strong>火灾报警控制器（联动型）</strong>
                <span>JB-QG/T-GST5000H · 训练仿真面板</span>
              </div>
              <div className="power-badge">
                <i />
                主电运行
              </div>
            </div>

            <div className="controller-body">
              <section className="display-bay">
                <div className="screen-frame">
                  <div className="screen">
                    <div className="screen-topline">
                      <div>
                        <span className="screen-logo">GST</span>
                        <strong>火灾报警控制系统</strong>
                      </div>
                      <time>{clock}</time>
                    </div>

                    <div className="screen-tabs">
                      <button
                        className={screenPage === "alarm" ? "active" : ""}
                        onClick={() => setScreenPage("alarm")}
                      >
                        火警 <b>{alarmActive ? "001" : "000"}</b>
                      </button>
                      <button
                        className={screenPage === "status" ? "active" : ""}
                        onClick={() => setScreenPage("status")}
                      >
                        联动 <b>{linkageActive ? "001" : "000"}</b>
                      </button>
                      <span>故障 <b>000</b></span>
                      <span>屏蔽 <b>000</b></span>
                    </div>

                    <div className="screen-content" aria-live="polite">
                      {alarmActive && screenPage === "alarm" ? (
                        <>
                          <div className="alarm-banner">
                            <span className="screen-flame" aria-hidden="true">▲</span>
                            <div>
                              <small>首警 · 第 1 条 / 共 1 条</small>
                              <strong>火警</strong>
                            </div>
                          <time>{clock.slice(0, 5)}</time>
                          </div>
                          <dl className="event-details">
                            <div>
                              <dt>设备类型</dt>
                              <dd>{scenario.type}</dd>
                            </div>
                            <div>
                              <dt>设备位置</dt>
                              <dd>{scenario.location}</dd>
                            </div>
                            <div>
                              <dt>回路地址</dt>
                              <dd>
                                {scenario.loop} / 地址 {scenario.device}
                              </dd>
                            </div>
                            <div>
                              <dt>处置状态</dt>
                              <dd>
                                {progress < 2
                                  ? "等待消音"
                                  : progress < 3
                                    ? "等待查警确认"
                                    : progress < 4
                                      ? "火警已确认"
                                      : "联动处置中"}
                              </dd>
                            </div>
                          </dl>
                        </>
                      ) : screenPage === "status" && linkageActive ? (
                        <>
                          <div className="status-banner">
                            <span className="feedback-icon" aria-hidden="true">↗</span>
                            <div>
                              <small>联动设备 · 运行反馈</small>
                              <strong>排烟风机</strong>
                            </div>
                            <span className="running-tag">已启动</span>
                          </div>
                          <dl className="event-details">
                            <div>
                              <dt>控制模块</dt>
                              <dd>03-01 排烟风机控制模块</dd>
                            </div>
                            <div>
                              <dt>启动命令</dt>
                              <dd>已发出</dd>
                            </div>
                            <div>
                              <dt>反馈状态</dt>
                              <dd>运行反馈正常</dd>
                            </div>
                            <div>
                              <dt>确认状态</dt>
                              <dd>{phase === "verified" ? "已人工确认" : "等待确认"}</dd>
                            </div>
                          </dl>
                        </>
                      ) : (
                        <div className="normal-screen">
                          <div className="normal-check">✓</div>
                          <strong>
                            {phase === "complete" ? "系统复位完成" : "系统运行正常"}
                          </strong>
                          <p>当前无火警、监管、故障和屏蔽信息</p>
                          <small>控制器处于自动允许状态</small>
                        </div>
                      )}
                    </div>

                    <div className="screen-softkeys">
                      <button
                        className={phase === "silenced" ? "suggested" : ""}
                        onClick={handleLocate}
                      >
                        F1 查警确认
                      </button>
                      <button onClick={() => setScreenPage("status")}>
                        F2 联动信息
                      </button>
                      <button
                        className={phase === "feedback" ? "suggested" : ""}
                        onClick={handleFeedback}
                      >
                        F3 确认反馈
                      </button>
                      <button onClick={() => setScreenPage("alarm")}>
                        F4 返回首警
                      </button>
                    </div>
                  </div>
                </div>

                <div className="operator-keys">
                  <button
                    className={`hardware-key silence ${
                      phase === "alarming" ? "suggested" : ""
                    }`}
                    onClick={handleSilence}
                  >
                    <span className="key-icon" aria-hidden="true">◖))</span>
                    <strong>消音</strong>
                    <small>SILENCE</small>
                  </button>
                  <button className="hardware-key" onClick={handleLocate}>
                    <span className="key-icon" aria-hidden="true">◎</span>
                    <strong>查警</strong>
                    <small>VIEW ALARM</small>
                  </button>
                  <button className="hardware-key">
                    <span className="key-icon" aria-hidden="true">◉</span>
                    <strong>自检</strong>
                    <small>SELF TEST</small>
                  </button>
                  <button
                    className={`hardware-key reset ${
                      phase === "verified" ? "suggested" : ""
                    }`}
                    onClick={handleReset}
                  >
                    <span className="key-icon" aria-hidden="true">↻</span>
                    <strong>复位</strong>
                    <small>RESET</small>
                  </button>
                </div>
              </section>

              <aside className="control-bay">
                <div className="indicator-panel">
                  <div className="hardware-section-title">
                    <span>运行状态</span>
                    <small>STATUS</small>
                  </div>
                  <div className="indicator-grid">
                    {indicatorGroups.map((indicator) => {
                      const isActive =
                        progress >= indicator.activeAt &&
                        progress < (indicator.offAt ?? 99);
                      return (
                        <div key={indicator.label} className="indicator">
                          <i
                            className={`${indicator.tone} ${
                              isActive ? "lit" : ""
                            } ${indicator.label === "火警" && alarmActive ? "pulse" : ""}`}
                          />
                          <span>{indicator.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="keypad-panel">
                  <div className="hardware-section-title">
                    <span>操作键盘</span>
                    <small>KEYPAD</small>
                  </div>
                  <div className="number-pad" aria-label="数字键盘">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9", "菜单", "0", "确认"].map(
                      (key) => (
                        <button key={key}>{key}</button>
                      ),
                    )}
                  </div>
                  <div className="direction-pad">
                    <button aria-label="向上">▲</button>
                    <button aria-label="向左">◀</button>
                    <button aria-label="取消">取消</button>
                    <button aria-label="向右">▶</button>
                    <button aria-label="向下">▼</button>
                  </div>
                </div>

                <div className="printer-panel">
                  <div className="paper-slot" />
                  <div className="printer-copy">
                    <span aria-hidden="true">▤</span>
                    <div>
                      <strong>微型打印机</strong>
                      <small>打印指示</small>
                    </div>
                    <i className={alarmActive ? "lit" : ""} />
                  </div>
                </div>
              </aside>
            </div>

            <div className="linkage-bay">
              <div className="hardware-section-title linkage-title">
                <div>
                  <span>总线制手动控制盘</span>
                  <small>MANUAL CONTROL PANEL</small>
                </div>
                <div className="control-mode">
                  <i className="lit" />
                  手动允许
                </div>
              </div>
              <div className="linkage-grid">
                {linkageDevices.map((device) => {
                  const active =
                    device.target && linkageActive && device.name === "排烟风机";
                  return (
                    <div
                      className={`linkage-channel ${
                        device.target && phase === "located" ? "target" : ""
                      }`}
                      key={device.name}
                    >
                      <div className="channel-label">
                        <span>{device.code}</span>
                        <strong>{device.name}</strong>
                      </div>
                      <div className="channel-lights">
                        <span>
                          <i className={`red ${active ? "lit" : ""}`} />
                          启动
                        </span>
                        <span>
                          <i className={`red ${active ? "lit" : ""}`} />
                          反馈
                        </span>
                      </div>
                      <button
                        className={device.target && phase === "located" ? "suggested" : ""}
                        onClick={() =>
                          handleLinkage(device.name, device.target)
                        }
                      >
                        启动
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="controller-footer">
              <span>海湾安全技术有限公司</span>
              <strong>TRAINING SIMULATOR · 非真实控制设备</strong>
            </div>
          </div>

          <div className="mobile-action-dock">
            <button onClick={handleSilence}>消音</button>
            <button onClick={handleLocate}>查警</button>
            <button onClick={() => handleLinkage("排烟风机", true)}>
              启动联动
            </button>
            <button onClick={handleReset}>复位</button>
          </div>
        </section>

        <aside className="right-rail">
          <div className="score-card">
            <div className="score-copy">
              <span>本轮得分</span>
              <div>
                <strong>{score}</strong>
                <small>/ 100</small>
              </div>
            </div>
            <div
              className="score-ring"
              style={{ "--score": `${score * 3.6}deg` } as React.CSSProperties}
            >
              <span>{mistakes}</span>
              <small>误操作</small>
            </div>
            <dl>
              <div>
                <dt>用时</dt>
                <dd>{formatElapsed(elapsed)}</dd>
              </div>
              <div>
                <dt>历史最佳</dt>
                <dd>{bestScore === null ? "—" : `${bestScore} 分`}</dd>
              </div>
            </dl>
          </div>

          <div className={`coach-card ${mode === "exam" ? "exam" : ""}`}>
            <div className="coach-icon" aria-hidden="true">
              {mode === "exam" ? "⌁" : "✦"}
            </div>
            <div>
              <span>{mode === "exam" ? "考核提示" : "下一步提示"}</span>
              <p>{guidance}</p>
            </div>
          </div>

          <div className="log-card">
            <div className="log-heading">
              <div>
                <span>EVENT LOG</span>
                <h2>事件记录</h2>
              </div>
              <button
                onClick={() => {
                  setLogs([]);
                  addLog("事件记录已清空", "system");
                }}
                aria-label="清空事件记录"
              >
                清空
              </button>
            </div>
            <div className="log-list" aria-live="polite">
              {logs.length ? (
                logs.map((log) => (
                  <article key={log.id} className={log.kind}>
                    <i />
                    <div>
                      <time>{log.time}</time>
                      <p>{log.message}</p>
                    </div>
                  </article>
                ))
              ) : (
                <div className="empty-log">
                  <span>⌁</span>
                  <p>等待控制器事件</p>
                </div>
              )}
            </div>
          </div>

          <div className="safety-note">
            <span aria-hidden="true">i</span>
            <p>
              本页面用于操作逻辑训练，不替代设备说明书、线下实操和现场规程。
            </p>
          </div>
        </aside>
      </section>

      {phase === "complete" && (
        <div className="completion-toast" role="status">
          <div className="completion-check" aria-hidden="true">✓</div>
          <div>
            <span>本轮训练完成</span>
            <strong>{score} 分 · 用时 {formatElapsed(elapsed)}</strong>
          </div>
          <button onClick={startScenario}>再练一次</button>
        </div>
      )}
    </main>
  );
}
