/**
 * 同构卡片双层克隆 + GPU 圆形 clip-path 日夜切换引擎
 * 彻底根治 WebView2 透明窗口下 View Transition API 的两大顽疾：
 *  1. 反复快速点击触发浏览器内部 skipTransition 导致无动画；
 *  2. 切换结束拆毁快照伪元素与 backdrop-filter 重建引起的瞬时闪烁。
 *
 * 视觉效果 1:1 复刻对称圆形波纹：
 *  - 暗 → 亮：底层垫旧暗色克隆，顶层真实亮色卡从右上角按钮正中圆形扩张铺满；结束删底层克隆，零闪烁；
 *  - 亮 → 暗：底层真实暗色卡已就绪，顶层旧亮色克隆从全卡向按钮正中圆形收缩归零；结束删顶层克隆，零闪烁；
 *  - 连点任意次：立刻取消旧动画并销毁旧克隆，当帧启动新波纹，100% 次次有动画，静止 0 占用。
 */

export type ThemeMode = "light" | "dark";

interface ActiveRipple {
  anim: Animation | null;
  clone: HTMLElement | null;
  target: HTMLElement;
}

let activeRipple: ActiveRipple | null = null;

function cleanupActiveRipple(): void {
  if (!activeRipple) return;
  const { anim, clone, target } = activeRipple;
  activeRipple = null;
  try {
    anim?.cancel();
  } catch {
    // ignore
  }
  clone?.remove();
  target.style.clipPath = "";
  target.style.zIndex = "";
  target.style.willChange = "";
}

export function switchThemeWithRipple(
  nextTheme: ThemeMode,
  triggerEl: HTMLElement | null,
  cardEl: HTMLElement | null,
  applyDom: (theme: ThemeMode) => void
): void {
  if (!cardEl) {
    applyDom(nextTheme);
    return;
  }

  const stageEl = cardEl.parentElement;
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  const prevTheme: ThemeMode =
    cardEl.dataset.theme === "dark" || document.documentElement.dataset.theme === "dark"
      ? "dark"
      : "light";

  // 无论上一轮播到哪一毫秒，先干净清理再开新波纹，彻底杜绝连点丢动画
  cleanupActiveRipple();

  if (reduced || !stageEl || prevTheme === nextTheme) {
    applyDom(nextTheme);
    return;
  }

  const cardRect = cardEl.getBoundingClientRect();
  const btnRect = triggerEl?.getBoundingClientRect();
  const cx = btnRect
    ? btnRect.left + btnRect.width / 2 - cardRect.left
    : cardRect.width - 42;
  const cy = btnRect
    ? btnRect.top + btnRect.height / 2 - cardRect.top
    : 26;

  // 半径放大 1.08x + 14px，确保圆弧 100% 越过最远左下角，绝不留角
  const maxR =
    Math.hypot(
      Math.max(cx, cardRect.width - cx),
      Math.max(cy, cardRect.height - cy)
    ) * 1.08 + 14;

  // 克隆旧主题卡片（剥离所有 id 防止 DOM ID 冲突，并同步 textarea 实时输入内容）
  const clone = cardEl.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  const origTextareas = cardEl.querySelectorAll("textarea");
  const cloneTextareas = clone.querySelectorAll("textarea");
  origTextareas.forEach((ta, i) => {
    if (cloneTextareas[i]) {
      cloneTextareas[i].value = ta.value;
    }
  });

  clone.dataset.theme = prevTheme;
  clone.classList.add("theme-ripple-clone");
  clone.setAttribute("aria-hidden", "true");

  const goingDark = nextTheme === "dark";

  if (goingDark) {
    // 亮 → 暗：旧亮色克隆叠在最顶层向按钮中心收缩；底层真实深色卡稳坐不动
    cardEl.style.zIndex = "1";
    clone.style.zIndex = "3";
    stageEl.appendChild(clone);
    applyDom(nextTheme);

    const anim = clone.animate(
      {
        clipPath: [
          `circle(${maxR}px at ${cx}px ${cy}px)`,
          `circle(0px at ${cx}px ${cy}px)`,
        ],
      },
      {
        duration: 340,
        easing: "cubic-bezier(0.4, 0, 0.2, 1)",
        fill: "forwards",
      }
    );

    const entry: ActiveRipple = { anim, clone, target: cardEl };
    activeRipple = entry;

    anim.onfinish = () => {
      if (activeRipple !== entry) return;
      // 克隆已缩成 0px 不可见，直接移除零闪烁
      cleanupActiveRipple();
    };
  } else {
    // 暗 → 亮：旧暗色克隆垫在底层；真实亮色卡浮在顶层从按钮中心圆形扩张铺满
    clone.style.zIndex = "1";
    cardEl.style.zIndex = "3";
    cardEl.style.willChange = "clip-path";
    stageEl.appendChild(clone);
    applyDom(nextTheme);

    const anim = cardEl.animate(
      {
        clipPath: [
          `circle(0px at ${cx}px ${cy}px)`,
          `circle(${maxR}px at ${cx}px ${cy}px)`,
        ],
      },
      {
        duration: 360,
        easing: "cubic-bezier(0.4, 0, 0.2, 1)",
        fill: "forwards",
      }
    );

    const entry: ActiveRipple = { anim, clone, target: cardEl };
    activeRipple = entry;

    anim.onfinish = () => {
      if (activeRipple !== entry) return;
      // 顶层亮色卡已完全超出边界覆盖底层克隆，先撤克隆再撤 clipPath，零闪烁
      clone.remove();
      try {
        anim.cancel();
      } catch {
        // ignore
      }
      cardEl.style.clipPath = "";
      cardEl.style.zIndex = "";
      cardEl.style.willChange = "";
      activeRipple = null;
    };
  }
}
