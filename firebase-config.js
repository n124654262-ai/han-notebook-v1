// Firebase Web SDK 設定。這些值是瀏覽器用的公開設定，不包含伺服器金鑰。
window.HAN_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAHPVXL5XADWWyOxh34lT7yi68Y4X21uFA",
  authDomain: "han-notebook-v2.firebaseapp.com",
  projectId: "han-notebook-v2",
  storageBucket: "han-notebook-v2.firebasestorage.app",
  messagingSenderId: "505462734701",
  appId: "1:505462734701:web:eff0f469048501deb52464",
};

// Private image transport. No Drive links or credentials in Firestore.
const HanPhotos = (() => {
  const endpoint = "https://script.google.com/macros/s/AKfycbxODxSlmIDsrqOGEzlMnS4xGMTR5UvhJB6f4nS_rr6AcDwR5OfVC5M5Xuivd5V_kE2KgQ/exec";
  const supported = /^(image\/(png|jpeg|webp|gif))$/;
  const isDrive = a => /^drive:[A-Za-z0-9_-]{15,150}$/.test(a?.path);
  const legacy = a => /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/han-notebook-v2\.firebasestorage\.app\/o\//.test(a?.url);
  async function request(user, action, fields) {
    if (!user) throw Error("請重新連線再試。");
    if (!endpoint.startsWith("https://script.google.com/macros/s/")) throw Error("圖片服務尚未完成設定。");
    const token = await user.getIdToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    let result;
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "omit", redirect: "follow",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ ...fields, action, token }), signal: controller.signal,
      });
      if (!response.ok) throw Error();
      result = await response.json();
    } catch {
      throw Error("圖片服務未回應，請稍後重試。");
    } finally { clearTimeout(timer); }
    if (!result?.ok) throw Error(result?.error || "圖片操作失敗。");
    return result;
  }

  function encode(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error("無法讀取圖片。"));
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.readAsDataURL(file);
    });
  }

  const cache = new Map();
  async function load(user, a, full) {
    if (!isDrive(a)) {
      if (legacy(a)) return a.url;
      throw Error("無效的附件。");
    }
    if (!user) throw Error("尚未連線。");
    const key = user.uid + ":" + a.path;
    if (!full && cache.has(key)) return cache.get(key);
    const pending = request(user, full ? "read" : "thumb", { id: a.path.slice(6) }).then(r => {
      if (!supported.test(r.type) || !r.data) throw Error("無法顯示圖片。");
      const raw = atob(r.data);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: r.type }));
    });
    if (!full) {
      if (cache.size >= 50) {
        const oldest = cache.keys().next().value;
        cache.get(oldest).then(url => URL.revokeObjectURL(url), () => {});
        cache.delete(oldest);
      }
      cache.set(key, pending);
      pending.catch(() => cache.delete(key));
    }
    return pending;
  }

  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      visible.unobserve(entry.target);
      entry.target.showThumb();
    }
  });
  function bind(button, image, a, getUser, preview, report) {
    image.alt = a.name;
    image.showThumb = async () => {
      try { image.src = await load(getUser(), a, false); }
      catch { image.alt = "點擊讀取"; }
    };
    queueMicrotask(() => { if (image.isConnected) visible.observe(image); });
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute("aria-busy","true");
      try {
        const url = await load(getUser(), a, true);
        if (button.isConnected) preview({ ...a, url });
        else if (isDrive(a)) URL.revokeObjectURL(url);
      } catch (error) { report(error.message); }
      finally { button.disabled = false; button.removeAttribute("aria-busy"); }
    });
  }
  return { bind, isDrive, legacy, request, supported, encode };
})();

function createPhotoPicker(form) {
  const text = value => String(value || "").trim();
  let busy = false;
  let batchId;
  const attachmentInput = document.querySelector("#attachmentInput");
  const attachmentDropzone = document.querySelector("#attachmentDropzone");
  const attachmentChooseButton = document.querySelector("#attachmentChooseButton");
  const attachmentPreviewList = document.querySelector("#attachmentPreviewList");
  const attachmentStatus = document.querySelector("#attachmentStatus");
  const MAX_ATTACHMENTS = 10;
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  let selectedAttachments = [];
  attachmentDropzone?.addEventListener("click", (event) => {
    if (busy || event.target === attachmentChooseButton || event.target === attachmentInput) return;
    attachmentDropzone.focus();
    if (attachmentStatus) attachmentStatus.textContent = "已準備貼上圖片，請按 Ctrl＋V；選檔請按「選擇圖片」。";
  });
  attachmentChooseButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    attachmentInput?.click();
  });
  attachmentInput?.addEventListener("change", () => {
    addAttachmentFiles(attachmentInput.files);
    attachmentInput.value = "";
  });
  attachmentDropzone?.addEventListener("dragover", (event) => {
    event.preventDefault();
    attachmentDropzone.classList.add("is-dragging");
  });
  attachmentDropzone?.addEventListener("dragleave", () => attachmentDropzone.classList.remove("is-dragging"));
  attachmentDropzone?.addEventListener("drop", (event) => {
    event.preventDefault();
    attachmentDropzone.classList.remove("is-dragging");
    addAttachmentFiles(event.dataTransfer?.files);
  });
  document.addEventListener("paste", (event) => {
    const active = document.activeElement;
    if (attachmentDropzone && (active === attachmentDropzone || attachmentDropzone.contains(active))) handlePaste(event);
  });
  const openAttachmentPreview = (attachment) => {
    const url = text(attachment?.url || attachment?.download_url);
    if (!url) return;
    const overlay = document.createElement("div");
    overlay.className = "attachment-preview-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", text(attachment?.name) || "圖片預覽");
    const panel = document.createElement("div");
    panel.className = "attachment-preview-panel";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "attachment-preview-close";
    close.textContent = "×";
    close.setAttribute("aria-label", "關閉圖片預覽");
    const image = document.createElement("img");
    image.src = url;
    image.alt = text(attachment?.name) || "圖片預覽";
    const footer = document.createElement("div");
    footer.className = "attachment-preview-footer";
    const name = document.createElement("span");
    name.textContent = text(attachment?.name) || "圖片";
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "開啟原圖";
    footer.append(name, link);
    panel.append(close, image, footer);
    overlay.append(panel);
    document.body.append(overlay);
    const closePreview = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (event) => {
      if (event.key === "Escape") closePreview();
    };
    close.addEventListener("click", closePreview);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closePreview();
    });
    document.addEventListener("keydown", onKey);
  };

  const renderAttachmentPreview = () => {
    if (!attachmentPreviewList) return;
    attachmentPreviewList.replaceChildren();
    for (const [index, entry] of selectedAttachments.entries()) {
      const card = document.createElement("figure");
      card.className = "attachment-preview-card";
      const imageButton = document.createElement("button");
      imageButton.type = "button";
      imageButton.className = "attachment-preview-image-button";
      imageButton.setAttribute("aria-label", "預覽 " + entry.file.name);
      const image = document.createElement("img");
      image.src = entry.previewUrl;
      image.alt = entry.file.name;
      image.loading = "lazy";
      imageButton.append(image);
      imageButton.addEventListener("click", () => openAttachmentPreview({
        name: entry.file.name,
        url: entry.previewUrl,
      }));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "attachment-preview-remove";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "移除 " + entry.file.name);
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        URL.revokeObjectURL(entry.previewUrl);
        selectedAttachments.splice(index, 1);
        renderAttachmentPreview();
      });
      const caption = document.createElement("figcaption");
      caption.textContent = entry.file.name;
      card.append(imageButton, remove, caption);
      attachmentPreviewList.append(card);
    }
    if (attachmentStatus) {
      attachmentStatus.textContent = selectedAttachments.length
        ? "已加入 " + selectedAttachments.length + " 張圖片，可繼續拖曳或貼上。"
        : "最多 10 張圖片，每張 10 MB 以內。";
    }
  };

  const addAttachmentFiles = (files) => {
    if (busy) return;
    const incoming = Array.from(files || []);
    const existing = new Set(selectedAttachments.map((entry) => [entry.file.name, entry.file.size, entry.file.lastModified].join("|")));
    let rejected = 0;
    for (const file of incoming) {
      if (!file?.size || !HanPhotos.supported.test(file.type) || file.size > MAX_IMAGE_BYTES || selectedAttachments.length >= MAX_ATTACHMENTS) {
        rejected += 1;
        continue;
      }
      const key = [file.name, file.size, file.lastModified].join("|");
      if (existing.has(key)) continue;
      existing.add(key);
      selectedAttachments.push({
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    renderAttachmentPreview();
    if (rejected && attachmentStatus) {
      attachmentStatus.textContent = "部分檔案未加入：只接受 JPG、PNG、WebP、GIF，最多 10 張且每張 10 MB。";
    }
  };

  const clearSelectedAttachments = () => {
    selectedAttachments.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
    selectedAttachments = [];
    renderAttachmentPreview();
  };

  const handlePaste = (event) => {
    const files = Array.from(event.clipboardData?.items || [])
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    addAttachmentFiles(files);
  };


  form.addEventListener("reset", () => { clearSelectedAttachments(); batchId = null; });
  return {
    get count() { return selectedAttachments.length; },
    lock(value) {
      busy = value;
      form.querySelector(".attachment-fieldset").disabled = value;
    },
    restore() { renderAttachmentPreview(); },
    async upload(user, customer) {
      const attachments = [];
      if (!selectedAttachments.length) return attachments;
      batchId ||= crypto.randomUUID();
      for (const [index, entry] of selectedAttachments.entries()) {
        const file = entry.file;
        attachmentStatus.textContent = "正在儲存圖片 " + (index + 1) + "/" + selectedAttachments.length + "…";
        const label = String(customer || "").trim().slice(0,120);
        const scope = JSON.stringify([user.uid, label, index]);
        if (scope !== entry.scope) {
          entry.scope = scope;
          entry.key = crypto.randomUUID();
          entry.saved = null;
        }
        if (!entry.saved) {
          const response = await HanPhotos.request(user, "upload", {
            customer: label, batch: batchId, slot: index, key: entry.key,
            type: file.type, data: await HanPhotos.encode(file),
          });
          const saved = { name: file.name.slice(-160), path: "drive:" + response.id,
            type: file.type, size: file.size, created_at: new Date().toISOString() };
          if (!HanPhotos.isDrive(saved)) throw Error("未收到雲端檔案編號。");
          entry.saved = saved;
        }
        attachments.push(entry.saved);
      }
      if (attachments.length) attachmentStatus.textContent = "圖片已儲存，正在儲存表單…";
      return attachments;
    },
  };
}
