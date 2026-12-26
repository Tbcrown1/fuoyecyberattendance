const $ = id => document.getElementById(id);
let queue = Promise.resolve();

// In-page pop-up. Resolves true when confirmed, false when cancelled. One at a time.
export function showDialog(options) {
  const result = queue.then(() => open(options));
  queue = result;
  return result;
}

function open({ title, message, tone = "info", confirmText = "OK", cancelText = "", requireText = "", askText = "" }) {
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
    input.hidden = !requireText && !askText;
    input.placeholder = requireText ? `Type ${requireText} to confirm` : askText;
    input.setAttribute("aria-label", input.placeholder || "Type here");
    ok.disabled = Boolean(requireText || askText);
    input.oninput = () => {
      ok.disabled = requireText ? input.value.trim().toUpperCase() !== requireText : askText !== "" && !input.value.trim();
    };

    const close = value => {
      overlay.classList.remove("show");
      overlay.setAttribute("aria-hidden", "true");
      document.removeEventListener("keydown", onKey);
      resolve(value);
    };
    const onKey = event => { if (event.key === "Escape") close(false); };
    ok.onclick = () => close(askText ? input.value.trim() : true);
    cancel.onclick = () => close(false);
    document.addEventListener("keydown", onKey);

    overlay.classList.add("show");
    overlay.setAttribute("aria-hidden", "false");
    // Destructive dialogs start on Cancel.
    setTimeout(() => {
      (requireText || askText ? input : tone === "danger" && cancelText ? cancel : ok).focus({ preventScroll: true });
      overlay.firstElementChild.scrollTop = 0; // long documents start at the top
    }, 50);
  });
}
