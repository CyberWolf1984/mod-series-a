// Feline Indenture UI: plays a witty 3D coinflip overlay when a duel starts
// (using the authoritative result stored on run.feline_indenture_flip by Python).

const SEEN_KEY = "ygo-feline-indenture-seen-v1";
const SPIN_MS = 1050;
const HOLD_MS = 2200;

function seenSet() {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function markSeen(key) {
  try {
    const set = seenSet();
    set.add(key);
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-40)));
  } catch {
    // Ignore storage errors
  }
}

export default function start(api) {
  let dialogEl = null;
  let lastScreen = null;
  let closeTimer = null;

  function showFlip(flip, runKey) {
    markSeen(runKey);
    if (!dialogEl || !document.body.contains(dialogEl)) {
      dialogEl = document.createElement("dialog");
      dialogEl.className = "fi-flip-dialog";
      dialogEl.setAttribute("aria-labelledby", "fi-flip-title");
      document.body.append(dialogEl);
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }

    const resultText = flip.won
      ? `HEADS! The Cat Pays Purr-cent! (+${flip.stake} Coins)`
      : `TAILS! The Cat Collects Its Cut! (-${flip.stake} Coins)`;

    dialogEl.innerHTML = `
      <h1 id="fi-flip-title" class="fi-title">Feline Indenture</h1>
      <p class="fi-subtitle">Flipping for 50% of your pre-duel stash (${flip.stake} Coins) — pay the kitty or cash in!</p>
      <div class="fi-stage" aria-hidden="true">
        <div class="fi-coin fi-spinning">
          <div class="fi-face">HEADS</div>
          <div class="fi-face fi-back">TAILS</div>
        </div>
      </div>
      <p class="fi-result" aria-live="polite">Flipping...</p>
      <button type="button" class="fi-dismiss">Got it</button>
    `;

    const dismiss = () => {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      if (dialogEl.open) dialogEl.close();
    };
    dialogEl.querySelector(".fi-dismiss").onclick = dismiss;

    if (!dialogEl.open) dialogEl.showModal();
    api.playSound?.("assets/sfx/coinflip.wav", 0.55);

    setTimeout(() => {
      const coin = dialogEl.querySelector(".fi-coin");
      const res = dialogEl.querySelector(".fi-result");
      if (coin) {
        coin.classList.remove("fi-spinning");
        coin.classList.add(flip.won ? "fi-heads" : "fi-tails");
      }
      if (res) {
        res.textContent = resultText;
        res.classList.add(flip.won ? "fi-win" : "fi-lose");
      }
      closeTimer = setTimeout(dismiss, HOLD_MS);
    }, SPIN_MS);
  }

  function checkScreen() {
    const scr = api.screen?.();
    if (scr === lastScreen) return;
    lastScreen = scr;
    // Play the flip when entering the duel (with fallback for victory/complete).
    if (scr !== "duel" && scr !== "complete" && scr !== "victory") return;
    const run = api.state?.()?.run;
    const flip = run?.feline_indenture_flip;
    if (!flip?.id || !flip.stake) return;
    const runKey = `${run.started_at || "run"}:${flip.id}`;
    if (seenSet().has(runKey)) return;
    showFlip(flip, runKey);
  }

  const observer = new MutationObserver(() => checkScreen());
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: false });
  }
  const app = document.getElementById("app");
  if (app) observer.observe(app, { childList: true });
  api.on("ready", () => checkScreen());
  api.on("shop", () => checkScreen());
}
