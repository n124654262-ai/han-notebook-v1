(() => {
  const form = document.querySelector("#submitForm");
  const status = document.querySelector("#submitStatus");
  const content = form?.querySelector('textarea[name="subject"]');
  const historyList = document.querySelector("#submissionHistoryList");
  const historyEmpty = document.querySelector("#submissionHistoryEmpty");
  const historyStatus = document.querySelector("#submissionHistoryStatus");
  const attachmentInput = document.querySelector("#attachmentInput");
  const attachmentDropzone = document.querySelector("#attachmentDropzone");
  const attachmentChooseButton = document.querySelector("#attachmentChooseButton");
  const attachmentPreviewList = document.querySelector("#attachmentPreviewList");
  const attachmentStatus = document.querySelector("#attachmentStatus");
  const MAX_ATTACHMENTS = 10;
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  let selectedAttachments = [];

  const autoGrow = () => {
    if (!content) return;
    content.style.height = "auto";
    content.style.height = `${Math.max(content.scrollHeight, 84)}px`;
  };

  content?.addEventListener("input", autoGrow);
  autoGrow();

  attachmentDropzone?.addEventListener("click", (event) => {
    if (event.target === attachmentChooseButton) return;
    attachmentDropzone.focus();
    if (attachmentStatus) attachmentStatus.textContent = "已準備貼上圖片，請按 Ctrl＋V；選檔請按「選擇圖片」。";
  });
  attachmentChooseButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    attachmentInput?.click();
  });
  attachmentDropzone?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      attachmentInput?.click();
    }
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

  const config = window.HAN_FIREBASE_CONFIG;
  if (!form || !config || !globalThis.firebase) return;

  const appName = "han-employee-public";
  const app = firebase.apps.find((candidate) => candidate.name === appName)
    || firebase.initializeApp(config, appName);
  const auth = app.auth();
  const db = app.firestore();
  let unsubscribeHistory = null;
  const HIDDEN_HISTORY_KEY = "han-employee-hidden-history-v1";
  const hiddenHistoryIds = (() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(HIDDEN_HISTORY_KEY) || "[]");
      return new Set(Array.isArray(parsed) ? parsed.map((value) => String(value)) : []);
    } catch {
      return new Set();
    }
  })();
  let latestHistorySnapshot = null;

  const saveHiddenHistoryIds = () => {
    try {
      localStorage.setItem(HIDDEN_HISTORY_KEY, JSON.stringify([...hiddenHistoryIds]));
    } catch {
      // 本機儲存不可用時，仍維持目前頁面的隱藏狀態。
    }
  };

  const persistenceReady = auth
    .setPersistence(firebase.auth.Auth.Persistence.LOCAL)
    .catch(() => {});

  const formatDate = (value) => {
    const date = value?.toDate ? value.toDate() : new Date(value || "");
    if (Number.isNaN(date.getTime())) return "日期不明";
    return new Intl.DateTimeFormat("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  };

  const text = (value) => String(value || "").trim();

  const normalizeAttachments = (value) => (Array.isArray(value) ? value : [])
    .map((attachment) => ({
      name: text(attachment?.name) || "圖片",
      url: text(attachment?.url || attachment?.download_url),
      path: text(attachment?.path),
      type: text(attachment?.type),
      size: Number(attachment?.size) || 0,
    }))
    .filter((attachment) => attachment.url);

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

  const createAttachmentMiniList = (attachments) => {
    const normalized = normalizeAttachments(attachments);
    if (!normalized.length) return null;
    const list = document.createElement("div");
    list.className = "attachment-mini-list";
    for (const attachment of normalized) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "attachment-mini-button";
      button.title = attachment.name;
      const image = document.createElement("img");
      image.src = attachment.url;
      image.alt = attachment.name;
      image.loading = "lazy";
      button.append(image);
      button.addEventListener("click", () => openAttachmentPreview(attachment));
      list.append(button);
    }
    return list;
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
    const incoming = Array.from(files || []);
    const existing = new Set(selectedAttachments.map((entry) => [entry.file.name, entry.file.size, entry.file.lastModified].join("|")));
    let rejected = 0;
    for (const file of incoming) {
      if (!file?.type?.startsWith("image/") || file.size > MAX_IMAGE_BYTES || selectedAttachments.length >= MAX_ATTACHMENTS) {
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
      attachmentStatus.textContent = "部分檔案未加入：只接受圖片，最多 10 張且每張 10 MB。";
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

  const safeFileName = (value) => String(value || "image").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-120) || "image";

  const uploadAttachments = async (user, submissionId) => {
    if (!selectedAttachments.length) return { attachments: [], refs: [] };
    if (!globalThis.firebase?.storage) throw new Error("圖片儲存元件尚未載入，請重新整理後再試");
    const storage = firebase.storage(app);
    const attachments = [];
    const refs = [];
    for (const [index, entry] of selectedAttachments.entries()) {
      if (attachmentStatus) attachmentStatus.textContent = "上傳圖片 " + (index + 1) + "/" + selectedAttachments.length + "…";
      const path = "public_submissions/" + submissionId + "/" + Date.now() + "-" + index + "-" + safeFileName(entry.file.name);
      const storageRef = storage.ref().child(path);
      await storageRef.put(entry.file, {
        contentType: entry.file.type,
        customMetadata: { sender_uid: user.uid, owner_email: "n124654262@gmail.com" },
      });
      refs.push(storageRef);
      attachments.push({
        name: entry.file.name,
        path,
        url: await storageRef.getDownloadURL(),
        type: entry.file.type,
        size: entry.file.size,
        created_at: new Date().toISOString(),
      });
    }
    return { attachments, refs };
  };

  const renderHistory = (snapshot) => {
    if (!historyList || !historyEmpty) return;
    latestHistorySnapshot = snapshot;
    historyList.replaceChildren();
    const records = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((record) => !hiddenHistoryIds.has(record.id))
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));

    historyEmpty.hidden = records.length > 0;
    for (const record of records) {
      const row = document.createElement("li");
      row.className = "submission-history-row";

      const details = document.createElement("div");
      details.className = "submission-history-details";

      const title = document.createElement("strong");
      title.className = "submission-history-title";
      title.textContent = text(record.object_name) || "未填寫客戶／地點";

      const meta = document.createElement("span");
      meta.className = "submission-history-meta";
      const contact = text(record.contact_name);
      const phone = text(record.phone);
      const contactText = [contact, phone].filter(Boolean).join("｜");
      meta.textContent = contactText
        ? `${contactText}　${formatDate(record.created_at)}`
        : formatDate(record.created_at);

      details.append(title, meta);
      const historyAttachments = createAttachmentMiniList(record.attachments);
      if (historyAttachments) details.append(historyAttachments);

      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "submission-delete-button";
      deleteButton.textContent = "刪除";
      deleteButton.setAttribute("aria-label", `刪除${title.textContent}的送出紀錄`);
      deleteButton.addEventListener("click", () => {
        if (!window.confirm(`確定從此頁隱藏「${title.textContent}」這筆送出紀錄？管理頁資料仍會保留。`)) return;
        hiddenHistoryIds.add(record.id);
        saveHiddenHistoryIds();
        renderHistory(latestHistorySnapshot);
        historyStatus.textContent = "已從此頁隱藏；管理頁資料仍保留。";
      });

      row.append(details, deleteButton);
      historyList.append(row);
    }
  };

  const loadHistory = async (user) => {
    if (!historyList || !historyEmpty) return;
    unsubscribeHistory?.();
    unsubscribeHistory = db.collection("public_submissions")
      .where("owner_email", "==", "n124654262@gmail.com")
      .where("sender_uid", "==", user.uid)
      .limit(50)
      .onSnapshot(
        renderHistory,
        (error) => {
          historyEmpty.hidden = false;
          historyStatus.textContent = `紀錄讀取失敗：${error.message || "請稍後再試"}`;
        },
      );
  };

  const getAnonymousUser = async () => {
    await persistenceReady;
    const current = auth.currentUser;
    if (current?.isAnonymous) return current;
    if (current) await auth.signOut();
    return (await auth.signInAnonymously()).user;
  };

  const toggle = document.querySelector("#publicEntryToggle");
  const wrap = document.querySelector("#publicEntryFormWrap");
  toggle?.addEventListener("click", () => {
    const open = wrap.hidden;
    wrap.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  });

  const userReady = getAnonymousUser()
    .then((user) => loadHistory(user))
    .catch((error) => {
      historyStatus.textContent = `紀錄暫時無法載入：${error.message || "請稍後再試"}`;
    });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    status.textContent = "送出中…";

    let uploadedRefs = [];
    try {
      const user = await getAnonymousUser();
      await userReady;
      const values = Object.fromEntries(new FormData(form).entries());

      const submissionRef = db.collection("public_submissions").doc();
      const uploadResult = await uploadAttachments(user, submissionRef.id);
      uploadedRefs = uploadResult.refs;
      await submissionRef.set({
        owner_email: "n124654262@gmail.com",
        object_name: text(values.object_name),
        subject: text(values.subject),
        contact_name: text(values.contact_name),
        phone: text(values.phone),
        requested_action: text(values.requested_action),
        resource_location: text(values.resource_location),
        attachments: uploadResult.attachments,
        sender_uid: user.uid,
        created_at: new Date().toISOString(),
      });

      form.reset();
      clearSelectedAttachments();
      autoGrow();
      status.textContent = "已送出，負責人會在暫存區看到。";
    } catch (error) {
      await Promise.all(uploadedRefs.map((storageRef) => storageRef.delete().catch(() => {})));
      const code = error?.code || "";
      if (code.startsWith("storage/")) {
        status.textContent = "圖片上傳失敗：Firebase Storage 尚未啟用或目前沒有上傳權限（" + code + "）。請先啟用 Storage，再重新送出。";
      } else {
        status.textContent = `送出失敗：${error.message || "請稍後再試"}`;
      }
    } finally {
      button.disabled = false;
    }
  });
})();
