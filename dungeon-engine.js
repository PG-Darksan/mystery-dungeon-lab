/* ==========================================================================
   不思議のダンジョン 仕組みラボ — コアエンジン＆BSP生成器＆Canvasレンダラー
   ========================================================================== */

(function (global) {
  "use strict";

  const TILE = {
    WALL: 0,
    ROOM: 1,
    CORRIDOR: 2
  };

  // --------------------------------------------------------------------------
  // 1. Seeded PRNG (FNV-1a hash + Mulberry32)
  // --------------------------------------------------------------------------
  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || "DUNGEON");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createRng(seedStr) {
    let a = hashSeed(seedStr) || 0x9e3779b9;
    return function next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randInt(rng, min, max) {
    return Math.floor(rng() * (max - min + 1)) + min;
  }

  function shuffle(rng, arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  // --------------------------------------------------------------------------
  // 2. BSP Procedural Dungeon Generator (with 5 visualizable steps)
  // --------------------------------------------------------------------------
  function generateBspDungeon(options) {
    const opts = Object.assign(
      {
        width: 25,
        height: 17,
        seed: "SHIREN-101",
        depth: 3, // 2..4
        loopChance: 0.35, // 0..1
        floorType: "normal" // normal | bigroom | split2
      },
      options || {}
    );

    const W = opts.width;
    const H = opts.height;
    const rng = createRng(opts.seed);

    const tiles = Array.from({ length: H }, () => Array(W).fill(TILE.WALL));
    const roomMap = Array.from({ length: H }, () => Array(W).fill(-1));
    const partitions = [];
    const rooms = [];
    const primaryCorridors = [];
    const loopCorridors = [];

    function carveRectRoom(roomId, x, y, w, h) {
      for (let yy = y; yy < y + h; yy++) {
        for (let xx = x; xx < x + w; xx++) {
          if (xx > 0 && xx < W - 1 && yy > 0 && yy < H - 1) {
            tiles[yy][xx] = TILE.ROOM;
            roomMap[yy][xx] = roomId;
          }
        }
      }
    }

    function carveCorridorBetween(rA, rB, bucket) {
      let x = rA.cx;
      let y = rA.cy;
      const tx = rB.cx;
      const ty = rB.cy;
      const horizFirst = rng() < 0.5;
      const path = [];

      const stepTile = (px, py) => {
        if (px <= 0 || px >= W - 1 || py <= 0 || py >= H - 1) return;
        path.push({ x: px, y: py });
        if (tiles[py][px] === TILE.WALL) {
          tiles[py][px] = TILE.CORRIDOR;
        }
      };

      if (horizFirst) {
        const midX = Math.floor((x + tx) / 2);
        while (x !== midX) {
          x += x < midX ? 1 : -1;
          stepTile(x, y);
        }
        while (y !== ty) {
          y += y < ty ? 1 : -1;
          stepTile(x, y);
        }
        while (x !== tx) {
          x += x < tx ? 1 : -1;
          stepTile(x, y);
        }
      } else {
        const midY = Math.floor((y + ty) / 2);
        while (y !== midY) {
          y += y < midY ? 1 : -1;
          stepTile(x, y);
        }
        while (x !== tx) {
          x += x < tx ? 1 : -1;
          stepTile(x, y);
        }
        while (y !== ty) {
          y += y < ty ? 1 : -1;
          stepTile(x, y);
        }
      }
      bucket.push({ from: rA.id, to: rB.id, path });
    }

    if (opts.floorType === "bigroom") {
      const part = { x: 1, y: 1, w: W - 2, h: H - 2, depth: 0 };
      partitions.push(part);
      const room = {
        id: 0,
        x: 2,
        y: 2,
        w: W - 4,
        h: H - 4,
        cx: Math.floor(W / 2),
        cy: Math.floor(H / 2)
      };
      rooms.push(room);
      carveRectRoom(0, room.x, room.y, room.w, room.h);
    } else if (opts.floorType === "split2") {
      const splitX = Math.floor(W / 2);
      const p1 = { x: 1, y: 1, w: splitX - 1, h: H - 2, depth: 1 };
      const p2 = { x: splitX, y: 1, w: W - splitX - 1, h: H - 2, depth: 1 };
      partitions.push(p1, p2);
      [p1, p2].forEach((p, idx) => {
        const rw = Math.max(4, p.w - 3);
        const rh = Math.max(5, p.h - 4);
        const rx = p.x + 1;
        const ry = p.y + Math.floor((p.h - rh) / 2);
        const room = {
          id: idx,
          x: rx,
          y: ry,
          w: rw,
          h: rh,
          cx: rx + Math.floor(rw / 2),
          cy: ry + Math.floor(rh / 2)
        };
        rooms.push(room);
        carveRectRoom(idx, rx, ry, rw, rh);
      });
      carveCorridorBetween(rooms[0], rooms[1], primaryCorridors);
      // Secondary northern and southern corridors
      const topY = 3;
      const botY = H - 4;
      [topY, botY].forEach((cy) => {
        const path = [];
        for (let x = rooms[0].x + rooms[0].w - 1; x <= rooms[1].x; x++) {
          path.push({ x, y: cy });
          if (tiles[cy][x] === TILE.WALL) tiles[cy][x] = TILE.CORRIDOR;
        }
        loopCorridors.push({ from: 0, to: 1, path });
      });
    } else {
      // Standard Recursive BSP
      const maxDepth = Math.max(1, Math.min(4, opts.depth));
      const root = { x: 1, y: 1, w: W - 2, h: H - 2, depth: 0, left: null, right: null, room: null };

      function splitNode(node) {
        if (node.depth >= maxDepth) {
          partitions.push({ x: node.x, y: node.y, w: node.w, h: node.h, depth: node.depth });
          return;
        }
        const canSplitH = node.h >= 10;
        const canSplitV = node.w >= 11;
        if (!canSplitH && !canSplitV) {
          partitions.push({ x: node.x, y: node.y, w: node.w, h: node.h, depth: node.depth });
          return;
        }
        let splitHoriz;
        if (canSplitH && canSplitV) {
          splitHoriz = node.h / node.w > 0.8 ? rng() < 0.65 : rng() < 0.35;
        } else {
          splitHoriz = canSplitH;
        }

        if (splitHoriz) {
          const minY = 5;
          const maxY = node.h - 5;
          if (maxY < minY) {
            partitions.push({ x: node.x, y: node.y, w: node.w, h: node.h, depth: node.depth });
            return;
          }
          const cut = randInt(rng, minY, maxY);
          node.left = { x: node.x, y: node.y, w: node.w, h: cut, depth: node.depth + 1 };
          node.right = { x: node.x, y: node.y + cut, w: node.w, h: node.h - cut, depth: node.depth + 1 };
        } else {
          const minX = 5;
          const maxX = node.w - 5;
          if (maxX < minX) {
            partitions.push({ x: node.x, y: node.y, w: node.w, h: node.h, depth: node.depth });
            return;
          }
          const cut = randInt(rng, minX, maxX);
          node.left = { x: node.x, y: node.y, w: cut, h: node.h, depth: node.depth + 1 };
          node.right = { x: node.x + cut, y: node.y, w: node.w - cut, h: node.h, depth: node.depth + 1 };
        }
        splitNode(node.left);
        splitNode(node.right);
      }

      splitNode(root);

      function buildRooms(node) {
        if (!node.left && !node.right) {
          const maxW = Math.max(3, node.w - 2);
          const maxH = Math.max(3, node.h - 2);
          const rw = randInt(rng, Math.min(3, maxW), maxW);
          const rh = randInt(rng, Math.min(3, maxH), maxH);
          const rx = node.x + randInt(rng, 1, Math.max(1, node.w - rw - 1));
          const ry = node.y + randInt(rng, 1, Math.max(1, node.h - rh - 1));
          const room = {
            id: rooms.length,
            x: rx,
            y: ry,
            w: rw,
            h: rh,
            cx: rx + Math.floor(rw / 2),
            cy: ry + Math.floor(rh / 2)
          };
          rooms.push(room);
          node.room = room;
          carveRectRoom(room.id, rx, ry, rw, rh);
          return room;
        }
        const leftRoom = buildRooms(node.left);
        const rightRoom = buildRooms(node.right);
        if (leftRoom && rightRoom) {
          carveCorridorBetween(leftRoom, rightRoom, primaryCorridors);
        }
        return rng() < 0.5 ? leftRoom : rightRoom;
      }

      buildRooms(root);

      // Optional Loop Corridors between nearby rooms
      for (let i = 0; i < rooms.length; i++) {
        for (let j = i + 1; j < rooms.length; j++) {
          const dist = Math.abs(rooms[i].cx - rooms[j].cx) + Math.abs(rooms[i].cy - rooms[j].cy);
          const already = primaryCorridors.some(
            (c) => (c.from === i && c.to === j) || (c.from === j && c.to === i)
          );
          if (!already && dist <= 13 && rng() < opts.loopChance) {
            carveCorridorBetween(rooms[i], rooms[j], loopCorridors);
          }
        }
      }
    }

    // Place Player, Stairs, Enemies, Items, Traps
    function randomTileInRoom(room, occupied) {
      for (let tries = 0; tries < 40; tries++) {
        const x = randInt(rng, room.x, room.x + room.w - 1);
        const y = randInt(rng, room.y, room.y + room.h - 1);
        const key = `${x},${y}`;
        if (!occupied.has(key) && tiles[y][x] === TILE.ROOM) {
          occupied.add(key);
          return { x, y };
        }
      }
      return { x: room.cx, y: room.cy };
    }

    const occupied = new Set();
    const startRoom = rooms[0];
    const stairRoom = rooms.length > 1 ? rooms[rooms.length - 1] : rooms[0];
    const playerStart = randomTileInRoom(startRoom, occupied);
    const stairsPos = randomTileInRoom(stairRoom, occupied);

    const enemyCount = opts.floorType === "bigroom" ? 7 : Math.min(6, Math.max(3, rooms.length));
    const itemCount = opts.floorType === "bigroom" ? 6 : Math.min(5, Math.max(3, rooms.length));
    const trapCount = opts.floorType === "bigroom" ? 5 : 3;

    const previewEnemies = [];
    for (let i = 0; i < enemyCount; i++) {
      const r = rooms[Math.floor(rng() * rooms.length)];
      previewEnemies.push(randomTileInRoom(r, occupied));
    }
    const previewItems = [];
    for (let i = 0; i < itemCount; i++) {
      const r = rooms[Math.floor(rng() * rooms.length)];
      previewItems.push(randomTileInRoom(r, occupied));
    }
    const previewTraps = [];
    for (let i = 0; i < trapCount; i++) {
      const r = rooms[Math.floor(rng() * rooms.length)];
      previewTraps.push(randomTileInRoom(r, occupied));
    }

    // BFS Connectivity & Shortest Path from Player to Stairs
    const shortestPath = computeShortestPath(tiles, W, H, playerStart, stairsPos);
    let floorTiles = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (tiles[y][x] !== TILE.WALL) floorTiles++;
      }
    }

    return {
      width: W,
      height: H,
      seed: opts.seed,
      floorType: opts.floorType,
      partitions,
      rooms,
      primaryCorridors,
      loopCorridors,
      tiles,
      roomMap,
      playerStart,
      stairsPos,
      previewEnemies,
      previewItems,
      previewTraps,
      stats: {
        roomCount: rooms.length,
        floorTiles,
        corridorCount: primaryCorridors.length + loopCorridors.length,
        shortestSteps: shortestPath ? shortestPath.length - 1 : -1,
        connected: Boolean(shortestPath)
      },
      shortestPath: shortestPath || []
    };
  }

  function computeShortestPath(tiles, W, H, start, goal) {
    const queue = [[start.x, start.y]];
    const visited = new Set([`${start.x},${start.y}`]);
    const parent = new Map();
    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1]
    ];

    while (queue.length > 0) {
      const [cx, cy] = queue.shift();
      if (cx === goal.x && cy === goal.y) {
        const path = [];
        let cur = `${cx},${cy}`;
        while (cur) {
          const [px, py] = cur.split(",").map(Number);
          path.push({ x: px, y: py });
          cur = parent.get(cur);
        }
        return path.reverse();
      }
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        if (tiles[ny][nx] === TILE.WALL) continue;
        // Corner cut rule: diagonal requires both orthogonal neighbors to be non-wall
        if (dx !== 0 && dy !== 0) {
          if (tiles[cy][cx + dx] === TILE.WALL || tiles[cy + dy][cx] === TILE.WALL) continue;
        }
        const k = `${nx},${ny}`;
        if (!visited.has(k)) {
          visited.add(k);
          parent.set(k, `${cx},${cy}`);
          queue.push([nx, ny]);
        }
      }
    }
    return null;
  }

  // --------------------------------------------------------------------------
  // 3. BSP Step Visualizer Renderer
  // --------------------------------------------------------------------------
  function renderBspVisualizer(canvas, bsp, step) {
    const ctx = canvas.getContext("2d");
    const cell = 24;
    canvas.width = bsp.width * cell;
    canvas.height = bsp.height * cell;

    // Background stone
    ctx.fillStyle = "#121817";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle tile outline
    ctx.strokeStyle = "rgba(255,255,255,0.035)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= bsp.width; x++) {
      ctx.beginPath();
      ctx.moveTo(x * cell, 0);
      ctx.lineTo(x * cell, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= bsp.height; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * cell);
      ctx.lineTo(canvas.width, y * cell);
      ctx.stroke();
    }

    // Step 1+: Partitions
    const partColors = [
      "rgba(226, 162, 65, 0.14)",
      "rgba(70, 184, 123, 0.13)",
      "rgba(96, 163, 217, 0.13)",
      "rgba(224, 114, 90, 0.13)"
    ];
    bsp.partitions.forEach((p, idx) => {
      if (step === 1) {
        ctx.fillStyle = partColors[idx % partColors.length];
        ctx.fillRect(p.x * cell + 1, p.y * cell + 1, p.w * cell - 2, p.h * cell - 2);
      }
      ctx.strokeStyle = step === 1 ? "rgba(244, 211, 140, 0.8)" : "rgba(244, 211, 140, 0.25)";
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = step === 1 ? 2 : 1;
      ctx.strokeRect(p.x * cell + 1, p.y * cell + 1, p.w * cell - 2, p.h * cell - 2);
      ctx.setLineDash([]);
      if (step === 1) {
        ctx.fillStyle = "#f4d38c";
        ctx.font = "bold 11px JetBrains Mono, monospace";
        ctx.fillText(`区画${idx + 1}`, p.x * cell + 6, p.y * cell + 15);
      }
    });

    // Step 2+: Rooms
    if (step >= 2) {
      bsp.rooms.forEach((r) => {
        for (let y = r.y; y < r.y + r.h; y++) {
          for (let x = r.x; x < r.x + r.w; x++) {
            ctx.fillStyle = (x + y) % 2 === 0 ? "#4d5952" : "#45514a";
            ctx.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2);
          }
        }
        ctx.strokeStyle = "rgba(232, 216, 183, 0.45)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(r.x * cell + 1, r.y * cell + 1, r.w * cell - 2, r.h * cell - 2);

        ctx.fillStyle = "#f4e6c6";
        ctx.font = "bold 11px JetBrains Mono, monospace";
        ctx.fillText(`R${r.id + 1}`, r.x * cell + 5, r.y * cell + 14);
      });
    }

    // Step 3+: Primary Corridors
    if (step >= 3) {
      bsp.primaryCorridors.forEach((cor) => {
        cor.path.forEach((pt) => {
          if (bsp.roomMap[pt.y][pt.x] === -1) {
            ctx.fillStyle = step === 3 ? "#b5843b" : "#3a4540";
            ctx.fillRect(pt.x * cell + 2, pt.y * cell + 2, cell - 4, cell - 4);
          }
        });
      });
    }

    // Step 4+: Loop Corridors
    if (step >= 4) {
      bsp.loopCorridors.forEach((cor) => {
        cor.path.forEach((pt) => {
          if (bsp.roomMap[pt.y][pt.x] === -1) {
            ctx.fillStyle = step === 4 ? "#4aa3c8" : "#3a4540";
            ctx.fillRect(pt.x * cell + 2, pt.y * cell + 2, cell - 4, cell - 4);
          }
        });
      });
    }

    // Step 5: Entities + Shortest BFS Path
    if (step >= 5) {
      // Shortest path line
      if (bsp.shortestPath.length > 1) {
        ctx.strokeStyle = "rgba(130, 223, 176, 0.72)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        bsp.shortestPath.forEach((p, idx) => {
          const cx = p.x * cell + cell / 2;
          const cy = p.y * cell + cell / 2;
          if (idx === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
      }

      // Traps
      bsp.previewTraps.forEach((t) => {
        ctx.strokeStyle = "#e06c5c";
        ctx.lineWidth = 2;
        ctx.strokeRect(t.x * cell + 5, t.y * cell + 5, cell - 10, cell - 10);
      });

      // Items
      bsp.previewItems.forEach((it) => {
        ctx.fillStyle = "#5bc0eb";
        ctx.beginPath();
        ctx.arc(it.x * cell + cell / 2, it.y * cell + cell / 2, 5, 0, Math.PI * 2);
        ctx.fill();
      });

      // Enemies
      bsp.previewEnemies.forEach((en) => {
        ctx.fillStyle = "#e05a47";
        ctx.beginPath();
        ctx.arc(en.x * cell + cell / 2, en.y * cell + cell / 2, 6.5, 0, Math.PI * 2);
        ctx.fill();
      });

      // Stairs
      drawStairsTile(ctx, bsp.stairsPos.x * cell, bsp.stairsPos.y * cell, cell);
      // Player Start
      drawPlayerSprite(ctx, bsp.playerStart.x * cell, bsp.playerStart.y * cell, cell, { dx: 0, dy: 1 });
    }
  }

  // --------------------------------------------------------------------------
  // 4. Playable Mystery Dungeon Engine (6 Guided Stages + 5F Roguelike + Custom)
  // --------------------------------------------------------------------------
  const ITEM_POOL = [
    { effectId: "heal", realName: "薬草", desc: "HPを22回復（満タン時は最大HP+2）", kind: "herb" },
    { effectId: "power_heal", realName: "弟切草", desc: "HPを45回復（満タン時は最大HP+4）", kind: "herb" },
    { effectId: "poison", realName: "毒草", desc: "HPに6ダメージ＆ちから-1の罠アイテム", kind: "herb" },
    { effectId: "warp", realName: "高とび草", desc: "フロア内のランダムな部屋へワープ！", kind: "herb" },
    { effectId: "light", realName: "あかりの巻物", desc: "フロア全体の地形・敵・罠を完全可視化！", kind: "scroll" },
    { effectId: "confuse_scroll", realName: "バクスイの巻物", desc: "同室の敵を3ターン行動不能にする！", kind: "scroll" },
    { effectId: "food", realName: "大きなおにぎり", desc: "満腹度を+50%回復する冒険の命綱", kind: "food" },
    { effectId: "paralyze_staff", realName: "かなしばりの杖", desc: "正面の敵を殴るまで完全停止！", kind: "staff" },
    { effectId: "knock_staff", realName: "ふきとばしの杖", desc: "正面の敵を5マス吹き飛ばし10ダメージ！", kind: "staff" },
    { effectId: "arrow", realName: "鉄の矢", desc: "正面一直線に飛び14ダメージを与える", kind: "arrow" }
  ];

  const UNIDENTIFIED_LABELS = {
    herb: ["赤い草", "青い草", "白い草", "黄色い草", "斑模様の草"],
    scroll: ["金の巻物", "古びた巻物", "朱印の巻物"],
    staff: ["樫の杖", "竹の杖", "銀の杖"]
  };

  function createIdentificationTable(rng) {
    const herbLabels = shuffle(rng, UNIDENTIFIED_LABELS.herb);
    const scrollLabels = shuffle(rng, UNIDENTIFIED_LABELS.scroll);
    const staffLabels = shuffle(rng, UNIDENTIFIED_LABELS.staff);
    const table = {};
    let hi = 0;
    let si = 0;
    let ti = 0;
    ITEM_POOL.forEach((def) => {
      if (def.kind === "food" || def.kind === "arrow") {
        table[def.effectId] = { fakeName: def.realName, identified: true };
      } else if (def.kind === "herb") {
        table[def.effectId] = { fakeName: herbLabels[hi++ % herbLabels.length], identified: false };
      } else if (def.kind === "scroll") {
        table[def.effectId] = { fakeName: scrollLabels[si++ % scrollLabels.length], identified: false };
      } else if (def.kind === "staff") {
        table[def.effectId] = { fakeName: staffLabels[ti++ % staffLabels.length], identified: false };
      }
    });
    return table;
  }

  function buildAsciiMap(lines) {
    const H = lines.length;
    const W = lines[0].length;
    const tiles = Array.from({ length: H }, () => Array(W).fill(TILE.WALL));
    const roomMap = Array.from({ length: H }, () => Array(W).fill(-1));
    const rooms = [];
    let playerStart = { x: 1, y: 1 };
    let stairsPos = { x: W - 2, y: H - 2 };
    const enemies = [];
    const items = [];
    const traps = [];

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ch = lines[y][x];
        if (!ch || ch === "#" || ch === " ") {
          tiles[y][x] = TILE.WALL;
        } else if (ch === "+") {
          tiles[y][x] = TILE.CORRIDOR;
        } else {
          tiles[y][x] = TILE.ROOM;
        }
        if (ch === "@") playerStart = { x, y };
        if (ch === ">") stairsPos = { x, y };
        if (ch === "s") enemies.push({ type: "slime", x, y });
        if (ch === "g") enemies.push({ type: "goblin", x, y });
        if (ch === "w") enemies.push({ type: "wolf", x, y });
        if (ch === "B") enemies.push({ type: "guardian", x, y });
        if (ch === "1") items.push({ effectId: "heal", x, y });
        if (ch === "2") items.push({ effectId: "poison", x, y });
        if (ch === "3") items.push({ effectId: "light", x, y });
        if (ch === "4") items.push({ effectId: "warp", x, y });
        if (ch === "f") items.push({ effectId: "food", x, y });
        if (ch === "k") items.push({ effectId: "knock_staff", x, y });
        if (ch === "p") items.push({ effectId: "paralyze_staff", x, y });
        if (ch === "a") items.push({ effectId: "arrow", x, y });
        if (ch === "^") traps.push({ kind: "mine", x, y, revealed: false });
      }
    }

    // Flood-fill room tiles into room IDs
    let roomId = 0;
    const seen = Array.from({ length: H }, () => Array(W).fill(false));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (tiles[y][x] === TILE.ROOM && !seen[y][x]) {
          const q = [[x, y]];
          seen[y][x] = true;
          let minX = x, maxX = x, minY = y, maxY = y;
          while (q.length) {
            const [cx, cy] = q.shift();
            roomMap[cy][cx] = roomId;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;
            [[1,0],[-1,0],[0,1],[0,-1]].forEach(([dx, dy]) => {
              const nx = cx + dx, ny = cy + dy;
              if (nx >= 0 && nx < W && ny >= 0 && ny < H && tiles[ny][nx] === TILE.ROOM && !seen[ny][nx]) {
                seen[ny][nx] = true;
                q.push([nx, ny]);
              }
            });
          }
          rooms.push({
            id: roomId,
            x: minX,
            y: minY,
            w: maxX - minX + 1,
            h: maxY - minY + 1,
            cx: Math.floor((minX + maxX) / 2),
            cy: Math.floor((minY + maxY) / 2)
          });
          roomId++;
        }
      }
    }

    return { width: W, height: H, tiles, roomMap, rooms, playerStart, stairsPos, enemies, items, traps };
  }

  const ENEMY_TYPES = {
    slime: { name: "マムル風スライム", hp: 16, atk: 5, exp: 4, speed: 1, color: "#68c78a", symbol: "S" },
    goblin: { name: "見張りゴブリン", hp: 28, atk: 8, exp: 8, speed: 1, color: "#d98245", symbol: "G" },
    wolf: { name: "倍速ウルフ", hp: 24, atk: 7, exp: 12, speed: 2, color: "#d95b5b", symbol: "W" },
    guardian: { name: "深層の番人", hp: 46, atk: 12, exp: 25, speed: 1, color: "#c99b3b", symbol: "B" }
  };

  const DOJO_STAGES = [
    {
      id: "turn",
      shortLabel: "1. ターン制と足踏み",
      badge: "STAGE 01 · TURN-BASED & WAIT",
      title: "1ターン＝全員1行動と「先制の足踏み」",
      goal: "スライムとの距離を足踏み（Space/Z）で調整し、先制攻撃で撃破して階段（右下）へ到達しよう！",
      lesson: [
        "不思議のダンジョンでは「自分が1回行動するまで、敵も絶対に動かない」同時ターン制です。",
        "敵との距離が<strong>偶数マス（2マス）</strong>のときに前進すると、敵に1マス先へ詰められて<strong>敵から先制攻撃</strong>を受けてしまいます。",
        "距離2マスの瞬間に<strong>「足踏み（中央ボタン / Space / Z）」</strong>で1ターン待てば、敵が隣へ歩いてきて<strong>こちらから先制攻撃</strong>できます！"
      ],
      tip: "X線スイッチの「敵AI予測」をONにすると、敵が次のターンに移動するマスが赤い矢印で見えます。",
      defaultXray: { showAiPaths: true, showRooms: false, revealAll: true, showTraps: true, showCornerHints: false },
      useFov: false,
      unidentifiedMode: false,
      windLimit: 0,
      map: [
        "################",
        "#..............#",
        "#.@..s....g..>.#",
        "#..............#",
        "################"
      ]
    },
    {
      id: "corner",
      shortLabel: "2. 角抜け・通路戦術",
      badge: "STAGE 02 · DIAGONAL & CORRIDOR TACTICS",
      title: "壁の角と「通路で1対1」を作る定石",
      goal: "部屋に2体のゴブリンがいる！正面突破は危険。左の通路へ下がって1体ずつ倒し、階段を目指そう。",
      lesson: [
        "8方向移動ができますが、<strong>「壁の角を斜めにすり抜ける移動・攻撃」は不可</strong>というのが標準ルールです（角の縦横どちらかに壁があると斜め移動できない）。",
        "広い部屋で2体に囲まれると毎ターン2回ダメージを受けますが、<strong>幅1マスの通路に誘い込めば必ず1対1</strong>になります！",
        "「角判定ガイド」をONにすると、今いる位置から斜め移動できるマス（緑）と壁角で遮られるマス（赤×）が一目でわかります。"
      ],
      tip: "左側の狭い通路（＋）へ後退すると、敵が1列に並んで安全に撃破できます。鉄の矢も拾って試そう！",
      defaultXray: { showAiPaths: true, showRooms: true, revealAll: true, showTraps: false, showCornerHints: true },
      useFov: false,
      unidentifiedMode: false,
      windLimit: 0,
      map: [
        "##################",
        "#.....###........#",
        "#..a..###...g....#",
        "#.....+++@.......#",
        "#.....###...g..>.#",
        "#.....###........#",
        "##################"
      ]
    },
    {
      id: "vision",
      shortLabel: "3. 部屋と通路の視界",
      badge: "STAGE 03 · ROOM/CORRIDOR FOV & AI",
      title: "部屋は全体視界・通路は周囲1マスの法則",
      goal: "暗い通路を進んで部屋を探索し、敵の索敵AIの動きを観察しながら右奥の階段へ到達しよう！",
      lesson: [
        "不思議のダンジョンの視界（FOV）は通常のレイキャストとは異なり、<strong>「部屋に入るとその部屋全体＋壁1マスが一気に明るくなる」</strong>、<strong>「通路では自分の周囲3×3（1マス先）しか見えない」</strong>という独自ルールです。",
        "敵AIも部屋にいる間はプレイヤー座標を直線追尾しますが、見失うと最後に見た出口へ向かいます。",
        "「視界全開放」を切り替えながら、暗闇と実際の内部状態を見比べてみましょう！"
      ],
      tip: "床に落ちている「あかりの巻物」を読むと、フロア全体の地形と敵の位置が完全に透視できます。",
      defaultXray: { showAiPaths: true, showRooms: true, revealAll: false, showTraps: false, showCornerHints: false },
      useFov: true,
      unidentifiedMode: false,
      windLimit: 0,
      map: [
        "####################",
        "#....#.............#",
        "#.@..+++++...s.....#",
        "#..3.#   +.........#",
        "######   +###+######",
        "#.......##  #+.....#",
        "#..g....++++++..>..#",
        "#.......#   #......#",
        "####################"
      ].map((r) => r.replace(/ /g, "#"))
    },
    {
      id: "identify",
      shortLabel: "4. 未識別アイテム",
      badge: "STAGE 04 · ITEM IDENTIFICATION",
      title: "シャッフル対応表と「漢識別」の仕組み",
      goal: "名前が隠された草や巻物を拾って2種類以上「識別」し、階段（右下）へ進もう！",
      lesson: [
        "冒険開始時に内部で<strong>「仮の名前（赤い草・青い草…）」と「真の効果（薬草・毒草・高とび草…）」の1対1対応表</strong>がランダム生成されます。",
        "正体不明のアイテムを思い切って使うこと（通称：<strong>漢識別</strong>）でテーブルの <code>identified = true</code> が立ち、以降同じ色のアイテムはすべて正体が判明します！",
        "右側の「内部識別テーブル」で、使った瞬間にマッピングが確定する様子を観察してみてください。"
      ],
      tip: "毒草を飲んでしまっても、薬草があれば回復できます。「中身を覗き見る」トグルで裏側のシャッフル表も確認可能！",
      defaultXray: { showAiPaths: false, showRooms: false, revealAll: true, showTraps: false, showCornerHints: false },
      useFov: false,
      unidentifiedMode: true,
      windLimit: 0,
      map: [
        "#################",
        "#...............#",
        "#.@.1..2..1..4..#",
        "#...............#",
        "#...3..s.....>..#",
        "#...............#",
        "#################"
      ]
    },
    {
      id: "hunger",
      shortLabel: "5. 空腹度と突風制限",
      badge: "STAGE 05 · HUNGER, REGEN & WIND",
      title: "満腹度・HP自然回復・突風（ターン制限）の緊張感",
      goal: "満腹度35%＆残り55ターン（突風）の極限状態！おにぎりを回収して飢えを防ぎ、階段へ到達せよ！",
      lesson: [
        "満腹度が1%以上ある間は、歩く・足踏みするたびに<strong>HPが自然回復</strong>します。しかし数ターンごとに満腹度が1%ずつ減少します。",
        "満腹度が0%になると自然回復が止まり、<strong>毎ターンHPが1ずつ減少する餓死状態</strong>に！",
        "さらに同一フロアに長居しすぎると<strong>「突風」</strong>が吹いて強制送還されるため、「稼ぎ」と「進行」の絶妙なジレンマが生まれます。"
      ],
      tip: "おにぎりは満腹度が減ってから食べると無駄がありません（最大100%）。途中にある罠（地雷）にも注意！",
      defaultXray: { showAiPaths: true, showRooms: false, revealAll: true, showTraps: true, showCornerHints: false },
      useFov: false,
      unidentifiedMode: false,
      windLimit: 55,
      initialHunger: 35,
      initialHp: 22,
      map: [
        "###################",
        "#.....#...........#",
        "#.@..+++..^..f....#",
        "#.....#....s......#",
        "###+###........####",
        "#..+..#...g....#..#",
        "#..f..++++++++++>.#",
        "#.....#........#..#",
        "###################"
      ]
    },
    {
      id: "rogue5f",
      shortLabel: "6. 本格5階層ダンジョン",
      badge: "STAGE 06 · 5-FLOOR MYSTERY DUNGEON",
      title: "総合実践：自動生成5階層のミニ不思議のダンジョン",
      goal: "B1F〜B5Fの自動生成迷宮を踏破し、B5Fの階段を降りて完全制覇しよう！（アイテム・罠・倍速敵・視界・空腹すべてON）",
      lesson: [
        "これまで学んだ<strong>BSP自動生成・ターン制・角抜け・部屋/通路視界・索敵AI・未識別アイテム・空腹度・罠・杖と矢</strong>がすべて連動して動いています。",
        "X線透視パネルをON/OFFしながら遊ぶと、「なぜ今この敵がこっちへ来たのか」「どこに罠が隠れているのか」をリアルタイムで学べます！"
      ],
      tip: "B4F〜B5Fには1ターンに2回行動する「倍速ウルフ」や「深層の番人」が登場。通路戦術や杖・矢を活用しよう！",
      defaultXray: { showAiPaths: false, showRooms: false, revealAll: false, showTraps: false, showCornerHints: false },
      useFov: true,
      unidentifiedMode: true,
      windLimit: 180,
      procedural: true,
      maxFloors: 5
    }
  ];

  // --------------------------------------------------------------------------
  // 5. Game State Manager Class
  // --------------------------------------------------------------------------
  class MysteryDungeonGame {
    constructor(callbacks) {
      this.callbacks = callbacks || {};
      this.state = null;
      this.clearedStages = new Set();
      this.loadCleared();
    }

    loadCleared() {
      try {
        const raw = JSON.parse(window.localStorage.getItem("md_lab_cleared_stages_v1") || "[]");
        if (Array.isArray(raw)) raw.forEach((id) => this.clearedStages.add(id));
      } catch (_) {}
    }

    saveCleared(stageId) {
      this.clearedStages.add(stageId);
      try {
        window.localStorage.setItem("md_lab_cleared_stages_v1", JSON.stringify(Array.from(this.clearedStages)));
      } catch (_) {}
    }

    startStage(stageId, customBsp) {
      const stageDef = customBsp
        ? {
            id: "custom",
            badge: `CUSTOM BSP · SEED ${customBsp.seed}`,
            title: `BSPラボ生成マップに挑戦（Seed: ${customBsp.seed}）`,
            goal: "先ほど自動生成した迷宮を実際に歩いて、階段（右奥）へ到達しよう！",
            lesson: [
              "セクション2のBSPアルゴリズムで生成されたマップデータを、そのままゲームエンジンに流し込んでいます。",
              "部屋・通路・視界・敵AI・罠がシームレスに連動する様子を体感してください！"
            ],
            tip: "X線スイッチで「部屋ID」や「敵AI予測」を重ねると、生成された構造とAIの相性がよく見えます。",
            defaultXray: { showAiPaths: true, showRooms: true, revealAll: false, showTraps: false, showCornerHints: false },
            useFov: true,
            unidentifiedMode: false,
            windLimit: 160,
            procedural: false,
            maxFloors: 1
          }
        : DOJO_STAGES.find((s) => s.id === stageId) || DOJO_STAGES[0];

      const rng = createRng(`${stageDef.id}-${Date.now()}`);
      const idTable = createIdentificationTable(rng);
      if (!stageDef.unidentifiedMode) {
        Object.keys(idTable).forEach((k) => {
          idTable[k].identified = true;
        });
      }

      this.state = {
        stageDef,
        rng,
        idTable,
        peekIdTable: false,
        floor: 1,
        maxFloors: stageDef.maxFloors || 1,
        turn: 0,
        floorTurn: 0,
        status: "playing", // playing | cleared | dead
        statusMessage: "",
        xray: Object.assign({}, stageDef.defaultXray),
        logs: [],
        pipelineLog: [],
        identifiedCount: 0,
        player: {
          x: 1,
          y: 1,
          dx: 1,
          dy: 0,
          hp: stageDef.initialHp || 38,
          maxHp: 38,
          level: 1,
          exp: 0,
          nextExp: 12,
          str: 8,
          def: 3,
          hunger: stageDef.initialHunger !== undefined ? stageDef.initialHunger : 100,
          maxHunger: 100,
          sleepTurns: 0,
          inventory: []
        },
        width: 16,
        height: 8,
        tiles: [],
        roomMap: [],
        rooms: [],
        explored: [],
        visible: [],
        stairs: { x: 1, y: 1 },
        enemies: [],
        items: [],
        traps: [],
        lightRevealed: false,
        lastPipelineStep: "待機中"
      };

      if (stageDef.id === "rogue5f") {
        this.state.player.inventory.push(this.makeItem("food"));
        this.state.player.inventory.push(this.makeItem("arrow"));
        this.state.player.inventory.push(this.makeItem("paralyze_staff"));
      } else if (stageDef.id === "custom") {
        this.state.player.inventory.push(this.makeItem("heal"));
        this.state.player.inventory.push(this.makeItem("knock_staff"));
      }

      this.setupFloor(customBsp);
      this.addLog(`【${stageDef.title}】開始！ 方向キー・WASD・タイルクリックで移動できます。`, "system");
      this.emitUpdate();
    }

    makeItem(effectId, x, y) {
      const def = ITEM_POOL.find((i) => i.effectId === effectId) || ITEM_POOL[0];
      return {
        uid: Math.random().toString(36).slice(2, 9),
        effectId: def.effectId,
        kind: def.kind,
        realName: def.realName,
        desc: def.desc,
        x: x !== undefined ? x : -1,
        y: y !== undefined ? y : -1
      };
    }

    getItemDisplayName(item) {
      const entry = this.state.idTable[item.effectId];
      if (!entry || entry.identified) return item.realName;
      return `${entry.fakeName}（未識別）`;
    }

    setupFloor(customBsp) {
      const st = this.state;
      st.floorTurn = 0;
      st.lightRevealed = false;
      st.enemies = [];
      st.items = [];
      st.traps = [];

      let mapData;
      if (customBsp) {
        mapData = customBsp;
      } else if (st.stageDef.procedural) {
        const seed = `MD-LAB-F${st.floor}-${Math.floor(st.rng() * 99999)}`;
        mapData = generateBspDungeon({
          width: 23,
          height: 15,
          seed,
          depth: st.floor >= 4 ? 3 : 2,
          loopChance: 0.4,
          floorType: st.floor === 5 ? "split2" : "normal"
        });
      } else {
        mapData = buildAsciiMap(st.stageDef.map);
      }

      st.width = mapData.width;
      st.height = mapData.height;
      st.tiles = mapData.tiles.map((row) => row.slice());
      st.roomMap = mapData.roomMap.map((row) => row.slice());
      st.rooms = mapData.rooms.map((r) => Object.assign({}, r));
      st.player.x = mapData.playerStart.x;
      st.player.y = mapData.playerStart.y;
      st.stairs = { x: mapData.stairsPos.x, y: mapData.stairsPos.y };
      st.explored = Array.from({ length: st.height }, () => Array(st.width).fill(false));
      st.visible = Array.from({ length: st.height }, () => Array(st.width).fill(false));

      if (customBsp || st.stageDef.procedural) {
        const floor = st.floor;
        const pool =
          floor === 1
            ? ["slime", "slime", "goblin"]
            : floor === 2
            ? ["slime", "goblin", "goblin"]
            : floor === 3
            ? ["goblin", "goblin", "wolf"]
            : floor === 4
            ? ["goblin", "wolf", "wolf"]
            : ["goblin", "wolf", "guardian"];

        mapData.previewEnemies.forEach((pos, idx) => {
          const typeKey = floor === 5 && idx === 0 ? "guardian" : pool[idx % pool.length];
          st.enemies.push(this.createEnemy(typeKey, pos.x, pos.y));
        });

        const itemChoices = [
          "heal", "power_heal", "poison", "warp", "light",
          "confuse_scroll", "food", "paralyze_staff", "knock_staff", "arrow"
        ];
        mapData.previewItems.forEach((pos, idx) => {
          const eff = idx === 0 ? "food" : itemChoices[Math.floor(st.rng() * itemChoices.length)];
          st.items.push(this.makeItem(eff, pos.x, pos.y));
        });

        const trapKinds = ["mine", "warp", "sleep"];
        mapData.previewTraps.forEach((pos, idx) => {
          st.traps.push({
            kind: trapKinds[idx % trapKinds.length],
            x: pos.x,
            y: pos.y,
            revealed: false
          });
        });
      } else {
        mapData.enemies.forEach((e) => st.enemies.push(this.createEnemy(e.type, e.x, e.y)));
        mapData.items.forEach((it) => st.items.push(this.makeItem(it.effectId, it.x, it.y)));
        mapData.traps.forEach((tr) => st.traps.push(Object.assign({}, tr)));
      }

      this.recomputeFov();
    }

    createEnemy(typeKey, x, y) {
      const tpl = ENEMY_TYPES[typeKey] || ENEMY_TYPES.slime;
      return {
        uid: Math.random().toString(36).slice(2, 9),
        type: typeKey,
        name: tpl.name,
        hp: tpl.hp,
        maxHp: tpl.hp,
        atk: tpl.atk,
        exp: tpl.exp,
        speed: tpl.speed,
        color: tpl.color,
        symbol: tpl.symbol,
        x,
        y,
        paralyzed: false,
        sleepTurns: 0,
        alerted: false,
        lastSeenTarget: null,
        plannedStep: null
      };
    }

    addLog(text, type) {
      this.state.logs.unshift({ text, type: type || "normal", turn: this.state.turn });
      if (this.state.logs.length > 40) this.state.logs.pop();
    }

    canStep(x, y, dx, dy) {
      const st = this.state;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= st.width || ny < 0 || ny >= st.height) return false;
      if (st.tiles[ny][nx] === TILE.WALL) return false;
      // Corner cut check: cannot squeeze diagonally past a wall corner
      if (dx !== 0 && dy !== 0) {
        if (st.tiles[y][x + dx] === TILE.WALL || st.tiles[y + dy][x] === TILE.WALL) {
          return false;
        }
      }
      return true;
    }

    recomputeFov() {
      const st = this.state;
      for (let y = 0; y < st.height; y++) {
        for (let x = 0; x < st.width; x++) {
          st.visible[y][x] = false;
        }
      }

      const px = st.player.x;
      const py = st.player.y;

      if (!st.stageDef.useFov || st.lightRevealed) {
        for (let y = 0; y < st.height; y++) {
          for (let x = 0; x < st.width; x++) {
            st.visible[y][x] = true;
            st.explored[y][x] = true;
          }
        }
      } else {
        // 1) Always see 3x3 around player (corridor vision)
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx >= 0 && nx < st.width && ny >= 0 && ny < st.height) {
              st.visible[ny][nx] = true;
              st.explored[ny][nx] = true;
            }
          }
        }
        // 2) If inside a room, reveal the entire room + 1-tile perimeter wall
        const rid = st.roomMap[py][px];
        if (rid >= 0) {
          const room = st.rooms.find((r) => r.id === rid);
          if (room) {
            for (let y = Math.max(0, room.y - 1); y <= Math.min(st.height - 1, room.y + room.h); y++) {
              for (let x = Math.max(0, room.x - 1); x <= Math.min(st.width - 1, room.x + room.w); x++) {
                st.visible[y][x] = true;
                st.explored[y][x] = true;
              }
            }
          }
        }
      }

      // Refresh AI predicted next step for X-Ray overlay
      st.enemies.forEach((e) => {
        e.plannedStep = this.predictEnemyStep(e);
      });
    }

    canEnemySeePlayer(e) {
      const st = this.state;
      const dist = Math.max(Math.abs(e.x - st.player.x), Math.abs(e.y - st.player.y));
      if (dist <= 1) return true;
      const eRoom = st.roomMap[e.y][e.x];
      const pRoom = st.roomMap[st.player.y][st.player.x];
      if (eRoom >= 0 && eRoom === pRoom) return true;
      if (dist <= 2 && st.tiles[e.y][e.x] === TILE.CORRIDOR) return true;
      return false;
    }

    predictEnemyStep(e) {
      const st = this.state;
      if (e.paralyzed || e.sleepTurns > 0) return null;
      const sees = this.canEnemySeePlayer(e);
      const target = sees ? { x: st.player.x, y: st.player.y } : e.lastSeenTarget;
      if (!target) return null;

      const dist = Math.max(Math.abs(e.x - st.player.x), Math.abs(e.y - st.player.y));
      if (dist <= 1 && this.canStep(e.x, e.y, st.player.x - e.x, st.player.y - e.y)) {
        return { x: st.player.x, y: st.player.y, action: "attack" };
      }

      const candidates = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [1, 1], [1, -1], [-1, 1], [-1, -1]
      ];
      let best = null;
      let bestScore = Infinity;

      for (const [dx, dy] of candidates) {
        if (!this.canStep(e.x, e.y, dx, dy)) continue;
        const nx = e.x + dx;
        const ny = e.y + dy;
        if (nx === st.player.x && ny === st.player.y) continue;
        if (st.enemies.some((other) => other !== e && other.x === nx && other.y === ny)) continue;
        const score = Math.hypot(target.x - nx, target.y - ny);
        if (score < bestScore) {
          bestScore = score;
          best = { x: nx, y: ny, action: "move" };
        }
      }
      return best;
    }

    // Player Actions
    playerMoveOrAttack(dx, dy) {
      const st = this.state;
      if (!st || st.status !== "playing") return;
      if (st.player.sleepTurns > 0) {
        st.player.sleepTurns--;
        this.addLog("眠っていて動けない！", "damage");
        this.endPlayerTurn("睡眠により行動スキップ");
        return;
      }

      st.player.dx = dx;
      st.player.dy = dy;
      const nx = st.player.x + dx;
      const ny = st.player.y + dy;

      const targetEnemy = st.enemies.find((e) => e.x === nx && e.y === ny);
      if (targetEnemy) {
        if (!this.canStep(st.player.x, st.player.y, dx, dy)) {
          this.addLog("壁の角に遮られて斜め攻撃できない！（角抜け不可の法則）", "xray");
          this.emitUpdate();
          return;
        }
        this.performPlayerAttack(targetEnemy);
        this.endPlayerTurn(`通常攻撃 → ${targetEnemy.name}`);
        return;
      }

      if (!this.canStep(st.player.x, st.player.y, dx, dy)) {
        if (dx !== 0 && dy !== 0 && st.tiles[ny] && st.tiles[ny][nx] !== TILE.WALL) {
          this.addLog("壁の角は斜めにすり抜けられません（角抜け不可ルール）", "xray");
        }
        this.emitUpdate();
        return;
      }

      st.player.x = nx;
      st.player.y = ny;

      // Auto-pickup item on tile
      const itemIdx = st.items.findIndex((it) => it.x === nx && it.y === ny);
      if (itemIdx >= 0) {
        const picked = st.items[itemIdx];
        if (st.player.inventory.length < 8) {
          st.items.splice(itemIdx, 1);
          st.player.inventory.push(picked);
          this.addLog(`${this.getItemDisplayName(picked)} を拾った！`, "good");
        } else {
          this.addLog("持ち物がいっぱいで拾えなかった。", "system");
        }
      }

      // Check Trap on stepped tile
      this.triggerTrapAt(nx, ny);

      // Check Stairs
      if (nx === st.stairs.x && ny === st.stairs.y) {
        this.handleReachStairs();
        return;
      }

      // Stage 1 pedagogical hint
      if (st.stageDef.id === "turn") {
        const near = st.enemies.find((e) => Math.max(Math.abs(e.x - nx), Math.abs(e.y - ny)) === 2);
        if (near) {
          this.addLog("【ヒント】敵まで距離2マス！ここで「足踏み（Space/Z）」すると先制攻撃できるぞ！", "xray");
        }
      }

      this.endPlayerTurn(`移動 (${nx}, ${ny})`);
    }

    playerWait() {
      const st = this.state;
      if (!st || st.status !== "playing") return;
      if (st.player.sleepTurns > 0) {
        st.player.sleepTurns--;
        this.addLog("ぐっすり眠っている…", "damage");
        this.endPlayerTurn("睡眠待機");
        return;
      }
      this.addLog("その場で足踏みして1ターン待った。", "xray");
      this.endPlayerTurn("足踏み（1ターン待機）");
    }

    playerSwingAttack() {
      const st = this.state;
      if (!st || st.status !== "playing") return;
      const nx = st.player.x + st.player.dx;
      const ny = st.player.y + st.player.dy;
      const target = st.enemies.find((e) => e.x === nx && e.y === ny);
      if (target && this.canStep(st.player.x, st.player.y, st.player.dx, st.player.dy)) {
        this.performPlayerAttack(target);
        this.endPlayerTurn(`正面攻撃 → ${target.name}`);
      } else {
        // Also reveals hidden traps right in front (classic Shiren technique: 素振り罠チェック!)
        const trap = st.traps.find((t) => t.x === nx && t.y === ny && !t.revealed);
        if (trap) {
          trap.revealed = true;
          this.addLog("素振り（罠チェック）で隠れた罠を発見した！", "good");
        } else {
          this.addLog("正面へ素振りした（罠チェックにも有効！）", "normal");
        }
        this.endPlayerTurn("素振り（罠チェック）");
      }
    }

    performPlayerAttack(enemy) {
      const st = this.state;
      const p = st.player;
      const raw = p.str * 1.45 + p.level * 1.6;
      const variance = 0.88 + st.rng() * 0.24;
      const dmg = Math.max(1, Math.round(raw * variance));
      enemy.hp -= dmg;
      enemy.paralyzed = false;
      enemy.sleepTurns = 0;
      this.addLog(`${enemy.name} に ${dmg} のダメージ！`, "good");

      if (enemy.hp <= 0) {
        st.enemies = st.enemies.filter((e) => e !== enemy);
        p.exp += enemy.exp;
        this.addLog(`${enemy.name} を倒した！（経験値 +${enemy.exp}）`, "good");
        if (p.exp >= p.nextExp) {
          p.level += 1;
          p.exp -= p.nextExp;
          p.nextExp = Math.round(p.nextExp * 1.55);
          p.maxHp += 6;
          p.hp = Math.min(p.maxHp, p.hp + 8);
          p.str += 2;
          this.addLog(`レベルアップ！ Lv.${p.level} になった！（最大HP+6, ちから+2）`, "system");
        }
      }
    }

    useInventoryItem(uid) {
      const st = this.state;
      if (!st || st.status !== "playing") return;
      const idx = st.player.inventory.findIndex((i) => i.uid === uid);
      if (idx < 0) return;
      const item = st.player.inventory[idx];
      st.player.inventory.splice(idx, 1);

      const entry = st.idTable[item.effectId];
      const wasUnknown = entry && !entry.identified;
      if (wasUnknown) {
        entry.identified = true;
        st.identifiedCount += 1;
      }

      const p = st.player;
      let actionDesc = `${item.realName}を使用`;

      switch (item.effectId) {
        case "heal": {
          if (p.hp >= p.maxHp) {
            p.maxHp += 2;
            p.hp = p.maxHp;
            this.addLog(`${item.realName}を飲んだ！ 最大HPが2増えた！`, "good");
          } else {
            p.hp = Math.min(p.maxHp, p.hp + 22);
            this.addLog(`${item.realName}を飲んだ！ HPが22回復した！`, "good");
          }
          break;
        }
        case "power_heal": {
          if (p.hp >= p.maxHp) {
            p.maxHp += 4;
            p.hp = p.maxHp;
            this.addLog(`${item.realName}を飲んだ！ 最大HPが4増えた！`, "good");
          } else {
            p.hp = Math.min(p.maxHp, p.hp + 45);
            this.addLog(`${item.realName}を飲んだ！ HPが大きく回復した！`, "good");
          }
          break;
        }
        case "poison": {
          p.hp = Math.max(1, p.hp - 6);
          p.str = Math.max(4, p.str - 1);
          this.addLog(`うわっ！ ${item.realName}だった！ 6ダメージ＆ちから-1！`, "damage");
          break;
        }
        case "warp": {
          const room = st.rooms[Math.floor(st.rng() * st.rooms.length)];
          if (room) {
            for (let t = 0; t < 20; t++) {
              const rx = randInt(st.rng, room.x, room.x + room.w - 1);
              const ry = randInt(st.rng, room.y, room.y + room.h - 1);
              if (!st.enemies.some((e) => e.x === rx && e.y === ry)) {
                p.x = rx;
                p.y = ry;
                break;
              }
            }
          }
          this.addLog(`${item.realName}の効果で別の場所へワープした！`, "system");
          break;
        }
        case "light": {
          st.lightRevealed = true;
          st.traps.forEach((t) => (t.revealed = true));
          this.addLog(`${item.realName}を読んだ！ フロア全体と罠が明るく照らされた！`, "good");
          break;
        }
        case "confuse_scroll": {
          const pRoom = st.roomMap[p.y][p.x];
          let hit = 0;
          st.enemies.forEach((e) => {
            if ((pRoom >= 0 && st.roomMap[e.y][e.x] === pRoom) || Math.hypot(e.x - p.x, e.y - p.y) <= 3) {
              e.sleepTurns = 3;
              hit++;
            }
          });
          this.addLog(`${item.realName}を読んだ！ ${hit}体の敵が眠りについた！`, "good");
          break;
        }
        case "food": {
          p.hunger = Math.min(p.maxHunger, p.hunger + 50);
          this.addLog(`${item.realName}を食べた！ 満腹度が ${p.hunger}% になった！`, "good");
          break;
        }
        case "paralyze_staff": {
          const hitEnemy = this.traceLineEnemy(p.x, p.y, p.dx, p.dy);
          if (hitEnemy) {
            hitEnemy.paralyzed = true;
            this.addLog(`魔法弾が ${hitEnemy.name} に命中！ かなしばり状態になった！`, "good");
          } else {
            this.addLog(`${item.realName}を振ったが、正面に敵がいなかった。`, "normal");
          }
          break;
        }
        case "knock_staff": {
          const hitEnemy = this.traceLineEnemy(p.x, p.y, p.dx, p.dy);
          if (hitEnemy) {
            for (let step = 0; step < 5; step++) {
              const nx = hitEnemy.x + p.dx;
              const ny = hitEnemy.y + p.dy;
              if (
                nx > 0 && nx < st.width - 1 && ny > 0 && ny < st.height - 1 &&
                st.tiles[ny][nx] !== TILE.WALL &&
                !st.enemies.some((o) => o !== hitEnemy && o.x === nx && o.y === ny)
              ) {
                hitEnemy.x = nx;
                hitEnemy.y = ny;
              } else {
                break;
              }
            }
            hitEnemy.hp -= 10;
            this.addLog(`${hitEnemy.name} を吹き飛ばし10ダメージ！`, "good");
            if (hitEnemy.hp <= 0) {
              st.enemies = st.enemies.filter((e) => e !== hitEnemy);
              this.addLog(`${hitEnemy.name} を倒した！`, "good");
            }
          } else {
            this.addLog(`${item.realName}を振ったが、正面に敵がいなかった。`, "normal");
          }
          break;
        }
        case "arrow": {
          const hitEnemy = this.traceLineEnemy(p.x, p.y, p.dx, p.dy);
          if (hitEnemy) {
            hitEnemy.hp -= 14;
            this.addLog(`鉄の矢が ${hitEnemy.name} に命中し 14 ダメージ！`, "good");
            if (hitEnemy.hp <= 0) {
              st.enemies = st.enemies.filter((e) => e !== hitEnemy);
              this.addLog(`${hitEnemy.name} を遠距離から撃破！`, "good");
            }
          } else {
            this.addLog("鉄の矢は壁に突き刺さった。", "normal");
          }
          break;
        }
      }

      if (wasUnknown) {
        this.addLog(`【識別完了】「${entry.fakeName}」の正体は『${item.realName}』だった！`, "xray");
      }

      this.endPlayerTurn(actionDesc);
    }

    traceLineEnemy(sx, sy, dx, dy) {
      const st = this.state;
      let cx = sx;
      let cy = sy;
      for (let i = 0; i < 12; i++) {
        cx += dx;
        cy += dy;
        if (cx < 0 || cx >= st.width || cy < 0 || cy >= st.height) return null;
        if (st.tiles[cy][cx] === TILE.WALL) return null;
        const found = st.enemies.find((e) => e.x === cx && e.y === cy);
        if (found) return found;
      }
      return null;
    }

    triggerTrapAt(x, y) {
      const st = this.state;
      const trap = st.traps.find((t) => t.x === x && t.y === y);
      if (!trap) return;
      trap.revealed = true;
      if (trap.kind === "mine") {
        const dmg = Math.max(1, Math.floor(st.player.hp / 2));
        st.player.hp = Math.max(1, st.player.hp - dmg);
        this.addLog(`罠発動！【大型地雷】HPが半分になった（-${dmg}）！`, "damage");
      } else if (trap.kind === "sleep") {
        st.player.sleepTurns = 2;
        this.addLog("罠発動！【睡眠ガス】2ターン動けなくなった！", "damage");
      } else if (trap.kind === "warp") {
        const room = st.rooms[Math.floor(st.rng() * st.rooms.length)];
        if (room) {
          st.player.x = room.cx;
          st.player.y = room.cy;
          this.addLog("罠発動！【バネ】別の部屋へ飛ばされた！", "system");
        }
      }
    }

    handleReachStairs() {
      const st = this.state;
      if (st.stageDef.id === "identify" && st.identifiedCount < 2) {
        this.addLog("まだ識別が足りません！未識別アイテムを2種類以上使ってから階段を降りよう。", "system");
        this.recomputeFov();
        this.emitUpdate();
        return;
      }

      if (st.floor < st.maxFloors) {
        st.floor += 1;
        this.addLog(`B${st.floor}F へ降りた！ 新しい迷宮がBSP生成されました。`, "system");
        this.setupFloor(null);
        this.emitUpdate();
        return;
      }

      st.status = "cleared";
      st.statusMessage = `「${st.stageDef.title}」を ${st.turn + 1} ターンでクリアしました！`;
      this.saveCleared(st.stageDef.id);
      this.addLog(`🎉 クリア！ ${st.statusMessage}`, "good");
      this.recomputeFov();
      this.emitUpdate();
    }

    endPlayerTurn(playerActionSummary) {
      const st = this.state;
      st.turn += 1;
      st.floorTurn += 1;
      const pipe = [`1. プレイヤー: ${playerActionSummary}`];

      // 2. Enemies take turns (speed 2 enemies act twice!)
      let enemyActions = 0;
      for (const e of st.enemies.slice()) {
        if (st.status !== "playing") break;
        if (e.paralyzed) continue;
        if (e.sleepTurns > 0) {
          e.sleepTurns--;
          continue;
        }
        const actions = e.speed || 1;
        for (let a = 0; a < actions; a++) {
          if (st.status !== "playing") break;
          const sees = this.canEnemySeePlayer(e);
          if (sees) {
            e.alerted = true;
            e.lastSeenTarget = { x: st.player.x, y: st.player.y };
          }
          const step = this.predictEnemyStep(e);
          if (!step) continue;

          if (step.action === "attack") {
            const reduced = Math.max(1, Math.round(e.atk * Math.pow(0.93, st.player.def) * (0.9 + st.rng() * 0.2)));
            st.player.hp -= reduced;
            enemyActions++;
            this.addLog(`${e.name} の攻撃！ ${reduced} のダメージを受けた！`, "damage");
            if (st.player.hp <= 0) {
              st.player.hp = 0;
              st.status = "dead";
              st.statusMessage = `${e.name} に倒れてしまった… ローグライクは「倒れた原因」から学んで強くなるゲームです！`;
              this.addLog("力尽きてしまった… リセットして再挑戦しよう！", "damage");
              break;
            }
          } else if (step.action === "move") {
            e.x = step.x;
            e.y = step.y;
            enemyActions++;
            if (e.lastSeenTarget && e.x === e.lastSeenTarget.x && e.y === e.lastSeenTarget.y && !sees) {
              e.lastSeenTarget = null;
            }
          }
        }
      }
      pipe.push(`2. 敵AI行動: ${enemyActions}回実行`);

      // 3. Hunger & HP Natural Regen
      if (st.status === "playing") {
        const hungerInterval = st.stageDef.id === "hunger" ? 3 : 8;
        if (st.turn % hungerInterval === 0) {
          st.player.hunger = Math.max(0, st.player.hunger - 1);
        }
        if (st.player.hunger > 0) {
          if (st.turn % 2 === 0 && st.player.hp < st.player.maxHp) {
            st.player.hp += 1;
          }
          pipe.push(`3. 満腹度 ${st.player.hunger}% / HP自然回復有効`);
        } else {
          st.player.hp -= 1;
          this.addLog("お腹が減って倒れそうだ！ 飢餓ダメージ -1！", "damage");
          pipe.push("3. 満腹度 0% → 毎ターン飢餓ダメージ！");
          if (st.player.hp <= 0) {
            st.player.hp = 0;
            st.status = "dead";
            st.statusMessage = "空腹で力尽きてしまった！ おにぎり確保と最短ルート選択が重要です。";
          }
        }
      }

      // 4. Wind (Turn Limit) check
      if (st.status === "playing" && st.stageDef.windLimit > 0) {
        const rem = st.stageDef.windLimit - st.floorTurn;
        if (rem === 20) this.addLog("どこからか風が吹いてきた…（残り20ターン）", "system");
        if (rem === 10) this.addLog("風が強く吹いてきた！ 急いで階段へ！（残り10ターン）", "damage");
        if (rem <= 0) {
          st.status = "dead";
          st.statusMessage = "突風に吹き飛ばされてしまった！（ターン制限到達）";
          this.addLog("突風が吹き荒れ、迷宮から弾き出されてしまった！", "damage");
        }
      }

      st.pipelineLog = pipe;
      this.recomputeFov();
      this.emitUpdate();
    }

    toggleXray(key) {
      if (!this.state) return;
      this.state.xray[key] = !this.state.xray[key];
      this.emitUpdate();
    }

    togglePeekIdTable() {
      if (!this.state) return;
      this.state.peekIdTable = !this.state.peekIdTable;
      this.emitUpdate();
    }

    emitUpdate() {
      if (this.callbacks.onUpdate) this.callbacks.onUpdate(this.state);
    }
  }

  // --------------------------------------------------------------------------
  // 6. Crisp Vector / Pixel-Art Dungeon Canvas Renderer
  // --------------------------------------------------------------------------
  function drawStairsTile(ctx, px, py, size) {
    ctx.fillStyle = "#2b3230";
    ctx.fillRect(px + 2, py + 2, size - 4, size - 4);
    ctx.strokeStyle = "#e4b168";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(px + 3, py + 3, size - 6, size - 6);
    const steps = 4;
    for (let i = 0; i < steps; i++) {
      const sy = py + 5 + i * ((size - 10) / steps);
      const sx = px + 5 + i * 2.5;
      const sw = size - 10 - i * 2.5;
      ctx.fillStyle = i % 2 === 0 ? "#f0d9a8" : "#c7aa74";
      ctx.fillRect(sx, sy, Math.max(4, sw), (size - 12) / steps);
    }
  }

  function drawPlayerSprite(ctx, px, py, size, dir) {
    const cx = px + size / 2;
    const cy = py + size / 2;
    const r = size * 0.34;
    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.85, r * 0.85, r * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    // Cloak body
    ctx.fillStyle = "#2b7a5b";
    ctx.beginPath();
    ctx.arc(cx, cy + 2, r * 0.78, 0, Math.PI * 2);
    ctx.fill();
    // Iconic traveler hat (三度笠風)
    ctx.fillStyle = "#e8c06f";
    ctx.beginPath();
    ctx.ellipse(cx, cy - r * 0.25, r * 1.05, r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#7a5219";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Facing chevron
    if (dir && (dir.dx !== 0 || dir.dy !== 0)) {
      const fx = cx + dir.dx * (size * 0.42);
      const fy = cy + dir.dy * (size * 0.42);
      ctx.fillStyle = "#ffe596";
      ctx.beginPath();
      ctx.arc(fx, fy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawEnemySprite(ctx, e, px, py, size) {
    const cx = px + size / 2;
    const cy = py + size / 2;
    const r = size * 0.33;

    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.38)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.85, r * 0.8, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Body shape per monster type
    ctx.fillStyle = e.color;
    ctx.beginPath();
    if (e.type === "slime") {
      ctx.arc(cx, cy + 2, r * 0.82, Math.PI, 0);
      ctx.lineTo(cx + r * 0.82, cy + r * 0.75);
      ctx.lineTo(cx - r * 0.82, cy + r * 0.75);
      ctx.closePath();
    } else if (e.type === "wolf") {
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.9, cy + r * 0.65);
      ctx.lineTo(cx - r * 0.9, cy + r * 0.65);
      ctx.closePath();
    } else {
      ctx.roundRect(cx - r * 0.78, cy - r * 0.78, r * 1.56, r * 1.56, 5);
    }
    ctx.fill();
    ctx.strokeStyle = "#161c1a";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Eyes
    ctx.fillStyle = "#fffdf8";
    ctx.fillRect(cx - 4, cy - 2, 2.8, 2.8);
    ctx.fillRect(cx + 1.5, cy - 2, 2.8, 2.8);

    // HP bar
    const hpRatio = Math.max(0, e.hp / e.maxHp);
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(px + 4, py + 2, size - 8, 3.5);
    ctx.fillStyle = hpRatio > 0.45 ? "#57d18c" : "#f06449";
    ctx.fillRect(px + 4, py + 2, (size - 8) * hpRatio, 3.5);

    // Status badge (Paralyzed / Sleep / Speed x2)
    if (e.paralyzed) {
      ctx.fillStyle = "#ffd166";
      ctx.font = "bold 10px JetBrains Mono, monospace";
      ctx.fillText("金", px + size - 12, py + size - 3);
    } else if (e.sleepTurns > 0) {
      ctx.fillStyle = "#90d5ff";
      ctx.font = "bold 10px JetBrains Mono, monospace";
      ctx.fillText("Z", px + size - 10, py + size - 3);
    } else if (e.speed > 1) {
      ctx.fillStyle = "#ffb4a2";
      ctx.font = "bold 9px JetBrains Mono, monospace";
      ctx.fillText("2x", px + 3, py + size - 3);
    }
  }

  function drawItemSprite(ctx, item, px, py, size) {
    const cx = px + size / 2;
    const cy = py + size / 2;
    if (item.kind === "herb") {
      ctx.fillStyle = "#70d69c";
      ctx.beginPath();
      ctx.ellipse(cx, cy, 6, 4, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#1c4a32";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (item.kind === "scroll") {
      ctx.fillStyle = "#f2dfb5";
      ctx.fillRect(cx - 6, cy - 4, 12, 8);
      ctx.fillStyle = "#b5392a";
      ctx.fillRect(cx - 2, cy - 4, 4, 8);
    } else if (item.kind === "food") {
      // Onigiri!
      ctx.fillStyle = "#fffdf8";
      ctx.beginPath();
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx + 7, cy + 5);
      ctx.lineTo(cx - 7, cy + 5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#222725";
      ctx.fillRect(cx - 3, cy + 1, 6, 4);
    } else if (item.kind === "staff") {
      ctx.strokeStyle = "#d99b43";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 6);
      ctx.lineTo(cx + 6, cy - 6);
      ctx.stroke();
      ctx.fillStyle = "#76d7ea";
      ctx.beginPath();
      ctx.arc(cx + 6, cy - 6, 3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Arrow
      ctx.strokeStyle = "#c8d6e5";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 4);
      ctx.lineTo(cx + 6, cy - 4);
      ctx.stroke();
    }
  }

  function renderDungeonCanvas(canvas, state) {
    if (!canvas || !state) return;
    const ctx = canvas.getContext("2d");
    const cell = state.width > 20 ? 28 : 34;
    canvas.width = state.width * cell;
    canvas.height = state.height * cell;

    ctx.fillStyle = "#0c1110";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const revealAll = state.xray.revealAll || state.lightRevealed;

    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const isVis = revealAll || state.visible[y][x];
        const isExp = revealAll || state.explored[y][x];
        const px = x * cell;
        const py = y * cell;

        if (!isExp) {
          ctx.fillStyle = "#0b0f0e";
          ctx.fillRect(px, py, cell, cell);
          continue;
        }

        const t = state.tiles[y][x];
        if (t === TILE.WALL) {
          ctx.fillStyle = isVis ? "#27312d" : "#18201d";
          ctx.fillRect(px, py, cell, cell);
          // Stone brick bevel
          ctx.fillStyle = isVis ? "#323f3a" : "#1f2926";
          ctx.fillRect(px + 2, py + 2, cell - 4, cell * 0.42);
          ctx.strokeStyle = "rgba(0,0,0,0.28)";
          ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
        } else if (t === TILE.ROOM) {
          const alt = (x + y) % 2 === 0;
          ctx.fillStyle = isVis ? (alt ? "#59635a" : "#515b52") : "#2a312c";
          ctx.fillRect(px, py, cell, cell);
          ctx.strokeStyle = "rgba(0,0,0,0.12)";
          ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
        } else {
          ctx.fillStyle = isVis ? "#3f4944" : "#222926";
          ctx.fillRect(px, py, cell, cell);
        }
      }
    }

    // X-Ray: Room boundaries & IDs
    if (state.xray.showRooms) {
      state.rooms.forEach((r) => {
        ctx.strokeStyle = "rgba(116, 192, 252, 0.72)";
        ctx.lineWidth = 2;
        ctx.strokeRect(r.x * cell + 1, r.y * cell + 1, r.w * cell - 2, r.h * cell - 2);
        ctx.fillStyle = "rgba(116, 192, 252, 0.9)";
        ctx.font = "bold 11px JetBrains Mono, monospace";
        ctx.fillText(`R${r.id + 1}`, r.x * cell + 4, r.y * cell + 13);
      });
    }

    // Stairs
    if (revealAll || state.explored[state.stairs.y][state.stairs.x]) {
      drawStairsTile(ctx, state.stairs.x * cell, state.stairs.y * cell, cell);
    }

    // Traps
    state.traps.forEach((tr) => {
      const canSee = tr.revealed || state.xray.showTraps;
      if (!canSee) return;
      if (!revealAll && !state.explored[tr.y][tr.x] && !state.xray.showTraps) return;
      const px = tr.x * cell;
      const py = tr.y * cell;
      ctx.strokeStyle = tr.revealed ? "#f06449" : "rgba(240, 180, 73, 0.85)";
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 5, py + 5, cell - 10, cell - 10);
      ctx.fillStyle = tr.revealed ? "#f06449" : "#f0b449";
      ctx.font = "bold 11px JetBrains Mono, monospace";
      ctx.fillText(tr.kind === "mine" ? "爆" : tr.kind === "sleep" ? "眠" : "跳", px + cell / 2 - 5, py + cell / 2 + 4);
    });

    // Items
    state.items.forEach((it) => {
      if (!revealAll && !state.visible[it.y][it.x]) return;
      drawItemSprite(ctx, it, it.x * cell, it.y * cell, cell);
    });

    // X-Ray: Corner Cut Hints around player
    if (state.xray.showCornerHints) {
      const p = state.player;
      [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(([dx, dy]) => {
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (nx < 0 || nx >= state.width || ny < 0 || ny >= state.height) return;
        if (state.tiles[ny][nx] === TILE.WALL) return;
        const ok =
          state.tiles[p.y][p.x + dx] !== TILE.WALL &&
          state.tiles[p.y + dy][p.x] !== TILE.WALL;
        const cx = nx * cell + cell / 2;
        const cy = ny * cell + cell / 2;
        ctx.strokeStyle = ok ? "#57d18c" : "#f06449";
        ctx.lineWidth = 2.2;
        if (ok) {
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.28, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const s = cell * 0.22;
          ctx.beginPath();
          ctx.moveTo(cx - s, cy - s);
          ctx.lineTo(cx + s, cy + s);
          ctx.moveTo(cx + s, cy - s);
          ctx.lineTo(cx - s, cy + s);
          ctx.stroke();
        }
      });
    }

    // Enemies + X-Ray AI Prediction Arrows
    state.enemies.forEach((e) => {
      if (!revealAll && !state.visible[e.y][e.x]) return;
      if (state.xray.showAiPaths && e.plannedStep) {
        const sx = e.x * cell + cell / 2;
        const sy = e.y * cell + cell / 2;
        const tx = e.plannedStep.x * cell + cell / 2;
        const ty = e.plannedStep.y * cell + cell / 2;
        ctx.strokeStyle = e.plannedStep.action === "attack" ? "#ff6b6b" : "#ffd166";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = e.plannedStep.action === "attack" ? "#ff6b6b" : "#ffd166";
        ctx.beginPath();
        ctx.arc(tx, ty, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      drawEnemySprite(ctx, e, e.x * cell, e.y * cell, cell);
    });

    // Player
    drawPlayerSprite(ctx, state.player.x * cell, state.player.y * cell, cell, {
      dx: state.player.dx,
      dy: state.player.dy
    });

    // Warm torch radial glow around player
    const gx = state.player.x * cell + cell / 2;
    const gy = state.player.y * cell + cell / 2;
    const grad = ctx.createRadialGradient(gx, gy, cell * 0.2, gx, gy, cell * 3.2);
    grad.addColorStop(0, "rgba(255, 214, 130, 0.16)");
    grad.addColorStop(1, "rgba(255, 214, 130, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Return cell size for click-to-move coordinate mapping
    canvas.dataset.cellSize = String(cell);
  }

  global.MD_ENGINE = {
    TILE,
    DOJO_STAGES,
    ITEM_POOL,
    ENEMY_TYPES,
    generateBspDungeon,
    renderBspVisualizer,
    MysteryDungeonGame,
    renderDungeonCanvas,
    drawPlayerSprite,
    drawEnemySprite
  };
})(window);
