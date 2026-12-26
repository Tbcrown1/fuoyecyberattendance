const $ = id => document.getElementById(id);
let queue = Promise.resolve();

// In-page pop-up. Resolves true when confirmed, false when cancelled. One at a time.
export function showDialog(options) {
  const result = queue.then(() => open(options));
  queue = result;
  return result;
}

function open({ title, message, tone = "info", confirmText = "OK", cancelText = "", requireText = "" }) {
  return new Promise(resolve => {
    const overlay = $("appDialog");
    const input = $("appDialogInput");
    const ok = $("appDialogOk");
    const cancel = $("appDialogCancel");

    overlay.dataset.tone = tone;
    $("appDialogTitle").textContent = title;
    $("appDialogMessage").textContent = message;
    ok.textContent = confirmText;
    cancel.textContent = cancelText;
    cancel.hidden = !cancelText;
    input.value = "";
    input.hidden = !requireText;
    input.placeholder = requireText ? `Type ${requireText} to confirm` : "";
    ok.disabled = Boolean(requireText);
    input.oninput = () => { ok.disabled = input.value.trim().toUpperCase() !== requireText; };

    const close = value => {
      overlay.classList.remove("show");
      overlay.setAttribute("aria-hidden", "true");
      document.removeEventListener("keydown", onKey);
      resolve(value);
    };
    const onKey = event => { if (event.key === "Escape") close(false); };
    ok.onclick = () => close(true);
    cancel.onclick = () => close(false);
    document.addEventListener("keydown", onKey);

    overlay.classList.add("show");
    overlay.setAttribute("aria-hidden", "false");
    // Destructive dialogs start on Cancel.
    setTimeout(() => {
      (requireText ? input : tone === "danger" && cancelText ? cancel : ok).focus({ preventScroll: true });
      overlay.firstElementChild.scrollTop = 0; // long documents start at the top
    }, 50);
  });
}
