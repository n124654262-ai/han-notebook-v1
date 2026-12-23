(() => {
  const form = document.querySelector("#submitForm");
  const status = document.querySelector("#submitStatus");
  const content = form?.querySelector('textarea[name="subject"]');
  const historyList = document.querySelector("#submissionHistoryList");
  const historyEmpty = document.querySelector("#submissionHistoryEmpty");
  const historyStatus = document.querySelector("#submissionHistoryStatus");
  let sending = false;
  const picker = createPhotoPicker(form);
  const autoGrow = () => {
    if (!content) return;
    content.style.height = "auto";
    content.style.height = `${Math.max(content.scrollHeight, 84)}px`;
  };

  content?.addEventListener("input", autoGrow);
  autoGrow();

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
    .filter(a => HanPhotos.isDrive(a) || HanPhotos.legacy(a));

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
    if (HanPhotos.isDrive(attachment)) {
      const download = document.createElement("a");
      download.href = url;
      download.download = name.textContent.replace(/[\\/:*?"<>|]/g, "_").replace(/\.[^.]*$/, "") + "." +
        ({ "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/png": "png" }[attachment.type] || "png");
      download.textContent = "下載圖片";
      footer.append(download);
    }
    panel.append(close, image, footer);
    overlay.append(panel);
    document.body.append(overlay);
    const closePreview = () => {
      if (HanPhotos.isDrive(attachment)) URL.revokeObjectURL(url);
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
      image.alt = attachment.name;
      image.loading = "lazy";
      button.append(image);
      HanPhotos.bind(button, image, attachment, () => auth.currentUser, openAttachmentPreview, message => { historyStatus.textContent = message; });
      list.append(button);
    }
    return list;
  };

  const renderHistory = (snapshot) => {
    if (!historyList || !historyEmpty) return;
    latestHistorySnapshot = snapshot;
    const expanded = new Set(Array.from(historyList.querySelectorAll("details[open]"), el => el.dataset.record));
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

      const preview = document.createElement("details");
      preview.className = "submission-preview";
      preview.dataset.record = record.id;
      preview.open = expanded.has(record.id);
      const summary = document.createElement("summary");
      const info = document.createElement("span");
      info.append(title, meta);
      const action = document.createElement("span");
      action.className = "submission-preview-action";
      const updateAction = () => { action.textContent = preview.open ? "收合 ▴" : "預覽 ▾"; };
      preview.addEventListener("toggle", updateAction);
      updateAction();
      summary.append(info, action);
      const fields = document.createElement("dl");
      fields.setAttribute("aria-label", "送出內容（唯讀）");
      for (const [label, value] of [
        ["客戶／地點",record.object_name], ["聯絡人",record.contact_name],
        ["電話",record.phone], ["要做什麼",record.subject],
        ["需要我做什麼",record.requested_action], ["相關資料在哪裡",record.resource_location]
      ]) {
        const key = document.createElement("dt");
        const content = document.createElement("dd");
        key.textContent = label;
        content.textContent = text(value) || "—";
        fields.append(key, content);
      }
      preview.append(summary, fields);
      details.append(preview);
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
    if (sending) return;
    const values = Object.fromEntries(new FormData(form).entries());
    const controls = [...form.elements].filter(el => !el.disabled);
    controls.forEach(el => { el.disabled = true; });
    status.textContent = "送出中…";

    sending = true;
    picker.lock(true);
    try {
      await userReady;
      const user = await getAnonymousUser();
      const submissionRef = db.collection("public_submissions").doc();
      const attachments = await picker.upload(user, values.object_name);
      await submissionRef.set({
        owner_email: "n124654262@gmail.com",
        object_name: text(values.object_name),
        subject: text(values.subject),
        contact_name: text(values.contact_name),
        phone: text(values.phone),
        requested_action: text(values.requested_action),
        resource_location: text(values.resource_location),
        attachments,
        sender_uid: user.uid,
        created_at: new Date().toISOString(),
      });

      form.reset();
      autoGrow();
      status.textContent = attachments.some(HanFolder.isLocal) ? "已送出，附件已寫入 J 槽。Google Drive 同步後即可跨電腦查看。" : "已送出，負責人會在暫存區看到。";
    } catch (error) {

      picker.restore();
      status.textContent = "未送出：" + (error.message || "請稍後重試。") + " 填寫內容已保留。";
    } finally {
      sending = false;
      picker.lock(false);
      controls.forEach(el => { el.disabled = false; });
    }
  });
})();
