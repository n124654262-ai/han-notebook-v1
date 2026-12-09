(() => {
  const form = document.querySelector("#submitForm");
  const status = document.querySelector("#submitStatus");
  const content = form?.querySelector('textarea[name="subject"]');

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

  // 員工頁只使用匿名工作階段，不共用主頁的 Google 登入狀態。
  auth.setPersistence(firebase.auth.Auth.Persistence.NONE).catch(() => {});

  const toggle = document.querySelector("#publicEntryToggle");
  const wrap = document.querySelector("#publicEntryFormWrap");
  toggle?.addEventListener("click", () => {
    const open = wrap.hidden;
    wrap.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    status.textContent = "送出中…";

    try {
      const current = auth.currentUser;
      const user = current?.isAnonymous
        ? current
        : (await auth.signInAnonymously()).user;
      const values = Object.fromEntries(new FormData(form).entries());

      await db.collection("public_submissions").add({
        owner_email: "n124654262@gmail.com",
        object_name: String(values.object_name || "").trim(),
        subject: String(values.subject || "").trim(),
        contact_name: String(values.contact_name || "").trim(),
        phone: String(values.phone || "").trim(),
        requested_action: String(values.requested_action || "").trim(),
        resource_location: String(values.resource_location || "").trim(),
        sender_uid: user.uid,
        created_at: new Date().toISOString(),
      });

      form.reset();
      autoGrow();
      status.textContent = "已送出，負責人會在暫存區看到。";
    } catch (error) {
      status.textContent = `送出失敗：${error.message || "請稍後再試"}`;
    } finally {
      button.disabled = false;
    }
  });
})();
