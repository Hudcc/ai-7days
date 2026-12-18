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
    $$("[data-progress-count]").forEach((el) => {
      el.textContent = String(n);
    });
    $$("[data-progress-link]").forEach((el) => {
      const label = $("[data-progress-label]", el);
      const wrap = $("[data-progress-count-wrap]", el);
      if (n === 0) {
        el.setAttribute("href", "day-1.html");
        el.setAttribute("aria-label", "开始第 1 天");
        if (label) label.textContent = "开始第 1 天";
        if (wrap) wrap.hidden = true;
      } else if (n >= TOTAL) {
        el.setAttribute("href", "index.html#share");
        el.setAttribute("aria-label", "7 天全部完成，查看我的进度卡");
        if (label) label.textContent = "看我的进度卡";
        if (wrap) wrap.hidden = false;
      } else {
        el.setAttribute("href", `day-${next}.html`);
        el.setAttribute("aria-label", `继续第 ${next} 天，已盖章 ${n} / ${TOTAL}`);
        if (label) label.textContent = `继续第 ${next} 天`;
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
    ctx.fillStyle = C.redDeep;
    ctx.font = `800 24px ${F_BODY}`;
    ctx.fillText("免费 · 不用注册", 984, 154);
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
      sub = "7 件真事，全部做完。接下来，用起来。";
    } else {
      sub = `已完成 ${n} 件真事。下一天：DAY ${pad2(next || n + 1)}。`;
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
        ctx.strokeStyle = "rgba(20, 24, 43, 0.32)";
        ctx.lineWidth = 3.5;
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.arc(cx, cy, 23, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(20, 24, 43, 0.38)";
        ctx.font = `900 23px ${F_DISPLAY}`;
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(pad2(i + 1), cx, cy + 1);

      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = `800 32px ${F_BODY}`;
      ctx.fillStyle = isDone ? C.ink : "rgba(20, 24, 43, 0.45)";
      ctx.fillText(titles[i] || `第 ${i + 1} 天`, 190, y + 41);

      ctx.textAlign = "right";
      ctx.font = `800 25px ${F_BODY}`;
      ctx.fillStyle = isDone ? C.redDeep : "rgba(20, 24, 43, 0.38)";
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
      fitFont(ctx, url, 560, 700, 24, F_MONO);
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
      text = "我开始了《AI 实战 7 天》：7 张任务卡，每天 15–30 分钟，用 AI 做完 7 件真事。免费、免登录，一起来？";
    } else if (n >= TOTAL) {
      text = "我在《AI 实战 7 天》7 天全部盖完章了：用 AI 做完了 7 件真事。免费、免登录，一起来？";
    } else {
      text = `我在《AI 实战 7 天》已经盖章 ${n} / 7 天：用 AI 做完 7 件真事。每天 15–30 分钟，免费、免登录，一起来？`;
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
        copyEl.textContent = "7 天全部完成！把这张结业卡发到朋友圈或小红书，记录一下。";
      } else {
        copyEl.textContent = "把这张图发到朋友圈或小红书，告诉朋友你已经做到哪一天了。";
      }
    }
    const hint = $("[data-share-hint]", modal);
    if (hint) {
      hint.textContent = siteLink()
        ? "手机上也可以长按左边的图片保存到相册；图里已经带了网址。"
        : "手机上也可以长按左边的图片保存到相册。";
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
            toast("图片已保存到下载文件夹；手机可长按图片保存");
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
        if (label) label.textContent = "7 天全部完成 · 生成结业卡";
      } else {
        link.setAttribute("href", `day-${next}.html`);
        if (label) label.textContent = done.length === 0 ? "从第 1 天开始" : `继续第 ${next} 天`;
      }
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
    if (!spec) return { missing: 0, untouched: 0, total: 0 };
    const inputs = cardInputs(card);
    let missing = 0;
    let untouched = 0;
    spec.vars.forEach((v) => {
      const input = inputs[v.key];
      const val = input ? input.value.trim() : "";
      if (!val) missing += 1;
      else if (val === String(v.value || "").trim()) untouched += 1;
    });
    return { missing, untouched, total: spec.vars.length };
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

      // quick-fill chips
      $$("[data-chip-for]", card).forEach((chip) => {
        chip.addEventListener("click", () => {
          const input = inputs[chip.dataset.chipFor];
          if (!input) return;
          input.value = chip.dataset.chipValue || "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.focus();
        });
      });

      const btn = $("[data-copy-prompt]", card);
      if (btn) {
        btn.addEventListener("click", async () => {
          const text = promptTextFor(card);
          const st = promptState(card);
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
          if (st.missing > 0) {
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
    const items = $$("[data-check-index]")
      .filter((el) => !el.checked)
      .map((el) => {
        const txt = el.closest(".check") ? $(".check-text", el.closest(".check")) : null;
        return txt ? txt.textContent.trim() : "";
      })
      .filter(Boolean);
    const text = $("[data-gate-text]", dialog);
    if (text) {
      text.textContent =
        "还差：" + items.map((t) => "「" + t + "」").join("、") +
        "。自查不是走过场；如果确实有特殊情况，也可以选择仍然盖章。";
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

  function renderAll() {
    if (document.body.dataset.page === "home") {
      renderHome();
    } else if (document.body.dataset.page === "task") {
      renderTaskState();
      updateCheckUI();
      const note = $("[data-note]");
      if (note) note.value = typeof state.notes[String(page.day)] === "string" ? state.notes[String(page.day)] : "";
      $$("[data-check-index]").forEach((input) => {
        const saved = Array.isArray(state.checks[String(page.day)]) ? state.checks[String(page.day)] : [];
        input.checked = saved.includes(Number(input.dataset.checkIndex));
      });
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

  if (document.body.dataset.page === "home") {
    initHome();
  } else if (document.body.dataset.page === "task") {
    initTask();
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
