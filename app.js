/* ==========================================================================
   不思議のダンジョン 仕組みラボ — メインアプリケーション UI コントローラー
   ========================================================================== */

(function () {
  "use strict";

  const {
    DOJO_STAGES,
    ITEM_POOL,
    generateBspDungeon,
    renderBspVisualizer,
    MysteryDungeonGame,
    renderDungeonCanvas,
    drawPlayerSprite,
    drawEnemySprite
  } = window.MD_ENGINE;

  const { TURN_PIPELINE_STEPS, ENCYCLOPEDIA_ITEMS, QUIZ_QUESTIONS } = window.MD_DATA;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --------------------------------------------------------------------------
  // 0. Mobile Navigation Toggle
  // --------------------------------------------------------------------------
  function initNav() {
    const toggle = document.getElementById("nav-toggle-btn");
    const nav = document.getElementById("main-nav");
    if (!toggle || !nav) return;

    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(open));
    });

    nav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  // --------------------------------------------------------------------------
  // 1. Playable Mechanics Dojo Controller
  // --------------------------------------------------------------------------
  let game = null;
  let currentStageId = DOJO_STAGES[0].id;
  let customBspSnapshot = null;

  function initDojo() {
    const stageSelector = document.getElementById("stage-selector");
    const canvas = document.getElementById("dungeon-canvas");
    const overlay = document.getElementById("stage-overlay");
    const overlayTitle = document.getElementById("overlay-title");
    const overlayMsg = document.getElementById("overlay-msg");
    const overlayRetryBtn = document.getElementById("overlay-retry-btn");
    const overlayNextBtn = document.getElementById("overlay-next-btn");

    const hudFloorLv = document.getElementById("hud-floor-lv");
    const hudHp = document.getElementById("hud-hp");
    const hudHpBar = document.getElementById("hud-hp-bar");
    const hudHunger = document.getElementById("hud-hunger");
    const hudHungerBar = document.getElementById("hud-hunger-bar");
    const hudTurn = document.getElementById("hud-turn");
    const hudWind = document.getElementById("hud-wind");

    const missionBadge = document.getElementById("mission-badge");
    const missionTitle = document.getElementById("mission-title");
    const missionGoal = document.getElementById("mission-goal");
    const lessonBox = document.getElementById("stage-lesson-box");
    const idTablePanel = document.getElementById("id-table-panel");
    const idTableBody = document.getElementById("id-table-body");
    const peekIdBtn = document.getElementById("btn-peek-id");
    const invList = document.getElementById("inventory-list");
    const invCountLabel = document.getElementById("inv-count-label");
    const logBox = document.getElementById("dungeon-log-box");
    const heroClearedCount = document.getElementById("hero-cleared-count");

    function renderStagePills() {
      stageSelector.innerHTML = DOJO_STAGES.map((st) => {
        const isActive = st.id === currentStageId && !customBspSnapshot;
        const isCleared = game && game.clearedStages.has(st.id);
        return `<button type="button" class="pill-btn ${isActive ? "is-active" : ""} ${
          isCleared ? "is-cleared" : ""
        }" data-stage-id="${st.id}">${escapeHtml(st.shortLabel)}</button>`;
      }).join("");

      stageSelector.querySelectorAll("button").forEach((btn) => {
        btn.addEventListener("click", () => {
          currentStageId = btn.dataset.stageId;
          customBspSnapshot = null;
          game.startStage(currentStageId, null);
        });
      });

      if (heroClearedCount && game) {
        const officialCleared = DOJO_STAGES.filter((s) => game.clearedStages.has(s.id)).length;
        heroClearedCount.textContent = `${officialCleared} / ${DOJO_STAGES.length}`;
      }
    }

    function updateUi(state) {
      if (!state) return;
      renderDungeonCanvas(canvas, state);
      renderStagePills();

      // Mission header
      missionBadge.textContent = state.stageDef.badge;
      missionTitle.textContent = state.stageDef.title;
      missionGoal.textContent = state.stageDef.goal;

      // HUD
      const p = state.player;
      hudFloorLv.textContent = `B${state.floor}F · Lv.${p.level}`;
      hudHp.textContent = `${p.hp} / ${p.maxHp}`;
      const hpPct = Math.max(0, Math.min(100, Math.round((p.hp / p.maxHp) * 100)));
      hudHpBar.style.width = `${hpPct}%`;
      hudHpBar.classList.toggle("is-low", hpPct <= 35);

      hudHunger.textContent = `${p.hunger}%`;
      hudHungerBar.style.width = `${Math.max(0, Math.min(100, p.hunger))}%`;
      hudTurn.textContent = `${state.turn} T`;

      if (state.stageDef.windLimit > 0) {
        const rem = Math.max(0, state.stageDef.windLimit - state.floorTurn);
        hudWind.textContent = `${rem} T`;
        hudWind.style.color = rem <= 15 ? "#f39589" : "";
      } else {
        hudWind.textContent = "∞";
        hudWind.style.color = "";
      }

      // X-Ray Buttons
      document.querySelectorAll("[data-xray]").forEach((btn) => {
        const key = btn.dataset.xray;
        btn.classList.toggle("is-on", Boolean(state.xray[key]));
      });

      // Logs
      logBox.innerHTML = state.logs
        .map((entry) => {
          const cls =
            entry.type === "damage"
              ? "is-damage"
              : entry.type === "good"
              ? "is-good"
              : entry.type === "system"
              ? "is-system"
              : entry.type === "xray"
              ? "is-xray"
              : "";
          return `<p class="log-entry ${cls}">[T${entry.turn}] ${escapeHtml(entry.text)}</p>`;
        })
        .join("");

      // Inventory
      invCountLabel.textContent = `${p.inventory.length} / 8`;
      if (p.inventory.length === 0) {
        invList.innerHTML = `<p class="inv-empty">持ち物は空です。床のアイテムを踏むと自動で拾えます。</p>`;
      } else {
        invList.innerHTML = p.inventory
          .map((item) => {
            const entry = state.idTable[item.effectId];
            const isUnknown = entry && !entry.identified;
            const displayName = game.getItemDisplayName(item);
            const tagText = isUnknown ? "未識別" : "使う";
            return `<button type="button" class="inv-item-btn" data-use-uid="${item.uid}" title="${
              isUnknown ? "使うまで正体はわかりません（漢識別）" : escapeHtml(item.desc)
            }">
              <span>${escapeHtml(displayName)}</span>
              <span class="inv-item-tag ${isUnknown ? "is-unknown" : ""}">${tagText}</span>
            </button>`;
          })
          .join("");

        invList.querySelectorAll("[data-use-uid]").forEach((btn) => {
          btn.addEventListener("click", () => {
            game.useInventoryItem(btn.dataset.useUid);
          });
        });
      }

      // Live Lesson Card
      const pipeHtml =
        state.pipelineLog.length > 0
          ? `<div class="lesson-highlight"><strong>直前のターン処理：</strong><br />${state.pipelineLog
              .map(escapeHtml)
              .join(" → ")}</div>`
          : `<div class="lesson-highlight"><strong>ヒント：</strong> ${escapeHtml(state.stageDef.tip)}</div>`;
      lessonBox.innerHTML =
        state.stageDef.lesson.map((txt) => `<p>${txt}</p>`).join("") + pipeHtml;

      // Identification Table (visible on Stage 4 and Stage 6)
      if (state.stageDef.unidentifiedMode) {
        idTablePanel.hidden = false;
        peekIdBtn.textContent = state.peekIdTable ? "裏側を隠す" : "裏側を覗き見る";
        const relevant = ITEM_POOL.filter((d) => d.kind === "herb" || d.kind === "scroll" || d.kind === "staff");
        idTableBody.innerHTML = relevant
          .slice(0, 6)
          .map((def) => {
            const rec = state.idTable[def.effectId];
            const known = rec.identified;
            const realDisplay = known || state.peekIdTable ? def.realName : "？？？";
            const badge = known ? "識別済 ✓" : state.peekIdTable ? "覗き見中" : "未識別";
            return `<tr>
              <td>${escapeHtml(rec.fakeName)}</td>
              <td><strong>${escapeHtml(realDisplay)}</strong></td>
              <td style="font-family:var(--font-mono); font-size:0.72rem; color:${
                known ? "var(--accent-forest)" : "var(--accent-brass)"
              }">${badge}</td>
            </tr>`;
          })
          .join("");
      } else {
        idTablePanel.hidden = true;
      }

      // Clear / Dead Overlay
      if (state.status === "cleared" || state.status === "dead") {
        overlay.hidden = false;
        overlayTitle.textContent = state.status === "cleared" ? "ステージクリア！" : "力尽きてしまった…";
        overlayMsg.textContent = state.statusMessage;
        overlayNextBtn.hidden = state.status !== "cleared";
      } else {
        overlay.hidden = true;
      }
    }

    game = new MysteryDungeonGame({ onUpdate: updateUi });

    // Buttons
    document.getElementById("btn-reset-stage").addEventListener("click", () => {
      game.startStage(currentStageId, customBspSnapshot);
    });

    function goNextStage() {
      customBspSnapshot = null;
      const idx = DOJO_STAGES.findIndex((s) => s.id === currentStageId);
      const nextIdx = (idx + 1) % DOJO_STAGES.length;
      currentStageId = DOJO_STAGES[nextIdx].id;
      game.startStage(currentStageId, null);
    }

    document.getElementById("btn-next-stage").addEventListener("click", goNextStage);
    overlayNextBtn.addEventListener("click", goNextStage);
    overlayRetryBtn.addEventListener("click", () => {
      game.startStage(currentStageId, customBspSnapshot);
    });

    // D-Pad 8-way buttons
    document.querySelectorAll("[data-move]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [dx, dy] = btn.dataset.move.split(",").map(Number);
        game.playerMoveOrAttack(dx, dy);
      });
    });

    document.getElementById("btn-wait-turn").addEventListener("click", () => game.playerWait());
    document.getElementById("btn-wait-side").addEventListener("click", () => game.playerWait());
    document.getElementById("btn-swing-attack").addEventListener("click", () => game.playerSwingAttack());

    // X-Ray Toggles
    document.querySelectorAll("[data-xray]").forEach((btn) => {
      btn.addEventListener("click", () => game.toggleXray(btn.dataset.xray));
    });

    peekIdBtn.addEventListener("click", () => game.togglePeekIdTable());

    // Canvas direct click-to-move (steps 1 tile toward clicked cell)
    canvas.addEventListener("click", (ev) => {
      if (!game.state || game.state.status !== "playing") return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const cell = Number(canvas.dataset.cellSize || 30);
      const tx = Math.floor(((ev.clientX - rect.left) * scaleX) / cell);
      const ty = Math.floor(((ev.clientY - rect.top) * scaleY) / cell);
      const p = game.state.player;
      const dx = Math.sign(tx - p.x);
      const dy = Math.sign(ty - p.y);
      if (dx === 0 && dy === 0) {
        game.playerWait();
      } else {
        game.playerMoveOrAttack(dx, dy);
      }
    });

    // Keyboard controls (only active when dojo is in view & not typing in an input)
    window.addEventListener("keydown", (ev) => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const modal = document.getElementById("codex-modal");
      if (modal && !modal.hidden) return;

      const dojoRect = document.getElementById("dojo").getBoundingClientRect();
      const dojoVisible = dojoRect.top < window.innerHeight * 0.85 && dojoRect.bottom > 100;
      if (!dojoVisible) return;

      const key = ev.key.toLowerCase();
      const dirMap = {
        arrowup: [0, -1],
        w: [0, -1],
        "8": [0, -1],
        arrowdown: [0, 1],
        s: [0, 1],
        "2": [0, 1],
        arrowleft: [-1, 0],
        a: [-1, 0],
        "4": [-1, 0],
        arrowright: [1, 0],
        d: [1, 0],
        "6": [1, 0],
        q: [-1, -1],
        "7": [-1, -1],
        e: [1, -1],
        "9": [1, -1],
        "1": [-1, 1],
        c: [1, 1],
        "3": [1, 1]
      };

      if (dirMap[key]) {
        ev.preventDefault();
        const [dx, dy] = dirMap[key];
        game.playerMoveOrAttack(dx, dy);
      } else if (key === " " || key === "z" || key === "." || key === "5") {
        ev.preventDefault();
        game.playerWait();
      } else if (key === "f" || key === "enter") {
        ev.preventDefault();
        game.playerSwingAttack();
      }
    });

    // Start Stage 1
    game.startStage(currentStageId, null);
  }

  // --------------------------------------------------------------------------
  // 2. BSP Procedural Dungeon Lab Controller
  // --------------------------------------------------------------------------
  function initBspLab() {
    const canvas = document.getElementById("bsp-canvas");
    const seedInput = document.getElementById("bsp-seed-input");
    const randomSeedBtn = document.getElementById("bsp-random-seed");
    const floorTypeSel = document.getElementById("bsp-floor-type");
    const depthRange = document.getElementById("bsp-depth-range");
    const depthVal = document.getElementById("bsp-depth-val");
    const loopRange = document.getElementById("bsp-loop-range");
    const loopVal = document.getElementById("bsp-loop-val");
    const animateBtn = document.getElementById("bsp-animate-btn");
    const playThisBtn = document.getElementById("bsp-play-this-btn");
    const stepExplain = document.getElementById("bsp-step-explain");

    const statRooms = document.getElementById("bsp-stat-rooms");
    const statCorridors = document.getElementById("bsp-stat-corridors");
    const statSteps = document.getElementById("bsp-stat-steps");
    const statConnected = document.getElementById("bsp-stat-connected");

    const STEP_NOTES = {
      1: "【Step 1：区域分割（BSP）】フロア全体を縦または横に再帰的に二分割します。点線で囲まれた長方形がそれぞれの独立区画です。",
      2: "【Step 2：部屋配置】各区画の内側に、壁の余白（マージン）を保ちつつランダムな大きさの長方形の部屋（R1〜）をくり抜きます。区画が重ならないため部屋も絶対に衝突しません。",
      3: "【Step 3：基本通路接続】BSPツリー上で兄弟関係にある区画の部屋同士を、L字・クランク型の通路（茶色）で結びます。この時点で全室が1つの木構造で連結します！",
      4: "【Step 4：ループ通路の追加】木構造だけだと行き止まりが多くなるため、近接する部屋同士を確率で追加接続（水色）し、逃げ道や回遊ルートを作ります。",
      5: "【Step 5：エンティティ配置＆BFS到達検証】スタート・階段・敵（赤）・アイテム（水色）・罠を配置し、幅優先探索（BFS）で階段までの最短ルート（緑線）と100%到達可能であることを検証します。"
    };

    let currentBsp = null;
    let currentStep = 5;
    let animTimer = null;

    function rebuild(stepOverride) {
      if (stepOverride !== undefined) currentStep = stepOverride;
      depthVal.textContent = depthRange.value;
      loopVal.textContent = `${loopRange.value}%`;

      currentBsp = generateBspDungeon({
        width: 25,
        height: 17,
        seed: seedInput.value.trim() || "SHIREN-2026",
        depth: Number(depthRange.value),
        loopChance: Number(loopRange.value) / 100,
        floorType: floorTypeSel.value
      });

      renderStep();
    }

    function renderStep() {
      if (!currentBsp) return;
      renderBspVisualizer(canvas, currentBsp, currentStep);
      stepExplain.textContent = STEP_NOTES[currentStep];

      document.querySelectorAll("[data-bsp-step]").forEach((btn) => {
        btn.classList.toggle("is-active", Number(btn.dataset.bspStep) === currentStep);
      });

      statRooms.textContent = `${currentBsp.stats.roomCount} 部屋`;
      statCorridors.textContent = `${currentBsp.stats.corridorCount} 本`;
      statSteps.textContent =
        currentBsp.stats.shortestSteps >= 0 ? `${currentBsp.stats.shortestSteps} 歩` : "到達不可";
      statConnected.textContent = currentBsp.stats.connected ? "OK (100%連結)" : "NG";
      statConnected.style.color = currentBsp.stats.connected
        ? "var(--accent-forest)"
        : "var(--accent-crimson)";
    }

    document.querySelectorAll("[data-bsp-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (animTimer) {
          window.clearInterval(animTimer);
          animTimer = null;
        }
        currentStep = Number(btn.dataset.bspStep);
        renderStep();
      });
    });

    [seedInput, floorTypeSel, depthRange, loopRange].forEach((el) => {
      el.addEventListener("input", () => rebuild());
    });

    randomSeedBtn.addEventListener("click", () => {
      const prefixes = ["SHIREN", "TORNEKO", "ROGUE", "DUNGEON", "LABYRINTH", "FUSHIGI"];
      const p = prefixes[Math.floor(Math.random() * prefixes.length)];
      const num = Math.floor(1000 + Math.random() * 9000);
      seedInput.value = `${p}-${num}`;
      rebuild(5);
    });

    animateBtn.addEventListener("click", () => {
      if (animTimer) window.clearInterval(animTimer);
      currentStep = 1;
      renderStep();
      animTimer = window.setInterval(() => {
        if (currentStep >= 5) {
          window.clearInterval(animTimer);
          animTimer = null;
          return;
        }
        currentStep += 1;
        renderStep();
      }, 950);
    });

    playThisBtn.addEventListener("click", () => {
      if (!currentBsp || !game) return;
      customBspSnapshot = currentBsp;
      game.startStage("custom", currentBsp);
      document.getElementById("dojo").scrollIntoView({ behavior: "smooth" });
    });

    rebuild(5);
  }

  // --------------------------------------------------------------------------
  // 3. Tactics & Algorithm Experiment Lab (3 Tabs)
  // --------------------------------------------------------------------------
  function initTacticsLab() {
    // Tab switching
    const tabBtns = document.querySelectorAll("[data-lab-tab]");
    const panels = {
      ai: document.getElementById("lab-panel-ai"),
      damage: document.getElementById("lab-panel-damage"),
      pipeline: document.getElementById("lab-panel-pipeline")
    };

    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.labTab;
        tabBtns.forEach((b) => {
          const on = b === btn;
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-selected", String(on));
        });
        Object.keys(panels).forEach((k) => {
          panels[k].hidden = k !== key;
        });
      });
    });

    // --- Tab A: 9x9 AI & Status Sandbox ---
    const aiCanvas = document.getElementById("ai-canvas");
    const aiReadout = document.getElementById("ai-status-readout");
    const N = 9;
    const WALLS = new Set(["4,2", "4,3", "4,5", "4,6"]);
    let aiMode = "normal";
    let aiTurn = 0;
    let aiPlayer = { x: 1, y: 4 };
    let aiEnemy = { x: 7, y: 4, hp: 28, maxHp: 28, type: "goblin", color: "#d98245", speed: 1, paralyzed: false, sleepTurns: 0 };
    let aiHistory = [];

    function resetAiSim() {
      aiTurn = 0;
      aiPlayer = { x: 1, y: 4 };
      aiEnemy = {
        x: 7,
        y: 4,
        hp: 28,
        maxHp: 28,
        type: aiMode === "double" ? "wolf" : "goblin",
        color: aiMode === "double" ? "#d95b5b" : "#d98245",
        speed: aiMode === "double" ? 2 : 1,
        paralyzed: aiMode === "paralyzed",
        sleepTurns: 0
      };
      aiHistory = [{ x: aiEnemy.x, y: aiEnemy.y }];
      renderAiSim("初期配置です。「1ターン進める」を押すか、盤面をクリックしてプレイヤー位置を動かしてみよう！");
    }

    function stepAiSim() {
      aiTurn += 1;
      let logText = `Turn ${aiTurn}: `;

      if (aiMode === "paralyzed") {
        logText += "かなしばり状態のため行動スキップ（殴られるまで完全停止）。";
      } else {
        const actions = aiMode === "double" ? 2 : 1;
        const notes = [];
        for (let a = 0; a < actions; a++) {
          const dist = Math.max(Math.abs(aiEnemy.x - aiPlayer.x), Math.abs(aiEnemy.y - aiPlayer.y));
          if (aiMode === "confused") {
            const dirs = [
              [1, 0], [-1, 0], [0, 1], [0, -1],
              [1, 1], [1, -1], [-1, 1], [-1, -1]
            ];
            const [dx, dy] = dirs[Math.floor(Math.random() * dirs.length)];
            const nx = aiEnemy.x + dx;
            const ny = aiEnemy.y + dy;
            if (nx >= 0 && nx < N && ny >= 0 && ny < N && !WALLS.has(`${nx},${ny}`) && !(nx === aiPlayer.x && ny === aiPlayer.y)) {
              aiEnemy.x = nx;
              aiEnemy.y = ny;
              aiHistory.push({ x: nx, y: ny });
              notes.push(`混乱してランダム移動 (${nx},${ny})`);
            } else {
              notes.push("混乱して壁や空へ空振り！");
            }
          } else if (dist <= 1) {
            notes.push("プレイヤーに隣接 → 通常攻撃を実行！");
          } else {
            // Greedy shortest step avoiding walls & wall corners
            const dirs = [
              [1, 0], [-1, 0], [0, 1], [0, -1],
              [1, 1], [1, -1], [-1, 1], [-1, -1]
            ];
            let best = null;
            let bestD = Infinity;
            for (const [dx, dy] of dirs) {
              const nx = aiEnemy.x + dx;
              const ny = aiEnemy.y + dy;
              if (nx < 0 || nx >= N || ny < 0 || ny >= N) continue;
              if (WALLS.has(`${nx},${ny}`)) continue;
              if (dx !== 0 && dy !== 0 && (WALLS.has(`${aiEnemy.x + dx},${aiEnemy.y}`) || WALLS.has(`${aiEnemy.x},${aiEnemy.y + dy}`))) {
                continue;
              }
              if (nx === aiPlayer.x && ny === aiPlayer.y) continue;
              const d = Math.hypot(aiPlayer.x - nx, aiPlayer.y - ny);
              if (d < bestD) {
                bestD = d;
                best = { x: nx, y: ny };
              }
            }
            if (best) {
              aiEnemy.x = best.x;
              aiEnemy.y = best.y;
              aiHistory.push({ x: best.x, y: best.y });
              notes.push(`(${best.x},${best.y})へ前進`);
            }
          }
        }
        logText += notes.join(" → ");
      }
      renderAiSim(logText);
    }

    function renderAiSim(note) {
      const ctx = aiCanvas.getContext("2d");
      const cell = 40;
      aiCanvas.width = N * cell;
      aiCanvas.height = N * cell;

      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const px = x * cell;
          const py = y * cell;
          if (WALLS.has(`${x},${y}`)) {
            ctx.fillStyle = "#26312d";
            ctx.fillRect(px, py, cell, cell);
            ctx.fillStyle = "#33413c";
            ctx.fillRect(px + 2, py + 2, cell - 4, cell * 0.44);
          } else {
            ctx.fillStyle = (x + y) % 2 === 0 ? "#535d54" : "#4a544c";
            ctx.fillRect(px, py, cell, cell);
          }
          ctx.strokeStyle = "rgba(0,0,0,0.16)";
          ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
        }
      }

      // Trail
      if (aiHistory.length > 1) {
        ctx.strokeStyle = "rgba(255, 209, 102, 0.72)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        aiHistory.forEach((pt, idx) => {
          const cx = pt.x * cell + cell / 2;
          const cy = pt.y * cell + cell / 2;
          if (idx === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
      }

      drawPlayerSprite(ctx, aiPlayer.x * cell, aiPlayer.y * cell, cell, { dx: 1, dy: 0 });
      drawEnemySprite(ctx, aiEnemy, aiEnemy.x * cell, aiEnemy.y * cell, cell);

      const cheb = Math.max(Math.abs(aiEnemy.x - aiPlayer.x), Math.abs(aiEnemy.y - aiPlayer.y));
      aiReadout.innerHTML = `<strong>${escapeHtml(note)}</strong><br />現在のチェビシェフ距離：<code>${cheb} マス</code>（${
        cheb <= 1 ? "接敵圏内！" : cheb === 2 ? "通常敵なら足踏みで先制／倍速敵なら即攻撃される危険距離！" : "接近中"
      }）`;
    }

    document.querySelectorAll("[data-ai-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        aiMode = btn.dataset.aiMode;
        document.querySelectorAll("[data-ai-mode]").forEach((b) => b.classList.toggle("is-active", b === btn));
        resetAiSim();
      });
    });

    document.getElementById("ai-step-btn").addEventListener("click", stepAiSim);
    document.getElementById("ai-reset-btn").addEventListener("click", resetAiSim);

    aiCanvas.addEventListener("click", (ev) => {
      const rect = aiCanvas.getBoundingClientRect();
      const tx = Math.floor(((ev.clientX - rect.left) * (aiCanvas.width / rect.width)) / 40);
      const ty = Math.floor(((ev.clientY - rect.top) * (aiCanvas.height / rect.height)) / 40);
      if (tx >= 0 && tx < N && ty >= 0 && ty < N && !WALLS.has(`${tx},${ty}`) && !(tx === aiEnemy.x && ty === aiEnemy.y)) {
        aiPlayer = { x: tx, y: ty };
        renderAiSim(`プレイヤーを (${tx}, ${ty}) へ移動しました。`);
      }
    });

    resetAiSim();

    // --- Tab B: Damage Calculator ---
    const ENEMY_PRESETS = {
      slime: { name: "マムル風スライム", hp: 16, atk: 8, def: 2 },
      goblin: { name: "剛腕ゴブリン", hp: 48, atk: 24, def: 7 },
      wolf: { name: "倍速ウルフ", hp: 64, atk: 32, def: 11 },
      dragon: { name: "深層ドラゴン", hp: 115, atk: 54, def: 16 }
    };

    const lvIn = document.getElementById("dmg-level");
    const strIn = document.getElementById("dmg-str");
    const wpIn = document.getElementById("dmg-weapon");
    const shIn = document.getElementById("dmg-shield");
    const enSel = document.getElementById("dmg-enemy-preset");

    function updateDamageSim() {
      const lv = Number(lvIn.value);
      const str = Number(strIn.value);
      const wp = Number(wpIn.value);
      const sh = Number(shIn.value);
      const en = ENEMY_PRESETS[enSel.value] || ENEMY_PRESETS.goblin;

      document.getElementById("dmg-level-val").textContent = lv;
      document.getElementById("dmg-str-val").textContent = str;
      document.getElementById("dmg-weapon-val").textContent = wp;
      document.getElementById("dmg-shield-val").textContent = sh;

      const dealAvg = Math.max(1, Math.round((lv * 1.8 + str * 1.6 + wp) * Math.pow(0.93, en.def)));
      const dealMin = Math.max(1, Math.round(dealAvg * 0.875));
      const dealMax = Math.max(1, Math.round(dealAvg * 1.125));

      const takeAvg = Math.max(1, Math.round(en.atk * Math.pow(0.93, sh)));
      const takePlus5 = Math.max(1, Math.round(en.atk * Math.pow(0.93, sh + 5)));
      const hitsToKill = Math.ceil(en.hp / dealAvg);
      const hitsMin = Math.ceil(en.hp / dealMax);
      const hitsMax = Math.ceil(en.hp / dealMin);

      document.getElementById("dmg-out-deal").textContent = `${dealAvg} (${dealMin}〜${dealMax})`;
      document.getElementById("dmg-out-take").textContent = `${takeAvg}`;
      document.getElementById("dmg-out-hits").textContent =
        hitsMin === hitsMax ? `確${hitsToKill}発` : `${hitsMin}〜${hitsMax}発`;

      const maxBar = Math.max(dealMax, takeAvg, en.atk, 40);
      document.getElementById("dmg-bar-chart").innerHTML = `
        <div class="bar-row">
          <span>あなたの与ダメ</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, (dealAvg / maxBar) * 100)}%"></div></div>
          <strong style="font-family:var(--font-mono); text-align:right;">${dealAvg}</strong>
        </div>
        <div class="bar-row">
          <span>現在の被ダメ</span>
          <div class="bar-track"><div class="bar-fill is-enemy" style="width:${Math.min(100, (takeAvg / maxBar) * 100)}%"></div></div>
          <strong style="font-family:var(--font-mono); text-align:right;">${takeAvg}</strong>
        </div>
        <div class="bar-row">
          <span>もし盾を+5すると</span>
          <div class="bar-track"><div class="bar-fill is-enemy" style="width:${Math.min(100, (takePlus5 / maxBar) * 100)}%; opacity:0.65;"></div></div>
          <strong style="font-family:var(--font-mono); text-align:right;">${takePlus5}</strong>
        </div>
      `;

      const totalTakenInFight = Math.max(0, (hitsToKill - 1) * takeAvg);
      document.getElementById("dmg-advice-box").innerHTML =
        `<strong>分析：</strong>${en.name}（HP ${en.hp}）に先制した場合、撃破までに受ける想定総ダメージは <strong>約 ${totalTakenInFight}</strong>。` +
        `盾を+5強化すると被ダメージが <strong>${takeAvg} → ${takePlus5}</strong>（約${Math.round((1 - takePlus5 / takeAvg) * 100)}%軽減）に減り、長期戦の安定度が劇的に上がります！`;
    }

    [lvIn, strIn, wpIn, shIn, enSel].forEach((el) => el.addEventListener("input", updateDamageSim));
    updateDamageSim();

    // --- Tab C: Turn Pipeline ---
    const stepsWrap = document.getElementById("pipeline-steps");
    const detailWrap = document.getElementById("pipeline-detail");

    function selectPipelineStep(num) {
      const st = TURN_PIPELINE_STEPS.find((s) => s.num === num) || TURN_PIPELINE_STEPS[0];
      stepsWrap.innerHTML = TURN_PIPELINE_STEPS.map(
        (s) => `<button type="button" class="pipeline-step-btn ${s.num === st.num ? "is-active" : ""}" data-pipe-num="${s.num}">
          <span class="pipeline-step-num">${s.num}</span>
          <span><strong>${escapeHtml(s.title)}</strong></span>
        </button>`
      ).join("");

      stepsWrap.querySelectorAll("[data-pipe-num]").forEach((btn) => {
        btn.addEventListener("click", () => selectPipelineStep(Number(btn.dataset.pipeNum)));
      });

      detailWrap.innerHTML = `
        <p style="margin:0 0 4px; font-family:var(--font-mono); font-size:0.75rem; color:var(--accent-brass); font-weight:700;">PHASE 0${st.num} / 07</p>
        <h3>${escapeHtml(st.title)}</h3>
        <p style="margin:0 0 12px; color:var(--ink-secondary);">${escapeHtml(st.detail)}</p>
        <div class="lesson-highlight"><strong>不思議のダンジョンあるある：</strong> ${escapeHtml(st.trivia)}</div>
        <pre class="code-snippet">${escapeHtml(st.code)}</pre>
      `;
    }

    selectPipelineStep(1);
  }

  // --------------------------------------------------------------------------
  // 4. Mechanics Encyclopedia & Modal
  // --------------------------------------------------------------------------
  function initEncyclopedia() {
    const grid = document.getElementById("codex-grid");
    const searchInput = document.getElementById("codex-search");
    const catPills = document.querySelectorAll("[data-codex-cat]");
    const modal = document.getElementById("codex-modal");
    const modalCat = document.getElementById("modal-codex-cat");
    const modalTitle = document.getElementById("modal-codex-title");
    const modalBody = document.getElementById("modal-codex-body");
    const modalClose = document.getElementById("modal-close-btn");

    let activeCat = "all";
    let query = "";

    function catClass(cat) {
      if (cat === "algo") return "is-algo";
      if (cat === "tactics") return "is-tactics";
      if (cat === "item") return "is-item";
      return "";
    }

    function openModal(item) {
      modalCat.className = `codex-cat ${catClass(item.category)}`;
      modalCat.textContent = item.categoryLabel;
      modalTitle.textContent = item.title;
      modalBody.innerHTML = `
        <p>${escapeHtml(item.detail)}</p>
        <h4>実戦での活かし方</h4>
        <p>${escapeHtml(item.tip)}</p>
        <h4>仕組みの擬似コード</h4>
        <pre class="code-snippet">${escapeHtml(item.code)}</pre>
      `;
      modal.hidden = false;
      modalClose.focus();
    }

    function closeModal() {
      modal.hidden = true;
    }

    modalClose.addEventListener("click", closeModal);
    modal.addEventListener("click", (ev) => {
      if (ev.target === modal) closeModal();
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !modal.hidden) closeModal();
    });

    function renderGrid() {
      const q = query.trim().toLowerCase();
      const filtered = ENCYCLOPEDIA_ITEMS.filter((it) => {
        if (activeCat !== "all" && it.category !== activeCat) return false;
        if (!q) return true;
        return (
          it.title.toLowerCase().includes(q) ||
          it.summary.toLowerCase().includes(q) ||
          it.detail.toLowerCase().includes(q)
        );
      });

      if (filtered.length === 0) {
        grid.innerHTML = `<p style="grid-column:1/-1; color:var(--ink-muted);">該当する仕組みが見つかりませんでした。</p>`;
        return;
      }

      grid.innerHTML = filtered
        .map(
          (it) => `<button type="button" class="codex-card" data-codex-id="${it.id}">
            <div class="codex-card-meta">
              <span class="codex-cat ${catClass(it.category)}">${escapeHtml(it.categoryLabel)}</span>
            </div>
            <h3>${escapeHtml(it.title)}</h3>
            <p>${escapeHtml(it.summary)}</p>
            <span class="codex-card-more">詳しく読む・擬似コードを見る →</span>
          </button>`
        )
        .join("");

      grid.querySelectorAll("[data-codex-id]").forEach((card) => {
        card.addEventListener("click", () => {
          const found = ENCYCLOPEDIA_ITEMS.find((i) => i.id === card.dataset.codexId);
          if (found) openModal(found);
        });
      });
    }

    catPills.forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCat = btn.dataset.codexCat;
        catPills.forEach((b) => b.classList.toggle("is-active", b === btn));
        renderGrid();
      });
    });

    searchInput.addEventListener("input", () => {
      query = searchInput.value;
      renderGrid();
    });

    renderGrid();
  }

  // --------------------------------------------------------------------------
  // 5. Mastery Quiz Controller
  // --------------------------------------------------------------------------
  function initQuiz() {
    const modeBtns = document.querySelectorAll("[data-quiz-mode]");
    const scoreBadge = document.getElementById("quiz-score-badge");
    const progressFill = document.getElementById("quiz-progress-fill");
    const stage = document.getElementById("quiz-stage");

    let mode = "all";
    let questions = [];
    let idx = 0;
    let score = 0;
    let answered = false;

    function startQuiz(selectedMode) {
      mode = selectedMode;
      modeBtns.forEach((b) => b.classList.toggle("is-active", b.dataset.quizMode === mode));
      const pool =
        mode === "all"
          ? QUIZ_QUESTIONS.slice()
          : QUIZ_QUESTIONS.filter((q) => q.category === mode);
      // Deterministic-ish shuffle
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      questions = mode === "all" ? pool.slice(0, 10) : pool;
      idx = 0;
      score = 0;
      answered = false;
      renderQuestion();
    }

    function renderQuestion() {
      const total = questions.length;
      scoreBadge.textContent = `スコア：${score} / ${total}`;
      progressFill.style.width = `${Math.round((idx / total) * 100)}%`;

      if (idx >= total) {
        progressFill.style.width = "100%";
        const rate = score / total;
        const rank =
          rate >= 0.9
            ? "不思議のダンジョン博士"
            : rate >= 0.7
            ? "深層踏破マスター"
            : rate >= 0.5
            ? "迷宮設計士見習い"
            : "駆け出しの風来人";

        stage.innerHTML = `
          <div class="quiz-result-box">
            <span class="quiz-rank-label">認定称号：${rank}</span>
            <h3 style="margin:6px 0 8px; font-family:var(--font-serif); font-size:1.6rem;">${score} / ${total} 問正解！</h3>
            <p style="margin:0 0 18px; color:var(--ink-secondary);">
              ${
                rate >= 0.8
                  ? "お見事！ローグライクの設計思想とアルゴリズムを深く理解しています。"
                  : "体感ダンジョンや仕組み図鑑でもう一度試すと、すべてのルールが鮮やかに繋がります！"
              }
            </p>
            <button type="button" class="btn btn-primary" id="quiz-retry-btn">もう一度挑戦する</button>
          </div>
        `;
        document.getElementById("quiz-retry-btn").addEventListener("click", () => startQuiz(mode));
        return;
      }

      const q = questions[idx];
      answered = false;

      stage.innerHTML = `
        <div class="quiz-q-meta">Q${idx + 1} / ${total} · ${escapeHtml(q.categoryLabel)}</div>
        <h3 class="quiz-question">${escapeHtml(q.question)}</h3>
        <div class="quiz-options">
          ${q.options
            .map(
              (opt, oIdx) =>
                `<button type="button" class="quiz-option-btn" data-opt-idx="${oIdx}">${escapeHtml(opt)}</button>`
            )
            .join("")}
        </div>
        <div id="quiz-feedback-wrap"></div>
      `;

      stage.querySelectorAll("[data-opt-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (answered) return;
          answered = true;
          const chosen = Number(btn.dataset.optIdx);
          const isCorrect = chosen === q.answer;
          if (isCorrect) score += 1;
          scoreBadge.textContent = `スコア：${score} / ${total}`;

          stage.querySelectorAll("[data-opt-idx]").forEach((b) => {
            const bIdx = Number(b.dataset.optIdx);
            b.disabled = true;
            if (bIdx === q.answer) b.classList.add("is-correct");
            else if (bIdx === chosen) b.classList.add("is-wrong");
          });

          const fbWrap = document.getElementById("quiz-feedback-wrap");
          fbWrap.innerHTML = `
            <div class="quiz-feedback">
              <strong>${isCorrect ? "正解！" : "不正解…"}</strong> ${escapeHtml(q.explanation)}
              <div class="quiz-feedback-actions">
                <button type="button" class="btn btn-primary btn-sm" id="quiz-next-btn">
                  ${idx + 1 < total ? "次の問題へ →" : "結果を見る"}
                </button>
              </div>
            </div>
          `;
          document.getElementById("quiz-next-btn").addEventListener("click", () => {
            idx += 1;
            renderQuestion();
          });
        });
      });
    }

    modeBtns.forEach((btn) => {
      btn.addEventListener("click", () => startQuiz(btn.dataset.quizMode));
    });

    startQuiz("all");
  }

  // --------------------------------------------------------------------------
  // Boot
  // --------------------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", () => {
    initNav();
    initDojo();
    initBspLab();
    initTacticsLab();
    initEncyclopedia();
    initQuiz();
    if (typeof window.initVisitorCounter === "function") {
      window.initVisitorCounter();
    }
  });
})();
