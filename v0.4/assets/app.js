/* ==========================================================================
   AI 实战 7 天 — interactions · v0.2
   - 免登录：进度 / 自查 / 笔记 / 提示词输入全部存在 localStorage
   - 首页：7 天进度卡、60 秒试吃复制、分享卡（canvas 生成 PNG）
   - 任务页：可编辑提示词 + 一键复制、追问复制、自查门禁、笔记、盖章
   - 分享：所有页面都能打开进度卡弹窗；手机可长按图片保存
   ========================================================================== */
(() => {
  "use strict";

  const KEY = "ai7days:v1";
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad2 = (n) => String(n).padStart(2, "0");

  /* ---------------- page data ---------------- */
  let page = { day: 0, total: 7, shortLabels: [], titles: [], teasers: [], feedbackUrl: "", siteUrl: "" };
  try {
    page = Object.assign(page, JSON.parse($("#page-data").textContent));
  } catch (err) {
    /* keep defaults */
  }
  const TOTAL = page.total || 7;
  const TASKS = Array.from({ length: TOTAL }, (_, i) => ({
    id: i + 1,
    title: (page.titles || [])[i] || `第 ${i + 1} 天`,
    short: (page.shortLabels || [])[i] || "",
    checks: [0, 1, 2, 3],
  }));
  let promptData = {};
  const promptScript = $("#prompt-data");
  if (promptScript) {
    try {
      promptData = JSON.parse(promptScript.textContent);
    } catch (err) {
      promptData = {};
    }
  }

  /* ---------------- state ---------------- */
  const freshState = () => ({
    v: 1,
    startedAt: null,
    completed: {},
    checks: {},
    notes: {},
    prompts: {},
    challenge: { scene: "", text: "", level: "", completedAt: null },
    lite: { done: {}, notes: {} },
  });

  let storageOk = true;
  let state = freshState();

  function normalize(raw) {
    const base = freshState();
    if (!raw || typeof raw !== "object") return base;
    base.startedAt = raw.startedAt || null;
    if (raw.completed && typeof raw.completed === "object") base.completed = raw.completed;
    if (raw.checks && typeof raw.checks === "object") base.checks = raw.checks;
    if (raw.notes && typeof raw.notes === "object") base.notes = raw.notes;
    if (raw.prompts && typeof raw.prompts === "object") base.prompts = raw.prompts;
    if (raw.challenge && typeof raw.challenge === "object") {
      base.challenge = Object.assign({ scene: "", text: "", level: "", completedAt: null }, raw.challenge);
    }
    if (raw.lite && typeof raw.lite === "object") {
      base.lite = {
        done: raw.lite.done && typeof raw.lite.done === "object" ? raw.lite.done : {},
        notes: raw.lite.notes && typeof raw.lite.notes === "object" ? raw.lite.notes : {},
      };
    }
    return base;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return freshState();
      return normalize(JSON.parse(raw));
    } catch (err) {
      return freshState();
    }
  }

  function persist() {
    if (!storageOk) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (err) {
      storageOk = false;
    }
  }

  function touchStart() {
    if (!state.startedAt) state.startedAt = new Date().toISOString();
  }

  function completedDays() {
    return Array.from({ length: TOTAL }, (_, i) => i + 1).filter((d) => Boolean(state.completed[d]));
  }

  function nextIncomplete() {
    return Array.from({ length: TOTAL }, (_, i) => i + 1).find((d) => !state.completed[d]);
  }

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  function toast(message) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("is-show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove("is-show"), 2400);
  }

  /* ---------------- clipboard ---------------- */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      /* fall through to legacy path */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.style.top = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (err) {
      return false;
    }
  }

  function flashButton(btn, ok, okLabel, failLabel) {
    if (!btn) return;
    const original = btn.dataset.originalLabel || btn.textContent;
    btn.dataset.originalLabel = original;
    if (ok) {
      btn.textContent = okLabel || "已复制 ✓";
      btn.classList.add("is-copied");
    } else {
      btn.textContent = failLabel || "复制失败，请手动选中";
    }
    window.clearTimeout(btn._flashTimer);
    btn._flashTimer = window.setTimeout(() => {
      btn.textContent = original;
      btn.classList.remove("is-copied");
    }, 1700);
  }

  /* If both the async clipboard API and the legacy fallback are blocked
     (some in-app browsers), show the text pre-selected so it can be copied by hand. */
  function showCopyFallback(text) {
    const old = $("#copyFallback");
    if (old) old.remove();
    const wrap = document.createElement("div");
    wrap.className = "copy-fallback";
    wrap.id = "copyFallback";
    wrap.innerHTML = [
      '<div class="copy-fallback-backdrop" data-close-copy></div>',
      '<div class="copy-fallback-dialog" role="dialog" aria-modal="true" aria-labelledby="copyFallbackTitle">',
      '  <h2 id="copyFallbackTitle">自动复制没成功</h2>',
      "  <p>浏览器这次没让我们写入剪贴板。请长按下面的文字全选（电脑上按 Ctrl+C）复制：</p>",
      '  <textarea readonly rows="6" spellcheck="false" aria-label="要复制的文字"></textarea>',
      '  <div class="copy-fallback-actions"><button type="button" class="btn btn--primary" data-close-copy>我复制好了，关闭</button></div>',
      "</div>",
    ].join("\n");
    const ta = wrap.querySelector("textarea");
    ta.value = text;
    document.body.appendChild(wrap);
    document.body.classList.add("no-scroll");
    const close = () => {
      wrap.remove();
      const modal = $("#shareModal");
      if (!modal || modal.hidden) document.body.classList.remove("no-scroll");
    };
    wrap.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-close-copy]")) close();
    });
    document.addEventListener("keydown", function onKey(ev) {
      if (ev.key === "Escape") {
        document.removeEventListener("keydown", onKey);
        close();
      }
    });
    window.setTimeout(() => {
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
    }, 30);
  }

  /* ---------------- site link ---------------- */
  function siteLink() {
    if (page.siteUrl) return String(page.siteUrl).replace(/\/+$/, "");
    if (location.protocol === "http:" || location.protocol === "https:") {
      return location.origin + location.pathname.replace(/[^/]*$/, "");
    }
    return "";
  }

  /* ---------------- shared progress UI ---------------- */
  function updateProgressUI() {
    const done = completedDays();
    const n = done.length;
    const next = nextIncomplete();
    const onTask = document.body.dataset.page === "task";
    const curDay = Number(document.body.dataset.day || 0);
    $$("[data-progress-count]").forEach((el) => {
      el.textContent = String(n);
    });
    $$("[data-progress-link]").forEach((el) => {
      const label = $("[data-progress-label]", el);
      const wrap = $("[data-progress-count-wrap]", el);
      if (n === 0) {
        if (onTask && curDay === 1) {
          el.setAttribute("href", "#steps");
          el.setAttribute("aria-label", "第 1 天进行中，跳到步骤");
          if (label) label.textContent = "第 1 天 · 进行中";
        } else {
          el.setAttribute("href", "day-1.html");
          el.setAttribute("aria-label", "开始第 1 天");
          if (label) label.textContent = "开始第 1 天";
        }
        if (wrap) wrap.hidden = true;
      } else if (n >= TOTAL) {
        el.setAttribute("href", "index.html#share");
        el.setAttribute("aria-label", "7 天全部完成，查看我的进度卡");
        if (label) label.textContent = "看我的进度卡";
        if (wrap) wrap.hidden = false;
      } else {
        if (onTask && curDay === next) {
          el.setAttribute("href", "#steps");
          el.setAttribute("aria-label", `第 ${next} 天进行中，跳到步骤`);
          if (label) label.textContent = `第 ${next} 天 · 进行中`;
        } else {
          el.setAttribute("href", `day-${next}.html`);
          el.setAttribute("aria-label", `继续第 ${next} 天，已盖章 ${n} / ${TOTAL}`);
          if (label) label.textContent = `继续第 ${next} 天`;
        }
        if (wrap) wrap.hidden = false;
      }
      el.classList.toggle("is-complete", n >= TOTAL);
    });
  }

  /* ==========================================================================
     Copy targets (data-copy-target="#id")
     ========================================================================== */
  function initCopyTargets() {
    document.addEventListener("click", async (ev) => {
      const demoBtn = ev.target.closest("[data-copy-demo]");
      if (demoBtn) {
        let demo = null;
        try {
          demo = JSON.parse($("#demo-data").textContent);
        } catch (err) {
          demo = null;
        }
        if (!demo) return;
        const template = demo[demoBtn.dataset.copyDemo];
        if (!template) return;
        const text = template.replace("{material}", demo.material);
        const ok = await copyText(text);
        if (ok) {
          flashButton(demoBtn, true);
          toast("已复制（含材料）——去粘贴给你的 AI 试试");
        } else {
          flashButton(demoBtn, false, "", "复制失败");
          showCopyFallback(text);
        }
        return;
      }
      const btn = ev.target.closest("[data-copy-target]");
      if (!btn) return;
      const target = $(btn.dataset.copyTarget);
      if (!target) return;
      const text = (target.value !== undefined ? target.value : target.textContent || "").trim();
      if (!text) return;
      const ok = await copyText(text);
      if (ok) {
        flashButton(btn, true);
        toast("已复制，去粘贴给你的 AI 试试");
      } else {
        flashButton(btn, false, "", "复制失败");
        showCopyFallback(text);
      }
    });
  }

  /* ==========================================================================
     Details anchors: open a folded section when linked / hashed
     ========================================================================== */
  function initDetailsAnchors() {
    const openForHash = () => {
      const id = (location.hash || "").slice(1);
      if (!id) return;
      const el = document.getElementById(id);
      if (el && el.tagName === "DETAILS") el.open = true;
    };
    window.addEventListener("hashchange", openForHash);
    openForHash();
    document.addEventListener("click", (ev) => {
      const a = ev.target.closest('a[href^="#"]');
      if (!a) return;
      const id = a.getAttribute("href").slice(1);
      const el = id ? document.getElementById(id) : null;
      if (el && el.tagName === "DETAILS") el.open = true;
    });
  }

  /* ==========================================================================
     Share card (canvas) + modal
     ========================================================================== */
  const C = {
    paper: "#f4efe2",
    paper2: "#fffcf3",
    ink: "#14182b",
    inkSoft: "#4f5366",
    blue: "#2748f2",
    blueDeep: "#1b34c4",
    yellow: "#ffd84a",
    red: "#ef5430",
    redDeep: "#b9381b",
    green: "#0c8f62",
  };
  const F_DISPLAY = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
  const F_BODY = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
  const F_MONO = '"Cascadia Code", "Consolas", "Courier New", monospace';
  const F_HAND = '"KaiTi", "STKaiti", "Kaiti SC", serif';
  let lastFocus = null;

  function rr(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function fitFont(ctx, text, maxWidth, weight, startSize, family) {
    let size = startSize;
    for (;;) {
      ctx.font = `${weight} ${size}px ${family}`;
      if (ctx.measureText(text).width <= maxWidth || size <= 24) break;
      size -= 2;
    }
    return size;
  }

  function drawShareCard() {
    const canvas = $("#shareCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = 1080;
    const H = 1350;
    const doneList = completedDays();
    const n = doneList.length;
    const notesCount = Array.from({ length: TOTAL }, (_, i) => String(i + 1)).filter((d) => (state.notes[d] || "").trim()).length;
    const next = nextIncomplete();
    const titles = page.titles && page.titles.length ? page.titles : [];

    // paper + rule lines
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = C.paper;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(39, 72, 242, 0.07)";
    ctx.lineWidth = 2;
    for (let y = 36; y < H; y += 54) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(239, 84, 48, 0.24)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(80, 0);
    ctx.lineTo(80, H);
    ctx.stroke();

    // halftone sun
    ctx.save();
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = C.yellow;
    ctx.beginPath();
    ctx.arc(948, 138, 148, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = C.ink;
    for (let gy = 0; gy < 330; gy += 11) {
      for (let gx = 0; gx < 330; gx += 11) {
        const dx = 800 + gx - 948;
        const dy = 0 + gy - 138;
        if (dx * dx + dy * dy < 142 * 142) {
          ctx.beginPath();
          ctx.arc(800 + gx, gy, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // brand stamp
    ctx.save();
    ctx.translate(122, 84);
    ctx.rotate((-5 * Math.PI) / 180);
    ctx.fillStyle = C.ink;
    rr(ctx, 5, 5, 76, 76, 16);
    ctx.fill();
    ctx.fillStyle = C.ink;
    rr(ctx, 0, 0, 76, 76, 16);
    ctx.fill();
    ctx.fillStyle = C.red;
    rr(ctx, 0, 0, 76, 76, 16);
    ctx.fill();
    ctx.fillStyle = "#fff9ee";
    ctx.font = `900 50px ${F_DISPLAY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("7", 38, 42);
    ctx.restore();

    // brand text
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.ink;
    ctx.font = `900 46px ${F_DISPLAY}`;
    ctx.fillText("AI 实战 7 天", 226, 124);
    ctx.fillStyle = C.inkSoft;
    ctx.font = `700 21px ${F_MONO}`;
    ctx.fillText("7 张任务卡 · 7 件真事", 228, 164);

    // top-right: date + free
    const now = new Date();
    const dateStr = `${now.getFullYear()}.${pad2(now.getMonth() + 1)}.${pad2(now.getDate())}`;
    ctx.textAlign = "right";
    ctx.fillStyle = C.inkSoft;
    ctx.font = `700 22px ${F_MONO}`;
    ctx.fillText(dateStr, 984, 112);
    ctx.fillStyle = C.inkSoft;
    ctx.font = `700 22px ${F_BODY}`;
    ctx.fillText("我的 7 天进度卡", 984, 154);
    ctx.textAlign = "left";

    // headline
    let line1 = "我的 AI 实战 7 天";
    let line2 = `已盖章 ${n} / 7 天`;
    let sub = "";
    if (n === 0) {
      line1 = "我开始了";
      line2 = "AI 实战 7 天";
      sub = "每天 15–30 分钟，用 AI 做完 7 件真事。";
    } else if (n >= TOTAL) {
      line1 = "我的 AI 实战 7 天";
      line2 = "7 / 7 天，全部完成";
      sub = notesCount >= TOTAL ? "7 件真事，全部做完。你已经有一套自己的问法了。" : "7 天都盖了章。把成果补上，才算真的做完。";
    } else {
      sub = `${notesCount > 0 ? "已完成 " + notesCount + " 件真事。" : "已盖章 " + n + " / 7 天。"}下一天：DAY ${pad2(next || n + 1)}。`;
    }
    ctx.fillStyle = C.inkSoft;
    ctx.font = `800 36px ${F_BODY}`;
    ctx.fillText(line1, 120, 244);

    fitFont(ctx, line2, 850, 900, 108, F_DISPLAY);
    const w2 = ctx.measureText(line2).width;
    ctx.fillStyle = C.yellow;
    rr(ctx, 106, 272, w2 + 32, 122, 6);
    ctx.fill();
    ctx.fillStyle = C.ink;
    ctx.fillText(line2, 122, 372);

    ctx.fillStyle = C.inkSoft;
    ctx.font = `600 29px ${F_BODY}`;
    ctx.fillText(sub, 120, 436);

    // the 7 things — checklist rows
    const startY = 482;
    const rowH = 70;
    for (let i = 0; i < TOTAL; i++) {
      const y = startY + i * rowH;
      const isDone = Boolean(state.completed[i + 1]);
      const cx = 146;
      const cy = y + 30;
      if (isDone) {
        ctx.fillStyle = C.blue;
        ctx.beginPath();
        ctx.arc(cx, cy, 23, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = C.ink;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, 23, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#fffdf6";
        ctx.font = `900 23px ${F_DISPLAY}`;
      } else {
        ctx.strokeStyle = "rgba(20, 24, 43, 0.55)";
        ctx.lineWidth = 3.5;
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.arc(cx, cy, 23, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = C.inkSoft;
        ctx.font = `900 23px ${F_DISPLAY}`;
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(pad2(i + 1), cx, cy + 1);

      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = `800 32px ${F_BODY}`;
      ctx.fillStyle = isDone ? C.ink : C.inkSoft;
      ctx.fillText(titles[i] || `第 ${i + 1} 天`, 190, y + 41);

      ctx.textAlign = "right";
      ctx.font = `800 25px ${F_BODY}`;
      ctx.fillStyle = isDone ? C.redDeep : C.inkSoft;
      ctx.fillText(isDone ? "已盖章 ✓" : "待完成", 966, y + 40);

      ctx.strokeStyle = "rgba(20, 24, 43, 0.14)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 7]);
      ctx.beginPath();
      ctx.moveTo(120, y + 65);
      ctx.lineTo(966, y + 65);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // quote
    ctx.textAlign = "left";
    ctx.fillStyle = C.redDeep;
    ctx.font = `400 40px ${F_HAND}`;
    ctx.fillText(n >= TOTAL ? "7 天，做完了。接下来，用起来。" : "先做完第 1 天，其余的交给时间。", 120, 1048);

    // bottom bar
    ctx.fillStyle = C.ink;
    ctx.fillRect(0, 1118, W, H - 1118);
    ctx.fillStyle = C.yellow;
    ctx.fillRect(0, 1118, W, 8);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.paper;
    ctx.font = `900 42px ${F_DISPLAY}`;
    ctx.fillText("AI 实战 7 天", 120, 1214);

    const url = siteLink().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    ctx.textAlign = "right";
    if (url) {
      fitFont(ctx, url, 590, 700, 30, F_MONO);
      ctx.fillStyle = C.yellow;
      ctx.fillText(url, 966, 1210);
    } else {
      ctx.fillStyle = C.yellow;
      ctx.font = `700 24px ${F_MONO}`;
      ctx.fillText("免费 · 免登录", 966, 1210);
    }
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(244, 239, 226, 0.7)";
    ctx.font = `600 25px ${F_BODY}`;
    ctx.fillText("7 张任务卡 · 每天 15–30 分钟 · 用你手机里已有的 AI 就行", 120, 1280);
  }

  function shareText() {
    const n = completedDays().length;
    let text;
    if (n === 0) {
      text = "我准备试试《AI 实战 7 天》：7 张任务卡，用 AI 做完 7 件真事。免费、免登录，一起来？";
    } else if (n >= TOTAL) {
      const allNotes = Array.from({ length: TOTAL }, (_, i) => String(i + 1)).every((d) => (state.notes[d] || "").trim());
      text = allNotes
        ? "我在《AI 实战 7 天》7 / 7 天全部完成：用 AI 做完了 7 件真事。免费、免登录，你也可以试试。"
        : "我在《AI 实战 7 天》7 / 7 天全部盖完章了：7 张任务卡都试了一遍。免费、免登录，你也可以试试。";
    } else {
      text = `我在《AI 实战 7 天》打卡 ${n} / 7 天：7 张任务卡，用 AI 做完 7 件真事。每天 15–30 分钟，免费、免登录，你也可以试。`;
    }
    const link = siteLink();
    if (link) text += `\n${link}`;
    return text;
  }

  function openShare() {
    const modal = $("#shareModal");
    if (!modal) return;
    lastFocus = document.activeElement;
    drawShareCard();
    const canvas = $("#shareCanvas");
    const img = $("#shareImage");
    const n = completedDays().length;
    if (img && canvas) {
      img.src = canvas.toDataURL("image/png");
      img.alt = n === 0 ? "我开始了 AI 实战 7 天" : `我在 AI 实战 7 天已盖章 ${n} / 7 天`;
    }
    modal.hidden = false;
    document.body.classList.add("no-scroll");
    const copyEl = $("[data-share-copy]", modal);
    if (copyEl) {
      if (n === 0) {
        copyEl.textContent = "你还没盖章。先完成第 1 天，再回来生成会更好看——现在也可以先保存这张「开始了」的卡。";
      } else if (n >= TOTAL) {
        copyEl.textContent = "7 天全部完成！存下这张图，或发给朋友看看这 7 件真事。";
      } else {
        copyEl.textContent = "存下这张图，或发给也在学 AI 的朋友——图里有 7 件真事的清单和你的进度。";
      }
    }
    const hint = $("[data-share-hint]", modal);
    if (hint) {
      const mobile = window.matchMedia && window.matchMedia("(max-width: 640px)").matches;
      hint.textContent = mobile
        ? "手机上：点「保存图片并复制文案」，或长按上方图片保存到相册；图里已经带了网址。"
        : "点「保存图片并复制文案」一步到位；手机上也可以长按图片保存到相册。";
    }
    const closeBtn = $(".share-close", modal);
    if (closeBtn) closeBtn.focus();
  }

  function closeShare() {
    const modal = $("#shareModal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("no-scroll");
    if (location.hash === "#share") {
      history.replaceState(null, "", location.pathname + location.search);
    }
    if (lastFocus && typeof lastFocus.focus === "function") {
      lastFocus.focus();
    }
  }

  function initShareModal() {
    const modal = $("#shareModal");
    if (!modal) return;
    $$("[data-open-share]").forEach((btn) => btn.addEventListener("click", openShare));
    modal.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-close-share]")) closeShare();
    });
    const dl = $("#downloadShare");
    if (dl) {
      dl.addEventListener("click", () => {
        const canvas = $("#shareCanvas");
        if (!canvas) return;
        const n = completedDays().length;
        if (canvas.toBlob) {
          canvas.toBlob((blob) => {
            if (!blob) {
              toast("生成图片失败，请长按图片保存");
              return;
            }
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `AI实战7天-进度卡-${n}of7.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 4000);
            copyText(shareText()).then((ok) => {
              toast(ok ? "图片已保存，分享文案（含网址）已复制" : "图片已保存；文案复制失败，可再点「只复制文案」");
            });
          }, "image/png");
        }
      });
    }
    const copyBtn = $("#copyShareText");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const ok = await copyText(shareText());
        if (ok) {
          flashButton(copyBtn, true, "文案已复制 ✓");
          toast("分享文案已复制（含网址）");
        } else {
          flashButton(copyBtn, false, "", "复制失败，请手动复制");
          showCopyFallback(shareText());
        }
      });
    }
    document.addEventListener("keydown", (ev) => {
      if (modal.hidden) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeShare();
        return;
      }
      if (ev.key === "Tab") {
        const focusables = $$(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
          modal
        ).filter((el) => !el.disabled && el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    });
  }

  /* ==========================================================================
     Home
     ========================================================================== */
  function renderHome() {
    updateProgressUI();
    const done = completedDays();

    $$("[data-slot]").forEach((slot) => {
      const d = Number(slot.dataset.slot);
      const isDone = done.includes(d);
      slot.classList.toggle("is-stamped", isDone);
      slot.setAttribute("aria-label", `第 ${d} 天：${isDone ? "已盖章" : "未完成"}`);
    });
    const card = $("#stamp-card");
    if (card) card.classList.toggle("has-progress", done.length > 0);

    $$("[data-day-row]").forEach((row) => {
      const d = Number(row.dataset.dayRow);
      const isDone = done.includes(d);
      row.classList.toggle("is-done", isDone);
      const status = $("[data-day-status]", row);
      if (status) status.textContent = isDone ? "已盖章 ✓" : "未开始";
    });

    const next = nextIncomplete();
    $$("[data-start-link]").forEach((link) => {
      const label = $("[data-start-label]", link);
      if (done.length >= TOTAL) {
        link.setAttribute("href", "#share");
        if (label) label.textContent = "7 天全部完成 · 生成进度卡";
      } else {
        link.setAttribute("href", `day-${next}.html`);
        if (label) label.textContent = done.length === 0 ? "从第 1 天开始" : `继续第 ${next} 天`;
      }
    });
    $$(".manifesto-cta [data-open-share]").forEach((btn) => {
      btn.hidden = done.length === 0;
    });
  }

  function initHome() {
    renderHome();

    document.addEventListener("click", (ev) => {
      const link = ev.target.closest("[data-start-link]");
      if (link && link.getAttribute("href") === "#share") {
        ev.preventDefault();
        openShare();
      }
    });

    $$("[data-reset-progress]").forEach((reset) => {
      reset.addEventListener("click", () => {
        if (!window.confirm("清空这台设备上的全部进度、自查和笔记？清空后无法恢复。")) return;
        state = freshState();
        persist();
        renderHome();
        toast("已清空本机进度");
      });
    });
  }

  /* ==========================================================================
     Task page
     ========================================================================== */
  function cardInputs(card) {
    const map = {};
    $$("[data-var]", card).forEach((input) => {
      map[input.dataset.var] = input;
    });
    return map;
  }

  function promptTextFor(card) {
    const id = card.dataset.promptId;
    const spec = promptData[id];
    if (!spec) return "";
    const inputs = cardInputs(card);
    return spec.template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      const input = inputs[key];
      const val = input ? input.value.trim() : "";
      if (val) return val;
      const v = spec.vars.find((x) => x.key === key);
      return (v && v.fallback) || "";
    });
  }

  function promptState(card) {
    const spec = promptData[card.dataset.promptId];
    if (!spec) return { missing: 0, untouched: 0, total: 0, blocked: [], warn: [] };
    const inputs = cardInputs(card);
    let missing = 0;
    let untouched = 0;
    const blocked = [];
    const warn = [];
    spec.vars.forEach((v) => {
      const input = inputs[v.key];
      const val = input ? input.value.trim() : "";
      if (!val) {
        missing += 1;
        if (v.blockEmpty) blocked.push(v.blockLabel || v.label);
        if (v.warnEmpty) warn.push(v.warnEmpty);
      }
      else if (val === String(v.value || "").trim()) untouched += 1;
    });
    return { missing, untouched, total: spec.vars.length, blocked, warn };
  }

  function updatePromptPreview(card) {
    const pre = $("[data-prompt-text]", card);
    if (pre) pre.textContent = promptTextFor(card);
  }

  function initPrompts() {
    $$("[data-prompt-card]").forEach((card) => {
      const id = card.dataset.promptId;
      const spec = promptData[id];
      if (!spec) return;
      const inputs = cardInputs(card);
      const saved = state.prompts[id] || {};
      spec.vars.forEach((v) => {
        const input = inputs[v.key];
        if (!input) return;
        if (Object.prototype.hasOwnProperty.call(saved, v.key)) {
          input.value = saved[v.key];
        } else if (v.value !== undefined && input.value === "") {
          input.value = v.value;
        }
        input.addEventListener("input", () => {
          touchStart();
          state.prompts[id] = state.prompts[id] || {};
          state.prompts[id][v.key] = input.value;
          persist();
          updatePromptPreview(card);
        });
      });
      updatePromptPreview(card);

      // whole-scenario presets
      const presets = spec.presets || [];
      $$("[data-preset]", card).forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = presets[Number(btn.dataset.preset)];
          if (!preset || !preset.values) return;
          const dirty = spec.vars.some((v) => {
            const input = inputs[v.key];
            const cur = input ? input.value.trim() : "";
            const def = String(v.value || "").trim();
            const inPreset = Object.values(preset.values).some((x) => String(x).trim() === cur);
            return cur && cur !== def && !inPreset;
          });
          if (dirty && !window.confirm("整段套用这个场景会替换你已经在几个框里改过的内容，继续吗？")) return;
          Object.keys(preset.values).forEach((key) => {
            const input = inputs[key];
            if (!input) return;
            input.value = preset.values[key];
            input.dispatchEvent(new Event("input", { bubbles: true }));
          });
          updatePromptPreview(card);
          toast("已整段套用示例场景，可以再改成你的情况");
        });
      });

      const btn = $("[data-copy-prompt]", card);
      if (btn) {
        btn.addEventListener("click", async () => {
          const text = promptTextFor(card);
          const st = promptState(card);
          if (st.blocked.length) {
            toast(`请先填「${st.blocked[0]}」再复制`);
            const firstKey = spec.vars.find((v) => v.blockEmpty && (!inputs[v.key] || !inputs[v.key].value.trim()));
            const firstInput = firstKey ? inputs[firstKey.key] : null;
            if (firstInput) {
              firstInput.scrollIntoView({ behavior: "smooth", block: "center" });
              if (firstInput.focus) window.setTimeout(() => firstInput.focus(), 200);
            }
            return;
          }
          const ok = await copyText(text);
          if (!ok) {
            flashButton(btn, false);
            showCopyFallback(text);
            toast("自动复制没成功，已打开手动复制");
            return;
          }
          flashButton(btn, true);
          touchStart();
          persist();
          if (st.warn.length > 0) {
            toast(`已复制。提醒：${st.warn[0]}`);
          } else if (st.missing > 0) {
            toast(`已复制；还有 ${st.missing} 个空没填，已用【提示】占位——填了效果会更好`);
          } else if (st.untouched === st.total && st.total > 0) {
            toast("提示词已复制——还是示例版，记得把方框里的内容改成你的情况");
          } else {
            toast("提示词已复制，去粘贴给你的 AI 吧");
          }
        });
      }
    });

    $$("[data-copy-followup]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const block = btn.closest(".followup");
        const textEl = block ? $(".followup-text", block) : null;
        if (!textEl) return;
        const text = textEl.textContent.trim();
        const ok = await copyText(text);
        flashButton(btn, ok, "已复制 ✓", "复制失败");
        if (ok) {
          toast("追问已复制");
        } else {
          showCopyFallback(text);
        }
      });
    });
  }

  function checkedIndices() {
    return $$("[data-check-index]")
      .filter((el) => el.checked)
      .map((el) => Number(el.dataset.checkIndex));
  }

  function updateCheckUI() {
    const day = String(page.day);
    const checks = Array.isArray(state.checks[day]) ? state.checks[day] : [];
    const total = $$("[data-check-index]").length;
    const count = $("[data-check-count]");
    if (count) {
      count.textContent = `${checks.length} / ${total}`;
      count.classList.toggle("is-all", checks.length === total && total > 0);
    }
    const hint = $("[data-check-hint]");
    if (hint) {
      hint.classList.toggle("is-all", checks.length === total && total > 0);
      if (checks.length === total && total > 0) {
        hint.textContent = "4 项都打勾了，可以往下写成果、盖章了。";
      } else {
        hint.textContent = "4 项都打勾，再往下盖章。每一项都要能指给自己看，不是「差不多」。";
      }
    }
    const note = $("[data-bar-note]");
    if (note && !state.completed[day]) {
      note.textContent = checks.length === total && total > 0 ? `自查 ${checks.length} / ${total} · 可以盖章` : `自查 ${checks.length} / ${total}`;
    }
    updateBarButton();
  }

  function initChecklist() {
    const day = String(page.day);
    const saved = Array.isArray(state.checks[day]) ? state.checks[day] : [];
    $$("[data-check-index]").forEach((input) => {
      const i = Number(input.dataset.checkIndex);
      input.checked = saved.includes(i);
      input.addEventListener("change", () => {
        touchStart();
        state.checks[day] = checkedIndices();
        persist();
        updateCheckUI();
      });
    });
    updateCheckUI();
  }

  function initNote() {
    const day = String(page.day);
    const note = $("[data-note]");
    const status = $("[data-note-status]");
    if (!note) return;
    note.value = typeof state.notes[day] === "string" ? state.notes[day] : "";
    let timer = null;
    note.addEventListener("input", () => {
      touchStart();
      state.notes[day] = note.value;
      persist();
      if (status) status.textContent = "已保存 ✓";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (status) status.textContent = "只保存在本机";
      }, 1600);
    });
  }

  let gateLastFocus = null;

  function openGate(unchecked) {
    const dialog = $("#gateDialog");
    if (!dialog) return;
    gateLastFocus = document.activeElement;
    $("[data-gate-count]", dialog).textContent = String(unchecked);
    const text = $("[data-gate-text]", dialog);
    if (text) {
      text.textContent = `还有 ${unchecked} 项自查没勾。建议先回去补完；如果确实有特殊情况，也可以仍然盖章。`;
    }
    dialog.hidden = false;
    document.body.classList.add("no-scroll");
    const cancel = $("[data-gate-cancel]", dialog);
    if (cancel) cancel.focus();
  }

  function closeGate(restoreFocus = true) {
    const dialog = $("#gateDialog");
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true;
    document.body.classList.remove("no-scroll");
    if (restoreFocus && gateLastFocus && typeof gateLastFocus.focus === "function") {
      gateLastFocus.focus();
    }
  }

  function updateBarButton() {
    const day = String(page.day);
    const done = Boolean(state.completed[day]);
    const btn = $("[data-bar-btn]");
    if (!btn) return;
    if (done) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    const total = $$("[data-check-index]").length;
    const checks = checkedIndices().length;
    if (checks === 0) btn.textContent = "先看步骤";
    else if (checks < total) btn.textContent = "去自查";
    else btn.textContent = "完成并盖章";
  }

  function renderTaskState() {
    updateProgressUI();
    const day = String(page.day);
    const done = Boolean(state.completed[day]);
    document.body.classList.toggle("is-day-done", done);
    const idle = $("[data-complete-idle]");
    const doneEl = $("[data-complete-done]");
    if (idle) idle.hidden = done;
    if (doneEl) doneEl.hidden = !done;
    $$("[data-task-status]").forEach((el) => {
      el.textContent = done ? `已盖章 · DAY ${pad2(page.day)}` : "尚未盖章";
    });
    $$("[data-complete-btn]").forEach((btn) => {
      btn.hidden = done;
    });
    $$("[data-next-link]").forEach((link) => {
      link.hidden = !done;
    });
    const note = $("[data-bar-note]");
    if (note) {
      if (done) {
        note.textContent = page.day === TOTAL ? "7 天全部完成 · 干得漂亮" : "已盖章 · 今天辛苦了";
      } else {
        const checks = checkedIndices().length;
        const total = $$("[data-check-index]").length;
        note.textContent = checks === total && total > 0 ? `自查 ${checks} / ${total} · 可以盖章` : `自查 ${checks} / ${total}`;
      }
    }
    updateBarButton();
  }

  function playStamp() {
    const overlay = $("#stampOverlay");
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!overlay || reduce) {
      renderTaskState();
      if (reduce) toast(`第 ${page.day} 天已盖章`);
      return;
    }
    overlay.classList.add("is-active");
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
    window.setTimeout(() => {
      overlay.classList.remove("is-active");
      overlay.setAttribute("aria-hidden", "true");
      document.body.classList.remove("no-scroll");
      renderTaskState();
      const doneEl = $("[data-complete-done]");
      const heading = doneEl ? $("h2", doneEl) : null;
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }, 1750);
  }

  function doComplete() {
    const day = String(page.day);
    if (state.completed[day]) {
      renderTaskState();
      return;
    }
    touchStart();
    state.completed[day] = new Date().toISOString();
    persist();
    playStamp();
  }

  function requestComplete() {
    const day = String(page.day);
    if (state.completed[day]) {
      renderTaskState();
      return;
    }
    const total = $$("[data-check-index]").length;
    const checks = checkedIndices().length;
    if (total > 0 && checks < total) {
      openGate(total - checks);
      return;
    }
    doComplete();
  }

  function initComplete() {
    $$("[data-complete-btn]").forEach((btn) => {
      btn.addEventListener("click", requestComplete);
    });
    const barBtn = $("[data-bar-btn]");
    if (barBtn) {
      barBtn.addEventListener("click", () => {
        const day = String(page.day);
        if (state.completed[day]) return;
        const total = $$("[data-check-index]").length;
        const checks = checkedIndices().length;
        if (checks === 0) {
          const steps = $("#steps");
          if (steps) steps.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        if (checks < total) {
          const card = $("#checklist");
          if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        doComplete();
      });
    }

    const dialog = $("#gateDialog");
    if (dialog) {
      dialog.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-gate-cancel]")) {
          closeGate(false);
          const card = $("#checklist");
          if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (ev.target.closest("[data-gate-proceed]")) {
          closeGate(false);
          doComplete();
        }
      });
      document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && !dialog.hidden) {
          ev.preventDefault();
          closeGate();
        }
      });
    }

    const undo = $("[data-undo-complete]");
    if (undo) {
      undo.addEventListener("click", () => {
        if (!window.confirm(`撤销第 ${page.day} 天的盖章？你的自查和笔记会保留。`)) return;
        delete state.completed[String(page.day)];
        persist();
        renderTaskState();
        const panel = $("#stamp");
        if (panel) panel.scrollIntoView({ block: "center" });
        toast("已撤销盖章");
      });
    }
    renderTaskState();
  }

  function initScrollSpy() {
    const links = $$(".task-toc a[href^='#']");
    if (!links.length) return;
    const map = new Map();
    links.forEach((a) => {
      const el = document.getElementById(a.getAttribute("href").slice(1));
      if (el) map.set(el, a);
    });
    let ticking = false;
    function update() {
      ticking = false;
      let current = null;
      map.forEach((a, el) => {
        const top = el.getBoundingClientRect().top;
        if (top <= 140) current = a;
      });
      links.forEach((a) => a.classList.toggle("is-active", a === current));
    }
    window.addEventListener("scroll", () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    }, { passive: true });
    update();
  }

  function initTask() {
    initPrompts();
    initChecklist();
    initNote();
    initComplete();
    initScrollSpy();
  }

  /* ==========================================================================
     Portfolio / Finish / Feedback
     ========================================================================== */
  function downloadText(filename, text, mime = "text/markdown;charset=utf-8") {
    try {
      const blob = new Blob([text], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast("已生成下载：" + filename);
    } catch (err) {
      toast("下载失败，请改用「复制全部成果」");
    }
  }

  function dateStamp(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function portfolioMarkdown() {
    const n = completedDays().length;
    const lines = ["# 《AI 实战 7 天》我的成果册", ""];
    lines.push(`- 已盖章：${n} / ${TOTAL} 天`);
    if (state.challenge && state.challenge.completedAt) {
      lines.push(`- 结业挑战：已记录 · 自评 ${state.challenge.level || "未自评"}`);
    }
    lines.push(`- 导出时间：${new Date().toLocaleString("zh-CN")}`);
    TASKS.forEach((t) => {
      const day = String(t.id);
      const done = Boolean(state.completed[day]);
      const checks = (state.checks[day] || []).length;
      const note = (state.notes[day] || "").trim();
      lines.push("", "---", "", `## DAY ${pad2(t.id)} · ${t.title}`, "");
      lines.push(`- 状态：${done ? "已盖章（" + dateStamp(state.completed[day]) + "）" : "未完成"} · 自查 ${checks} / ${t.checks.length}`);
      lines.push("", note || "（还没写下成果）");
    });
    const ch = state.challenge || {};
    if (ch.completedAt || (ch.text || "").trim()) {
      const labels = { A: "A · 把一份通知 / 条款变成「我该做什么」清单", B: "B · 做一个含「不做 / 延后」的对比表", C: "C · 给一个说法做质检并找到 1 个一手来源" };
      lines.push("", "---", "", "## 结业挑战（选做）", "");
      lines.push(`- 场景：${labels[ch.scene] || "未选"}`);
      lines.push(`- 自评：${ch.level || "未自评"}`);
      lines.push("", (ch.text || "").trim() || "（还没写）");
    }
    lines.push("", "---", "", "> 由 AI 实战 7 天生成 · 只保存在本机 · 分享前请检查是否含个人信息");
    return lines.join("\n");
  }

  function renderPortfolio() {
    const list = $("[data-pf-list]");
    if (!list) return;
    updateProgressUI();
    const n = completedDays().length;
    $$("[data-portfolio-count]").forEach((el) => (el.textContent = String(n)));
    const note = $("[data-portfolio-note]");
    if (note) note.textContent = n === 0 ? " · 还没开始" : n >= TOTAL ? " · 7 天全部完成" : " · 继续下一天";
    const hasAny = n > 0 || TASKS.some((t) => (state.notes[String(t.id)] || "").trim());
    list.innerHTML = "";
    TASKS.forEach((t) => {
      const day = String(t.id);
      const isDone = Boolean(state.completed[day]);
      const noteText = (state.notes[day] || "").trim();
      const checks = (state.checks[day] || []).length;
      const li = document.createElement("li");
      li.className = "pf-item" + (isDone ? " is-done" : "");
      const head = document.createElement("div");
      head.className = "pf-head";
      const dayEl = document.createElement("span");
      dayEl.className = "pf-day";
      dayEl.textContent = `DAY ${pad2(t.id)}`;
      const h = document.createElement("h2");
      h.textContent = t.title;
      const status = document.createElement("span");
      status.className = "pf-status";
      status.textContent = isDone ? "已盖章 ✓" : "未完成";
      head.append(dayEl, h, status);
      const meta = document.createElement("p");
      meta.className = "pf-meta";
      meta.textContent = (isDone ? `完成于 ${dateStamp(state.completed[day])} · ` : "") + `自查 ${checks} / ${t.checks.length} · `;
      const link = document.createElement("a");
      link.href = `day-${t.id}.html`;
      link.textContent = noteText ? "打开这一天的任务卡 →" : "去写下这一天的成果 →";
      meta.append(link);
      const pre = document.createElement("pre");
      pre.className = "pf-note" + (noteText ? "" : " is-empty");
      pre.textContent = noteText || "（还没写下成果。做完那一天后，把结果写进「写下你的成果」，就会出现在这里。）";
      li.append(head, meta, pre);
      list.append(li);
    });
    const empty = $("[data-pf-empty]");
    if (empty) empty.hidden = hasAny;
    list.hidden = !hasAny;
  }

  function initPortfolio() {
    renderPortfolio();
    const copyBtn = $("[data-pf-copy]");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const text = portfolioMarkdown();
        const ok = await copyText(text);
        if (ok) {
          flashButton(copyBtn, true, "已复制 ✓");
          toast("全部成果已复制，可以粘贴到你的笔记软件");
        } else {
          flashButton(copyBtn, false, "", "复制失败");
          showCopyFallback(text);
        }
      });
    }
    const mdBtn = $("[data-pf-md]");
    if (mdBtn) mdBtn.addEventListener("click", () => downloadText(`AI实战7天-我的成果册-${dateStamp(new Date().toISOString())}.md`, portfolioMarkdown()));
    const exportBtn = $("[data-pf-export]");
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        const data = { app: "ai7days", version: 1, exportedAt: new Date().toISOString(), state };
        downloadText(`AI实战7天-备份-${dateStamp(new Date().toISOString())}.json`, JSON.stringify(data, null, 2), "application/json;charset=utf-8");
      });
    }
    const importInput = $("[data-pf-import]");
    if (importInput) {
      importInput.addEventListener("change", async () => {
        const file = importInput.files && importInput.files[0];
        importInput.value = "";
        if (!file) return;
        try {
          const raw = JSON.parse(await file.text());
          const incoming = raw && raw.state ? raw.state : raw;
          if (!incoming || typeof incoming !== "object" || (!incoming.completed && !incoming.notes && !incoming.checks && !incoming.prompts)) {
            toast("这个文件不像《AI 实战 7 天》的备份");
            return;
          }
          if (!window.confirm("导入备份会覆盖这台设备上当前的进度和成果，继续吗？")) return;
          state = normalize(incoming);
          persist();
          renderPortfolio();
          toast(`已导入备份：已盖章 ${completedDays().length} / ${TOTAL} 天`);
        } catch (err) {
          toast("读取失败：不是有效的备份文件");
        }
      });
    }
    const printBtn = $("[data-pf-print]");
    if (printBtn) printBtn.addEventListener("click", () => window.print());
  }

  const FINISH_SCENES = {
    A: "A · 把一份通知 / 条款变成「我该做什么」清单",
    B: "B · 给一个犹豫的小决定做含「不做 / 延后」的对比表",
    C: "C · 给一个说法做质检并找到 1 个一手来源",
  };

  function finishText() {
    const ch = state.challenge || {};
    const parts = ["《AI 实战 7 天》结业挑战", "", `场景：${FINISH_SCENES[ch.scene] || "未选"}`, `自评：${ch.level || "未自评"}`, "", (ch.text || "").trim() || "（还没写）"];
    return parts.join("\n");
  }

  function initFinish() {
    updateProgressUI();
    const ch = state.challenge || {};
    const statusEl = $("[data-finish-status]");
    const updateStatus = () => {
      if (!statusEl) return;
      const n = completedDays().length;
      let s = n >= TOTAL ? "你已盖章 7 / 7 天，可以开始结业挑战了。" : `你已盖章 ${n} / ${TOTAL} 天。建议先做完 7 天再来；也可以现在就试。`;
      if (ch.completedAt) s += ` 已记录结业挑战${ch.level ? "（自评：" + ch.level + "）" : ""}。`;
      statusEl.textContent = s;
    };
    updateStatus();
    $$('input[name="finish-scene"]').forEach((r) => {
      r.checked = ch.scene === r.value;
      r.addEventListener("change", () => {
        state.challenge = state.challenge || {};
        state.challenge.scene = r.value;
        touchStart();
        persist();
      });
    });
    $$('input[name="finish-level"]').forEach((r) => {
      r.checked = ch.level === r.value;
      r.addEventListener("change", () => {
        state.challenge = state.challenge || {};
        state.challenge.level = r.value;
        touchStart();
        persist();
      });
    });
    const ta = $("[data-finish-text]");
    const saved = $("[data-finish-saved]");
    if (ta) {
      ta.value = ch.text || "";
      let timer = null;
      ta.addEventListener("input", () => {
        state.challenge = state.challenge || {};
        state.challenge.text = ta.value;
        touchStart();
        persist();
        if (saved) saved.textContent = "已保存 ✓";
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (saved) saved.textContent = "只保存在本机";
        }, 1600);
      });
    }
    const saveBtn = $("[data-finish-save]");
    if (saveBtn) {
      saveBtn.addEventListener("click", () => {
        const c = state.challenge || {};
        if (!c.scene) {
          toast("先选一个场景（A / B / C）");
          return;
        }
        if (!ta || !ta.value.trim()) {
          toast("先写下你的挑战成果，再记录");
          if (ta) ta.focus();
          return;
        }
        state.challenge.completedAt = new Date().toISOString();
        persist();
        updateStatus();
        toast("已记录你的结业挑战——它也会出现在成果册里");
      });
    }
    const copyBtn = $("[data-finish-copy]");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const text = finishText();
        const ok = await copyText(text);
        if (ok) {
          flashButton(copyBtn, true, "已复制 ✓");
          toast("挑战内容已复制");
        } else {
          flashButton(copyBtn, false, "", "复制失败");
          showCopyFallback(text);
        }
      });
    }
  }

  function initFeedback() {
    updateProgressUI();
    const fields = $$("[data-fb]");
    const copyBtn = $("[data-fb-copy]");
    const clearBtn = $("[data-fb-clear]");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const vals = {};
        fields.forEach((f) => (vals[f.dataset.fb] = f.value.trim()));
        if (!vals.stuck && !vals.useful && !vals.other) {
          toast("先写一点再复制吧——哪怕一句「第 1 天卡住了」");
          if (fields[0]) fields[0].focus();
          return;
        }
        const text = [
          "《AI 实战 7 天》反馈",
          "",
          "1. 最想关掉的一步：" + (vals.stuck || "（没写）"),
          "2. 最有用 / 最没用的卡：" + (vals.useful || "（没写）"),
          "3. 其他：" + (vals.other || "（没写）"),
        ].join("\n");
        const ok = await copyText(text);
        if (ok) {
          flashButton(copyBtn, true, "已复制 ✓");
          toast("反馈已复制——把它发给作者吧");
        } else {
          flashButton(copyBtn, false, "", "复制失败");
          showCopyFallback(text);
        }
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        fields.forEach((f) => (f.value = ""));
        toast("已清空");
        if (fields[0]) fields[0].focus();
      });
    }
  }

  /* ==========================================================================
     v0.4 大字精简版
     ========================================================================== */
  const LITE_FONT_KEY = "ai7days:lite-font";

  function liteDoneDays() {
    const done = (state.lite && state.lite.done) || {};
    return Array.from({ length: TOTAL }, (_, i) => i + 1).filter((d) => Boolean(done[d]));
  }

  function liteNextIncomplete() {
    return Array.from({ length: TOTAL }, (_, i) => i + 1).find((d) => !state.lite.done[d]);
  }

  function updateLiteUI() {
    const done = liteDoneDays();
    const n = done.length;
    const next = liteNextIncomplete();
    $$("[data-lite-count]").forEach((el) => {
      el.textContent = String(n);
    });
    $$("[data-lite-dot]").forEach((el) => {
      const d = Number(el.dataset.liteDot);
      el.classList.toggle("is-done", done.includes(d));
    });
    $$("[data-lite-status]").forEach((el) => {
      const d = Number(el.dataset.liteStatus);
      const ok = done.includes(d);
      el.textContent = ok ? "已做好 ✓" : "还没做";
      el.classList.toggle("is-done", ok);
    });
    $$("[data-lite-day-card]").forEach((card) => {
      card.classList.toggle("is-done", done.includes(Number(card.dataset.liteDayCard)));
    });
    $$("[data-lite-reset]").forEach((btn) => {
      btn.hidden = n === 0;
    });
    $$("[data-lite-start]").forEach((link) => {
      const label = $("[data-lite-start-label]", link);
      if (n >= TOTAL) {
        link.setAttribute("href", "next.html");
        if (label) label.textContent = "7 天都做完了 · 看看下一站";
      } else {
        link.setAttribute("href", `lite-day-${next}.html`);
        if (label) label.textContent = n === 0 ? "从第 1 天开始" : `接着做第 ${next} 天`;
      }
    });
    $$("[data-lite-progress-link]").forEach((el) => {
      const label = $("[data-lite-progress-label]", el);
      const wrap = $("[data-lite-progress-count-wrap]", el);
      if (n === 0) {
        el.setAttribute("href", "lite-day-1.html");
        el.setAttribute("aria-label", "开始第 1 天");
        if (label) label.textContent = "开始第 1 天";
        if (wrap) wrap.hidden = true;
      } else if (n >= TOTAL) {
        el.setAttribute("href", "next.html");
        el.setAttribute("aria-label", "7 天都做完了，看看下一站");
        if (label) label.textContent = "看下一站";
        if (wrap) wrap.hidden = false;
      } else {
        el.setAttribute("href", `lite-day-${next}.html`);
        el.setAttribute("aria-label", `接着做第 ${next} 天，已做好 ${n} / ${TOTAL} 天`);
        if (label) label.textContent = `接着做第 ${next} 天`;
        if (wrap) wrap.hidden = false;
      }
      el.classList.toggle("is-complete", n >= TOTAL);
    });
    const line = $("[data-lite-progress-line]");
    if (line) {
      if (n === 0) line.textContent = "做好了就打个勾，不用写作业。";
      else if (n >= TOTAL) line.textContent = "7 天都做好了！去下一站看看。";
      else line.textContent = `已做好 ${n} 天，接着做第 ${next} 天。`;
    }
  }

  function syncLiteDay() {
    const day = Number(document.body.dataset.day || 0);
    if (!day) return;
    const done = Boolean(state.lite.done[day]);
    const doneBtn = $("[data-lite-done]");
    if (doneBtn) {
      doneBtn.setAttribute("aria-pressed", done ? "true" : "false");
      doneBtn.classList.toggle("is-done", done);
      const label = $("[data-lite-done-label]", doneBtn);
      if (label) label.textContent = done ? "已做好 ✓（再点一下可以取消）" : "我做好了，打个勾 ✓";
    }
    const doneNote = $("[data-lite-done-note]");
    if (doneNote) {
      doneNote.textContent = done ? "今天这件事，你做到了。" : "做好了再点。点一下，就算你今天做到了。";
    }
    const bar = $("[data-lite-next-bar]");
    if (bar) bar.hidden = !done;
    const note = $("[data-lite-note]");
    if (note && document.activeElement !== note) {
      note.value = typeof state.lite.notes[String(day)] === "string" ? state.lite.notes[String(day)] : "";
    }
    updateLiteUI();
  }

  function initLiteFont() {
    const btns = $$("[data-lite-font-toggle]");
    if (!btns.length) return;
    let on = false;
    try {
      on = localStorage.getItem(LITE_FONT_KEY) === "1";
    } catch (err) {
      on = false;
    }
    const apply = (flag) => {
      document.body.classList.toggle("lite-large", flag);
      btns.forEach((b) => {
        b.setAttribute("aria-pressed", flag ? "true" : "false");
        b.textContent = flag ? "字已经放大了，点这里恢复" : "字太小？点这里放大";
      });
    };
    apply(on);
    btns.forEach((b) =>
      b.addEventListener("click", () => {
        on = !on;
        apply(on);
        try {
          localStorage.setItem(LITE_FONT_KEY, on ? "1" : "0");
        } catch (err) {
          /* ignore */
        }
        toast(on ? "字已经放大了" : "已恢复原来的字号");
      })
    );
  }

  function initLiteHome() {
    updateLiteUI();
    $$("[data-lite-reset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!window.confirm("清空大字精简版的进度和笔记？完整版的进度不受影响；清空后无法恢复。")) return;
        state.lite = { done: {}, notes: {} };
        persist();
        updateLiteUI();
        toast("已清空精简版进度");
      });
    });
  }

  function initLiteDay() {
    const day = Number(document.body.dataset.day || 0);
    if (!day) return;
    const doneBtn = $("[data-lite-done]");
    const note = $("[data-lite-note]");
    const saveHint = $("[data-lite-savehint]");
    if (doneBtn) {
      doneBtn.addEventListener("click", () => {
        const next = !state.lite.done[day];
        if (next) {
          state.lite.done[day] = true;
          touchStart();
        } else {
          delete state.lite.done[day];
        }
        persist();
        syncLiteDay();
        toast(next ? "做好啦，记下了 ✓" : "已取消，可以再做一次");
        if (next) {
          const bar = $("[data-lite-next-bar]");
          if (bar && typeof bar.scrollIntoView === "function") {
            window.setTimeout(() => bar.scrollIntoView({ behavior: "smooth", block: "center" }), 90);
          }
        }
      });
    }
    if (note) {
      let saveTimer = null;
      note.addEventListener("input", () => {
        state.lite.notes[String(day)] = note.value;
        persist();
        if (saveHint) {
          saveHint.textContent = "已自动保存 ✓ 不用点保存。";
          saveHint.classList.add("is-saved");
        }
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          if (saveHint) {
            saveHint.textContent = "写的时候会自动存在这台设备上，不用点保存。";
            saveHint.classList.remove("is-saved");
          }
        }, 1800);
      });
    }
    syncLiteDay();
  }

  function renderAll() {
    const pg = document.body.dataset.page;
    if (pg === "lite") {
      updateLiteUI();
    } else if (pg === "lite-day") {
      syncLiteDay();
    } else if (pg === "next") {
      updateLiteUI();
    } else if (pg === "home") {
      renderHome();
    } else if (pg === "task") {
      renderTaskState();
      updateCheckUI();
      const note = $("[data-note]");
      if (note) note.value = typeof state.notes[String(page.day)] === "string" ? state.notes[String(page.day)] : "";
      $$("[data-check-index]").forEach((input) => {
        const saved = Array.isArray(state.checks[String(page.day)]) ? state.checks[String(page.day)] : [];
        input.checked = saved.includes(Number(input.dataset.checkIndex));
      });
    } else if (pg === "portfolio") {
      renderPortfolio();
    } else if (pg === "finish") {
      updateProgressUI();
    } else {
      updateProgressUI();
    }
  }

  /* ==========================================================================
     boot
     ========================================================================== */
  state = loadState();

  initShareModal();
  initCopyTargets();
  initDetailsAnchors();
  if (document.body.classList.contains("page-lite")) {
    initLiteFont();
  }

  if (document.body.dataset.page === "home") {
    initHome();
  } else if (document.body.dataset.page === "task") {
    initTask();
  } else if (document.body.dataset.page === "portfolio") {
    initPortfolio();
  } else if (document.body.dataset.page === "finish") {
    initFinish();
  } else if (document.body.dataset.page === "feedback") {
    initFeedback();
  } else if (document.body.dataset.page === "lite") {
    initLiteHome();
  } else if (document.body.dataset.page === "lite-day") {
    initLiteDay();
  } else if (document.body.dataset.page === "next") {
    updateLiteUI();
  } else {
    updateProgressUI();
  }

  if (location.hash === "#share") {
    window.setTimeout(openShare, 60);
  }
  window.addEventListener("hashchange", () => {
    if (location.hash === "#share") openShare();
  });

  window.addEventListener("storage", (ev) => {
    if (ev.key === KEY) {
      state = loadState();
      renderAll();
    }
  });

  window.addEventListener("pageshow", (ev) => {
    if (ev.persisted) {
      state = loadState();
      renderAll();
    }
  });
})();
